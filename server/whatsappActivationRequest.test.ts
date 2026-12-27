/**
 * «Pedir la activación» de WhatsApp IA desde el asistente: solicitud identificada en el soporte, sin duplicados ni
 * credenciales; abierta mientras el módulo espera su activación; y «Impide enviar» solo cuando Meta dice que está bloqueado.
 */
import { describe, it, expect, vi } from "vitest";

vi.stubEnv("NODE_ENV", "test");
const { ACTIVATION_TITLE, activationDescription, readActivationRequest, requestActivation } = await import("./whatsappCloud/activationRequest");
const { messagingHealth } = await import("./whatsappCloud/graph");
const { setupAllowed } = await import("./_core/capabilities/setupAccess");

type Row = { id: number; title: string; status: string; createdAt: number };
function fakeSupport(initial: Row[] = []) {
  const list = [...initial];
  const opened: Array<{ title: string; description: string; category?: string; requestedBy: string }> = [];
  return {
    opened,
    client: {
      tickets: async () => ({ tickets: [...list] }),
      openTicket: async (_t: string, input: { title: string; description: string; category?: string; requestedBy: string }) => {
        await new Promise((r) => setTimeout(r, 5));
        opened.push(input);
        list.push({ id: 100 + opened.length, title: input.title, status: "open", createdAt: 1_700_000_000_000 });
        return {};
      },
    },
  };
}
// Valores ficticios de prueba
const STEPS = [
  { key: "account", state: "ok", detail: "SECRETO-FICTICIO-0001 cuenta 1098765432101", fix: null },
  { key: "webhook", state: "ok", detail: "SECRETO-FICTICIO-0002", fix: null },
  { key: "number", state: "ok", detail: "+34 600 000 000", fix: null },
  { key: "subscription", state: "ok", detail: "ok", fix: null },
] as never;

describe("solicitud de activación de WhatsApp IA", () => {
  it("abre UNA solicitud con título fijo y la devuelve identificada", async () => {
    const s = fakeSupport();
    const r = await requestActivation(s.client as never, { tenantId: "empresa-a", requestedBy: "admin@example.test", steps: STEPS });
    expect(r).toMatchObject({ state: "requested", status: "open" });
    expect(s.opened).toHaveLength(1);
    expect(s.opened[0]).toMatchObject({ title: ACTIVATION_TITLE, category: "account", requestedBy: "admin@example.test" });
  });

  it("sin duplicados: pedirla otra vez devuelve la misma y no abre otra", async () => {
    const s = fakeSupport();
    const a = await requestActivation(s.client as never, { tenantId: "empresa-a", requestedBy: "admin@example.test", steps: STEPS });
    const b = await requestActivation(s.client as never, { tenantId: "empresa-a", requestedBy: "otra@example.test", steps: STEPS });
    expect(b).toEqual(a);
    expect(s.opened).toHaveLength(1);
  });

  it("sin duplicados: dos clics a la vez abren una sola", async () => {
    const s = fakeSupport();
    const [a, b] = await Promise.all([
      requestActivation(s.client as never, { tenantId: "empresa-a", requestedBy: "admin@example.test", steps: STEPS }),
      requestActivation(s.client as never, { tenantId: "empresa-a", requestedBy: "admin@example.test", steps: STEPS }),
    ]);
    expect(a).toEqual(b);
    expect(s.opened).toHaveLength(1);
  });

  it("solo cuenta la solicitud abierta de activación: otras incidencias y las cerradas no la sustituyen", async () => {
    const s = fakeSupport([
      { id: 1, title: "Duda de facturación", status: "open", createdAt: 1 },
      { id: 2, title: ACTIVATION_TITLE, status: "closed", createdAt: 2 },
    ]);
    expect(await readActivationRequest(s.client as never, "empresa-a")).toEqual({ state: "none" });
    const r = await requestActivation(s.client as never, { tenantId: "empresa-a", requestedBy: "admin@example.test", steps: STEPS });
    expect(r).toMatchObject({ state: "requested", ticketId: 101 });
    expect(s.opened).toHaveLength(1);
  });

  it("muestra el estado de la solicitud abierta", async () => {
    const s = fakeSupport([{ id: 7, title: ACTIVATION_TITLE, status: "in_progress", createdAt: 5 }]);
    expect(await readActivationRequest(s.client as never, "empresa-a")).toEqual({ state: "requested", ticketId: 7, status: "in_progress", createdAt: 5 });
  });

  it("no incluye claves, identificadores ni el número: solo qué pasos están verificados", () => {
    const text = activationDescription(STEPS);
    expect(text).not.toMatch(/SECRETO-FICTICIO|1098765432101|600 000 000/);
    expect(text).toContain("Datos de la cuenta: verificado");
    expect(activationDescription([{ key: "account", state: "pending", detail: "x", fix: null }] as never)).toContain("Datos de la cuenta: pendiente");
  });
});

describe("acceso con el módulo pendiente de configurar", () => {
  it("la consulta y la solicitud de activación se abren en pending_setup; la bandeja y el envío, no", () => {
    expect(setupAllowed("whatsapp-ai", "whatsappCloud.activationRequest", "query")).toBe(true);
    expect(setupAllowed("whatsapp-ai", "whatsappCloud.requestActivation", "mutation")).toBe(true);
    expect(setupAllowed("whatsapp-ai", "whatsappCloud.reply", "mutation")).toBe(false);
    expect(setupAllowed("whatsapp-ai", "whatsappCloud.conversations", "query")).toBe(false);
  });
});

describe("«Impide enviar» solo si Meta dice que está bloqueado", () => {
  const answer = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });
  const creds = { phoneNumberId: "1098765432101", accessToken: "t".repeat(24) };

  it("un aviso de otra función (llamadas/SIP) no impide enviar si Meta dice que se puede enviar", async () => {
    const r = await messagingHealth(
      answer({ health_status: { can_send_message: "AVAILABLE", entities: [{ entity_type: "PHONE_NUMBER", can_send_message: "AVAILABLE", errors: [{ error_description: "SIP is not configured for calling.", possible_solution: "Configure SIP." }] }] } }),
      creds,
    );
    expect(r.canSend).toBe("available");
    expect(r.items).toEqual([{ entity: "number", blocked: false, text: "SIP is not configured for calling.", solution: "Configure SIP." }]);
  });

  it("sigue impidiendo cuando Meta bloquea esa parte, y sin dato de Meta no da por bueno el envío", async () => {
    const blocked = await messagingHealth(answer({ health_status: { can_send_message: "BLOCKED", entities: [{ entity_type: "WABA", can_send_message: "BLOCKED", errors: [{ error_description: "Payment method missing." }] }] } }), creds);
    expect(blocked.items[0]).toMatchObject({ entity: "account", blocked: true });
    const unknown = await messagingHealth(answer({ health_status: { entities: [{ entity_type: "WABA", errors: [{ error_description: "Algo falla." }] }] } }), creds);
    expect(unknown.items[0]).toMatchObject({ blocked: true });
  });
});

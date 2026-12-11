/**
 * Asistente de conexión de WhatsApp Business (Meta simulada): estado de cada paso, suscripción automática de la app,
 * cómo se retoma tras un fallo y que ninguna clave salga en el informe.
 */
import { describe, expect, it } from "vitest";
import { connectionSetup } from "./whatsappCloud/setup";
import { MemoryWhatsappStore } from "./whatsappCloud/store";
import { supportProcedureKind } from "./_core/support/policy";

const URL_A = "https://empresa-a.elephantsource.es/api/whatsapp/webhook";
// Valores ficticios de prueba (no son claves)
const CREDS = { phoneNumberId: "1098765432101", wabaId: "2098765432102", accessToken: "EAAGtoken-de-prueba-whatsapp-0123456789", appSecret: "s".repeat(32), verifyToken: "verificacion-de-prueba-0123456789" };

function meta(o: { subscribed?: Array<string | null>; failSubscribe?: boolean; foreignNumber?: boolean; rejected?: boolean } = {}) {
  const state = { apps: [...(o.subscribed ?? [])], failSubscribe: !!o.failSubscribe };
  const writes: Array<{ url: string; body: any }> = [];
  const fetch = async (url: string, init: { method: string; body?: string }) => {
    const res = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json });
    if (o.rejected) return res(401, { error: { code: 190, message: `Invalid token ${CREDS.accessToken}` } });
    if (url.includes("/subscribed_apps")) {
      if (init.method === "POST") {
        const body = JSON.parse(init.body!);
        writes.push({ url, body });
        if (state.failSubscribe) return res(400, { error: { code: 2200, message: `Callback verification failed for ${body.verify_token}` } });
        state.apps = [body.override_callback_uri];
        return res(200, { success: true });
      }
      return res(200, { data: state.apps.map((u) => ({ whatsapp_business_api_data: { id: "1", name: "App QA" }, ...(u ? { override_callback_uri: u } : {}) })) });
    }
    if (url.includes("/phone_numbers")) return res(200, { data: [{ id: o.foreignNumber ? "999999999999" : CREDS.phoneNumberId }] });
    if (url.includes(`/${CREDS.phoneNumberId}?`)) return res(200, { display_phone_number: "+1 555 000 0000", verified_name: "Test Number" });
    return res(200, { name: "Cuenta de prueba" });
  };
  return { fetch, writes, state };
}

const run = (m: ReturnType<typeof meta>, o: { creds?: Record<string, string>; subscribe?: boolean; store?: MemoryWhatsappStore } = {}) =>
  connectionSetup({ credentials: async () => o.creds ?? CREDS, fetch: m.fetch, webhookUrl: () => URL_A, activity: (id) => (o.store ?? new MemoryWhatsappStore()).activity(id) }, { subscribe: o.subscribe });
const states = (r: Awaited<ReturnType<typeof run>>) => Object.fromEntries(r.steps.map((s) => [s.key, s.state]));

describe("asistente de conexión", () => {
  it("sin datos: dice qué falta y no llama a Meta", async () => {
    const m = meta();
    const r = await run(m, { creds: {}, subscribe: true });
    expect(states(r)).toEqual({ account: "pending", webhook: "pending", number: "blocked", subscription: "blocked", inbound: "pending", outbound: "pending" });
    expect(r).toMatchObject({ ready: false, canSubscribe: false });
    expect(r.steps[0].fix).toContain("Integraciones");
    expect(m.writes).toHaveLength(0);
  });

  it("consultar no escribe nada en Meta; «Suscribir la app» lo hace con la dirección de la empresa", async () => {
    const m = meta();
    const before = await run(m);
    expect(states(before)).toMatchObject({ account: "ok", webhook: "ok", number: "ok", subscription: "pending" });
    expect(before.canSubscribe).toBe(true);
    expect(m.writes).toHaveLength(0);
    const after = await run(m, { subscribe: true });
    expect(states(after).subscription).toBe("ok");
    expect(after.ready).toBe(true);
    expect(m.writes).toEqual([{ url: `https://graph.facebook.com/v27.0/${CREDS.wabaId}/subscribed_apps`, body: { override_callback_uri: URL_A, verify_token: CREDS.verifyToken } }]);
    // Repetirlo no vuelve a escribir
    await run(m, { subscribe: true });
    expect(m.writes).toHaveLength(1);
  });

  it("si la suscripción falla, lo explica, conserva lo verificado y se retoma solo ese paso", async () => {
    const m = meta({ failSubscribe: true });
    const r = await run(m, { subscribe: true });
    expect(states(r)).toMatchObject({ account: "ok", webhook: "ok", number: "ok", subscription: "error" });
    const failed = r.steps.find((s) => s.key === "subscription")!;
    expect(failed.fix).toContain("«messages»");
    expect(failed.fix).toContain(URL_A);
    expect(JSON.stringify(r)).not.toContain(CREDS.verifyToken);
    m.state.failSubscribe = false;
    expect(states(await run(m, { subscribe: true })).subscription).toBe("ok");
  });

  it("clave de acceso rechazada: se señala el paso y no sale ninguna clave", async () => {
    const r = await run(meta({ rejected: true }), { subscribe: true });
    expect(states(r)).toMatchObject({ account: "ok", number: "error", subscription: "blocked" });
    expect(r.steps.find((s) => s.key === "number")!.fix).toContain("whatsapp_business_management");
    for (const secret of [CREDS.accessToken, CREDS.appSecret, CREDS.verifyToken]) expect(JSON.stringify(r)).not.toContain(secret);
  });

  it("un número que no es de la cuenta no se da por verificado ni se suscribe", async () => {
    const m = meta({ foreignNumber: true });
    const r = await run(m, { subscribe: true });
    expect(states(r)).toMatchObject({ number: "error", subscription: "blocked" });
    expect(m.writes).toHaveLength(0);
  });

  it("el primer mensaje y la primera entrega se marcan con lo que ha llegado de verdad", async () => {
    const store = new MemoryWhatsappStore();
    const c = await store.ensureConversation(CREDS.phoneNumberId, "34600000001", null);
    await store.addInbound(c.id, { wamid: "wamid.1", kind: "text", body: "hola", at: "2026-12-11T10:00:00.000Z" });
    const m = meta();
    const received = await run(m, { store });
    // Si ya llegan mensajes (webhook escrito a mano en Meta), el paso de suscripción no queda pendiente
    expect(states(received)).toMatchObject({ subscription: "ok", inbound: "ok", outbound: "pending" });
    const out = await store.addOutbound(c.id, { wamid: "wamid.2", kind: "text", body: "Hola", templateName: null, origin: "agent", status: "sent", sentBy: 1 });
    expect(states(await run(m, { store })).outbound).toBe("pending");
    await store.updateMessageStatus(out, { status: "read", at: "2026-12-11T10:01:00.000Z" });
    const read = await run(m, { store });
    expect(read.steps.find((s) => s.key === "outbound")).toMatchObject({ state: "ok", detail: "Meta ha confirmado la entrega y la lectura." });
  });

  it("suscribir la app en nombre de la empresa está vetado en modo soporte", () => {
    expect(supportProcedureKind("whatsappCloud.subscribe")).toBe("forbidden");
  });
});

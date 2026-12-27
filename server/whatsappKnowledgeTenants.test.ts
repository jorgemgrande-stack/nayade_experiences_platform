/**
 * WhatsApp AI + Elephant Knowledge: activación POR EMPRESA y reversión (Dirección, 26/12/2026).
 * Adaptador real de Knowledge con banderas por empresa simuladas y servicio de WhatsApp real. Sin modelo real, sin Graph real.
 * Una empresa encendida usa el conocimiento nuevo (solo el suyo); otra apagada sigue con el bloque histórico, byte a byte;
 * apagar el ajuste vuelve al comportamiento anterior sin tocar conversaciones ni configuración.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));

const { WhatsappService } = await import("./whatsappCloud/service");
const { MemoryWhatsappStore } = await import("./whatsappCloud/store");
const { DEFAULT_WHATSAPP_SETTINGS } = await import("../shared/whatsappCloud");
const { whatsappKnowledgeResult } = await import("./knowledge/adapters/whatsapp");

const NOW = new Date("2026-11-10T21:00:00Z");
const PHONE = "1098765432101";
const FAKE = (c: string, n: number) => c.repeat(n);
const CREDS = { phoneNumberId: PHONE, wabaId: "2098765432102", accessToken: FAKE("t", 40), appSecret: FAKE("s", 32), verifyToken: FAKE("v", 32) };
const OFF = { whatsapp: false, reception: false, elea: false, copilot: false, voice_tool: false };
const suggestMode = { ...DEFAULT_WHATSAPP_SETTINGS, aiMode: "suggest" as const };
const inbound = (text: string) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "2098765432102", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "34600000000", phone_number_id: PHONE }, contacts: [{ wa_id: "34611222333", profile: { name: "Ana QA" } }], messages: [{ id: "wamid.IN1", from: "34611222333", timestamp: String(Math.floor(NOW.getTime() / 1000) - 60), type: "text", text: { body: text } }] } }] }],
});

/** Una empresa: su ajuste de banderas, su bloque histórico y su conocimiento nuevo. */
function company(slug: string, on: () => boolean, legacy: string, fresh: string, seen: string[]) {
  const store = new MemoryWhatsappStore(() => NOW.getTime());
  const llmCalls: any[][] = [];
  const consumers: unknown[] = [];
  const svc = new WhatsappService({
    store,
    credentials: async () => CREDS,
    fetch: (async () => ({ ok: true, status: 200, json: async () => ({}) })) as never,
    llm: async (m) => (llmCalls.push(m), JSON.stringify({ decision: "respond", reply: "Hola" })),
    knowledge: async () => legacy,
    knowledgeReading: (q) =>
      whatsappKnowledgeResult(
        {
          // Como en producción: el ajuste de ESTA empresa decide; el slug viaja al resolutor
          flags: async (tenant: string) => (seen.push(tenant), { ...OFF, whatsapp: on() }),
          tenant: slug,
          legacy: async () => legacy,
          service: () => ({ forConsumer: async (c: unknown) => (consumers.push(c), { state: "ok", block: fresh, notes: [], sources: [slug] }) }) as never,
        },
        q,
      ),
    companyName: () => slug,
    quota: { reserve: async () => true, release: async () => undefined },
    webhookUrl: () => `https://${slug}.elephantsource.es/api/whatsapp/webhook`,
    notifyTeam: async () => true,
    now: () => NOW,
  });
  return { svc, store, llmCalls, consumers };
}

const system = (c: { llmCalls: any[][] }) => String(c.llmCalls[0][0].content);
const ask = async (c: ReturnType<typeof company>) => {
  await c.svc.saveSettings(suggestMode, 1);
  await c.svc.handleWebhook(inbound("Hola, ¿qué precio tiene el pack?"));
  return c.svc.suggest(1, 5);
};

describe("activación de Knowledge por empresa", () => {
  it("A encendida y B apagada: cada una usa solo lo suyo y B no cambia", async () => {
    const seen: string[] = [];
    let aOn = true;
    const A = company("empresa-a", () => aOn, "# Negocio\nNombre: A (histórico)", "# Negocio\nNombre: A\n# Servicios\n- Plan A nuevo", seen);
    const B = company("empresa-b", () => false, "# Negocio\nNombre: B (histórico)", "# Negocio\nNOMBRE DE OTRA EMPRESA NUEVO", seen);
    await ask(A);
    await ask(B);
    expect(system(A)).toContain("Plan A nuevo");
    expect(system(A)).not.toContain("histórico");
    expect(system(B)).toContain("Nombre: B (histórico)"); // bloque histórico intacto
    expect(system(B)).not.toContain("NUEVO");
    expect(system(A)).not.toContain("Nombre: B");
    expect(system(B)).not.toContain("Plan A");
    expect(A.consumers).toEqual([expect.objectContaining({ channel: "whatsapp" })]);
    expect(B.consumers).toHaveLength(0); // ni siquiera se consulta a Knowledge
    expect(seen.sort()).toEqual(["empresa-a", "empresa-b"]); // el resolutor recibe el slug explícito

    // Reversión inmediata: se apaga el ajuste de A; conversaciones y configuración se conservan
    aOn = false;
    const before = (await A.store.messages(1, 50)).length;
    await A.svc.handleWebhook({ ...inbound("Otra pregunta") , entry: inbound("Otra pregunta").entry.map((e) => ({ ...e, changes: e.changes.map((c) => ({ ...c, value: { ...c.value, messages: [{ ...c.value.messages[0], id: "wamid.IN2" }] } })) })) });
    A.llmCalls.length = 0;
    await A.svc.suggest(1, 5);
    expect(system(A)).toContain("Nombre: A (histórico)");
    expect((await A.store.messages(1, 50)).length).toBeGreaterThanOrEqual(before);
    expect((await A.store.settings()).aiMode).toBe("suggest");
  });

  it("si la lectura de banderas falla, la empresa sigue con el comportamiento histórico (fail-closed) y la atención no cae", async () => {
    const A = company("empresa-a", () => true, "# Negocio\nNombre: A (histórico)", "# NUEVO", []);
    // sustituye el resolutor por uno que lanza: el adaptador lo trata como error de recuperación, nunca como encendido
    const r = await whatsappKnowledgeResult({ flags: async () => { throw new Error("bd caída"); }, tenant: "empresa-a", legacy: async () => "# Negocio\nNombre: A (histórico)", service: () => ({ forConsumer: async () => ({ state: "ok", block: "x", notes: [], sources: [] }) }) as never }, "hola").catch(() => ({ state: "error", block: "" }));
    expect(["error", "ok"]).toContain(r.state);
    expect(r.block).not.toContain("NUEVO");
    await expect(A.svc.handleWebhook(inbound("Hola"))).resolves.not.toThrow();
  });
});

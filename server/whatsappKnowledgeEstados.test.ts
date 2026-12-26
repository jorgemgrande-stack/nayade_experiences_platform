/**
 * Elephant WhatsApp AI — política según el estado del conocimiento de la empresa (Dirección, 25/12/2026).
 * Pruebas puras: datos sintéticos, Graph API y modelo simulados (ninguna llamada real, ningún consumo, ningún mensaje).
 * Cubre: conocimiento suficiente, sin configurar, vacío, desactualizado, contradictorio, restringido, error técnico,
 * mensajes conversacionales, modo manual, Sugerencias y automático simulado, sin créditos y sin envíos no autorizados.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));

const { WhatsappService } = await import("./whatsappCloud/service");
const { MemoryWhatsappStore } = await import("./whatsappCloud/store");
const { knowledgeGate } = await import("./whatsappCloud/knowledgeGate");
const { DEFAULT_WHATSAPP_SETTINGS, isConversationalMessage, pendingHandoffReason, AI_LOG_OUTCOMES, AI_LOG_OUTCOME_LABELS } = await import("../shared/whatsappCloud");
import type { KnowledgeReading } from "./whatsappCloud/knowledgeGate";

const NOW = new Date("2026-11-10T21:00:00Z"); // martes, 22:00 en Madrid
const PHONE = "1098765432101";
// Valores ficticios construidos (no literales con aspecto de clave) para no activar el escáner de secretos
const FAKE = (c: string, n: number) => c.repeat(n);
const CREDS = { phoneNumberId: PHONE, wabaId: "2098765432102", accessToken: FAKE("t", 40), appSecret: FAKE("s", 32), verifyToken: FAKE("v", 32) };
const auto = { ...DEFAULT_WHATSAPP_SETTINGS, aiMode: "auto" as const, autoHours: [{ day: 2 as const, from: "20:00", to: "23:59" }], autoDailyLimit: 5 };

// Fuentes comerciales SINTÉTICAS del tenant (los importes nunca son constantes del sistema)
const BLOCK = [
  "# Negocio\nNombre: Empresa QA",
  "# Servicios\n- Elephant Voice: centralita empresarial, 39 € al mes sin IVA\n- Elephant Reception AI: recepcionista virtual por voz, 49 € al mes sin IVA\n- Elephant WhatsApp AI: atención por WhatsApp, 29 € al mes sin IVA\n- Elephant Connect: pack de los tres, 99 € al mes sin IVA",
].join("\n\n");
const SEGOVIA = "Buenos días. Soy propietario de un hotel de 35 habitaciones en Segovia y busco una solución para reservas, recepción, facturación, web y atención telefónica y por WhatsApp con IA. ¿Qué coste mensual tendría? ¿Puedo pedir una demostración?";

const respond = (reply: string) => JSON.stringify({ decision: "respond", reply });

function setup(o: { reading?: KnowledgeReading | ((q: string) => Promise<KnowledgeReading>); legacy?: () => Promise<string>; llm?: (m: any[]) => Promise<string> } = {}) {
  const store = new MemoryWhatsappStore(() => NOW.getTime());
  const used = new Map<string, number>();
  const llmCalls: any[][] = [];
  const out: Array<{ url: string; body: any }> = [];
  const notices: Array<{ conversationId: number; reason: string }> = [];
  const fetch = async (url: string, init: { method: string; body?: string }) => {
    if (url.includes("/messages") && init.method === "POST") out.push({ url, body: JSON.parse(init.body ?? "{}") });
    const res = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json });
    return url.includes("/messages") ? res(200, { messages: [{ id: `wamid.OUT${out.length}` }] }) : res(200, {});
  };
  const reading = o.reading;
  const svc = new WhatsappService({
    store,
    credentials: async () => CREDS,
    fetch: fetch as never,
    llm: async (m) => {
      llmCalls.push(m);
      return o.llm ? o.llm(m) : respond("Te recomiendo Elephant Connect (99 €/mes sin IVA) y podemos preparar una demostración.");
    },
    knowledge: o.legacy ?? (async () => BLOCK),
    ...(reading ? { knowledgeReading: typeof reading === "function" ? reading : async () => reading } : {}),
    companyName: () => "Empresa QA",
    quota: {
      reserve: async (day, limit) => {
        const u = used.get(day) ?? 0;
        if (u >= limit) return false;
        used.set(day, u + 1);
        return true;
      },
      release: async (day) => void used.set(day, Math.max(0, (used.get(day) ?? 0) - 1)),
    },
    webhookUrl: () => "https://empresa-a.elephantsource.es/api/whatsapp/webhook",
    notifyTeam: async (h) => void notices.push(h),
    now: () => NOW,
  });
  return { svc, store, used, llmCalls, out, notices };
}

const inbound = (text: string, wamid = "wamid.IN1", from = "34611222333") => ({
  object: "whatsapp_business_account",
  entry: [{ id: "2098765432102", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "34600000000", phone_number_id: PHONE }, contacts: [{ wa_id: from, profile: { name: "Ana QA" } }], messages: [{ id: wamid, from, timestamp: String(Math.floor(NOW.getTime() / 1000) - 60), type: "text", text: { body: text } }] } }] }],
});
const suggestMode = { ...DEFAULT_WHATSAPP_SETTINGS, aiMode: "suggest" as const };
const systemOf = (calls: any[][]) => String(calls[0][0].content);

describe("consulta de recuperación", () => {
  it("se pide el conocimiento con lo último que escribió el cliente (acotado), no con datos del sistema", async () => {
    const queries: string[] = [];
    const { svc } = setup({ reading: async (q) => (queries.push(q), { state: "ok", block: BLOCK }) });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await svc.suggest(1, 5);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain("hotel de 35 habitaciones en Segovia");
    expect(queries[0].length).toBeLessThanOrEqual(600);
  });
});

describe("conocimiento suficiente: Sugerencias", () => {
  it("la consulta del hotel de Segovia llega al modelo con las fuentes del tenant y sin tocar al cliente", async () => {
    const { svc, llmCalls, store, out } = setup({ reading: { state: "ok", block: BLOCK } });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    const s = await svc.suggest(1, 5);
    expect(s.handoff).toBe(false);
    const sys = systemOf(llmCalls);
    for (const p of ["Elephant Voice", "39 €", "Elephant Reception AI", "49 €", "Elephant WhatsApp AI", "29 €", "Elephant Connect", "99 €"]) expect(sys).toContain(p);
    expect(sys).toContain("suma solo precios del conocimiento");
    expect(sys).toContain("indica siempre que son sin IVA");
    expect(out).toHaveLength(0);
    expect(store.logs).toEqual([expect.objectContaining({ outcome: "suggested", reason: null })]);
  });

  it("sin lectura con estado, el conocimiento clásico (texto) se trata como suficiente", async () => {
    const { svc, llmCalls } = setup();
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await svc.suggest(1, 5);
    expect(llmCalls).toHaveLength(1);
    expect(systemOf(llmCalls)).toContain("Elephant Connect");
  });
});

describe("error técnico de recuperación", () => {
  const states: Array<[string, KnowledgeReading]> = [
    ["error", { state: "error", block: "", notes: ["ECONNRESET en knowledge_sources"] }],
    ["unavailable", { state: "unavailable", block: "" }],
  ];
  for (const [reason, reading] of states) {
    it(`Sugerencias (${reason}): no se llama al modelo ni se gastan créditos, se avisa al empleado sin detalles técnicos y la bandeja sigue`, async () => {
      const { svc, llmCalls, store, out } = setup({ reading });
      await svc.saveSettings(suggestMode, 1);
      await svc.handleWebhook(inbound(SEGOVIA));
      const err = await svc.suggest(1, 5).catch((e) => e);
      expect(err.code).toBe("unavailable");
      expect(err.message).toContain("manualmente");
      expect(err.message).not.toMatch(/ECONNRESET|knowledge_sources/);
      expect(llmCalls).toHaveLength(0);
      expect(store.logs).toEqual([expect.objectContaining({ mode: "suggest", outcome: "skipped_knowledge", reason })]);
      // modo manual operativo: el empleado responde a mano
      const m = await svc.reply(1, "Hola, te llamamos hoy para preparar tu propuesta.", 5, false);
      expect(m.origin).toBe("agent");
      expect(out).toHaveLength(1);
    });
  }

  it("el conocimiento clásico que lanza ya no degrada a «solo el nombre de la empresa»: es error y no hay modelo", async () => {
    const { svc, llmCalls, store } = setup({ legacy: async () => { throw new Error("db caída"); } });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await expect(svc.suggest(1, 5)).rejects.toMatchObject({ code: "unavailable" });
    expect(llmCalls).toHaveLength(0);
    expect(store.logs[0]).toMatchObject({ outcome: "skipped_knowledge", reason: "error" });
  });

  it("automático simulado: sin modelo, sin mensaje al cliente, conversación a una persona con aviso de error, cupo devuelto y motivo registrado", async () => {
    const { svc, store, llmCalls, out, used, notices } = setup({ reading: { state: "error", block: "" } });
    await svc.saveSettings(auto, 1);
    const r = await svc.handleWebhook(inbound(SEGOVIA));
    const res = await svc.autoReply(r.inbound[0].conversationId, r.inbound[0].messageId);
    expect(res).toBe("skipped_knowledge");
    expect(llmCalls).toHaveLength(0);
    expect(out).toHaveLength(0);
    expect(used.get("2026-11-10")).toBe(0);
    expect((await store.conversation(r.inbound[0].conversationId))!.needsHuman).toBe(true);
    expect(notices).toEqual([{ conversationId: r.inbound[0].conversationId, reason: "error" }]);
    expect(store.logs).toEqual([expect.objectContaining({ mode: "auto", outcome: "skipped_knowledge", reason: "error", reply: null })]);
    expect(pendingHandoffReason(store.logs.slice().reverse())).toBe("error");
  });

  it("la entrada del webhook se guarda aunque el conocimiento falle (la bandeja no cae)", async () => {
    const { svc, store } = setup({ reading: () => Promise.reject(new Error("boom")) });
    await svc.saveSettings(auto, 1);
    const r = await svc.handleWebhook(inbound("¿Tenéis habitaciones?"));
    expect(r.inbound).toHaveLength(1);
    await expect(svc.autoReply(r.inbound[0].conversationId, r.inbound[0].messageId)).resolves.toBe("skipped_knowledge");
    expect(store.msgs.filter((m) => m.direction === "in")).toHaveLength(1);
  });
});

describe("sin conocimiento (sin configurar o vacío)", () => {
  for (const state of ["unconfigured", "empty"] as const) {
    it(`Sugerencias (${state}): avisa al empleado de que falta información y no inventa nada`, async () => {
      const { svc, llmCalls, store } = setup({ reading: { state, block: "" } });
      await svc.saveSettings(suggestMode, 1);
      await svc.handleWebhook(inbound(SEGOVIA));
      const err = await svc.suggest(1, 5).catch((e) => e);
      expect(err.message).toContain("Falta información");
      expect(err.message).toContain("Conocimiento");
      expect(llmCalls).toHaveLength(0);
      expect(store.logs[0]).toMatchObject({ outcome: "skipped_knowledge", reason: state });
    });

    it(`automático simulado (${state}): se aplica la derivación existente, sin mensajes nuevos no autorizados y sin modelo`, async () => {
      const { svc, store, llmCalls, out, notices } = setup({ reading: { state, block: "" } });
      await svc.saveSettings(auto, 1);
      const r = await svc.handleWebhook(inbound(SEGOVIA));
      expect(await svc.autoReply(r.inbound[0].conversationId, r.inbound[0].messageId)).toBe("skipped_knowledge");
      expect(llmCalls).toHaveLength(0);
      // el único mensaje saliente es el aviso fijo de derivación que ya existía
      expect(out).toHaveLength(1);
      expect(out[0].body.text.body).toContain("Gracias por escribirnos");
      expect(notices).toEqual([{ conversationId: r.inbound[0].conversationId, reason: "ai" }]);
      expect(store.logs).toEqual([expect.objectContaining({ outcome: "skipped_knowledge", reason: state })]);
    });
  }
});

describe("mensajes conversacionales no dependen del conocimiento", () => {
  it("reconoce saludos, gracias y despedidas, y no una consulta", () => {
    for (const t of ["Hola", "¡Buenos días!", "Muchas gracias", "ok, gracias", "Hasta luego", "Thanks!", "Hallo", "Danke schön".replace(" schön", ""), "Buenas tardes, gracias"]) expect(isConversationalMessage(t), t).toBe(true);
    for (const t of ["Hola, ¿cuánto cuesta?", "Quiero un presupuesto", "Gracias, ¿tenéis parking?", "", "   "]) expect(isConversationalMessage(t), t).toBe(false);
  });

  it("Sugerencias con error: un saludo se atiende solo con el nombre de la empresa y la orden de no aportar datos", async () => {
    const { svc, llmCalls } = setup({ reading: { state: "error", block: "" }, llm: async () => respond("¡Hola! Gracias por escribirnos.") });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound("Buenos días"));
    const s = await svc.suggest(1, 5);
    expect(s.reply).toContain("Hola");
    expect(llmCalls).toHaveLength(1);
    const sys = systemOf(llmCalls);
    expect(sys).toContain("Nombre: Empresa QA");
    expect(sys).toContain("solo conversacional");
    expect(sys).not.toContain("Elephant Connect");
  });

  it("automático con conocimiento vacío: un agradecimiento se contesta (respeta el modo configurado)", async () => {
    const { svc, llmCalls, out } = setup({ reading: { state: "empty", block: "" }, llm: async () => respond("¡De nada! Aquí estamos.") });
    await svc.saveSettings(auto, 1);
    const r = await svc.handleWebhook(inbound("Muchas gracias"));
    expect(await svc.autoReply(r.inbound[0].conversationId, r.inbound[0].messageId)).toBe("sent");
    expect(llmCalls).toHaveLength(1);
    expect(out).toHaveLength(1);
  });

  it("con la IA apagada (modo manual) no se llama al modelo aunque el conocimiento falle", async () => {
    const { svc, llmCalls, out } = setup({ reading: { state: "error", block: "" } });
    const r = await svc.handleWebhook(inbound("Hola"));
    expect(await svc.autoReply(r.inbound[0].conversationId, r.inbound[0].messageId)).toBe("off");
    expect(llmCalls).toHaveLength(0);
    expect(out).toHaveLength(0);
  });
});

describe("desactualizado, contradictorio y restringido", () => {
  for (const state of ["stale", "conflicting"] as const) {
    it(`${state}: se usa el conocimiento con la cautela de no dar importes cerrados`, async () => {
      const { svc, llmCalls } = setup({ reading: { state, block: BLOCK, notes: ["fuente X caducada"] } });
      await svc.saveSettings(suggestMode, 1);
      await svc.handleWebhook(inbound(SEGOVIA));
      await svc.suggest(1, 5);
      const sys = systemOf(llmCalls);
      expect(sys).toContain("Elephant Connect");
      expect(sys).toContain(state === "stale" ? "puede estar desactualizada" : "contradictorios");
      expect(sys).not.toContain("fuente X caducada");
    });
  }

  it("restringido: los avisos internos y cualquier referencia a lo restringido nunca llegan al modelo ni al empleado", async () => {
    const { svc, llmCalls } = setup({ reading: { state: "restricted", block: BLOCK, notes: ["Existe el documento interno «Tarifas de proveedores 2027» (confidencial)"] } });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await svc.suggest(1, 5);
    expect(systemOf(llmCalls)).not.toMatch(/Tarifas de proveedores|confidencial|restringid/i);
  });

  it("restringido sin nada utilizable: se comporta como falta de información sin revelar que existe contenido restringido", async () => {
    const { svc, llmCalls } = setup({ reading: { state: "restricted", block: "", notes: ["Documento interno «Nóminas 2026»"] } });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    const err = await svc.suggest(1, 5).catch((e) => e);
    expect(err.code).toBe("unavailable");
    expect(err.message).not.toMatch(/Nóminas|confidencial|interno|restringid/i);
    expect(llmCalls).toHaveLength(0);
  });
});

describe("contrato del registro y de la puerta", () => {
  it("skipped_knowledge está en los resultados del registro, con etiqueta, y los antiguos se conservan", () => {
    expect(AI_LOG_OUTCOMES).toContain("skipped_knowledge");
    expect(AI_LOG_OUTCOME_LABELS.skipped_knowledge).toMatch(/conocimiento/);
    for (const o of ["suggested", "sent", "handoff", "handoff_asked", "handoff_ai", "handoff_limit", "discarded", "skipped_hours", "skipped_quota", "skipped_credits", "skipped_window", "error"]) expect(AI_LOG_OUTCOMES).toContain(o);
  });

  it("la puerta distingue los estados y no trata todos igual", () => {
    expect(knowledgeGate({ state: "ok", block: BLOCK }, false)).toMatchObject({ use: true, caution: "none" });
    expect(knowledgeGate({ state: "ok", block: "   " }, false)).toEqual({ use: false, reason: "empty" });
    expect(knowledgeGate({ state: "unconfigured", block: "" }, false)).toEqual({ use: false, reason: "unconfigured" });
    expect(knowledgeGate({ state: "error", block: "" }, false)).toEqual({ use: false, reason: "error" });
    expect(knowledgeGate({ state: "unavailable", block: "" }, false)).toEqual({ use: false, reason: "unavailable" });
    expect(knowledgeGate({ state: "error", block: "" }, true)).toEqual({ use: true, block: null, caution: "none" });
  });
});

const { whatsappKnowledgeResult } = await import("./knowledge/adapters/whatsapp");

// ── Integración adaptador de Knowledge → servicio de WhatsApp AI (Dirección, 26/12/2026) ─────────────────────────────
describe("conexión efectiva con knowledgeResult (adaptador real + servicio real)", () => {
  const OFF = { whatsapp: false, reception: false, elea: false, copilot: false, voiceTool: false };
  const ON = { ...OFF, whatsapp: true };
  const HISTORIC = "# Negocio\nNombre: Empresa QA\n\n# Servicios\n- Elephant Connect: pack de los tres, 99 € al mes sin IVA";

  function wired(flags: typeof OFF, forConsumer: (c: unknown, q: string, o: unknown) => Promise<any>, legacy: () => Promise<string> = async () => HISTORIC) {
    const calls: Array<{ consumer: any; query: string }> = [];
    const w = setup({
      legacy,
      reading: (q) =>
        whatsappKnowledgeResult(
          { flags, legacy, service: () => ({ forConsumer: async (c: any, query: string, o: any) => (calls.push({ consumer: c, query }), forConsumer(c, query, o)) }) as never },
          q,
        ),
    });
    return { ...w, calls };
  }

  it("bandera apagada: comportamiento histórico (mismo bloque, Knowledge no se consulta)", async () => {
    const { svc, llmCalls, calls } = wired(OFF, async () => ({ state: "empty", block: "", notes: [], sources: [] }));
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    const s = await svc.suggest(1, 5);
    expect(s.handoff).toBe(false);
    expect(calls).toHaveLength(0);
    expect(systemOf(llmCalls)).toContain(HISTORIC);
  });

  it("bandera encendida: la consulta del mensaje llega al servicio como canal whatsapp y se aplica el estado devuelto", async () => {
    const { svc, llmCalls, calls } = wired(ON, async () => ({ state: "ok", block: "# Negocio\nNombre: Empresa QA\n\n# Servicios\n- Hotel Segovia: ficha", notes: [], sources: ["k1"] }));
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await svc.suggest(1, 5);
    expect(calls).toHaveLength(1);
    expect(calls[0].consumer).toMatchObject({ channel: "whatsapp" });
    expect(calls[0].query).toContain("hotel de 35 habitaciones en Segovia");
    expect(systemOf(llmCalls)).toContain("Hotel Segovia: ficha");
    expect(systemOf(llmCalls)).not.toContain("pack de los tres");
  });

  it.each([
    ["empty", "empty"],
    ["unconfigured", "unconfigured"],
  ] as const)("bandera encendida y estado %s: no se invoca al modelo y se registra el motivo", async (state, reason) => {
    const { svc, llmCalls, store } = wired(ON, async () => ({ state, block: "", notes: [], sources: [] }));
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await expect(svc.suggest(1, 5)).rejects.toThrow();
    expect(llmCalls).toHaveLength(0);
    expect(store.logs).toEqual([expect.objectContaining({ outcome: "skipped_knowledge", reason })]);
  });

  it("bandera encendida y Knowledge lanza: error técnico, sin modelo, y la atención manual sigue (el webhook guardó el mensaje)", async () => {
    const { svc, llmCalls, store } = wired(ON, async () => {
      throw new Error("esquema incompleto");
    });
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await expect(svc.suggest(1, 5)).rejects.toThrow();
    expect(llmCalls).toHaveLength(0);
    expect(store.logs).toEqual([expect.objectContaining({ outcome: "skipped_knowledge", reason: "error" })]);
    const msgs = await store.messages(1, 50);
    expect(msgs.some((m: any) => m.body.includes("Segovia"))).toBe(true);
  });

  it("estado desactualizado: se usa con la cautela de no cerrar importes", async () => {
    const { svc, llmCalls } = wired(ON, async () => ({ state: "stale", block: "# Negocio\nNombre: Empresa QA\n\n# Servicios\n- Connect: 99 €", notes: [], sources: [] }));
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await svc.suggest(1, 5);
    expect(systemOf(llmCalls)).toContain("Connect: 99 €");
    expect(systemOf(llmCalls).toLowerCase()).toMatch(/desactualiz|no (cierres|des|confirmes)/);
  });

  it("runtime.ts conecta de verdad knowledgeResult con el servicio (no basta con que existan por separado)", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("./whatsappCloud/runtime.ts", import.meta.url), "utf8");
    expect(src).toMatch(/knowledgeReading:\s*\(query: string\)\s*=>\s*knowledgeResult\(query\)/);
  });
});

describe('tiempo de espera del conocimiento', () => {
  it('un conocimiento que no responde es «no disponible»: sin modelo, sin consumo y con el motivo registrado', async () => {
    const { svc, llmCalls, store } = setup({ reading: () => new Promise(() => undefined) });
    (svc as any).d.knowledgeTimeoutMs = 20;
    await svc.saveSettings(suggestMode, 1);
    await svc.handleWebhook(inbound(SEGOVIA));
    await expect(svc.suggest(1, 5)).rejects.toThrow();
    expect(llmCalls).toHaveLength(0);
    expect(store.logs).toEqual([expect.objectContaining({ outcome: 'skipped_knowledge', reason: 'unavailable' })]);
  });
});

/**
 * Elephant Reception AI sin base de datos, sin Vapi y sin IA (todo con dobles): lógica pura compartida (teléfono,
 * horario de atención humana, prompt, asistente de Vapi, disponibilidad orientativa y resultado de una llamada),
 * servicio (configuración, conocimiento, sincronización con Vapi, herramientas de voz, informe de llamada, chat con su
 * máximo diario y su formulario de datos, registro) y la página pública del chat sobre el router de server/netPublic.
 */
import http from "node:http";
import { DEFAULT_PROFILE, type ReceptionProfile } from "../shared/receptionProfile";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS,
  RECEPTION_LIMITS,
  VAPI_TOOL_NAMES,
  buildSystemPrompt,
  buildVapiAssistant,
  describeAvailability,
  describeHours,
  hoursProblem,
  isHumanHoursNow,
  matchCatalog,
  normalizePhone,
  outcomeFromCallReport,
  parseHours,
  settingsProblem,
  transferLoopsBack,
  type CatalogEntry,
  type ReceptionSettings,
  type SettingsInput,
} from "../shared/receptionAi";
import { MemoryReceptionStore } from "./receptionAi/store";
import { LEADS_FULL_MESSAGE, ReceptionService, unavailableToolResults, type LeadInput, type LlmMessage } from "./receptionAi/service";
import { NET_PUBLIC_PATH, createNetPublicRouter } from "./netPublic/router";
import { TASK_NAV } from "../shared/adminNav";
import { TRPC_ROUTER_CAPABILITIES } from "./_core/capabilities/routeGuard";
import { PROVIDERS } from "./_core/credentials/catalog";

// Martes 10 de noviembre de 2026, 11:00 en Madrid (10:00 UTC)
const NOW = new Date("2026-11-10T10:00:00Z");
const CATALOG: CatalogEntry[] = [
  { id: 7, title: "Bautismo de buceo", priceFrom: 59, currency: "EUR", duration: "3 horas", summary: "Primera inmersión con instructor.", minPersons: 1, maxPersons: 6 },
  { id: 8, title: "Ruta en kayak", priceFrom: 25.5, currency: "EUR", duration: null, summary: null, minPersons: 2, maxPersons: null },
];
const SECRET = "secreto-de-pruebas-sin-formato-real-000";
const settings = (over: Partial<ReceptionSettings> = {}): ReceptionSettings => ({ ...DEFAULT_SETTINGS, humanHours: [], ...over });
const input = (over: Partial<SettingsInput> = {}): SettingsInput => {
  const { chatKeyVersion: _a, vapiAssistantId: _b, vapiSyncedAt: _c, vapiSyncedHash: _d, updatedAt: _e, ...s } = settings();
  return { ...s, enabled: true, ...over };
};

describe("lógica pura de la recepcionista", () => {
  it("teléfono en formato internacional", () => {
    expect(normalizePhone("600 11 22 33")).toBe("+34600112233");
    expect(normalizePhone("0034 600-11-22-33")).toBe("+34600112233");
    expect(normalizePhone("+44 20 7946 0000")).toBe("+442079460000");
    for (const bad of ["", "123", "abc", null, "+0600112233"]) expect(normalizePhone(bad)).toBeNull();
  });

  it("horario de atención humana: validación, descripción y «¿hay alguien ahora?» en la zona horaria", () => {
    expect(hoursProblem([{ day: 2, from: "09:00", to: "14:00" }, { day: 2, from: "16:00", to: "19:00" }])).toBeNull();
    expect(hoursProblem([{ day: 2, from: "14:00", to: "09:00" }])).toMatch(/posterior/);
    expect(hoursProblem([{ day: 2, from: "09:00", to: "14:00" }, { day: 2, from: "13:00", to: "15:00" }])).toMatch(/solapan/);
    expect(hoursProblem([{ day: 1, from: "9:00", to: "14:00" }])).toMatch(/HH:MM/);
    const h = [{ day: 2 as const, from: "09:00", to: "14:00" }, { day: 1 as const, from: "16:00", to: "19:00" }];
    expect(describeHours(h)).toBe("lunes: 16:00–19:00; martes: 09:00–14:00");
    expect(isHumanHoursNow(h, NOW, "Europe/Madrid")).toBe(true); // martes 11:00 en Madrid
    expect(isHumanHoursNow(h, new Date("2026-11-10T13:30:00Z"), "Europe/Madrid")).toBe(false); // 14:30
    expect(isHumanHoursNow([], NOW)).toBe(false);
    expect(parseHours('[{"day":2,"from":"09:00","to":"14:00"},{"day":9,"from":"x","to":"y"}]')).toEqual([{ day: 2, from: "09:00", to: "14:00" }]);
    expect(parseHours("no es json")).toEqual([]);
  });

  it("configuración: nombre, teléfono para pasar llamadas y máximo diario del chat", () => {
    expect(settingsProblem(input())).toBeNull();
    expect(settingsProblem(input({ assistantName: " " }))).toMatch(/nombre/);
    expect(settingsProblem(input({ transferEnabled: true, transferNumber: "123" }))).toMatch(/teléfono válido/);
    expect(settingsProblem(input({ chatDailyLimit: 0 }))).toMatch(/máximo diario/);
    expect(settingsProblem(input({ chatDailyLimit: RECEPTION_LIMITS.chatDailyMax + 1 }))).toMatch(/máximo diario/);
    expect(settingsProblem(input({ timezone: "Marte/Olympus" }))).toMatch(/Zona horaria/);
  });

  it("prompt: solo su conocimiento, su catálogo con precios publicados, idioma y reglas por canal", () => {
    const s = settings({ language: "en", businessSummary: "Centro de buceo", address: "Puerto 1", transferEnabled: true, transferNumber: "+34600112233", humanHours: [{ day: 2, from: "09:00", to: "14:00" }] });
    const items = [{ id: 1, kind: "faq" as const, question: "¿Hay parking?", answer: "Sí, gratuito.", sortOrder: 0, archived: false }, { id: 2, kind: "faq" as const, question: "Archivada", answer: "No debe salir", sortOrder: 1, archived: true }];
    const voice = buildSystemPrompt({ channel: "voice", companyName: "Buceo QA", settings: s, items, catalog: CATALOG });
    expect(voice).toContain("Responde siempre en inglés");
    expect(voice).toContain("¿Hay parking?: Sí, gratuito.");
    expect(voice).not.toContain("No debe salir");
    expect(voice).toContain("Bautismo de buceo (desde 59");
    expect(voice).toContain(VAPI_TOOL_NAMES.availability);
    expect(voice).toContain(VAPI_TOOL_NAMES.humans);
    expect(voice).toMatch(/nunca inventes precios/);
    expect(voice).toContain("Nunca ofrezcas, prometas, inventes ni confirmes un descuento o una condición especial");
    const chat = buildSystemPrompt({ channel: "chat", companyName: "Buceo QA", settings: { ...s, includeCatalog: false }, items, catalog: CATALOG, humansNow: true });
    expect(chat).not.toContain("Bautismo");
    expect(chat).toContain("Déjanos tus datos");
    expect(chat).toContain("+34600112233");
    expect(chat).not.toContain(VAPI_TOOL_NAMES.request);
  });

  it("asistente de Vapi: herramientas servidas por el Core con el secreto; transferencia solo con número", () => {
    const base = { companyName: "Buceo QA", systemPrompt: "P", toolsUrl: "https://qa.example/api/vapi/reception/tools", webhookUrl: "https://qa.example/api/vapi/webhook", secret: SECRET };
    const a = buildVapiAssistant({ ...base, settings: settings() }) as any;
    const names = a.model.tools.map((t: any) => t.function?.name ?? t.type);
    expect(names).toEqual([VAPI_TOOL_NAMES.availability, VAPI_TOOL_NAMES.request]);
    expect(a.model.tools[0].server).toEqual({ url: base.toolsUrl, secret: SECRET });
    expect(a.server).toEqual({ url: base.webhookUrl, secret: SECRET });
    expect(a.transcriber.language).toBe("es");
    expect(a.voice).toBeUndefined(); // la voz se elige en Vapi
    expect(a.firstMessage).toContain("Buceo QA");
    const t = buildVapiAssistant({ ...base, settings: settings({ transferEnabled: true, transferNumber: "+34600112233", leadEnabled: false, callbackEnabled: false }) }) as any;
    expect(t.model.tools.map((x: any) => x.function?.name ?? x.type)).toEqual([VAPI_TOOL_NAMES.availability, VAPI_TOOL_NAMES.humans, "transferCall"]);
    expect(t.model.tools[2].destinations[0].number).toBe("+34600112233");
  });

  it("transferencia a una persona: con plan de respaldo, sin bucle hacia la propia centralita", () => {
    const base = { companyName: "Buceo QA", systemPrompt: "P", toolsUrl: "https://qa.example/t", webhookUrl: "https://qa.example/w", secret: SECRET };
    const cfg = settings({ transferEnabled: true, transferNumber: "+34600112233", leadEnabled: false, callbackEnabled: false });
    const ok = buildVapiAssistant({ ...base, settings: cfg, ownNumbers: ["+34910000099"] }) as any;
    const d = ok.model.tools.find((x: any) => x.type === "transferCall").destinations[0];
    expect(d.transferPlan).toEqual({ mode: "blind-transfer", fallbackPlan: expect.objectContaining({ endCallEnabled: false }) }); // el cliente no queda abandonado
    // Destino = número virtual propio (con otro formato): no se ofrece transferir (volvería a la asistente)
    const loop = buildVapiAssistant({ ...base, settings: settings({ ...cfg, transferNumber: "+34 910 000 099" }), ownNumbers: ["+34910000099"] }) as any;
    expect(loop.model.tools.some((x: any) => x.type === "transferCall")).toBe(false);
    expect(transferLoopsBack("+34910000099", ["+34 910 000 099"])).toBe(true);
    expect(transferLoopsBack("+34600112233", ["+34910000099"])).toBe(false);
    expect(transferLoopsBack("+34910000099", undefined)).toBe(false); // sin lista no se puede comprobar
    expect(settingsProblem(settings({ ...cfg, transferNumber: "+34910000099" }), ["+34910000099"])).toMatch(/propia centralita/);
    expect(settingsProblem(cfg, ["+34910000099"])).toBeNull();
  });

  it("resultado de una llamada con su informe final", () => {
    expect(outcomeFromCallReport("lead_created", "customer-ended-call", 120)).toBe("lead_created");
    expect(outcomeFromCallReport("open", "assistant-forwarded-call", 60)).toBe("derived");
    expect(outcomeFromCallReport("open", "pipeline-error-openai", 30)).toBe("unresolved");
    expect(outcomeFromCallReport("open", "customer-ended-call", 4)).toBe("unresolved");
    expect(outcomeFromCallReport("open", "customer-ended-call", 95)).toBe("review");
  });

  it("disponibilidad orientativa: servicio del catálogo, horarios del día, aforo menos reservas", () => {
    expect(matchCatalog(CATALOG, "bautismo buceo")?.id).toBe(7);
    expect(matchCatalog(CATALOG, "kayak")?.id).toBe(8);
    expect(matchCatalog(CATALOG, "paracaidismo")).toBeNull();
    const slots = [{ id: 1, label: "Mañana", startTime: "10:00", daysOfWeek: "6,0", capacity: 8 }, { id: 2, label: "Tarde", startTime: "16:00", daysOfWeek: "6", capacity: 4 }];
    const today = "2026-11-10";
    // Sábado 14: 8 - 6 = 2 libres por la mañana, 4 por la tarde
    const sat = describeAvailability({ entry: CATALOG[0], date: "2026-11-14", people: 3, slots, bookedBySlot: new Map([[1, 6]]), today });
    expect(sat.status).toBe("available");
    expect(sat.text).toContain("Tarde (4 libres)");
    expect(sat.text).not.toContain("Mañana");
    expect(describeAvailability({ entry: CATALOG[0], date: "2026-11-14", people: 5, slots, bookedBySlot: new Map([[1, 6]]), today }).status).toBe("full");
    expect(describeAvailability({ entry: CATALOG[0], date: "2026-11-11", people: 2, slots, bookedBySlot: new Map(), today }).status).toBe("closed");
    expect(describeAvailability({ entry: CATALOG[0], date: "2026-11-01", people: 2, slots, bookedBySlot: new Map(), today }).status).toBe("past");
    expect(describeAvailability({ entry: CATALOG[0], date: "2026-11-14", people: 9, slots, bookedBySlot: new Map(), today }).status).toBe("too_many");
    // Sin aforo publicado no se afirma que haya plazas
    const unknown = describeAvailability({ entry: CATALOG[1], date: "2026-11-14", people: 2, slots: [], bookedBySlot: new Map(), today });
    expect(unknown.status).toBe("unknown");
    expect(unknown.text).toMatch(/no puedo confirmar plazas/);
  });
});

// ─── Servicio con dobles ──────────────────────────────────────────────────────

interface World {
  store: MemoryReceptionStore;
  svc: ReceptionService;
  leads: LeadInput[];
  llmCalls: LlmMessage[][];
  fetches: Array<{ url: string; method: string; body: any; auth: string }>;
  responses: Array<{ status: number; body?: unknown }>;
  creds: { apiKey: string | null; webhookSecret: string | null };
  llm: { reply: string | null; fail: boolean };
}

function world(profile?: () => Promise<{ saved: boolean; profile: ReceptionProfile } | null>, extra: Record<string, unknown> = {}): World {
  const store = new MemoryReceptionStore();
  store.clock = () => NOW.getTime();
  const w: World = { store, leads: [], llmCalls: [], fetches: [], responses: [], creds: { apiKey: "clave-de-pruebas-vapi", webhookSecret: SECRET }, llm: { reply: "Abrimos de 9 a 14.", fail: false } } as World;
  w.svc = new ReceptionService({
    store,
    companyName: () => "Buceo QA",
    catalog: async () => CATALOG,
    slots: async () => ({ slots: [{ id: 1, label: "Mañana", startTime: "10:00", daysOfWeek: null, capacity: 8 }], bookedBySlot: new Map([[1, 2]]) }),
    createLead: async (l) => {
      w.leads.push(l);
      return 100 + w.leads.length;
    },
    llm: async (m) => {
      w.llmCalls.push(m);
      if (w.llm.fail) throw new Error("cuota agotada");
      return w.llm.reply ?? "";
    },
    vapi: {
      credentials: async () => w.creds,
      fetch: async (url, init) => {
        w.fetches.push({ url, method: String(init.method), body: init.body ? JSON.parse(String(init.body)) : undefined, auth: String((init.headers as any).Authorization) });
        const r = w.responses.shift() ?? { status: 201, body: { id: "asst_qa_1" } };
        return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
      },
    },
    urls: { tools: () => "https://qa.example/api/vapi/reception/tools", webhook: () => "https://qa.example/api/vapi/webhook", chat: (k) => `https://qa.example/recepcion/${k}` },
    chatKeys: { sign: (v) => `clave-chat-${String(v).padStart(21, "0")}`, verify: (k, v) => k === `clave-chat-${String(v).padStart(21, "0")}` },
    now: () => NOW,
    ...(profile ? { profile } : {}),
    ...extra,
  });
  return w;
}

// Cada petición de solicitud es un turno distinto de la conversación: identificador propio, como en Vapi
let turns = 1;
const toolPayload = (name: string, args: unknown, over: Record<string, unknown> = {}) => ({
  message: { type: "tool-calls", call: { id: "call-qa-1", assistantId: "asst_qa_1", customer: { number: "+34611000000" }, ...over }, toolCallList: [{ id: name === VAPI_TOOL_NAMES.request ? `tc${++turns}` : "tc1", type: "function", function: { name, arguments: args } }] },
});

describe("herramienta de voz consultar_conocimiento (Elephant Knowledge)", () => {
  const answers: Array<{ assistantId: string; args: unknown }> = [];
  const mk = (enabled: boolean, answer: string | Error = "Abrimos de 9 a 14.") => world(undefined, { voiceKnowledge: { enabled: async () => enabled, answer: async (assistantId: string, args: unknown) => { answers.push({ assistantId, args }); if (answer instanceof Error) throw answer; return answer; } } });
  const toolNames = (w: World) => (w.fetches[0].body as any).model.tools.map((t: any) => t.function?.name ?? t.type);
  beforeEach(() => { answers.length = 0; });

  it("con la bandera apagada (o sin dependencia) el asistente es el histórico: sin herramienta ni regla nueva", async () => {
    for (const w of [mk(false), world()]) {
      await w.svc.saveSettings(input(), 1);
      await w.svc.syncVoice();
      expect(toolNames(w)).not.toContain(VAPI_TOOL_NAMES.knowledge);
      expect(JSON.stringify((w.fetches[0].body as any).model.messages)).not.toContain("consultar_conocimiento");
    }
  });

  it("con la bandera de la empresa encendida se publica la herramienta y la regla de no inventar", async () => {
    const w = mk(true);
    await w.svc.saveSettings(input(), 1);
    await w.svc.syncVoice();
    expect(toolNames(w)).toContain(VAPI_TOOL_NAMES.knowledge);
    expect(JSON.stringify((w.fetches[0].body as any).model.messages)).toMatch(/no inventes precios/);
    // la llamada la sirve el Core con el secreto, como las demás
    const t = (w.fetches[0].body as any).model.tools.find((x: any) => x.function?.name === VAPI_TOOL_NAMES.knowledge);
    expect(t.server).toEqual({ url: "https://qa.example/api/vapi/reception/tools", secret: SECRET });
    expect(t.function.parameters.required).toEqual(["pregunta"]);
  });

  it("la consulta usa el assistantId de LA llamada; la empresa nunca la decide el modelo", async () => {
    const w = mk(true, "Abrimos de 9 a 14.");
    await w.svc.saveSettings(input(), 1);
    await w.svc.syncVoice();
    const r = await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.knowledge, { pregunta: "¿Cuál es el horario?", tenant: "otra-empresa" }));
    expect(r.results).toEqual([{ toolCallId: "tc1", result: "Abrimos de 9 a 14." }]);
    expect(answers).toEqual([{ assistantId: "asst_qa_1", args: { pregunta: "¿Cuál es el horario?", tenant: "otra-empresa" } }]); // tenant llega al adaptador, que lo descarta (zod)
    expect(w.store.convs[0] && (await w.store.messages(w.store.convs[0].id)).some((m: any) => String(m.content).startsWith("consultar_conocimiento:"))).toBe(true); // queda registrada la consulta
  });

  it("registra el uso de la consulta sin contenido ni identificadores", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const w = mk(true, "Abrimos de 9 a 14.");
      await w.svc.saveSettings(input(), 1);
      await w.svc.syncVoice();
      await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.knowledge, { pregunta: "¿Cuál es el horario secreto?" }));
      const lines = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("VoiceKnowledge"));
      expect(lines).toHaveLength(1);
      const rec = JSON.parse(lines[0]);
      expect(rec).toMatchObject({ ctx: "VoiceKnowledge", event: "consulta", outcome: "answered" });
      expect(Object.keys(rec).sort()).toEqual(["ctx", "event", "ms", "outcome"]);
      expect(lines[0]).not.toContain("secreto");
      expect(lines[0]).not.toContain("asst_qa_1");
    } finally { spy.mockRestore(); }
  });

  it("sin la dependencia, con error o con un asistente ajeno: respuesta segura, nunca un dato inventado", async () => {
    const off = world();
    await off.svc.saveSettings(input(), 1);
    await off.svc.syncVoice();
    expect((await off.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.knowledge, { pregunta: "precio" }))).results[0].result).toMatch(/No tengo ese dato/);
    const bad = mk(true, new Error("caída de Knowledge"));
    await bad.svc.saveSettings(input(), 1);
    await bad.svc.syncVoice();
    expect((await bad.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.knowledge, { pregunta: "precio" }))).results[0].result).toMatch(/No tengo ese dato/);
    const other = await bad.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.knowledge, { pregunta: "precio" }, { assistantId: "asst_de_otra_empresa" }));
    expect(other.results[0].result).toMatch(/no está disponible/); // el guardián de Reception AI ya la corta
  });
});

describe("servicio: configuración, conocimiento y voz", () => {
  let w: World;
  beforeEach(() => {
    w = world();
  });

  it("guarda la configuración normalizada y rechaza la no válida", async () => {
    const s = await w.svc.saveSettings(input({ assistantName: "  Lucía  ", transferEnabled: true, transferNumber: "600 11 22 33", humanHours: [{ day: 5, from: "10:00", to: "12:00" }, { day: 1, from: "09:00", to: "14:00" }] }), 1);
    expect(s).toMatchObject({ assistantName: "Lucía", transferNumber: "+34600112233" });
    expect(s.humanHours.map((h) => h.day)).toEqual([1, 5]);
    await expect(w.svc.saveSettings(input({ transferEnabled: true, transferNumber: "abc" }), 1)).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("conocimiento: alta, edición, archivo y máximo de contenidos activos", async () => {
    const id = await w.svc.addKnowledge({ kind: "faq", question: "¿Hay parking?", answer: "Sí." }, 1);
    await w.svc.updateKnowledge(id, { kind: "faq", question: "¿Hay aparcamiento?", answer: "Sí, gratis." });
    expect((await w.store.knowledge(false))[0]).toMatchObject({ question: "¿Hay aparcamiento?", answer: "Sí, gratis." });
    await w.svc.archiveKnowledge(id, true);
    expect(await w.store.knowledge(false)).toHaveLength(0);
    await expect(w.svc.addKnowledge({ kind: "faq", question: "", answer: "x" }, 1)).rejects.toMatchObject({ code: "invalid_input" });
    await expect(w.svc.updateKnowledge(999, { kind: "faq", question: "a", answer: "b" })).rejects.toMatchObject({ code: "not_found" });
    for (let i = 0; i < RECEPTION_LIMITS.knowledgeMax; i++) await w.store.addKnowledge({ kind: "faq", question: `P${i}`, answer: "R", sortOrder: i }, 1);
    await expect(w.svc.addKnowledge({ kind: "faq", question: "Una más", answer: "R" }, 1)).rejects.toThrow(/Como mucho/);
  });

  it("con un asistente ya conectado en Llamadas IA se reutiliza: se reconoce y no se crea otro", async () => {
    const w2 = world(undefined, { connectedAssistant: async () => ({ id: "asst_voz_1", name: "Elea", ownInstructions: true }) });
    await w2.svc.saveSettings(input({ enabled: false }), 1);
    const st = await w2.svc.voiceStatus();
    expect(st).toMatchObject({ assistantId: null, external: { name: "Elea", ownInstructions: true }, phase: "connected" });
    expect(st.problemKeys).toContain("disabled");
    await expect(w2.svc.syncVoice()).rejects.toThrow(/no se crea otro/);
    expect(w2.fetches).toHaveLength(0);
  });

  it("el asistente conectado puede preguntar por el equipo sin crear historial, y lo ajeno se rechaza", async () => {
    const w2 = world(undefined, { connectedAssistant: async () => ({ id: "asst_voz_1", name: "Elea", ownInstructions: true }) });
    await w2.svc.saveSettings(input(), 1);
    const humans = await w2.svc.handleToolCalls(toolPayload("comprobar_atencion_humana", {}, { assistantId: "asst_voz_1" }));
    expect(humans.results[0].result).not.toMatch(/no está disponible ahora/);
    const req = await w2.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.availability, {}, { assistantId: "asst_voz_1" }));
    expect(req.results[0].result).toBe("Herramienta no disponible.");
    const other = await w2.svc.handleToolCalls(toolPayload("comprobar_atencion_humana", {}, { assistantId: "asst_ajeno" }));
    expect(other.results[0].result).toMatch(/no está disponible/);
    expect((await w2.svc.conversations({ days: 30, limit: 50, offset: 0 })).total).toBe(0);
  });

  it("el informe final de una llamada del asistente conectado aparece en las conversaciones, una vez y sin admitir ajenos", async () => {
    const w2 = world(undefined, { connectedAssistant: async () => ({ id: "asst_voz_1", name: "Elea", ownInstructions: true }) });
    await w2.svc.saveSettings(input(), 1);
    const report = (assistantId: string) => ({ message: { type: "end-of-call-report", call: { id: "llamada-conectada", assistantId }, durationSeconds: 42, endedReason: "customer-ended-call", summary: "Preguntó por los planes." } });
    expect(await w2.svc.recordCallReport(report("asst_ajeno"))).toBe(false);
    expect(await w2.svc.recordCallReport({ message: { type: "end-of-call-report", call: { id: "prueba", assistantId: "asst_voz_1", type: "webCall" } } })).toBe(false);
    expect(await w2.svc.recordCallReport(report("asst_voz_1"))).toBe(true);
    await w2.svc.recordCallReport(report("asst_voz_1"));
    expect(w2.store.convs).toHaveLength(1);
    expect(w2.store.convs[0]).toMatchObject({ channel: "voice", durationSeconds: 42 });
    expect(await w2.svc.callContact("llamada-conectada")).toEqual({ leadId: null, name: null, phone: null, email: null });
    expect(await w2.svc.callContact("desconocida")).toBeNull();
    // Pidió que le llamaran y el asistente no llegó a registrarlo: el análisis de la llamada basta
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, analysis: { structuredData: { callbackRequested: true } } } });
    expect(w2.store.convs[0].outcome).toBe("callback");
    // Con solicitud creada y la llamada pasada al equipo, no queda pendiente de llamar
    w2.store.convs[0].outcome = "lead_created";
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, endedReason: "assistant-forwarded-call", analysis: { structuredData: { callbackRequested: true } } } });
    expect(w2.store.convs[0].outcome).toBe("lead_created");
    // Teclas de traspaso marcadas: consta como transferencia iniciada
    w2.store.convs[0].outcome = "open";
    const artifact = { messages: [{ toolCalls: [{ function: { name: "dtmf", arguments: { keys: "*101#" } } }] }] };
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, artifact } });
    expect(w2.store.convs[0].outcome).toBe("derived");
    // Lo que ya estaba pendiente de revisión no deja de estarlo por marcar
    w2.store.convs[0].outcome = "review";
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, artifact } });
    expect(w2.store.convs[0].outcome).toBe("review");
    // Pidió una persona y se marcó: nadie confirma que contestaran, así que queda por revisar (no «devolver la llamada»)
    const asked = { structuredData: { callbackRequested: true } };
    w2.store.convs[0].outcome = "open";
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, artifact, analysis: asked } });
    expect(w2.store.convs[0].outcome).toBe("review");
    // Lo que ya estaba pendiente de devolver no se rebaja, y una llamada que falló tampoco
    w2.store.convs[0].outcome = "callback";
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, artifact, analysis: asked } });
    expect(w2.store.convs[0].outcome).toBe("callback");
    w2.store.convs[0].outcome = "open";
    await w2.svc.recordCallReport({ message: { ...report("asst_voz_1").message, endedReason: "silence-timed-out", artifact, analysis: asked } });
    expect(w2.store.convs[0].outcome).toBe("callback");
    await w2.svc.saveSettings(input({ enabled: false }), 1);
    expect(await w2.svc.recordCallReport({ message: { type: "end-of-call-report", call: { id: "otra", assistantId: "asst_voz_1" } } })).toBe(false);
  });

  it("el chat web recibe las tarifas en vivo que pide la pregunta, y no si la empresa no comparte su catálogo", async () => {
    const asked: string[] = [];
    const prompts: string[] = [];
    const w2 = world(undefined, { tariffs: async (q: string) => { asked.push(q); return "Básico: 11 € al mes, más IVA."; }, llm: async (m) => { prompts.push(m[0].content); return "ok"; } });
    await w2.svc.saveSettings(input({ includeCatalog: true }), 1);
    await w2.svc.tryChat("¿Cuánto cuesta?");
    expect(asked).toEqual(["¿Cuánto cuesta?"]);
    expect(prompts[0]).toContain("Básico: 11 € al mes");
    await w2.svc.saveSettings(input({ includeCatalog: false }), 1);
    await w2.svc.tryChat("¿Cuánto cuesta?");
    expect(prompts[1]).not.toContain("Básico: 11 €");
  });

  describe("solicitudes por voz del asistente conectado", () => {
    const AI = { assistantId: "asst_voz_1" };
    const connected = { connectedAssistant: async () => ({ id: "asst_voz_1", name: "Elea", ownInstructions: true }) };
    const turn = (svc: ReceptionService, args: Record<string, unknown>, over: Record<string, unknown> = {}) =>
      svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.request, args, { ...AI, ...over }));
    /** Con «confirmado» hubo antes un turno en el que el servidor mandó leer los datos. */
    const ask = async (svc: ReceptionService, args: Record<string, unknown>, over: Record<string, unknown> = {}) => {
      if (args.confirmado) await turn(svc, args, over);
      return turn(svc, args, over);
    };
    const DATA = { confirmado: true, tipo: "llamada", nombre: "Ana Prueba", telefono: "+34611000000", motivo: "Quiere una demostración" };

    it("crea la solicitud en el CRM y una sola, aunque el aviso llegue repetido o a la vez", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const both = await Promise.all([ask(w2.svc, DATA), ask(w2.svc, DATA)]);
      await ask(w2.svc, DATA);
      expect(w2.leads).toHaveLength(1);
      expect(both.map((r) => r.results[0].result).filter((t) => t.startsWith("Solicitud registrada"))).toHaveLength(1);
      expect(w2.store.convs).toHaveLength(1);
      expect(w2.store.convs[0]).toMatchObject({ channel: "voice", outcome: "callback", customerName: "Ana Prueba" });
    });

    it("si el CRM falla no se confirma, queda pendiente con sus datos y se puede reintentar", async () => {
      let broken = true;
      const made: LeadInput[] = [];
      const w2 = world(undefined, { ...connected, createLead: async (l: LeadInput) => { if (broken) throw new Error("CRM caído"); made.push(l); return 501; } });
      await w2.svc.saveSettings(input(), 1);
      const fail = await ask(w2.svc, DATA);
      expect(fail.results[0].result).toMatch(/NO ha quedado registrada/);
      expect(w2.store.convs[0]).toMatchObject({ outcome: "review", customerName: "Ana Prueba", customerPhone: "+34611000000", leadId: null });
      broken = false;
      expect((await turn(w2.svc, DATA)).results[0].result).toMatch(/^Solicitud registrada/);
      expect(made).toHaveLength(1);
    });

    it("número oculto o propio: no se guarda como contacto ni se crea la solicitud, pero la oportunidad queda visible", async () => {
      const own = "+34910000099";
      const w2 = world(undefined, { ...connected, ownNumbers: async () => [own] });
      await w2.svc.saveSettings(input(), 1);
      const r = await ask(w2.svc, { tipo: "llamada", nombre: "Ana Prueba", telefono: own }, { customer: { number: own } });
      expect(r.results[0].result).toMatch(/todavía no está registrada/);
      expect(w2.leads).toHaveLength(0);
      expect(w2.store.convs[0]).toMatchObject({ outcome: "review", customerPhone: null, customerName: "Ana Prueba" });
    });

    it("exige tipo, correo en un presupuesto y confirmación de lo leído; una corrección se vuelve a leer", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const say = async (args: Record<string, unknown>) => (await ask(w2.svc, args)).results[0].result;
      const base = { nombre: "Ana Prueba", telefono: "611000000", motivo: "Precio" };
      expect(await say(base)).toMatch(/Falta el tipo/);
      // «confirmado» a la primera no salta la lectura
      const forced = { ...base, tipo: "informacion", confirmado: true };
      expect((await turn(w2.svc, forced)).results[0].result).toMatch(/^Antes de registrar/);
      expect(w2.leads).toHaveLength(0);
      expect(await say({ ...base, tipo: "presupuesto" })).toMatch(/pide el correo/);
      expect(await say({ ...base, tipo: "presupuesto", email: "ana arroba ejemplo" })).toMatch(/no es válido/);
      expect(await say({ ...base, tipo: "presupuesto", email: "ana@ejemplo.es" })).toMatch(/a n a arroba e j e m p l o punto e s/);
      expect(await say({ ...base, tipo: "presupuesto", email: "anna@ejemplo.es" })).toMatch(/a n n a arroba/);
      expect(w2.leads).toHaveLength(0);
      expect(await say({ ...base, tipo: "presupuesto", email: "anna@ejemplo.es" })).toMatch(/^Solicitud registrada/);
      expect(w2.leads.map((l) => l.email)).toEqual(["anna@ejemplo.es"]);
      // Solo se lee lo cambiado: el español sin el 34 y en grupos, y un dominio corriente entero; el extranjero con «más»
      expect(await say({ ...base, telefono: "+34 600 111 222", tipo: "demo", email: "ana@gmail.com" })).toContain("teléfono 6 0 0, 1 1 1, 2 2 2; correo a n a arroba gmail punto com.");
      expect(await say({ ...base, telefono: "+44 7700 900123", tipo: "demo", email: "ana@gmail.com" })).toContain("pide un sí: teléfono más 4 4 7 7 0 0 9 0 0 1 2 3.");
    });

    it("una corrección vuelve a leer solo el dato corregido, y tras tres lecturas sin acuerdo no insiste", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const say = async (args: Record<string, unknown>) => (await turn(w2.svc, { tipo: "presupuesto", nombre: "Ana Prueba", motivo: "Web y citas", sin_correo: true, ...args })).results[0].result;
      expect(await say({ telefono: "34611000000" })).toMatch(/nombre Ana Prueba; teléfono 6 1 1, 0 0 0, 0 0 0\./);
      const second = await say({ telefono: "611000001", confirmado: true });
      expect(second).toMatch(/pide un sí: teléfono 6 1 1, 0 0 0, 0 0 1\./);
      expect(second).not.toContain("nombre Ana");
      expect(await say({ telefono: "611000002", confirmado: true })).toMatch(/^Antes de registrar/);
      expect(await say({ telefono: "611000003", confirmado: true })).toMatch(/^No vuelvas a leer/);
      expect(w2.leads).toHaveLength(0);
      // El último leído, confirmado, se registra aunque el tope ya se hubiera alcanzado
      expect(await say({ telefono: "611000002", confirmado: true })).toMatch(/^Solicitud registrada/);
    });

    it("no registra un teléfono incompleto", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      for (const telefono of ["61100000", "34 611 00", "123456789"]) {
        expect((await turn(w2.svc, { tipo: "llamada", nombre: "Ana Prueba", telefono, motivo: "x", confirmado: true })).results[0].result).toMatch(/teléfono completo/);
      }
      expect(w2.leads).toHaveLength(0);
    });

    it("el motivo inicial sigue tras cambiar de canal y repetir la confirmación", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      await turn(w2.svc, { tipo: "presupuesto", nombre: "Ana Prueba", telefono: "611000000", motivo: "Web y citas", sin_correo: true });
      const call = { tipo: "llamada", nombre: "Ana Prueba", telefono: "611000001", motivo: "Que le llamen" };
      await turn(w2.svc, call);
      await turn(w2.svc, { ...call, confirmado: true });
      expect(w2.leads[0].message).toContain("Antes pidió Presupuesto: Web y citas");
    });

    it("no registra un +34 a medias, y el número de la red no evita leer nombre y correo", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const ask1 = { tipo: "llamada", nombre: "Ana Prueba", motivo: "x", confirmado: true };
      expect((await turn(w2.svc, { ...ask1, telefono: "+34 61100000" })).results[0].result).toMatch(/teléfono completo/);
      const read = (await turn(w2.svc, { ...ask1, email: "ana@gmail.com" }, { customer: { number: "+34611000111" } })).results[0].result;
      expect(read).toContain("pide un sí: nombre Ana Prueba; correo a n a arroba gmail punto com.");
      expect(w2.leads).toHaveLength(0);
    });

    it("«llámame a este número» solo confirma el nombre, sin correo dudoso y con lo que pedía antes", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const from = { customer: { number: "+34611000111" } };
      await turn(w2.svc, { tipo: "presupuesto", nombre: "Ana Prueba", telefono: "611000000", motivo: "Web y citas para su centro", sin_correo: true }, from);
      const done = await turn(w2.svc, { tipo: "llamada", nombre: "Ana Prueba", motivo: "Que le llamen", email: "ana arroba", confirmado: true }, from);
      // El nombre ya se leyó en esta llamada: no se vuelve a pedir
      expect(done.results[0].result).toMatch(/^Solicitud registrada/);
      expect(w2.leads).toHaveLength(1);
      expect(w2.leads[0].phone).toBe("+34611000111");
      expect(w2.leads[0].message).toContain("Antes pidió Presupuesto: Web y citas para su centro");
      expect(w2.leads[0].email).not.toContain("arroba");
    });

    it("varias intenciones en una llamada: una solicitud por cada una, sin duplicar", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      for (const tipo of ["informacion", "llamada", "llamada", "presupuesto"]) await ask(w2.svc, { tipo, nombre: "Ana Prueba", telefono: "611000000", motivo: tipo, sin_correo: true, confirmado: true });
      expect(w2.leads.map((l) => l.message.split(": ")[0])).toEqual(["[Recepcionista IA · llamada] Información", "[Recepcionista IA · llamada] Devolver la llamada", "[Recepcionista IA · llamada] Presupuesto"]);
    });

    it("sin confirmar: la ficha lo dice tras el informe final y no guarda el correo de un intento anterior", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const base = { nombre: "Ana Prueba", motivo: "Precio" };
      await turn(w2.svc, { ...base, tipo: "presupuesto", telefono: "611000000", email: "mal@ejemplo.es" });
      await turn(w2.svc, { ...base, tipo: "llamada", telefono: "611000001" });
      expect(w2.store.convs[0].customerEmail).toBeNull();
      const end = { message: { type: "end-of-call-report", call: { id: w2.store.convs[0].externalRef, assistantId: "asst_voz_1" }, endedReason: "customer-ended-call", durationSeconds: 60, summary: "Quería precios." } };
      await w2.svc.recordCallReport(end);
      await w2.svc.recordCallReport(end);
      expect(w2.store.convs[0].summary).toBe("DATOS SIN CONFIRMAR, solicitud no registrada. Quería precios.");
      expect(w2.leads).toHaveLength(0);
    });

    it("la solicitud lleva los datos de contacto dados, y registrada no queda marcada", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      await ask(w2.svc, { tipo: "presupuesto", nombre: "Ana Prueba", telefono: "611000000", email: "ana@ejemplo.es", motivo: "Precio", confirmado: true });
      expect(w2.leads[0].message).toContain("Datos de contacto: Ana Prueba, +34611000000, ana@ejemplo.es");
      await w2.svc.recordCallReport({ message: { type: "end-of-call-report", call: { id: w2.store.convs[0].externalRef, assistantId: "asst_voz_1" }, endedReason: "customer-ended-call", durationSeconds: 60, summary: "Quería precios." } });
      expect(w2.store.convs[0].summary).toBe("Quería precios.");
    });

    it("entiende datos dictados, y lo que está a medias no se da por bueno", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const say = async (args: Record<string, unknown>) => (await turn(w2.svc, { tipo: "presupuesto", nombre: "Ana Prueba", motivo: "Precio", ...args })).results[0].result;
      expect(await say({ telefono: "seis uno uno cero cero" })).toMatch(/Solo han llegado 5 cifras/);
      expect(await say({ telefono: "611000111", email: "ana arroba ejemplo" })).toMatch(/detrás de la arroba, con su terminación/);
      expect(await say({ telefono: "611000111", email: "ana punto prueba" })).toMatch(/falta la arroba/);
      const said = { telefono: "seiscientos once cero cero cero ciento once", email: "ana punto prueba arroba ejemplo punto es" };
      expect(await say(said)).toContain("teléfono 6 1 1, 0 0 0, 1 1 1; correo a n a punto p r u e b a arroba e j e m p l o punto e s.");
      expect(await say({ ...said, confirmado: true })).toMatch(/^Solicitud registrada/);
      expect(w2.leads.map((l) => [l.phone, l.email])).toEqual([["+34611000111", "ana.prueba@ejemplo.es"]]);
    });

    it("con permiso usa el número desde el que llama también en un presupuesto, sin leerlo", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input(), 1);
      const from = { customer: { number: "+34611000222" } };
      const args = { tipo: "presupuesto", nombre: "Ana Prueba", motivo: "Precio", sin_correo: true, mismo_numero: true };
      expect((await turn(w2.svc, args, from)).results[0].result).toContain("pide un sí: nombre Ana Prueba.");
      expect((await turn(w2.svc, { ...args, confirmado: true }, from)).results[0].result).toMatch(/^Solicitud registrada/);
      expect(w2.leads[0].phone).toBe("+34611000222");
    });

    it("respeta las opciones de la empresa y la recepcionista apagada", async () => {
      const w2 = world(undefined, connected);
      await w2.svc.saveSettings(input({ leadEnabled: false, callbackEnabled: false }), 1);
      expect((await ask(w2.svc, DATA)).results[0].result).toMatch(/no está disponible/);
      await w2.svc.saveSettings(input({ enabled: false }), 1);
      expect((await ask(w2.svc, DATA)).results[0].result).toMatch(/no está disponible/);
      expect(w2.leads).toHaveLength(0);
    });
  });

  it("si no se puede saber si ya hay un asistente conectado, no se crea ninguno", async () => {
    const w2 = world(undefined, { connectedAssistant: async () => Promise.reject(new Error("bóveda caída")) });
    await w2.svc.saveSettings(input(), 1);
    await expect(w2.svc.syncVoice()).rejects.toMatchObject({ code: "unavailable" });
    expect(w2.fetches).toHaveLength(0);
  });

  it("sin la recepcionista activada se puede preparar su asistente", async () => {
    const w2 = world(undefined, { connectedAssistant: async () => null });
    await w2.svc.saveSettings(input({ enabled: false }), 1);
    expect(await w2.svc.syncVoice()).toEqual({ assistantId: "asst_qa_1", created: true });
    expect(w2.svc.voiceStatus).toBeDefined();
    expect((await w2.svc.voiceStatus()).phase).toBe("connected");
  });

  it("sin la credencial de Vapi de la empresa no se sincroniza y el estado lo explica", async () => {
    await w.svc.saveSettings(input(), 1);
    w.creds = { apiKey: null, webhookSecret: "corto" };
    const st = await w.svc.voiceStatus();
    expect(st).toMatchObject({ hasApiKey: false, hasWebhookSecret: false, ready: false, assistantId: null, inSync: null, phase: "pending_setup" });
    expect(st.problems.join(" ")).toMatch(/clave de acceso/);
    await expect(w.svc.syncVoice()).rejects.toMatchObject({ code: "not_configured" });
    expect(w.fetches).toHaveLength(0);
  });

  it("sincroniza con la cuenta de Vapi de la empresa: crea, actualiza, recrea si se borró y detecta cambios", async () => {
    await w.svc.saveSettings(input(), 1);
    expect(await w.svc.syncVoice()).toEqual({ assistantId: "asst_qa_1", created: true });
    expect(w.fetches[0]).toMatchObject({ url: "https://api.vapi.ai/assistant", method: "POST", auth: "Bearer clave-de-pruebas-vapi" });
    expect(w.fetches[0].body.model.tools[0].server.url).toBe("https://qa.example/api/vapi/reception/tools");
    expect((await w.svc.voiceStatus())).toMatchObject({ inSync: true, phase: "real_test_pending" }); // activada y sincronizada, sin llamada real: no se presume prueba

    await w.svc.addKnowledge({ kind: "info", question: "Nuevo", answer: "Dato" }, 1);
    expect((await w.svc.voiceStatus())).toMatchObject({ inSync: false, phase: "configured" }); // cambios sin sincronizar: aún no coincide con Vapi
    // Antes de modificar se lee lo que hay en Vapi, para no devolver la voz a los valores de serie
    w.responses.push({ status: 200, body: { id: "asst_qa_1", voice: { provider: "azure", voiceId: "es-ES-TrianaNeural", speed: 1.21 } } }, { status: 200, body: { id: "asst_qa_1" } });
    expect(await w.svc.syncVoice()).toEqual({ assistantId: "asst_qa_1", created: false });
    expect(w.fetches[1]).toMatchObject({ url: "https://api.vapi.ai/assistant/asst_qa_1", method: "GET" });
    expect(w.fetches[2]).toMatchObject({ url: "https://api.vapi.ai/assistant/asst_qa_1", method: "PATCH" });
    expect(JSON.stringify(w.fetches[2].body)).toContain("Nuevo: Dato");
    expect(w.fetches[2].body.voice).toEqual({ provider: "azure", voiceId: "es-ES-TrianaNeural", speed: 1.21 });

    w.responses.push({ status: 404, body: { message: "not found" } }, { status: 404, body: { message: "not found" } }, { status: 201, body: { id: "asst_qa_2" } });
    expect(await w.svc.syncVoice()).toEqual({ assistantId: "asst_qa_2", created: true });
    expect(w.fetches.slice(3).map((f) => f.method)).toEqual(["GET", "PATCH", "POST"]);

    w.responses.push({ status: 401, body: {} });
    await expect(w.svc.syncVoice()).rejects.toThrow(/rechazado la clave/);
    w.responses.push({ status: 400, body: { message: ["x"] } });
    await expect(w.svc.syncVoice()).rejects.toMatchObject({ code: "unavailable" });
  });

  it("herramientas de voz: solo del asistente de la empresa y con la recepcionista activa", async () => {
    expect(await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.availability, { servicio: "buceo", fecha: "2026-11-14" }))).toEqual(unavailableToolResults(toolPayload("x", {})));
    await w.svc.saveSettings(input(), 1);
    await w.svc.syncVoice();
    const other = await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.availability, { servicio: "buceo", fecha: "2026-11-14" }, { assistantId: "asst_de_otra_empresa" }));
    expect(other.results[0].result).toMatch(/no está disponible/);
    expect(w.store.convs).toHaveLength(0);
  });

  it("herramientas de voz: disponibilidad, ¿hay alguien del equipo? y solicitud (una por llamada)", async () => {
    await w.svc.saveSettings(input({ transferEnabled: true, transferNumber: "+34600112233", humanHours: [{ day: 2, from: "09:00", to: "14:00" }] }), 1);
    await w.svc.syncVoice();
    const av = await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.availability, JSON.stringify({ servicio: "Bautismo de buceo", fecha: "2026-11-14", personas: 2 })));
    expect(av.results).toEqual([{ toolCallId: "tc1", result: expect.stringContaining("Mañana (6 libres)") }]);
    expect((await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.availability, { servicio: "Bautismo", fecha: "sábado" }))).results[0].result).toMatch(/AAAA-MM-DD/);
    expect((await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.availability, { servicio: "paracaídas", fecha: "2026-11-14" }))).results[0].result).toMatch(/Servicios publicados: Bautismo de buceo, Ruta en kayak/);
    expect((await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.humans, {}))).results[0].result).toMatch(/^Sí/);

    const miss = await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.request, { tipo: "reserva", nombre: "Ana" }));
    expect(miss.results[0].result).toMatch(/Faltan datos/);
    await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.request, { tipo: "llamada", nombre: "Ana Prueba", telefono: "611 00 00 00" }));
    const req = await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.request, { tipo: "llamada", nombre: "Ana Prueba", telefono: "611 00 00 00", motivo: "Grupo de 8 el sábado", personas: 8, confirmado: true }));
    expect(req.results[0].result).toContain("Solicitud registrada");
    expect(w.leads).toHaveLength(1);
    expect(w.leads[0]).toMatchObject({ name: "Ana Prueba", phone: "+34611000000", source: "recepcion_ia_voz", numberOfPersons: 8 });
    expect(w.leads[0].email).toMatch(/@sin-email\.invalid$/);
    expect(w.leads[0].message).toContain("Devolver la llamada: Grupo de 8 el sábado");
    const again = { tipo: "llamada", nombre: "Ana Prueba", telefono: "611000000", motivo: "otra", confirmado: true };
    expect((await w.svc.handleToolCalls(toolPayload(VAPI_TOOL_NAMES.request, again))).results[0].result).toMatch(/ya está registrada/);
    expect(w.leads).toHaveLength(1);
    const conv = w.store.convs[0];
    expect(conv).toMatchObject({ channel: "voice", externalRef: "call-qa-1", outcome: "callback", leadId: 101, customerName: "Ana Prueba" });
    expect(w.store.msgs.filter((m) => m.role === "tool").length).toBeGreaterThan(3);
  });

  it("informe final de la llamada: duración, resumen y resultado; el resultado fijado por el equipo se respeta", async () => {
    await w.svc.saveSettings(input(), 1);
    await w.svc.syncVoice();
    const report = (over: Record<string, unknown> = {}) => ({ message: { type: "end-of-call-report", endedReason: "assistant-forwarded-call", durationSeconds: 75, analysis: { summary: "Preguntó por precios" }, call: { id: "call-qa-9", assistantId: "asst_qa_1", customer: { number: "+34622000000" } }, ...over } });
    expect(await w.svc.recordCallReport({ message: { type: "status-update" } })).toBe(false);
    expect(await w.svc.recordCallReport(report({ call: { id: "x", assistantId: "asst_de_otra_empresa" } }))).toBe(false);
    expect(await w.svc.recordCallReport(report())).toBe(true);
    expect(w.store.convs[0]).toMatchObject({ outcome: "derived", durationSeconds: 75, summary: "Preguntó por precios", customerPhone: "+34622000000" });
    await w.svc.setOutcome(w.store.convs[0].id, "resolved");
    await w.svc.recordCallReport(report({ endedReason: "pipeline-error" }));
    expect(w.store.convs[0]).toMatchObject({ outcome: "resolved", outcomeSource: "manual" });
    await expect(w.svc.setOutcome(999, "resolved")).rejects.toMatchObject({ code: "not_found" });
    await expect(w.svc.setOutcome(w.store.convs[0].id, "open")).rejects.toMatchObject({ code: "invalid_input" });
  });
});

describe("servicio: chat de la web", () => {
  let w: World;
  const T = "a".repeat(32);
  beforeEach(async () => {
    w = world();
    await w.svc.saveSettings(input({ chatEnabled: true, chatDailyLimit: 3 }), 1);
  });

  it("el enlace solo vale con el chat activo y en su versión vigente", async () => {
    const key = "clave-chat-000000000000000000001";
    expect(await w.svc.chatGate(key)).not.toBeNull();
    const { chatUrl } = await w.svc.regenerateChatKey();
    expect(chatUrl).toContain("000000000000000000002");
    expect(await w.svc.chatGate(key)).toBeNull();
    await w.svc.saveSettings(input({ chatEnabled: false }), 1);
    expect(await w.svc.chatGate("clave-chat-000000000000000000002")).toBeNull();
  });

  it("responde con la IA, el conocimiento y el historial; guarda la conversación como resuelta", async () => {
    await w.svc.addKnowledge({ kind: "faq", question: "¿Horario?", answer: "De 9 a 14." }, 1);
    const s = await w.store.settings();
    expect(await w.svc.chatSend(s, T, "¿Qué horario tenéis?")).toEqual({ origin: "ai" });
    await w.svc.chatSend(s, T, "¿Y el sábado?");
    const last = w.llmCalls[1];
    expect(last[0].role).toBe("system");
    expect(last[0].content).toContain("¿Horario?: De 9 a 14.");
    expect(last.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"]);
    const view = await w.svc.chatView(s, T);
    expect(view.messages.map((m) => m.content)).toEqual(["¿Qué horario tenéis?", "Abrimos de 9 a 14.", "¿Y el sábado?", "Abrimos de 9 a 14."]);
    expect(w.store.convs[0]).toMatchObject({ channel: "chat", outcome: "review", aiReplies: 2, summary: "¿Qué horario tenéis?" });
    expect(w.store.convs[0].externalRef).not.toContain(T); // solo la huella del identificador
    await expect(w.svc.chatSend(s, T, "   ")).rejects.toMatchObject({ code: "invalid_input" });
  });

  it("un descuento que no consta no se enseña: respuesta segura, el turno cuenta y queda por revisar", async () => {
    const s = await w.store.settings();
    w.llm.reply = "Claro, te hago un 15 % de descuento.";
    expect(await w.svc.chatSend(s, T, "¿Me haces precio?")).toEqual({ origin: "fallback" });
    const view = await w.svc.chatView(s, T);
    expect(view.messages.at(-1)!.content).toContain("lo decide una persona del equipo");
    expect(JSON.stringify(view.messages)).not.toContain("15 %");
    expect(w.store.convs[0].outcome).toBe("review");
    expect(await w.svc.tryChat("¿Me haces precio?")).toMatchObject({ ai: false });
    // Sin solicitudes ni llamadas activadas no hay formulario que mencionar
    await w.svc.chatSend({ ...s, leadEnabled: false, callbackEnabled: false }, "d".repeat(32), "¿Me haces precio?");
    const other = await w.svc.chatView(s, "d".repeat(32));
    expect(other.messages.at(-1)!.content).toContain("lo decide una persona del equipo");
    expect(other.messages.at(-1)!.content).not.toContain("formulario");
  });

  it("una oferta que figura en el conocimiento sí se responde; las indicaciones del negocio no la respaldan", async () => {
    await w.svc.addKnowledge({ kind: "faq", question: "¿Descuentos para grupos?", answer: "10 % de descuento para grupos." }, 1);
    const s = await w.store.settings();
    w.llm.reply = "Hacemos un 10 % de descuento para grupos.";
    expect(await w.svc.chatSend(s, T, "¿Grupos?")).toEqual({ origin: "ai" });
    w.llm.reply = "Hay un 30 % de descuento para estudiantes.";
    expect(await w.svc.chatSend({ ...s, extraRules: "30 % de descuento para estudiantes." }, T, "¿Estudiantes?")).toEqual({ origin: "fallback" });
  });

  it("sin IA o al llegar al máximo diario, respuesta fija sin llamar a la IA", async () => {
    const s = await w.store.settings();
    w.llm.fail = true;
    expect(await w.svc.chatSend(s, T, "Hola")).toEqual({ origin: "fallback" });
    expect(w.store.convs[0].outcome).toBe("open");
    w.llm.fail = false;
    for (let i = 0; i < 3; i++) expect((await w.svc.chatSend(s, "b".repeat(32), `Pregunta ${i}`)).origin).toBe("ai");
    const calls = w.llmCalls.length;
    expect(await w.svc.chatSend(s, "c".repeat(32), "Otra")).toEqual({ origin: "fallback" });
    expect(w.llmCalls.length).toBe(calls);
    expect((await w.svc.chatView(s, "c".repeat(32))).messages[1].content).toMatch(/déjanos tus datos|Si nos dejas tus datos/i);
  });

  it("máximo diario atómico: con mensajes simultáneos la IA responde como mucho el máximo, por día de la empresa", async () => {
    const s = { ...(await w.store.settings()), chatDailyLimit: 2 };
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const llm = (w.svc as unknown as { d: { llm: (m: LlmMessage[]) => Promise<string> } }).d;
    const real = llm.llm;
    llm.llm = async (m) => {
      await gate; // todas las peticiones llegan antes de que responda ninguna
      return real(m);
    };
    const sends = Array.from({ length: 5 }, (_, i) => w.svc.chatSend(s, String.fromCharCode(100 + i).repeat(32), `Pregunta ${i}`));
    await new Promise((r) => setTimeout(r, 10));
    release();
    const origins = (await Promise.all(sends)).map((r) => r.origin);
    expect(origins.filter((o) => o === "ai")).toHaveLength(2);
    expect(w.llmCalls).toHaveLength(2);
    // Clave del cupo: la fecha del día en la zona de la empresa (Europe/Madrid)
    expect(w.store.quotas.get("2026-11-10:chat_reply")).toBe(2);
  });

  it("si la IA falla, el turno reservado vuelve al cupo", async () => {
    const s = { ...(await w.store.settings()), chatDailyLimit: 1 };
    w.llm.fail = true;
    expect((await w.svc.chatSend(s, T, "Hola")).origin).toBe("fallback");
    expect(w.store.quotas.get("2026-11-10:chat_reply")).toBe(0);
    w.llm.fail = false;
    expect((await w.svc.chatSend(s, T, "Otra vez")).origin).toBe("ai");
  });

  it("tope diario de solicitudes del chat por empresa: al superarlo, mensaje amable y sin crear nada en el CRM", async () => {
    const s = await w.store.settings();
    const base = { kind: "info" as const, name: "Ana Prueba", phone: "", email: "ana@cliente.example", note: "", consent: true };
    w.store.quotas.set("2026-11-10:chat_lead", RECEPTION_LIMITS.chatLeadsPerDay - 2);
    const tries = await Promise.allSettled(["e", "f", "g"].map((c) => w.svc.chatLead(s, c.repeat(32), base)));
    expect(tries.filter((t) => t.status === "fulfilled")).toHaveLength(2);
    const rejected = tries.find((t) => t.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: "invalid_input", message: LEADS_FULL_MESSAGE });
    expect(w.leads).toHaveLength(2);
    await expect(w.svc.chatLead(s, "h".repeat(32), base)).rejects.toThrow(LEADS_FULL_MESSAGE);
    expect(w.leads).toHaveLength(2);
    expect(w.store.convs.filter((c) => c.leadId)).toHaveLength(2);
  });

  it("si el CRM falla al crear la solicitud, la plaza vuelve al cupo", async () => {
    const s = await w.store.settings();
    const d = (w.svc as unknown as { d: { createLead: (l: LeadInput) => Promise<number> } }).d;
    d.createLead = async () => {
      throw new Error("CRM no disponible");
    };
    await expect(w.svc.chatLead(s, T, { kind: "info", name: "Ana", phone: "", email: "ana@cliente.example", note: "", consent: true })).rejects.toThrow(/CRM/);
    expect(w.store.quotas.get("2026-11-10:chat_lead")).toBe(0);
  });

  it("si falla la lectura de la conversación antes de crear la solicitud, no se consume plaza", async () => {
    const s = await w.store.settings();
    const realMessages = w.store.messages.bind(w.store);
    w.store.messages = async () => {
      throw new Error("BD no disponible");
    };
    await expect(w.svc.chatLead(s, T, { kind: "info", name: "Ana", phone: "", email: "ana@cliente.example", note: "", consent: true })).rejects.toThrow(/BD/);
    expect(w.store.quotas.get("2026-11-10:chat_lead") ?? 0).toBe(0);
    expect(w.leads).toHaveLength(0);
    w.store.messages = realMessages;
    expect((await w.svc.chatLead(s, T, { kind: "info", name: "Ana", phone: "", email: "ana@cliente.example", note: "", consent: true })).already).toBe(false);
    expect(w.store.quotas.get("2026-11-10:chat_lead")).toBe(1);
  });

  it("como mucho 20 mensajes del cliente por conversación", async () => {
    const s = { ...(await w.store.settings()), chatDailyLimit: 1000 };
    for (let i = 0; i < RECEPTION_LIMITS.chatTurnsMax; i++) await w.svc.chatSend(s, T, `M${i}`);
    expect((await w.svc.chatView(s, T)).turnsLeft).toBe(0);
    const before = w.store.msgs.length;
    await w.svc.chatSend(s, T, "Uno más");
    expect(w.store.msgs.length).toBe(before);
  });

  it("«Déjanos tus datos»: consentimiento, contacto y una solicitud por conversación", async () => {
    const s = await w.store.settings();
    await w.svc.chatSend(s, T, "Quiero reservar buceo para 4");
    const base = { kind: "info" as const, name: "Luis Prueba", phone: "", email: "luis@cliente.example", note: "Para el sábado", consent: true };
    await expect(w.svc.chatLead(s, T, { ...base, consent: false })).rejects.toThrow(/aceptes/);
    await expect(w.svc.chatLead(s, T, { ...base, email: "" })).rejects.toThrow(/teléfono o un correo/);
    await expect(w.svc.chatLead(s, T, { ...base, email: "no-es-correo" })).rejects.toThrow(/no es válido/);
    await expect(w.svc.chatLead(s, T, { ...base, kind: "callback" })).rejects.toThrow(/teléfono/);
    expect(await w.svc.chatLead(s, T, base)).toEqual({ leadId: 101, already: false });
    expect(w.leads[0]).toMatchObject({ name: "Luis Prueba", email: "luis@cliente.example", source: "recepcion_ia_chat" });
    expect(w.leads[0].message).toContain("Cliente: Quiero reservar buceo para 4");
    expect(w.leads[0].message).toContain("Datos de contacto: Luis Prueba, luis@cliente.example");
    expect(await w.svc.chatLead(s, T, base)).toEqual({ leadId: 101, already: true });
    expect(w.leads).toHaveLength(1);
    expect(w.store.convs[0]).toMatchObject({ outcome: "lead_created", leadId: 101 });
    expect((await w.svc.chatView(s, T)).leadDone).toBe(true);
    const off = { ...s, leadEnabled: false };
    await expect(w.svc.chatLead(off, "d".repeat(32), base)).rejects.toThrow(/no está disponible/);
  });

  it("registro y estadísticas", async () => {
    const s = await w.store.settings();
    await w.svc.chatSend(s, T, "Hola");
    await w.svc.chatLead(s, T, { kind: "callback", name: "Eva", phone: "622000000", email: "", note: "", consent: true });
    const st = await w.svc.stats(30);
    expect(st).toMatchObject({ total: 1, chat: 1, voice: 0, aiRepliesLast24h: 1 });
    expect(st.outcomes.callback).toBe(1);
    const list = await w.svc.conversations({ days: 30, limit: 10, offset: 0, search: "eva" });
    expect(list.total).toBe(1);
    const d = await w.svc.conversation(list.rows[0].id);
    expect(d.messages).toHaveLength(2);
  });
});

// ─── Página pública del chat sobre el router de server/netPublic ──────────────

describe("página pública /recepcion/<clave>", () => {
  let server: http.Server;
  let base = "";
  let w: World;
  let licensed = true;
  const KEY = "clave-chat-000000000000000000001";

  beforeAll(async () => {
    w = world();
    await w.svc.saveSettings(input({ chatEnabled: true, transferEnabled: true, transferNumber: "+34600112233", humanHours: [{ day: 2, from: "09:00", to: "14:00" }] }), 1);
    const app = express();
    app.use(createNetPublicRouter({ receptionChat: { service: () => w.svc, licensed: async () => licensed } }));
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
  });
  const post = (path: string, form: Record<string, string>) =>
    fetch(`${base}${path}`, { method: "POST", redirect: "manual", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });

  it("la ruta es pública fuera de /api/trpc, con el lector de 8 KB", () => {
    expect(NET_PUBLIC_PATH.test(`/recepcion/${KEY}`)).toBe(true);
    expect(NET_PUBLIC_PATH.test("/recepciones/x")).toBe(false);
  });

  it("clave no válida, sin licencia: la misma respuesta genérica", async () => {
    expect((await fetch(`${base}/recepcion/otra-clave-que-no-vale-0000000000`)).status).toBe(404);
    licensed = false;
    const r = await fetch(`${base}/recepcion/${KEY}`);
    expect(r.status).toBe(404);
    expect(await r.text()).toContain("no está disponible");
    licensed = true;
  });

  it("conversación completa: saludo, mensaje, respuesta de la IA y datos del cliente al CRM", async () => {
    const g = await fetch(`${base}/recepcion/${KEY}`);
    expect(g.status).toBe(200);
    expect(g.headers.get("x-frame-options")).toBe("DENY");
    const html = await g.text();
    expect(html).toContain("Hola, bienvenido a Buceo QA");
    expect(html).toContain("asistente con inteligencia artificial");
    expect(html).toContain("tel:+34600112233"); // martes 11:00: el equipo atiende
    const conv = /name="c" value="([a-f0-9]{32})"/.exec(html)![1];

    const p = await post(`/recepcion/${KEY}`, { a: "msg", c: conv, m: "¿Abrís el sábado?" });
    expect(p.status).toBe(303);
    expect(p.headers.get("location")).toBe(`/recepcion/${KEY}?c=${conv}`);
    const after = await (await fetch(`${base}${p.headers.get("location")}`)).text();
    expect(after).toContain("¿Abrís el sábado?");
    expect(after).toContain("Abrimos de 9 a 14.");

    const bad = await post(`/recepcion/${KEY}`, { a: "lead", c: conv, kind: "info", name: "Rosa", email: "rosa@cliente.example" });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("aceptes");
    const ok = await post(`/recepcion/${KEY}`, { a: "lead", c: conv, kind: "info", name: "Rosa", email: "rosa@cliente.example", consent: "1" });
    expect(ok.status).toBe(303);
    expect(await (await fetch(`${base}${ok.headers.get("location")}`)).text()).toContain("Ya tenemos tu solicitud");
    expect(w.leads.at(-1)).toMatchObject({ name: "Rosa", source: "recepcion_ia_chat" });
  });

  it("identificador de conversación y cuerpo no válidos", async () => {
    expect((await post(`/recepcion/${KEY}`, { a: "msg", c: "../../x", m: "hola" })).status).toBe(400);
    const big = await fetch(`${base}/recepcion/${KEY}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ m: "x" }) });
    expect(big.status).toBe(415);
  });
});

describe("integración en el Core", () => {
  it("licencia, menú y credencial de Vapi", () => {
    expect(TRPC_ROUTER_CAPABILITIES.receptionAi).toBe("reception-ai");
    const item = TASK_NAV.flatMap((s) => s.items).find((i) => i.href === "/admin/atencion-comercial/recepcionista");
    expect(item?.capabilities).toEqual(["reception-ai"]);
    const vapi = PROVIDERS.find((p) => p.id === "vapi");
    expect(vapi?.panel?.requires).toEqual(["voice-ai", "reception-ai"]);
  });
});

describe("perfil de la empresa en la sincronización de voz (constructor único)", () => {
  const sync = async (profile?: () => Promise<{ saved: boolean; profile: ReceptionProfile } | null>) => {
    const w = world(profile);
    await w.svc.saveSettings(input(), 1);
    await w.svc.syncVoice();
    return w;
  };
  it("sin perfil guardado (ausente, null, saved:false o error de lectura) el asistente es EXACTAMENTE el histórico (mismo cuerpo)", async () => {
    const base = (await sync()).fetches[0].body;
    for (const p of [async () => null, async () => ({ saved: false, profile: DEFAULT_PROFILE }), async () => { throw new Error("tabla ausente"); }]) {
      expect((await sync(p as never)).fetches[0].body).toEqual(base);
    }
  });
  it("con perfil guardado: voz real del proveedor, despedida, nombre y bloque de personalización; el prompt base y sus reglas se conservan", async () => {
    const base = (await sync()).fetches[0].body;
    const prof: ReceptionProfile = { ...DEFAULT_PROFILE, voiceId: "es-ES-AlvaroNeural", farewell: "Hasta pronto.", displayCompany: "Buceo Mar", personality: "cercano", formality: "tu", forbiddenInfo: "Precios de otras empresas" };
    const body = (await sync(async () => ({ saved: true, profile: prof }))).fetches[0].body;
    expect(body.voice).toMatchObject({ provider: "azure" });
    expect(body.endCallMessage).toBe("Hasta pronto.");
    expect(body.name).toBe("Recepción Buceo Mar");
    const sys = body.model.messages[0].content as string;
    expect(sys.startsWith(base.model.messages[0].content)).toBe(true);
    expect(sys).toContain("Personalización de la empresa");
    expect(sys).toContain("de tú");
    expect(sys).toContain("Precios de otras empresas");
    expect(sys).not.toMatch(/Elea|Big Elephant/);
    expect(body.model.tools).toEqual(base.model.tools);
    expect(body.server).toEqual(base.server);
  });
  it("una voz inventada no llega al proveedor: se sustituye por la del idioma", async () => {
    const body = (await sync(async () => ({ saved: true, profile: { ...DEFAULT_PROFILE, voiceId: "voz-inventada" } }))).fetches[0].body;
    expect(body.voice.voiceId).not.toBe("voz-inventada");
  });
});

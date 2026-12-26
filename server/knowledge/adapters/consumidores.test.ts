/**
 * Consumidores de Knowledge: Reception (prompt), Elea (simulaciones) y aislamiento entre empresas y canales.
 * Sin red, sin modelo, sin Vapi: servicios en memoria con datos sintéticos.
 */
import { describe, expect, it } from "vitest";
import { EXTERNAL_CHANNELS, type KnowledgeChannel, type KnowledgeLevel } from "../../../shared/knowledge";
import { DEFAULT_SETTINGS, buildKnowledgeBlock, buildSystemPrompt, type KnowledgeItem, type ReceptionSettings } from "../../../shared/receptionAi";
import { MemoryReceptionStore } from "../../receptionAi/store";
import { ReceptionService } from "../../receptionAi/service";
import { ALL_KNOWLEDGE_FLAGS_OFF, type KnowledgeFlagSet } from "../flags";
import { KnowledgeService } from "../service";
import { legacyToEntry, type EntryInput, type KnowledgeStore, type SchemaStatus } from "../store";
import { KNOWLEDGE_TIMEOUT_MS, withTimeout } from "./timeout";
import { receptionKnowledgeBlockOrNull } from "./reception";
import { eleaKnowledgeFor, ELEA_TENANT } from "./elea";
import type { KnowledgeEntry } from "../../../shared/knowledge";

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0);
const on = (...n: Array<keyof KnowledgeFlagSet>): KnowledgeFlagSet => ({ ...ALL_KNOWLEDGE_FLAGS_OFF, ...Object.fromEntries(n.map((x) => [x, true])) });

class Mem implements KnowledgeStore {
  rows = new Map<number, EntryInput & { version: number; updatedAt: number }>();
  legacyRows: Array<Record<string, unknown>> = [];
  failList = false;
  private seq = 0;
  async schema(): Promise<SchemaStatus> { return { ready: true, missing: [], legacyReady: true }; }
  private toEntry(id: number): KnowledgeEntry { return { id: `k:${id}`, ...this.rows.get(id)! } as KnowledgeEntry; }
  async list() { if (this.failList) throw new Error("boom"); return Array.from(this.rows.keys()).map((i) => this.toEntry(i)); }
  async legacy() { return this.legacyRows.map(legacyToEntry as any); }
  async get(id: number) { return this.rows.has(id) ? this.toEntry(id) : null; }
  async create(i: EntryInput) { const id = ++this.seq; this.rows.set(id, { ...i, version: 1, updatedAt: NOW - 5 }); return id; }
  async update(id: number, i: EntryInput) { const r = this.rows.get(id); if (!r) return false; this.rows.set(id, { ...i, version: r.version + 1, updatedAt: NOW }); return true; }
  async versions() { return []; }
  async sources() { return []; }
  async setSourceEnabled() {}
}
const mk = () => { const store = new Mem(); return { store, svc: new KnowledgeService(store, () => NOW) }; };
async function add(svc: KnowledgeService, kind: "faq" | "service" | "info", q: string, a: string, level: KnowledgeLevel | null, channels: KnowledgeChannel[] = []) {
  const { id } = await svc.create({ kind, title: q, question: kind === "faq" ? q : null, answer: a, level, channels }, 1);
  if (level) await svc.setStatus(id, "published", 1);
  return id;
}

const settings: ReceptionSettings = { ...DEFAULT_SETTINGS, includeCatalog: false };
const base = { companyName: "Acme Sintética", settings, catalog: [] as never[] };

describe("buildSystemPrompt: parámetro knowledgeBlock", () => {
  const profiles: Array<Parameters<typeof buildSystemPrompt>[0]> = [
    { channel: "voice", ...base, items: [] },
    { channel: "chat", ...base, items: [{ id: 1, kind: "faq", question: "¿Parking?", answer: "Sí.", sortOrder: 0, archived: false }], humansNow: true },
    { channel: "voice", companyName: "  Buceo   QA ", settings: { ...settings, tone: "cercano" as never, language: "de" as never, extraRules: "Sé breve", transferEnabled: true, transferNumber: "600112233", leadEnabled: true, callbackEnabled: true }, catalog: [], items: [{ id: 2, kind: "service", question: "Bautismo", answer: "60 €\nincluye equipo", sortOrder: 0, archived: false }, { id: 3, kind: "info", question: "Info", answer: "x", sortOrder: 1, archived: true }] },
    { channel: "chat", companyName: "", settings: { ...settings, includeCatalog: true }, items: [], catalog: [{ id: 1, title: "Curso", priceFrom: 90, currency: "EUR", duration: "2 h", minPersons: 2, maxPersons: 8, summary: "Resumen" } as never] },
  ];
  it("sin parámetro (o undefined) la salida es byte a byte la de siempre", () => {
    for (const p of profiles) {
      const legacy = buildSystemPrompt(p);
      expect(buildSystemPrompt({ ...p, knowledgeBlock: undefined })).toBe(legacy);
      expect(legacy.endsWith(`# Conocimiento\n${buildKnowledgeBlock(p)}`)).toBe(true);
      expect(buildSystemPrompt({ ...p, knowledgeBlock: buildKnowledgeBlock(p) })).toBe(legacy);
    }
  });
  it("con parámetro usa exactamente ese bloque (incluso vacío) y no toca las reglas", () => {
    const p = profiles[0];
    const custom = buildSystemPrompt({ ...p, knowledgeBlock: "BLOQUE-X" });
    expect(custom.endsWith("# Conocimiento\nBLOQUE-X")).toBe(true);
    expect(custom.split("# Conocimiento")[0]).toBe(buildSystemPrompt(p).split("# Conocimiento")[0]);
    expect(buildSystemPrompt({ ...p, knowledgeBlock: "" }).endsWith("# Conocimiento\n")).toBe(true);
  });
});

describe("Reception: promptFor con bandera por empresa", () => {
  const items: KnowledgeItem[] = [
    { id: 10, kind: "faq", question: "¿Parking?", answer: "Sí, gratis.", sortOrder: 2, archived: false },
    { id: 2, kind: "service", question: "Bautismo", answer: "60 €", sortOrder: 0, archived: false },
    { id: 7, kind: "faq", question: "¿Perros?", answer: "No.", sortOrder: 1, archived: false },
  ];
  async function setup(flags: KnowledgeFlagSet, extra?: (k: ReturnType<typeof mk>) => Promise<void>) {
    const store = new MemoryReceptionStore();
    store.clock = () => NOW;
    for (const i of items) await store.addKnowledge({ kind: i.kind, question: i.question, answer: i.answer, sortOrder: i.sortOrder }, 1);
    const k = mk();
    k.store.legacyRows = (await store.knowledge(false)).map((i) => ({ id: i.id, kind: i.kind, question: i.question, answer: i.answer, updated_at: NOW }));
    if (extra) await extra(k);
    let calls = 0;
    const svc = new ReceptionService({
      store, companyName: () => "Acme Sintética", catalog: async () => [], slots: async () => ({ slots: [], bookedBySlot: new Map() }), createLead: async () => 1, llm: async () => "",
      vapi: { credentials: async () => ({ apiKey: null, webhookSecret: null }), fetch: async () => new Response("{}") },
      urls: { tools: () => "t", webhook: () => "w", chat: (k2) => k2 }, chatKeys: { sign: () => "k", verify: () => true }, now: () => new Date(NOW),
      knowledgeBlock: async (p, channel) => { calls++; return receptionKnowledgeBlockOrNull(p, { flags, service: () => k.svc, channel: channel === "voice" ? "voice" : "web_chat", now: () => NOW }); },
    });
    const bare = new ReceptionService({ ...(svc as any).d, knowledgeBlock: undefined });
    return { svc, bare, calls: () => calls, k };
  }

  it("bandera apagada: el prompt es idéntico al de siempre y el servicio común ni se consulta", async () => {
    const w = await setup(ALL_KNOWLEDGE_FLAGS_OFF, async (k) => { await add(k.svc, "faq", "Margen", "SECRETO", "internal"); });
    for (const ch of ["voice", "chat"] as const) expect(await w.svc.previewPrompt(ch)).toBe(await w.bare.previewPrompt(ch));
  });
  it("encendida y SOLO con histórico (O1): salida idéntica a la actual, incluido el orden sort_order", async () => {
    const w = await setup(on("reception"));
    for (const ch of ["voice", "chat"] as const) expect(await w.svc.previewPrompt(ch)).toBe(await w.bare.previewPrompt(ch));
    expect(w.calls()).toBeGreaterThan(0);
  });
  it("encendida con contenido nuevo: se incorpora; interno/restringido/sin clasificar/otro canal nunca", async () => {
    const w = await setup(on("reception"), async ({ svc }) => {
      await add(svc, "faq", "¿Horario de verano?", "NUEVO-COM-VOZ", "commercial", ["voice"]);
      await add(svc, "faq", "¿Wifi?", "NUEVO-PUB", "public");
      await add(svc, "faq", "Margen", "NUEVO-INTERNO", "internal");
      await add(svc, "faq", "Contrato", "NUEVO-RESTRINGIDO", "restricted");
      await add(svc, "faq", "Borrador", "NUEVO-SINCLASIFICAR", null);
      await add(svc, "faq", "Solo whatsapp", "NUEVO-SOLO-WA", "commercial", ["whatsapp"]);
    });
    const voice = await w.svc.previewPrompt("voice");
    expect(voice).toContain("NUEVO-COM-VOZ"); expect(voice).toContain("NUEVO-PUB");
    for (const x of ["NUEVO-INTERNO", "NUEVO-RESTRINGIDO", "NUEVO-SINCLASIFICAR", "NUEVO-SOLO-WA"]) expect(voice).not.toContain(x);
    const chat = await w.svc.previewPrompt("chat"); // web_chat: lo comercial solo de voz no sale
    expect(chat).toContain("NUEVO-PUB"); expect(chat).not.toContain("NUEVO-COM-VOZ");
  });
  it("si Knowledge falla el prompt no cambia", async () => {
    const w = await setup(on("reception"), async ({ store }) => { store.failList = true; });
    expect(await w.svc.previewPrompt("voice")).toBe(await w.bare.previewPrompt("voice"));
  });
});

describe("Elea: simulaciones por tenant", () => {
  const LEGACY = "Big Elephant histórico ELEA_KNOWLEDGE";
  const run = (svc: KnowledgeService, q: string, tenant = "empresa-a", flags = on("elea"), extra: object = {}) => eleaKnowledgeFor(tenant, { flags, legacyKnowledge: LEGACY, service: () => svc, ...extra }, q);

  it("información empresarial, FAQ, servicios, precios autorizados y horarios", async () => {
    const { svc } = mk();
    await add(svc, "info", "Quiénes somos", "EMPRESA-OK-1 centro de buceo familiar", "public");
    await add(svc, "faq", "¿Admitís mascotas?", "FAQ-OK-2 solo con reserva", "public");
    await add(svc, "service", "Bautismo de buceo", "SERV-OK-3 dura dos horas", "public");
    await add(svc, "faq", "¿Cuánto cuesta el bautismo?", "PRECIO-OK-4 desde 60 euros", "commercial", ["voice"]);
    await add(svc, "faq", "¿Cuál es el horario?", "HORARIO-OK-5 de 9 a 14", "public");
    expect(await run(svc, "quiénes somos centro de buceo")).toContain("EMPRESA-OK-1");
    expect(await run(svc, "mascotas")).toContain("FAQ-OK-2");
    expect(await run(svc, "bautismo de buceo")).toContain("SERV-OK-3");
    expect(await run(svc, "cuánto cuesta precio bautismo")).toContain("PRECIO-OK-4");
    expect(await run(svc, "horario")).toContain("HORARIO-OK-5");
  });
  it("restricciones comerciales: precios no autorizados para voz, internos y restringidos nunca salen", async () => {
    const { svc } = mk();
    await add(svc, "faq", "Precio mayorista", "PRECIO-SOLO-WA-9", "commercial", ["whatsapp"]);
    await add(svc, "faq", "Precio mayorista interno", "PRECIO-INTERNO-9", "internal");
    await add(svc, "faq", "Precio mayorista pactado", "PRECIO-RESTRINGIDO-9", "restricted");
    await add(svc, "faq", "Precio mayorista pendiente", "PRECIO-SINCLASIFICAR-9", null);
    const t = await run(svc, "precio mayorista");
    for (const x of ["PRECIO-SOLO-WA", "PRECIO-INTERNO", "PRECIO-RESTRINGIDO", "PRECIO-SINCLASIFICAR"]) expect(t).not.toContain(x);
    expect(t).toBe("");
  });
  it("información insuficiente: sin evidencia no inventa; big-elephant cae a lo histórico, otro tenant a vacío", async () => {
    const { svc } = mk();
    await add(svc, "faq", "¿Horario?", "HORARIO-1", "public");
    expect(await run(svc, "zzz inexistente qqq")).toBe("");
    expect(await run(svc, "zzz inexistente qqq", ELEA_TENANT)).toBe(LEGACY);
  });
  it("información contradictoria: no revienta y nunca mezcla niveles no permitidos", async () => {
    const { store, svc } = mk();
    const a = await add(svc, "faq", "¿Precio del curso?", "CURSO-A-100", "public");
    const b = await add(svc, "faq", "¿Precio del curso?", "CURSO-B-200", "public");
    for (const id of [a, b]) store.rows.set(id, { ...store.rows.get(id)!, conflictKey: "precio-curso", manualOverride: false, hash: `h${id}`, updatedAt: NOW });
    const t = await run(svc, "precio del curso");
    expect(typeof t).toBe("string");
    expect(t).not.toContain("ELEA_KNOWLEDGE");
  });
  it("tiempo de respuesta: si Knowledge tarda más del plazo, degrada (1500 ms por defecto)", async () => {
    expect(KNOWLEDGE_TIMEOUT_MS).toBe(1500);
    const never = { forConsumer: () => new Promise<never>(() => {}) } as any;
    const t0 = Date.now();
    expect(await eleaKnowledgeFor("empresa-a", { flags: on("elea"), legacyKnowledge: LEGACY, service: () => never, timeoutMs: 40 })).toBe("");
    expect(await eleaKnowledgeFor(ELEA_TENANT, { flags: on("elea"), legacyKnowledge: LEGACY, service: () => never, timeoutMs: 40 })).toBe(LEGACY);
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(await withTimeout(Promise.resolve("ok"), 50, "tarde")).toBe("ok");
  });
  it("fallo de recuperación o de la bandera: degradación segura sin lanzar", async () => {
    const { store, svc } = mk();
    await add(svc, "faq", "¿Horario?", "HORARIO-1", "public");
    store.failList = true;
    expect(await run(svc, "horario")).toBe("");
    expect(await run(svc, "horario", ELEA_TENANT)).toBe(LEGACY);
    const boom = { forConsumer: async () => { throw new Error("x"); } } as any;
    expect(await eleaKnowledgeFor("empresa-a", { flags: on("elea"), legacyKnowledge: LEGACY, service: () => boom })).toBe("");
    expect(await eleaKnowledgeFor("empresa-a", { flags: () => { throw new Error("bandera"); }, legacyKnowledge: LEGACY, service: () => mk().svc })).toBe("");
    expect(await eleaKnowledgeFor("../raro", { flags: on("elea"), legacyKnowledge: LEGACY, service: () => svc })).toBe("");
  });
  it("aislamiento: empresa A y B no se mezclan, y la bandera apagada de una no afecta a la otra", async () => {
    const a = mk(), b = mk();
    await add(a.svc, "faq", "Horario", "SOLO-A-77", "public");
    await add(b.svc, "faq", "Horario", "SOLO-B-88", "public");
    const flagsFor = async (t: string) => (t === "empresa-a" ? on("elea") : ALL_KNOWLEDGE_FLAGS_OFF);
    const ra = await eleaKnowledgeFor("empresa-a", { flags: flagsFor, legacyKnowledge: LEGACY, service: () => a.svc }, "horario");
    const rb = await eleaKnowledgeFor("empresa-b", { flags: flagsFor, legacyKnowledge: LEGACY, service: () => b.svc }, "horario");
    expect(ra).toContain("SOLO-A-77"); expect(ra).not.toContain("SOLO-B");
    expect(rb).toBe(""); // B apagada: comportamiento histórico (vacío para un tenant que no es big-elephant)
  });
});

describe("Ningún canal público recibe interno o restringido (todos los consumidores públicos)", () => {
  it("recorrido exhaustivo: 4 niveles x canales externos x consumidores", async () => {
    const { svc } = mk();
    const tokens: Record<string, string> = {};
    for (const level of ["public", "commercial", "internal", "restricted"] as const) {
      tokens[level] = `NIVEL-${level.toUpperCase()}-ZX`;
      await add(svc, "faq", `Pregunta sobre nivel ${level}`, tokens[level], level, EXTERNAL_CHANNELS.slice());
    }
    for (const channel of EXTERNAL_CHANNELS) {
      for (const assistant of ["whatsapp-ai", "reception-ai", "elea", "voice-tool", "web-chat"]) {
        const r = await svc.forConsumer({ channel, assistant }, "pregunta sobre nivel", { limit: 10 });
        expect(r.block).not.toContain(tokens.internal);
        expect(r.block).not.toContain(tokens.restricted);
        expect(r.block).toContain(tokens.public);
      }
    }
  });
});

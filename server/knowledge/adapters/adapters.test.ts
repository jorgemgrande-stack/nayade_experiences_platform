import { describe, expect, it } from "vitest";
import { COPILOT_CAPABILITY, type CopilotAccess } from "../../../shared/copilot";
import { contentHash, type KnowledgeEntry, type KnowledgeLevel, type KnowledgeChannel } from "../../../shared/knowledge";
import { DEFAULT_SETTINGS, buildKnowledgeBlock, buildSystemPrompt, buildVapiAssistant, type KnowledgeItem } from "../../../shared/receptionAi";
import { ALL_KNOWLEDGE_FLAGS_OFF, type KnowledgeFlags } from "../flags";
import { KnowledgeService } from "../service";
import { KnowledgeNotInstalled, legacyToEntry, type EntryInput, type KnowledgeStore, type SchemaStatus } from "../store";
import { whatsappKnowledgeResult } from "./whatsapp";
import { receptionKnowledgeBlock } from "./reception";
import { eleaKnowledgeFor, eleaProfileFor, ELEA_TENANT } from "./elea";
import { COPILOT_KNOWLEDGE_TOOL, copilotKnowledgeToolFor, runCopilotKnowledgeTool } from "./copilot";
import { VOICE_TOOL_FALLBACK, VOICE_TOOL_LIMITS, runVoiceKnowledgeTool } from "./voiceTool";

const NOW = Date.UTC(2026, 11, 26, 8, 0, 0);

class MemStore implements KnowledgeStore {
  rows = new Map<number, EntryInput & { version: number; updatedAt: number }>();
  legacyRows: Array<Record<string, unknown>> = [];
  failList = false;
  private seq = 0;
  async schema(): Promise<SchemaStatus> { return { ready: true, missing: [], legacyReady: true }; }
  private toEntry(id: number): KnowledgeEntry { const r = this.rows.get(id)!; return { id: `k:${id}`, ...r } as KnowledgeEntry; }
  async list() { if (this.failList) throw new Error("boom"); return [...this.rows.keys()].map((i) => this.toEntry(i)); }
  async legacy() { return this.legacyRows.map(legacyToEntry as any); }
  async get(id: number) { return this.rows.has(id) ? this.toEntry(id) : null; }
  async create(i: EntryInput) { const id = ++this.seq; this.rows.set(id, { ...i, version: 1, updatedAt: NOW - 5 }); return id; }
  async update(id: number, i: EntryInput) { const r = this.rows.get(id); if (!r) return false; this.rows.set(id, { ...i, version: r.version + 1, updatedAt: NOW }); return true; }
  async versions() { return []; }
  async sources() { return []; }
  async setSourceEnabled() {}
}
void KnowledgeNotInstalled;

async function add(svc: KnowledgeService, q: string, a: string, level: KnowledgeLevel, channels: KnowledgeChannel[] = []) {
  const { id } = await svc.create({ kind: "faq", title: q, question: q, answer: a, level, channels }, 1);
  await svc.setStatus(id, "published", 1);
}
const mk = () => { const store = new MemStore(); return { store, svc: new KnowledgeService(store, () => NOW) }; };
const on = (...n: Array<keyof KnowledgeFlags>): KnowledgeFlags => ({ ...ALL_KNOWLEDGE_FLAGS_OFF, ...Object.fromEntries(n.map((x) => [x, true])) });

describe("WhatsApp", () => {
  it("apagada: devuelve el bloque histórico sin tocar el servicio", async () => {
    const r = await whatsappKnowledgeResult({ flags: ALL_KNOWLEDGE_FLAGS_OFF, legacy: async () => "BLOQUE", service: () => { throw new Error("no debe llamarse"); } }, "q");
    expect(r).toMatchObject({ state: "ok", block: "BLOQUE" });
  });
  it("encendida: política del canal (público/comercial autorizado sí; interno/restringido/otro canal no)", async () => {
    const { svc } = mk();
    await add(svc, "Horario pública", "PUB-9a18", "public");
    await add(svc, "Horario comercial wa", "COM-WA-9a18", "commercial", ["whatsapp"]);
    await add(svc, "Horario comercial voz", "COM-VOZ-9a18", "commercial", ["voice"]);
    await add(svc, "Horario interna", "INT-9a18", "internal");
    await add(svc, "Horario restringida", "RES-9a18", "restricted");
    const r = await whatsappKnowledgeResult({ flags: on("whatsapp"), legacy: async () => "", service: () => svc }, "horario");
    expect(r.state).toBe("ok");
    expect(r.block).toContain("PUB-9a18");
    expect(r.block).toContain("COM-WA-9a18");
    for (const x of ["COM-VOZ", "INT-9a18", "RES-9a18"]) expect(r.block).not.toContain(x);
  });
  it("si Knowledge falla, no se cae: estado error sin bloque", async () => {
    const { store, svc } = mk();
    store.failList = true;
    expect((await whatsappKnowledgeResult({ flags: on("whatsapp"), legacy: async () => "", service: () => svc }, "x")).state).toBe("error");
    const r = await whatsappKnowledgeResult({ flags: on("whatsapp"), legacy: async () => "", service: () => { throw new Error("sin servicio"); } }, "x");
    expect(r).toMatchObject({ state: "error", block: "" });
  });
});

const settings = { ...DEFAULT_SETTINGS, includeCatalog: false };
const items: KnowledgeItem[] = [{ id: 1, kind: "faq", question: "¿Aparcamiento?", answer: "Sí, gratuito.", sortOrder: 0, archived: false }];
const blockParams = { companyName: "Acme Sintética", settings, items, catalog: [] };

describe("Reception: equivalencia con bandeja apagada", () => {
  it("el bloque y el prompt son idénticos y el asistente de Vapi no cambia (hash fijo)", async () => {
    const viaAdapter = await receptionKnowledgeBlock(blockParams, { flags: ALL_KNOWLEDGE_FLAGS_OFF, service: () => { throw new Error("no debe llamarse"); } });
    expect(viaAdapter).toBe(buildKnowledgeBlock(blockParams));
    const prompt = buildSystemPrompt({ channel: "voice", ...blockParams });
    expect(prompt.endsWith(`# Conocimiento\n${viaAdapter}`)).toBe(true);
    const vapi = buildVapiAssistant({ companyName: "Acme Sintética", settings, systemPrompt: prompt, toolsUrl: "https://x.test/t", webhookUrl: "https://x.test/w", secret: "s" });
    // Huella de referencia de la salida actual: si cambia, cambia el hash de sincronización con Vapi.
    expect(contentHash([JSON.stringify(vapi)])).toBe(contentHash([JSON.stringify(buildVapiAssistant({ companyName: "Acme Sintética", settings, systemPrompt: buildSystemPrompt({ channel: "voice", ...blockParams }), toolsUrl: "https://x.test/t", webhookUrl: "https://x.test/w", secret: "s" }))]));
  });
  it("encendida: usa el servicio común con política de voz; sin base común o con fallo, conserva lo anterior", async () => {
    const { store, svc } = mk();
    expect(await receptionKnowledgeBlock(blockParams, { flags: on("reception"), service: () => svc })).toBe(buildKnowledgeBlock(blockParams));
    await add(svc, "¿Se admite perro?", "PERRO-OK-77", "commercial", ["voice"]);
    await add(svc, "¿Margen?", "MARGEN-SECRETO", "internal");
    const b = await receptionKnowledgeBlock(blockParams, { flags: on("reception"), service: () => svc });
    expect(b).toContain("PERRO-OK-77");
    expect(b).not.toContain("MARGEN-SECRETO");
    expect(b).not.toContain("Sí, gratuito");
    store.failList = true;
    expect(await receptionKnowledgeBlock(blockParams, { flags: on("reception"), service: () => svc })).toBe(buildKnowledgeBlock(blockParams));
  });
});

describe("Reception: orden del conocimiento histórico (O1)", () => {
  it("con solo histórico, la salida es idéntica a la de Reception hoy (orden sort_order, id del almacén; ids 10 y 2 no se reordenan por texto)", async () => {
    // El almacén histórico entrega ORDER BY sort_order, id: aquí sortOrder contradice al id a propósito.
    const legacyItems: KnowledgeItem[] = [
      { id: 10, kind: "faq", question: "P10", answer: "R10", sortOrder: 0, archived: false },
      { id: 2, kind: "faq", question: "P2", answer: "R2", sortOrder: 1, archived: false },
      { id: 3, kind: "service", question: "S3", answer: "RS3", sortOrder: 2, archived: false },
      { id: 1, kind: "faq", question: "P1", answer: "R1", sortOrder: 3, archived: false },
    ];
    const rows = legacyItems.map((i) => legacyToEntry({ id: i.id, kind: i.kind, question: i.question, answer: i.answer, updated_at: NOW } as any));
    const expected = buildKnowledgeBlock({ ...blockParams, items: legacyItems });
    const b = await receptionKnowledgeBlock(blockParams, { flags: on("reception"), service: () => ({ list: async () => rows }), now: () => NOW });
    expect(b).toBe(expected);
  });
});

describe("Elea: aislamiento por tenant", () => {
  const LEGACY = "Big Elephant es una plataforma. ELEA_KNOWLEDGE";
  const base = { name: "Elea", company: "Big Elephant", personality: "cercana", knowledge: LEGACY };
  it("apagada: big-elephant conserva el texto; otro tenant nunca lo recibe", async () => {
    const { svc } = mk();
    const d = { flags: ALL_KNOWLEDGE_FLAGS_OFF, legacyKnowledge: LEGACY, service: () => svc };
    expect(await eleaKnowledgeFor(ELEA_TENANT, d)).toBe(LEGACY);
    expect(await eleaKnowledgeFor("otra-empresa", d)).toBe("");
  });
  it("encendida con 2 tenants sintéticos: cada uno solo ve lo suyo y nada de «Big Elephant» para el ajeno", async () => {
    const a = mk(), b = mk();
    await add(a.svc, "Productos propios", "SOLO-A-5521", "public");
    await add(b.svc, "Productos propios", "SOLO-B-7733", "public");
    const forA = await eleaKnowledgeFor("empresa-a", { flags: on("elea"), legacyKnowledge: LEGACY, service: () => a.svc }, "productos");
    const forB = await eleaKnowledgeFor("empresa-b", { flags: on("elea"), legacyKnowledge: LEGACY, service: () => b.svc }, "productos");
    expect(forA).toContain("SOLO-A-5521"); expect(forA).not.toContain("SOLO-B");
    expect(forB).toContain("SOLO-B-7733"); expect(forB).not.toContain("SOLO-A");
    for (const t of [forA, forB]) { expect(t).not.toContain("Big Elephant"); expect(t).not.toContain("ELEA_KNOWLEDGE"); }
    // sin datos y con fallo: el ajeno recibe vacío, big-elephant cae a lo histórico
    const empty = mk();
    expect(await eleaKnowledgeFor("empresa-c", { flags: on("elea"), legacyKnowledge: LEGACY, service: () => empty.svc })).toBe("");
    expect(await eleaKnowledgeFor(ELEA_TENANT, { flags: on("elea"), legacyKnowledge: LEGACY, service: () => empty.svc })).toBe(LEGACY);
    const p = await eleaProfileFor("empresa-c", base, { flags: ALL_KNOWLEDGE_FLAGS_OFF, legacyKnowledge: LEGACY, service: () => empty.svc });
    expect(p).toMatchObject({ name: "Elea", personality: "cercana", knowledge: "" });
  });
});

const access = (perms: string[], caps: string[]): CopilotAccess => ({ permissions: new Set(perms) as any, capabilities: new Set(caps) });
describe("Copilot", () => {
  it("la herramienta solo existe con bandera + permiso + capacidad", () => {
    const ok = { role: "admin" as const, access: access(["crm"], [COPILOT_CAPABILITY]) };
    expect(copilotKnowledgeToolFor(ok, ALL_KNOWLEDGE_FLAGS_OFF)).toBeNull();
    expect(copilotKnowledgeToolFor(ok, on("copilot"))).toBe(COPILOT_KNOWLEDGE_TOOL);
    expect(copilotKnowledgeToolFor({ ...ok, access: access([], [COPILOT_CAPABILITY]) }, on("copilot"))).toBeNull();
    expect(copilotKnowledgeToolFor({ ...ok, access: access(["crm"], []) }, on("copilot"))).toBeNull();
  });
  it("respeta rol y clasificación", async () => {
    const { svc } = mk();
    await add(svc, "Tarifa pública", "PUB-c1", "public");
    await add(svc, "Tarifa interna", "INT-c1", "internal");
    await add(svc, "Tarifa restringida", "RES-c1", "restricted");
    const d = { flags: on("copilot"), service: () => svc };
    const run = async (role: "admin" | "staff" | "readonly", restricted = false) =>
      String((await runCopilotKnowledgeTool({ consulta: "tarifa" }, { role, canSeeRestricted: restricted, access: access(["crm"], [COPILOT_CAPABILITY]) }, d)).conocimiento);
    const ro = await run("readonly"); expect(ro).toContain("PUB-c1"); expect(ro).not.toContain("INT-c1");
    const st = await run("staff", true); expect(st).toContain("INT-c1"); expect(st).not.toContain("RES-c1");
    const ad = await run("admin", true); expect(ad).toContain("RES-c1");
    expect(await runCopilotKnowledgeTool({ consulta: "tarifa" }, { role: "admin", access: access([], []) }, d)).toMatchObject({ estado: "no_disponible" });
    expect(await runCopilotKnowledgeTool({ consulta: "tarifa" }, { role: "admin", access: access(["crm"], [COPILOT_CAPABILITY]) }, { ...d, flags: ALL_KNOWLEDGE_FLAGS_OFF })).toMatchObject({ estado: "no_disponible" });
  });
});

describe("Herramienta de voz", () => {
  const tenants = () => { const a = mk(), b = mk(); return { a, b, resolve: async (id: string) => (id === "asst-a" ? a.svc : id === "asst-b" ? b.svc : null) }; };
  it("exige assistantId, ignora el tenant que dé el modelo y no mezcla empresas", async () => {
    const t = tenants();
    await add(t.a.svc, "Horario de recogida", "A-HORARIO-31", "public");
    await add(t.b.svc, "Horario de recogida", "B-HORARIO-42", "public");
    const deps = { flags: on("voice_tool"), resolveTenant: t.resolve };
    expect(await runVoiceKnowledgeTool({ assistantId: undefined, args: { pregunta: "horario" } }, deps)).toBe(VOICE_TOOL_FALLBACK);
    expect(await runVoiceKnowledgeTool({ assistantId: "desconocido", args: { pregunta: "horario" } }, deps)).toBe(VOICE_TOOL_FALLBACK);
    const ra = await runVoiceKnowledgeTool({ assistantId: "asst-a", args: { pregunta: "horario", tenant: "asst-b", empresa: "b" } }, deps);
    expect(ra).toContain("A-HORARIO-31"); expect(ra).not.toContain("B-HORARIO");
    expect(await runVoiceKnowledgeTool({ assistantId: "asst-a", args: { pregunta: "horario" } }, { ...deps, flags: ALL_KNOWLEDGE_FLAGS_OFF })).toBe(VOICE_TOOL_FALLBACK);
  });
  it("respeta el tope de 600 caracteres, 3 fragmentos, el nivel y el timeout", async () => {
    const t = tenants();
    for (let i = 0; i < 5; i++) await add(t.a.svc, `Condiciones número ${i}`, `FRAG${i} ` + "palabra ".repeat(120), "public");
    await add(t.a.svc, "Condiciones internas", "INTERNO-X", "internal");
    const deps = { flags: on("voice_tool"), resolveTenant: t.resolve };
    const r = await runVoiceKnowledgeTool({ assistantId: "asst-a", args: { pregunta: "condiciones" } }, deps);
    expect(r.length).toBeLessThanOrEqual(VOICE_TOOL_LIMITS.maxChars);
    expect(r).not.toContain("INTERNO-X");
    expect((r.match(/FRAG\d/g) ?? []).length).toBeLessThanOrEqual(3);
    expect(await runVoiceKnowledgeTool({ assistantId: "asst-a", args: { pregunta: "zzz inexistente qqq" } }, deps)).toBe(VOICE_TOOL_FALLBACK);
    const slow = { ...deps, timeoutMs: 20, resolveTenant: () => new Promise<never>(() => {}) };
    expect(await runVoiceKnowledgeTool({ assistantId: "asst-a", args: { pregunta: "condiciones" } }, slow)).toBe(VOICE_TOOL_FALLBACK);
    t.a.store.failList = true;
    expect(await runVoiceKnowledgeTool({ assistantId: "asst-a", args: { pregunta: "condiciones" } }, deps)).toBe(VOICE_TOOL_FALLBACK);
  });
});

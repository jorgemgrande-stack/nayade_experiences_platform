import { describe, expect, it } from "vitest";
import { retrieveKnowledge, type KnowledgeConsumer, type KnowledgeEntry } from "../../../shared/knowledge";
import { KnowledgeService } from "../service";
import type { KnowledgeStore } from "../store";
import { SemanticEngine, type SemanticDeps } from "./engine";
import { FakeEmbeddingProvider, FakeMeter } from "./fake";
import { semanticPlatformOn, semanticSearch } from "./runtime";

const NOW = Date.UTC(2026, 11, 26);
const WA: KnowledgeConsumer = { channel: "whatsapp" };
const entry = (id: string, title: string, extra: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  id, kind: "info", title, question: null, answer: null, content: title, category: null, lang: null, tags: [], level: "public", channels: [], status: "published",
  origin: "manual", source: "manual", sourceRef: null, url: null, priority: 0, validFrom: null, validUntil: null, updatedAt: 1, hash: title, version: 1,
  conflictKey: null, manualOverride: false, dynamic: false, ...extra,
});
const CONCEPTS = [["perro", "mascota", "animales"], ["aparcar", "parking"]];
const PETS = entry("k:1", "Admitimos mascota en la terraza");
const PARK = entry("k:2", "Parking gratuito");
const QUERY = "¿puedo ir con mi perro?";

function setup(over: Partial<SemanticDeps> = {}) {
  const provider = new FakeEmbeddingProvider(CONCEPTS);
  const meter = new FakeMeter();
  let tenant = "empresa-a";
  let companyReads = 0;
  const engine = new SemanticEngine({
    platformOn: () => true,
    provider: () => ({ provider, meter }),
    currentTenant: () => tenant,
    companyOn: async () => { companyReads++; return true; },
    ...over,
  });
  /** Primera consulta: lanza la indexación; segunda: ya con vectores. */
  const warm = async (entries: KnowledgeEntry[], consumer = WA, q = QUERY) => {
    await engine.similarities(entries, q, consumer, NOW);
    await engine.settled();
    return engine.similarities(entries, q, consumer, NOW);
  };
  return { engine, provider, meter, warm, as: (t: string) => { tenant = t; }, reads: () => companyReads };
}

const service = (entries: KnowledgeEntry[], engine?: SemanticEngine) => {
  const store = { schema: async () => ({ ready: true, missing: [], legacyReady: true }), list: async () => entries, legacy: async () => [] } as unknown as KnowledgeStore;
  return new KnowledgeService(store, () => NOW, undefined, engine);
};

describe("búsqueda por significado: apagada", () => {
  it("el interruptor de plataforma solo se enciende con «on» y de serie no hay proveedor", () => {
    expect([undefined, "", "1", "true", "off"].map((v) => semanticPlatformOn({ ES_KNOWLEDGE_SEMANTIC: v }))).toEqual([false, false, false, false, false]);
    expect(semanticPlatformOn({ ES_KNOWLEDGE_SEMANTIC: " ON " })).toBe(true);
    const before = process.env.ES_KNOWLEDGE_SEMANTIC;
    process.env.ES_KNOWLEDGE_SEMANTIC = "on";
    try { expect(semanticSearch.similarities([PETS], QUERY, WA, NOW)).toBeNull(); }
    finally { if (before === undefined) delete process.env.ES_KNOWLEDGE_SEMANTIC; else process.env.ES_KNOWLEDGE_SEMANTIC = before; }
  });

  it("sin interruptor de plataforma no lee la BD ni llama al proveedor, y el resultado es idéntico", async () => {
    const s = setup({ platformOn: () => false });
    expect(s.engine.similarities([PETS], QUERY, WA, NOW)).toBeNull();
    const a = await service([PETS, PARK]).forConsumer(WA, "parking gratuito");
    const b = await service([PETS, PARK], s.engine).forConsumer(WA, "parking gratuito");
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect([s.reads(), s.provider.sent.length, s.meter.spent.length]).toEqual([0, 0, 0]);
  });

  it("con la empresa sin activar no llama al proveedor", async () => {
    const s = setup({ companyOn: async () => false });
    expect(await s.warm([PETS])).toBeNull();
    expect(s.provider.sent).toHaveLength(0);
  });
});

describe("búsqueda por significado: encendida (proveedor de pruebas)", () => {
  it("encuentra por significado lo que las palabras no encuentran, sin hacer esperar a la indexación", async () => {
    const s = setup();
    expect(retrieveKnowledge([PETS, PARK], QUERY, WA, { now: NOW }).insufficient).toBe(true);
    const svc = service([PETS, PARK], s.engine);
    expect((await svc.forConsumer(WA, QUERY)).retrieval?.insufficient).toBe(true);
    await s.engine.settled();
    const r = await svc.forConsumer(WA, QUERY);
    expect(r.retrieval?.hits.map((h) => h.entry.id)).toEqual(["k:1"]);
    expect(r.block).toContain("mascota");
    expect((await svc.simulate(QUERY, WA)).hits[0].reasons).toContain("significado");
  });

  it("no envía al proveedor nada que el consumidor no pueda recibir, ni entrenamiento, confidencial o restringido", async () => {
    const s = setup();
    const secret = [
      entry("k:10", "SECRETO entrenamiento perro", { usage: "training" }),
      entry("k:11", "SECRETO margen perro", { usage: "confidential" }),
      entry("k:12", "SECRETO restringido perro", { level: "restricted" }),
      entry("k:13", "SECRETO interno perro", { level: "internal" }),
      entry("k:14", "SECRETO borrador perro", { status: "draft" }),
      entry("k:15", "SECRETO caducado perro", { validUntil: NOW - 1 }),
      entry("k:16", "SECRETO otro canal perro", { level: "commercial", channels: ["voice"] }),
    ];
    const admin: KnowledgeConsumer = { channel: "admin", role: "admin", canSeeRestricted: true };
    expect(Array.from((await s.warm([PETS, ...secret]))!.keys())).toEqual(["k:1"]);
    await s.warm([PETS, ...secret.slice(0, 3), secret[4]], admin);
    expect(s.provider.sent.flat().join("\n")).not.toContain("SECRETO");
  });

  it("redacta datos personales de la consulta y de las entradas antes de enviarlos", async () => {
    const s = setup();
    await s.warm([entry("k:1", "mascota: escribe a persona@ejemplo.com")], WA, "mi perro, llámame al 600 123 456");
    const sent = s.provider.sent.flat().join("\n");
    expect(sent).not.toMatch(/persona@ejemplo|600 123 456/);
  });

  it("aísla las empresas: los vectores de una no sirven a otra y se miden a su nombre", async () => {
    const s = setup();
    await s.warm([PETS]);
    s.as("empresa-b");
    const other = entry("k:1", "Parking gratuito");
    expect(await s.engine.similarities([other], "donde aparcar", WA, NOW)).toBeNull();
    await s.engine.settled();
    expect(s.meter.spent.map((m) => m.tenant)).toEqual(["empresa-a", "empresa-a", "empresa-b"]);
  });

  it("reindexa solo lo que ha cambiado", async () => {
    const s = setup();
    await s.warm([PETS, PARK]);
    s.provider.sent.length = 0;
    await s.warm([PETS, entry("k:2", "Parking de pago")]);
    const indexed = s.provider.sent.filter((b) => !b[0].includes("?")).flat();
    expect(indexed).toHaveLength(1);
    expect(indexed[0]).toContain("Parking de pago");
  });

  it.each(["fail", "hang", "exhausted"] as const)("cae a la recuperación por palabras (%s)", async (how) => {
    const s = setup({ limits: { queryTimeoutMs: 30, indexTimeoutMs: 30 } });
    await s.warm([PETS, PARK]);
    if (how === "exhausted") s.meter.exhausted = true; else s.provider[how] = true;
    expect(await s.engine.similarities([PETS, PARK], QUERY, WA, NOW)).toBeNull();
    const a = await service([PETS, PARK]).forConsumer(WA, "parking gratuito");
    const b = await service([PETS, PARK], s.engine).forConsumer(WA, "parking gratuito");
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it("no reintenta una indexación fallida hasta pasado el plazo", async () => {
    let clock = 0;
    const s = setup({ now: () => clock });
    s.provider.fail = true;
    for (let i = 0; i < 3; i++) { await s.engine.similarities([PETS], QUERY, WA, NOW); await s.engine.settled(); }
    expect(s.provider.sent).toHaveLength(1);
    clock = 60_000;
    await s.engine.similarities([PETS], QUERY, WA, NOW);
    await s.engine.settled();
    expect(s.provider.sent).toHaveLength(2);
  });

  it("una base mayor que el tope de vectores no se reindexa en cada consulta", async () => {
    const s = setup({ limits: { maxVectorsPerTenant: 1 } });
    await s.warm([PETS, PARK]);
    s.provider.sent.length = 0;
    await s.warm([PETS, PARK]);
    expect(s.provider.sent.every((b) => b[0].includes("?"))).toBe(true);
  });

  it("la consulta no lee ni redacta el texto de las entradas: se prepara una vez por versión y en segundo plano", async () => {
    const s = setup();
    let reads = 0;
    const counted = (e: KnowledgeEntry) => Object.defineProperty({ ...e }, "content", { enumerable: true, get: () => { reads++; return e.title; } });
    const entries = [counted(PETS), counted(PARK)];
    await s.engine.similarities(entries, QUERY, WA, NOW);
    expect(reads).toBe(0);
    await s.engine.settled();
    expect(reads).toBe(2);
    for (let i = 0; i < 3; i++) expect((await s.engine.similarities(entries, QUERY, WA, NOW))!.has("k:1")).toBe(true);
    await s.engine.settled();
    expect(reads).toBe(2);
  });

  it("una versión nueva con el mismo texto no se paga otra vez", async () => {
    const s = setup();
    await s.warm([PETS]);
    s.provider.sent.length = 0;
    const bumped = [{ ...PETS, version: 2 }];
    expect((await s.warm(bumped))!.has("k:1")).toBe(true);
    expect(s.provider.sent.every((b) => b[0].includes("?"))).toBe(true);
  });

  it("el conocimiento histórico, sin versión ni resumen, se actualiza al cambiar su texto", async () => {
    const s = setup();
    await s.warm([entry("r:1", "Admitimos mascota", { hash: "" })]);
    s.provider.sent.length = 0;
    await s.warm([entry("r:1", "Parking gratuito", { hash: "" })]);
    expect(s.provider.sent.flat().join("\n")).toContain("Parking gratuito");
  });

  it("cede el hilo mientras prepara muchas entradas", async () => {
    const s = setup({ limits: { sliceMs: 0, batch: 1000 } });
    const many = Array.from({ length: 50 }, (_, i) => entry(`k:${i}`, `mascota ${i}`));
    await s.engine.similarities(many, QUERY, WA, NOW);
    let turns = 0;
    let done = false;
    const tick = () => { turns++; if (!done) setImmediate(tick); };
    setImmediate(tick);
    await s.engine.settled();
    done = true;
    expect(turns).toBeGreaterThan(20);
    expect(s.engine.usage().total).toBe(50);
  });

  it("el tope global se reparte: la empresa grande cede, la pequeña conserva y nadie reindexa sin fin", async () => {
    const s = setup({ limits: { maxVectorsTotal: 6, maxVectorsPerTenant: 5 } });
    const many = (n: number, title: string) => Array.from({ length: n }, (_, i) => entry(`k:${i}`, `${title} ${i}`));
    const big = many(5, "mascota grande");
    const small = many(2, "mascota pequeña");
    const other = many(5, "mascota otra");
    await s.warm(small);
    s.as("empresa-b");
    await s.warm(big);
    expect(s.engine.usage()).toEqual({ total: 6, spaces: [2, 4] });
    s.as("empresa-c");
    await s.warm(other);
    expect(s.engine.usage()).toEqual({ total: 6, spaces: [2, 2, 2] });
    // Estable: repetir consultas no vuelve a indexar ni mezcla textos entre empresas
    s.provider.sent.length = 0;
    for (const [tenant, entries] of [["empresa-a", small], ["empresa-b", big], ["empresa-c", other]] as const) {
      s.as(tenant);
      expect((await s.warm([...entries]))!.size).toBe(2);
    }
    expect(s.provider.sent.every((b) => b[0].includes("?"))).toBe(true);
    expect(s.engine.usage()).toEqual({ total: 6, spaces: [2, 2, 2] });
  });

  it("un parecido no autorizado que llegara al mapa tampoco se entrega", () => {
    const hidden = entry("k:9", "margen", { usage: "confidential" });
    const r = retrieveKnowledge([hidden], QUERY, WA, { now: NOW, semantic: new Map([["k:9", 1]]) });
    expect(r.hits).toHaveLength(0);
  });
});

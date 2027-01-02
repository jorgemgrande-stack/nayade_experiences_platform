import { describe, expect, it, vi } from "vitest";
import type { KnowledgeEntry } from "../../../shared/knowledge";
import { retrieveKnowledge } from "../../../shared/knowledge";
import { SemanticEngine } from "./engine";
import { FakeEmbeddingProvider, FakeMeter } from "./fake";
import { tenantMeter, monthlyCap, DEFAULT_MONTHLY_TOKENS, type SemanticUsage, type UsageStore } from "./meter";
import { embeddingProviderFromEnv } from "./provider";

const ENV = { ES_KNOWLEDGE_SEMANTIC_URL: "https://proveedor.invalid/v1/", ES_KNOWLEDGE_SEMANTIC_KEY: "clave-sintetica", ES_KNOWLEDGE_SEMANTIC_MODEL: "modelo-x" };
const signal = new AbortController().signal;
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("proveedor de vectores", () => {
  it("sin las tres variables, o sin https, no existe", () => {
    expect(embeddingProviderFromEnv({})).toBeNull();
    for (const k of Object.keys(ENV)) expect(embeddingProviderFromEnv({ ...ENV, [k]: "" })).toBeNull();
    expect(embeddingProviderFromEnv({ ...ENV, ES_KNOWLEDGE_SEMANTIC_URL: "http://proveedor.invalid" })).toBeNull();
  });
  it("ordena por índice y devuelve los tokens cobrados", async () => {
    const f = answer({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }], usage: { total_tokens: 7 } });
    const p = embeddingProviderFromEnv(ENV, f as never)!;
    expect(await p.embed(["a", "b"], signal)).toEqual({ vectors: [[1, 0], [0, 1]], tokens: 7 });
    expect((f.mock.calls[0] as unknown[])[0]).toBe("https://proveedor.invalid/v1/embeddings");
  });
  it("un error no arrastra la clave ni lo enviado; una respuesta incompleta falla", async () => {
    const bad = embeddingProviderFromEnv(ENV, answer({ error: "texto secreto" }, 429) as never)!;
    await expect(bad.embed(["texto secreto"], signal)).rejects.toThrow("el proveedor de vectores respondió 429");
    const short = embeddingProviderFromEnv(ENV, answer({ data: [] }) as never)!;
    await expect(short.embed(["a"], signal)).rejects.toThrow("respuesta incompleta");
  });
});

const memory = (): UsageStore & { saved: SemanticUsage | null } => ({
  saved: null,
  async read() { return this.saved; },
  async add(month, tokens) { this.saved = { month, tokens: (this.saved?.month === month ? this.saved.tokens : 0) + tokens }; },
});

describe("contador mensual", () => {
  it("corta al llegar al tope, contando lo reservado, y empieza de cero cada mes", async () => {
    const store = memory();
    let date = new Date("2027-01-15T00:00:00Z");
    const meter = tenantMeter(store, () => 100, () => date);
    const a = await meter.reserve("t", 60);
    await expect(meter.reserve("t", 60)).rejects.toThrow(/tope/);
    await a.settle(50);
    expect(store.saved).toEqual({ month: "2027-01", tokens: 50 });
    await expect(meter.reserve("t", 60)).rejects.toThrow(/tope/);
    date = new Date("2027-02-01T00:00:00Z");
    await (await meter.reserve("t", 60)).settle(60);
    expect(store.saved).toEqual({ month: "2027-02", tokens: 60 });
  });
  it("si no se puede leer el consumo, no se gasta", async () => {
    const meter = tenantMeter({ read: async () => { throw new Error("sin base"); }, add: async () => {} });
    await expect(meter.reserve("t", 1)).rejects.toThrow("sin base");
  });
  it("el tope se configura y cero corta todo", () => {
    expect(monthlyCap({})).toBe(DEFAULT_MONTHLY_TOKENS);
    expect(monthlyCap({ ES_KNOWLEDGE_SEMANTIC_MONTHLY_TOKENS: "0" })).toBe(0);
    expect(monthlyCap({ ES_KNOWLEDGE_SEMANTIC_MONTHLY_TOKENS: "mucho" })).toBe(DEFAULT_MONTHLY_TOKENS);
  });
});

const ficha = (id: string, title: string, answerText: string, tags: string[] = []): KnowledgeEntry => ({
  id, kind: "faq", title, question: null, answer: answerText, content: null, category: null, lang: null, tags, level: "public", channels: [],
  status: "published", origin: "manual", source: "manual", sourceRef: null, url: null, priority: 0, validFrom: null, validUntil: null,
  updatedAt: 1, hash: id, version: 1, conflictKey: null, manualOverride: false, dynamic: false,
});
const WA = { channel: "whatsapp" as const };
const fichas = [ficha("k:1", "Masajes y fisioterapia", "Citas y bonos.", ["masajes"]), ficha("k:2", "Hoteles", "Habitaciones.", ["hotel"])];

describe("búsqueda híbrida", () => {
  it("el significado encuentra sin palabras comunes, pero no recomienda un sector ante una consulta genérica", () => {
    const semantic = new Map([["k:1", 0.9]]);
    expect(retrieveKnowledge(fichas, "quiromasaje ayurvédico", WA, { semantic }).hits.map((h) => h.entry.id)).toEqual(["k:1"]);
    const generica = retrieveKnowledge(fichas, "un programa para mi empresa", WA, { semantic });
    expect(generica.hits).toEqual([]);
    expect(generica.needsDetail).toBe(true);
  });
  it("tras varios fallos seguidos deja de llamar al proveedor y de hacer esperar", async () => {
    const provider = new FakeEmbeddingProvider([["masajes"]]);
    let clock = 0;
    const engine = new SemanticEngine({ platformOn: () => true, provider: () => ({ provider, meter: new FakeMeter() }), currentTenant: () => "t", companyOn: async () => true, now: () => clock });
    await engine.similarities(fichas, "masajes", WA, 1);
    await engine.settled();
    expect((await engine.similarities(fichas, "masajes", WA, 1))?.has("k:1")).toBe(true);
    provider.fail = true;
    for (let i = 0; i < 3; i++) expect(await engine.similarities(fichas, "masajes", WA, 1)).toBeNull();
    const llamadas = provider.sent.length;
    expect(engine.similarities(fichas, "masajes", WA, 1)).toBeNull();
    expect(provider.sent.length).toBe(llamadas);
    clock = 61_000;
    provider.fail = false;
    expect((await engine.similarities(fichas, "masajes", WA, 1))?.has("k:1")).toBe(true);
  });
});

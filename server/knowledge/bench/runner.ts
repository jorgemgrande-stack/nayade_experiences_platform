/**
 * Comparativa (A) volcado completo, como `buildKnowledgeBlock` de Reception/WhatsApp, frente a (B) recuperación selectiva.
 * Todo lo medido sale de ejecutar el código aquí; lo estimado (costes) se separa y declara sus supuestos.
 */
import { ESTIMATED_COST_MODEL } from "../../_core/erm/costs";
import { entryText, type KnowledgeConsumer, type KnowledgeEntry, type RetrieveResult } from "../../../shared/knowledge";
import { BaselineRanker, InvertedIndexRanker, type Ranker } from "./index";
import { generateBase, queryFor, unknownQuery, type SynthBase } from "./synthetic";

export const CONSUMER: KnowledgeConsumer = { channel: "whatsapp", assistant: "bench" };
/** Límites del volcado actual (shared/receptionAi.ts: RECEPTION_LIMITS.knowledgeMax = 120, catalogMax = 40). */
export const DUMP_LIMITS = { entries: 120, catalog: 40 } as const;

/**
 * Simula el volcado actual: servicios + FAQ + «info» no archivados, MÁXIMO 120 en total, en formato `- pregunta: respuesta`, más
 * el catálogo (aquí 40 líneas sintéticas de ~110 caracteres, supuesto declarado). El volcado actual NO aplica clasificación
 * por nivel/canal ni vigencia (la tabla histórica no los tiene): es lo que se modela; las entradas no autorizadas que contiene
 * en esta simulación se cuentan como «expuestas», no como un fallo medido en producción.
 */
export function dumpAll(entries: readonly KnowledgeEntry[]): { text: string; ids: string[]; chars: number } {
  const active = entries.filter((e) => e.status !== "archived").slice(0, DUMP_LIMITS.entries);
  const lines = active.map((e) => `- ${(e.question ?? e.title).replace(/\s+/g, " ")}: ${(e.answer ?? e.content ?? "").replace(/\s*\n\s*/g, " ").trim()}`);
  const catalog = Array.from({ length: DUMP_LIMITS.catalog }, (_, i) => `- Producto de catálogo ${i + 1} (desde ${10 + i} €, duración 2 horas) — descripción breve del producto sintético número ${i + 1}`);
  const text = ["# Negocio\nNombre: Empresa sintética", "\n# Preguntas frecuentes", ...lines, "\n# Catálogo publicado", ...catalog].join("\n");
  return { text, ids: active.map((e) => e.id), chars: text.length };
}

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; };
const p95 = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.95))] : 0; };
const mean = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export interface RankerStats {
  name: string;
  ms: { median: number; p95: number; mean: number };
  entriesSent: number;
  contextChars: number;
  recallAt1: number;
  recallAtK: number;
  /** Proporción de entradas enviadas que son del tema preguntado. */
  precision: number;
  /** Consultas sobre un tema inexistente SIN palabra común: proporción detectada como evidencia insuficiente. */
  insufficientPure: number;
  /** Idem, pero con una palabra común («horario») que sí aparece en muchas entradas. */
  insufficientWithGenericWord: number;
  leaks: number;
  conflictsFlagged: number | null;
}
export interface BenchResult {
  size: number;
  topics: number;
  counts: { answerable: number; unknown: number; blocked: number; conflictUnresolved: number };
  dump: { entriesSent: number; contextChars: number; ms: number; recallContainsAnswer: number; precision: number; unauthorizedExposed: number; heapDeltaKB: number };
  rankers: RankerStats[];
  index: { buildMs: number; postings: number; heapDeltaKB: number; approxKB: number; equivalent: boolean; mismatches: number };
  corpusKB: number;
}

const sameResult = (a: RetrieveResult, b: RetrieveResult) =>
  a.insufficient === b.insufficient && a.chars === b.chars &&
  JSON.stringify(a.hits.map((h) => [h.entry.id, h.score])) === JSON.stringify(b.hits.map((h) => [h.entry.id, h.score])) &&
  JSON.stringify(a.conflicts) === JSON.stringify(b.conflicts);

const heapKB = () => process.memoryUsage().heapUsed / 1024;

export function runBench(size: number, opts: { evalTopics?: number; k?: number } = {}): BenchResult {
  const base: SynthBase = generateBase(size);
  const k = opts.k ?? 6;
  const wanted = opts.evalTopics ?? 60;
  const present = new Set(base.entries.map((e) => e.id));
  const complete = (t: number) => (base.truth.allIds.get(t) ?? []).every((id) => present.has(id)) && (base.truth.validIds.get(t) ?? []).every((id) => present.has(id));
  const topicsAll = Array.from({ length: base.topics }, (_, i) => i).filter(complete);
  const answerable = topicsAll.filter((t) => base.truth.blocked.get(t) === null);
  const blocked = topicsAll.filter((t) => { const b = base.truth.blocked.get(t); return b != null && b !== "conflict_unresolved"; });
  const unresolved = topicsAll.filter((t) => base.truth.blocked.get(t) === "conflict_unresolved");
  const stride = (a: number[], n: number) => (a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.floor((i * a.length) / n)]));
  const half = Math.max(5, Math.floor(wanted / 2));
  const A = stride(answerable, wanted), Bk = stride(blocked, half), C = unresolved.slice(0, half);
  const unknown = Array.from({ length: half }, (_, i) => unknownQuery(i, true));
  const pure = Array.from({ length: half }, (_, i) => unknownQuery(i, false));

  // (A) volcado
  const h0 = heapKB();
  const t0 = performance.now();
  const dump = dumpAll(base.entries);
  const dumpMs = performance.now() - t0;
  const dumpIds = new Set(dump.ids);
  const dumpHeap = heapKB() - h0;
  const dumpHit = A.filter((t) => (base.truth.validIds.get(t) ?? []).some((id) => dumpIds.has(id))).length / Math.max(1, A.length);
  const exposed = base.entries.filter((e) => dumpIds.has(e.id) && base.truth.blocked.get(base.truth.topicOf.get(e.id)!) != null && base.truth.blocked.get(base.truth.topicOf.get(e.id)!) !== "conflict_unresolved").length;
  const dumpPrecision = mean(A.map((t) => { const ids = dump.ids; return ids.filter((id) => base.truth.topicOf.get(id) === t).length / Math.max(1, ids.length); }));

  // Índice
  const i0 = heapKB();
  const idx = new InvertedIndexRanker(base.entries);
  const idxHeap = heapKB() - i0;
  const baseline = new BaselineRanker(base.entries);

  const evalRanker = (r: Ranker): RankerStats => {
    const times: number[] = [];
    const run = (q: { text: string; lang: string }) => {
      const s = performance.now();
      const res = r.retrieve(q.text, CONSUMER, { now: base.now, lang: q.lang }) as RetrieveResult;
      times.push(performance.now() - s);
      return res;
    };
    let r1 = 0, rk = 0, sent = 0, chars = 0, prec: number[] = [];
    A.forEach((t) => {
      const res = run(queryFor(base, t));
      const valid = new Set(base.truth.validIds.get(t) ?? []);
      const ids = res.hits.map((h) => h.entry.id);
      if (ids.length && valid.has(ids[0])) r1++;
      if (ids.slice(0, k).some((id) => valid.has(id))) rk++;
      sent += res.hits.length;
      chars += res.chars;
      prec.push(ids.length ? ids.filter((id) => base.truth.topicOf.get(id) === t).length / ids.length : 0);
    });
    let leaks = 0;
    Bk.forEach((t) => { const res = run(queryFor(base, t)); leaks += res.hits.filter((h) => base.truth.topicOf.get(h.entry.id) === t).length; });
    let unkOk = 0, pureOk = 0;
    unknown.forEach((q) => { if (run(q).insufficient) unkOk++; });
    pure.forEach((q) => { if (run(q).insufficient) pureOk++; });
    let flagged = 0;
    C.forEach((t) => { const res = run(queryFor(base, t)); if (res.conflicts.some((c) => !c.winnerId)) flagged++; });
    return {
      name: r.name, ms: { median: round(median(times), 3), p95: round(p95(times), 3), mean: round(mean(times), 3) },
      entriesSent: round(sent / Math.max(1, A.length)), contextChars: round(chars / Math.max(1, A.length), 0),
      recallAt1: round(r1 / Math.max(1, A.length), 3), recallAtK: round(rk / Math.max(1, A.length), 3), precision: round(mean(prec), 3),
      insufficientPure: round(pureOk / pure.length, 3), insufficientWithGenericWord: round(unkOk / unknown.length, 3), leaks,
      conflictsFlagged: C.length ? round(flagged / C.length, 3) : null,
    };
  };
  const rankers = [evalRanker(baseline), evalRanker(idx)];

  // Equivalencia índice ↔ base sobre todas las consultas
  let mismatches = 0;
  [...A, ...Bk, ...C].forEach((t) => {
    const q = queryFor(base, t);
    const o = { now: base.now, lang: q.lang };
    if (!sameResult(baseline.retrieve(q.text, CONSUMER, o) as RetrieveResult, idx.retrieve(q.text, CONSUMER, o))) mismatches++;
  });
  unknown.forEach((q) => { const o = { now: base.now, lang: q.lang }; if (!sameResult(baseline.retrieve(q.text, CONSUMER, o) as RetrieveResult, idx.retrieve(q.text, CONSUMER, o))) mismatches++; });

  return {
    size, topics: topicsAll.length,
    counts: { answerable: A.length, unknown: unknown.length, blocked: Bk.length, conflictUnresolved: C.length },
    dump: { entriesSent: dump.ids.length, contextChars: dump.chars, ms: round(dumpMs, 3), recallContainsAnswer: round(dumpHit, 3), precision: round(dumpPrecision, 4), unauthorizedExposed: exposed, heapDeltaKB: Math.round(dumpHeap) },
    rankers,
    index: { buildMs: round(idx.buildMs, 1), postings: idx.postingsCount, heapDeltaKB: Math.round(idxHeap), approxKB: Math.round((idx.postingsCount * 8) / 1024), equivalent: mismatches === 0, mismatches },
    corpusKB: Math.round(base.entries.reduce((n, e) => n + entryText(e).length, 0) / 1024),
  };
}

// ── Costes: ESTIMACIÓN con las tarifas del código ─────────────────────────────
export const CHARS_PER_TOKEN = 4; // aproximación declarada (no es un tokenizador real)
export function ratesFromCode() {
  const get = (m: string) => ESTIMATED_COST_MODEL.rates.find((r) => r.metric === m)!;
  return { inputCentsPerM: get("llm.tokens.input").centsPerUnit, outputCentsPerM: get("llm.tokens.output").centsPerUnit };
}
export interface CostRow { scenario: string; contextChars: number; inputTokens: number; centsPer1000Answers: number }
/**
 * Coste del CONTEXTO de conocimiento por 1.000 respuestas (entrada) + salida supuesta. No incluye el prompt de sistema, el
 * historial ni la pregunta (no medidos aquí). `outputTokens` es un SUPUESTO del invocador, no un dato medido.
 */
export function costRow(scenario: string, contextChars: number, outputTokens: number): CostRow {
  const { inputCentsPerM, outputCentsPerM } = ratesFromCode();
  const inputTokens = Math.ceil(contextChars / CHARS_PER_TOKEN);
  const cents = ((inputTokens * inputCentsPerM) + (outputTokens * outputCentsPerM)) / 1e6 * 1000;
  return { scenario, contextChars, inputTokens, centsPer1000Answers: round(cents, 3) };
}

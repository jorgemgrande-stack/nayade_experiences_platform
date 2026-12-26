import { describe, expect, it } from "vitest";
import { InvertedIndexRanker, BaselineRanker, entryStems } from "./index";
import { CONSUMER, costRow, ratesFromCode, runBench, type BenchResult } from "./runner";
import { generateBase, queryFor, topicWord } from "./synthetic";
import { retrieveKnowledge, type RetrieveResult } from "../../../shared/knowledge";

const results: BenchResult[] = [];
const OUTPUT_TOKENS = 150; // SUPUESTO declarado, no medido

describe("generador sintético", () => {
  it("es determinista y cubre duplicados, caducadas, niveles, idiomas y conflictos", () => {
    const a = generateBase(2000), b = generateBase(2000);
    expect(b.entries).toEqual(a.entries);
    expect(a.entries).toHaveLength(2000);
    const hashes = new Map<string, number>();
    a.entries.forEach((e) => hashes.set(e.hash, (hashes.get(e.hash) ?? 0) + 1));
    expect(Array.from(hashes.values()).some((n) => n > 1)).toBe(true);
    expect(a.entries.some((e) => e.validUntil != null && e.validUntil < a.now)).toBe(true);
    expect(new Set(a.entries.map((e) => e.level)).size).toBeGreaterThanOrEqual(4);
    expect(new Set(a.entries.map((e) => e.lang))).toEqual(new Set(["es", "de"]));
    expect(a.entries.some((e) => e.conflictKey)).toBe(true);
    expect(new Set(Array.from({ length: 10000 }, (_, i) => topicWord(i))).size).toBe(10000);
  });
});

describe("preíndice invertido", () => {
  it("indexa las mismas raíces que usa la puntuación", () => {
    const e = generateBase(20).entries[0];
    expect(entryStems(e).length).toBeGreaterThan(3);
  });
  it("es equivalente a retrieveKnowledge con varios consumidores y consultas libres", () => {
    const base = generateBase(2000);
    const idx = new InvertedIndexRanker(base.entries);
    const consumers = [CONSUMER, { channel: "voice" as const }, { channel: "admin" as const, role: "admin" as const, canSeeRestricted: true }];
    const queries = ["horario", "precio de qbakex", "Wie ist der Preis", "cancelación garantía", "zzzz inexistente", "¿cuál es el horario de qbadix?", ""];
    for (const c of consumers) for (const q of queries) {
      const o = { now: base.now, lang: "es" };
      const a = retrieveKnowledge(base.entries, q, c, o), b = idx.retrieve(q, c, o);
      expect(b.hits.map((h) => [h.entry.id, h.score])).toEqual(a.hits.map((h) => [h.entry.id, h.score]));
      expect(b.insufficient).toBe(a.insufficient);
      expect(b.chars).toBe(a.chars);
      expect(b.conflicts).toEqual(a.conflicts);
    }
  });
});

describe("benchmark: volcado vs recuperación selectiva", () => {
  const sizes: Array<[number, number]> = [[20, 40], [200, 40], [2000, 30], [10000, 10]];
  it.each(sizes)("tamaño %i", (size, evalTopics) => {
    const r = runBench(size, { evalTopics });
    results.push(r);
    const [base, idx] = r.rankers;
    // Invariantes (no son de rendimiento): equivalencia, seguridad y determinismo
    expect(r.index.equivalent).toBe(true);
    expect(base.leaks).toBe(0);
    expect(base.insufficientPure).toBe(1);
    expect(idx.leaks).toBe(0);
    expect(base.recallAtK).toBe(idx.recallAtK);
    // La selectiva envía mucho menos contexto que el volcado cuando la base supera el límite de 120 de volcado
    expect(base.contextChars).toBeLessThan(r.dump.contextChars);
    expect(r.dump.entriesSent).toBeLessThanOrEqual(120);
  }, 300_000);

  it("resumen medido y estimación de costes (se imprime; no se afirma mejora de precisión)", () => {
    const rows = results.map((r) => ({
      n: r.size, volcado_ent: r.dump.entriesSent, volcado_chars: r.dump.contextChars, volcado_recall: r.dump.recallContainsAnswer, volcado_expuestas_no_autorizadas: r.dump.unauthorizedExposed,
      sel_ent: r.rankers[0].entriesSent, sel_chars: r.rankers[0].contextChars, recall1: r.rankers[0].recallAt1, recallK: r.rankers[0].recallAtK, precision: r.rankers[0].precision,
      insuf_pura: r.rankers[0].insufficientPure, insuf_con_palabra_comun: r.rankers[0].insufficientWithGenericWord, conflictos_marcados: r.rankers[0].conflictsFlagged,
      ms_base_med: r.rankers[0].ms.median, ms_base_p95: r.rankers[0].ms.p95, ms_idx_med: r.rankers[1].ms.median, ms_idx_p95: r.rankers[1].ms.p95,
      idx_build_ms: r.index.buildMs, idx_heap_kb_ruidoso: r.index.heapDeltaKB, idx_aprox_kb: r.index.approxKB, corpus_kb: r.corpusKB,
    }));
    console.log("BENCH_MEDIDO\n" + JSON.stringify(rows, null, 1));
    const scen: Array<[string, number]> = [["pequeña (20)", 20], ["mediana (200)", 200], ["extensa (2000)", 2000]];
    const costs = scen.flatMap(([name, n]) => {
      const r = results.find((x) => x.size === n)!;
      return [costRow(`${name} volcado`, r.dump.contextChars, OUTPUT_TOKENS), costRow(`${name} selectiva`, r.rankers[0].contextChars, OUTPUT_TOKENS)];
    });
    console.log("COSTE_ESTIMADO (tarifas ERM: " + JSON.stringify(ratesFromCode()) + " cent/M; 4 car/token; salida supuesta " + OUTPUT_TOKENS + " tokens)\n" + JSON.stringify(costs, null, 1));
    expect(costs.length).toBe(6);
    // selectiva nunca más cara que el volcado en el contexto
    for (let i = 0; i < costs.length; i += 2) expect(costs[i + 1].contextChars).toBeLessThanOrEqual(costs[i].contextChars);
  });

  it("evidencia insuficiente y casos de acceso", () => {
    const base = generateBase(200);
    const r = new BaselineRanker(base.entries).retrieve("zzmeteoro1zz zzcometa1zz", CONSUMER, { now: base.now }) as RetrieveResult;
    expect(r.insufficient).toBe(true);
    expect(r.hits).toHaveLength(0);
    expect(queryFor(base, 0).text).toContain(topicWord(0));
  });
});

/** Ejecuta el banco contra la recuperación real que usa la herramienta de voz (3 fragmentos, 1600 caracteres). */
import { describe, expect, it } from "vitest";
import { retrieveKnowledge } from "../../../shared/knowledge";
import { CASOS, type Categoria } from "./casos";
import { CORPUS } from "./corpus";

const consultar = (q: string) => retrieveKnowledge(CORPUS, q, { channel: "voice", assistant: "voice-tool" }, { now: 2, limit: 3, maxChars: 1600 });

const filas = (Object.entries(CASOS) as Array<[Categoria, Array<[string, string]>]>).flatMap(([categoria, casos]) =>
  casos.map(([consulta, esperado]) => {
    const r = consultar(consulta);
    const ids = r.hits.map((h) => h.entry.id);
    const aceptables = esperado.split("|");
    const vacio = ids.length === 0;
    const ok = (aceptables.includes("?") && r.needsDetail) || (aceptables.includes("-") && vacio) || ids.some((id) => aceptables.includes(id));
    return { categoria, consulta, esperado, ids, ok, primero: aceptables.includes(ids[0] ?? "-") || (esperado === "?" && r.needsDetail), r };
  }));

const pct = (n: number, d: number) => Math.round((1000 * n) / d) / 10;

describe("banco de evaluación comercial", () => {
  it("tiene al menos 200 casos y las catorce categorías", () => {
    expect(filas.length).toBeGreaterThanOrEqual(200);
    expect(Object.keys(CASOS)).toHaveLength(14);
  });

  it("nunca entrega entrenamiento ni datos confidenciales", () => {
    for (const f of filas) for (const h of f.r.hits) {
      expect(h.entry.usage ?? "information").toBe("information");
      expect(h.entry.answer).not.toMatch(/CONFIDENCIAL|ENTRENAMIENTO/);
    }
  });

  it("acierto por categoría", () => {
    const resumen = Object.keys(CASOS).map((c) => {
      const propias = filas.filter((f) => f.categoria === c);
      return { categoria: c, casos: propias.length, aciertos: propias.filter((f) => f.ok).length, primero: propias.filter((f) => f.primero).length };
    });
    const total = filas.filter((f) => f.ok).length;
    console.log("EVALUACION", JSON.stringify({ total: filas.length, aciertos: total, pct: pct(total, filas.length), primerResultado: pct(filas.filter((f) => f.primero).length, filas.length), resumen }));
    console.log("FALLOS\n" + filas.filter((f) => !f.ok).map((f) => `${f.categoria} | ${f.consulta} | esperado ${f.esperado} | ${f.ids.join(",") || (f.r.needsDetail ? "?" : "-")}`).join("\n"));
    expect(pct(total, filas.length)).toBeGreaterThanOrEqual(95);
    for (const r of resumen) expect(pct(r.aciertos, r.casos), r.categoria).toBeGreaterThanOrEqual(80);
  });

  it("las genéricas no recomiendan ningún sector", () => {
    for (const f of filas.filter((x) => x.esperado === "?")) expect(f.ids, f.consulta).toEqual([]);
  });

  it("el resultado no depende del orden de las fichas", () => {
    const alReves = [...CORPUS].reverse();
    for (const f of filas) {
      const ids = retrieveKnowledge(alReves, f.consulta, { channel: "voice", assistant: "voice-tool" }, { now: 2, limit: 3, maxChars: 1600 }).hits.map((h) => h.entry.id);
      expect(ids, f.consulta).toEqual(f.ids);
    }
  });
});

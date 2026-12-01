/**
 * Elephant Academy, capa A, paso R1 (elephant_academy/11-frontera-interna-academy.md §4.2): pruebas de caracterización SIN
 * base de datos, previas a mover código. Solo pruebas: fijan lo que hay hoy.
 *
 *  - C2 (entradas): tipo y JSON Schema de entrada de cada procedimiento `learning.*`.
 *  - C10: frontera en modo INFORME (imports de Academy al Core, SQL sobre tablas del Core, ficheros del Core que llaman a
 *    Academy). Imprime el recuento; no falla por él.
 *  - C12 (parte estática): `expireDue` no tiene llamador en producción (el estado caducado se deriva al leer).
 *
 * Para regenerar la referencia tras un cambio APROBADO de la API: ACADEMY_UPDATE_FIXTURES=1.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { learningRouter } from "./routers/learning";

const ROOT = path.resolve(__dirname, "..");
const FIXTURE = path.join(__dirname, "academy-fixtures", "trpc-entradas.json");

/** Ficheros .ts de producción bajo una carpeta (sin pruebas ni bancos de pruebas). */
function sources(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  return fs.readdirSync(abs, { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "academy-fixtures" ? [] : sources(rel);
    return /\.tsx?$/.test(e.name) && !/\.(test|spec|testkit)\.tsx?$/.test(e.name) ? [rel] : [];
  });
}
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const isAcademy = (rel: string) => /^server\/(learning[^/]*\.ts|routers\/learning\.ts|academy\/)/.test(rel) && !/^server\/academy\/(ports|coreAdapters)\.ts$/.test(rel);
const FOREIGN_TABLES = "reservations|quotes|leads|edition_enrollments|product_editions|users|experiences|experience_variants|order_supplement_lines|supplement_variant_scope";

describe("C2 · contrato de entrada de learning.*", () => {
  it("cada procedimiento conserva su tipo y su esquema de entrada", () => {
    const procedures = (learningRouter as unknown as { _def: { procedures: Record<string, { _def: { type: string; inputs: unknown[] } }> } })._def.procedures;
    const actual = Object.fromEntries(
      Object.keys(procedures)
        .sort()
        .map((name) => {
          const def = procedures[name]._def;
          const input = def.inputs.map((schema) => z.toJSONSchema(schema as z.ZodType, { io: "input", unrepresentable: "any" }));
          return [name, { type: def.type, input }];
        }),
    );
    if (process.env.ACADEMY_UPDATE_FIXTURES) {
      fs.mkdirSync(path.dirname(FIXTURE), { recursive: true });
      fs.writeFileSync(FIXTURE, JSON.stringify(actual, null, 1) + "\n");
    }
    const expected = JSON.parse(fs.readFileSync(FIXTURE, "utf8"));
    expect(Object.keys(actual)).toEqual(Object.keys(expected));
    expect(JSON.parse(JSON.stringify(actual))).toEqual(expected);
  });
});

describe("C10 · frontera de Academy (modo informe, no bloquea)", () => {
  it("cuenta imports al Core, SQL sobre tablas del Core y ganchos del Core hacia Academy", () => {
    const all = sources("server");
    const academy = all.filter(isAcademy);
    const imports: string[] = [];
    const sql: Record<string, number> = {};
    for (const rel of academy) {
      const code = read(rel);
      for (const m of code.matchAll(/(?:from\s+|import\s*\()\s*["'](\.{1,2}\/[^"']+)["']/g)) {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1]));
        if (!/^(server\/(learning|routers\/learning|academy\/)|shared\/(learning|academy\/))/.test(target)) imports.push(`${rel} -> ${target}`);
      }
      const hits = code.match(new RegExp(`\\b(FROM|JOIN|UPDATE|INTO)\\s+\`?(${FOREIGN_TABLES})\\b`, "g"));
      if (hits) sql[rel] = hits.length;
    }
    const hooks = all
      .filter((rel) => !isAcademy(rel) && !rel.startsWith("server/academy/"))
      .filter((rel) => /["']\.{1,2}\/(?:routers\/)?(?:learning(?:Flow|Extensions|Db|Routes|SweepJob)?|academy\/[\w/]+)["']/.test(read(rel)))
      .sort();
    console.info(
      [
        `[academyBoundary] ficheros de Academy: ${academy.length}`,
        `[academyBoundary] imports hacia fuera de Academy: ${imports.length} (destinos distintos: ${new Set(imports.map((i) => i.split(" -> ")[1])).size})`,
        `[academyBoundary] sentencias sobre tablas del Core: ${Object.values(sql).reduce((a, b) => a + b, 0)} ${JSON.stringify(sql)}`,
        `[academyBoundary] ficheros del Core que llaman a Academy: ${hooks.length} ${hooks.join(", ")}`,
      ].join("\n"),
    );
    expect(academy.length).toBeGreaterThan(0);
  }, 120_000);
});

describe("C12 · caducidad sin tarea programada", () => {
  it("ningún fichero de producción llama a expireDue de Academy", () => {
    const callers = sources("server")
      .filter((rel) => rel !== "server/learningDb.ts")
      .filter((rel) => {
        const code = read(rel);
        return /\bexpireDue\b/.test(code) && /learningDb/.test(code);
      });
    expect(callers).toEqual([]);
  }, 120_000);
});

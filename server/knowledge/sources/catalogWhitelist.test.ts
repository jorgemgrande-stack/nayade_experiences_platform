/**
 * Catálogo y empresa: lo dinámico se lee en el momento y NUNCA se expone tarifa interna, coste, margen ni nada comercial restringido.
 * La prueba compara cada SELECT del código con una lista blanca explícita y con una lista negra de nombres peligrosos.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createDynamicLookups, DYNAMIC_ALLOWED_COLUMNS, type DynamicDeps } from "../dynamic";
import { CATALOG_ALLOWED_COLUMNS, recordToDoc, type CatalogRecord } from "./catalog";

const FORBIDDEN = /cost|coste|margin|margen|commission|comision|comisi|wholesale|mayorist|purchase|compra|supplier|proveedor|netprice|net_price|internal|interno|privatenote|notas?internas?|markup|salary|iban|secret|token|password/i;

function selects(file: string): Array<{ table: string; columns: string[] }> {
  const src = readFileSync(resolve(__dirname, file), "utf8");
  const out: Array<{ table: string; columns: string[] }> = [];
  const re = /sql`\s*SELECT\s+([\s\S]*?)\s+FROM\s+([a-z_]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const columns = m[1].split(",").map((c) => c.trim().split(/\s+AS\s+/i)[0].trim()).filter((c) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(c) && c.toUpperCase() !== "NULL");
    out.push({ table: m[2], columns });
  }
  return out;
}

describe("lista blanca de columnas", () => {
  it("las listas blancas no contienen nombres de columnas internas", () => {
    for (const cols of [...Object.values(CATALOG_ALLOWED_COLUMNS), ...Object.values(DYNAMIC_ALLOWED_COLUMNS)]) for (const c of cols) expect(c).not.toMatch(FORBIDDEN);
  });
  it("cada SELECT del lector de catálogo usa solo columnas de la lista blanca de su tabla", () => {
    const found = selects("catalog.ts").filter((s) => CATALOG_ALLOWED_COLUMNS[s.table]);
    expect(found.map((s) => s.table).sort()).toEqual(Object.keys(CATALOG_ALLOWED_COLUMNS).sort());
    for (const s of found) for (const c of s.columns) expect(CATALOG_ALLOWED_COLUMNS[s.table], `${s.table}.${c}`).toContain(c);
  });
  it("cada SELECT de las lecturas en vivo usa solo columnas de la lista blanca (y nada de precio de coste)", () => {
    const found = selects("../dynamic.ts").filter((s) => DYNAMIC_ALLOWED_COLUMNS[s.table]);
    expect(found.length).toBeGreaterThanOrEqual(6);
    for (const s of found) for (const c of s.columns) expect(DYNAMIC_ALLOWED_COLUMNS[s.table], `${s.table}.${c}`).toContain(c);
  });
  it("ningún SELECT de catálogo, dynamic ni company usa SELECT * ni columnas peligrosas", () => {
    for (const f of ["catalog.ts", "../dynamic.ts", "company.ts"]) for (const s of selects(f)) {
      expect(s.columns, `${f}:${s.table}`).not.toContain("*");
      for (const c of s.columns) expect(c, `${f}:${s.table}.${c}`).not.toMatch(FORBIDDEN);
    }
  });
});

describe("el catálogo no se convierte en texto permanente que caduque", () => {
  const rec: CatalogRecord = { type: "experience", id: 7, slug: "kayak", name: "Kayak", shortDescription: "Ruta guiada", description: null, features: ["Duración: 2 h"], includes: ["Material"], excludes: [], conditions: ["Edad mínima 8"], audience: null };
  it("el documento no lleva precio, descuento ni impuesto y remite a la consulta en vivo", () => {
    const d = recordToDoc(rec);
    expect(d.dynamic).toBe(false);
    expect(d.conflictKey).toBe("product:experience:7");
    expect(`${d.title} ${d.content}`).not.toMatch(/\d\s?(€|eur|%)/i);
    expect(d.content).toMatch(/consultan en vivo/);
  });
  it("las consultas dinámicas se resuelven en el momento con su fecha y sin exponer campos internos", async () => {
    let calls = 0;
    const deps = { price: async () => { calls++; return { amount: 25, currency: "EUR", discountPercent: 10, taxRate: 21, costPrice: 9, margin: 16 } as any; } } as unknown as DynamicDeps;
    let clock = 1000;
    const lk = createDynamicLookups("experience", 7, deps, () => clock);
    const price = lk.find((l) => l.kind === "price")!;
    const a = await price.resolve();
    clock = 2000;
    const b = await price.resolve();
    expect(calls).toBe(2); // se consulta cada vez: no hay caché permanente
    expect(a.asOf).toBe(1000); expect(b.asOf).toBe(2000);
    for (const l of lk.filter((x) => ["price", "discount", "tax"].includes(x.kind))) {
      const r = await l.resolve();
      expect(JSON.stringify(r)).not.toMatch(/costPrice|margin|"cost"/i);
    }
  });
  it("sin precio publicado no se presenta como gratis", async () => {
    const lk = createDynamicLookups("experience", 7, { price: async () => ({ amount: 0, currency: "EUR", discountPercent: null, taxRate: null }) } as unknown as DynamicDeps);
    const r = await lk.find((l) => l.kind === "price")!.resolve();
    expect(r.needsConfirmation).toBe(true); expect(r.value).toBeNull();
  });
});

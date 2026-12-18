/**
 * CAP-09 · CONTRATO del configurador/cotizador de la web sobre el motor que ya existe (`quote()` del catálogo y el catálogo
 * de serie). No añade cálculo ni tarifas: fija lo que la página puede esperar del motor (importes publicados de §9.3 del plan de
 * migración, errores, estados contratable/solicitud/no disponible y determinismo) con datos ficticios y sin red ni cobros.
 *
 * La función `parseConfiguratorState` es una ESPECIFICACIÓN EJECUTABLE del formato de URL `?plan=&periodo=&items=` que
 * pide el plan; vive solo en esta prueba (no es código de producto) y solo traduce a `QuoteRequest`: la web nunca calcula.
 */
import { describe, expect, it } from "vitest";
import { quote, type QuoteRequest } from "./quote";
import { quoteCatalogFromSeed } from "./commercial/seedCatalog";

const CAT = quoteCatalogFromSeed();
const eur = (n: number) => Math.round(n * 100);

/** `?plan=business&periodo=anual&items=connect-tax:1,hotel-net-pms:2&usuarios=10` → petición al motor; lo inválido se descarta. */
function parseConfiguratorState(search: string): { request: QuoteRequest | null; ignored: string[] } {
  const q = new URLSearchParams(search);
  const ignored: string[] = [];
  const plan = (q.get("plan") ?? "").toLowerCase();
  if (!CAT.products.some((p) => p.key === plan && p.family === "core_plan")) return { request: null, ignored: ["plan"] };
  const per = q.get("periodo");
  const interval: "month" | "year" = per === "anual" ? "year" : "month";
  if (per !== null && per !== "anual" && per !== "mensual") ignored.push("periodo");
  const items: Array<{ key: string; quantity?: number }> = [];
  for (const part of (q.get("items") ?? "").split(",").filter(Boolean)) {
    const [key, qty] = part.split(":");
    const n = qty === undefined ? undefined : Number(qty);
    if (!CAT.products.some((p) => p.key === key) || (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= 999))) ignored.push(`item:${key}`);
    else items.push(n === undefined ? { key } : { key, quantity: n });
  }
  const users = q.get("usuarios");
  const u = users === null ? undefined : Number(users);
  if (u !== undefined && !(Number.isInteger(u) && u >= 1 && u <= 10_000)) ignored.push("usuarios");
  return { request: { plan, interval, ...(items.length ? { items } : {}), ...(u !== undefined && ignored.indexOf("usuarios") < 0 ? { users: u } : {}) }, ignored };
}

describe("CAP-09 · importes publicados (§9.3 del plan) con el motor actual", () => {
  it("Essential mensual sin extras = 29 € + IVA", () => {
    const r = quote(CAT, { plan: "essential", interval: "month" });
    expect(r.ok).toBe(true);
    expect(r.totals.monthlyCents).toBe(eur(29));
    expect(r.totals.monthlyTaxCents).toBe(Math.round((eur(29) * r.totals.taxRateBp) / 10_000)); // el IVA va aparte
  });
  it("Business anual = 759 € + IVA (su tarifa anual, no 12 × mensual)", () => {
    const r = quote(CAT, { plan: "business", interval: "year" });
    expect(r.totals.yearlyCents).toBe(eur(759));
    expect(r.totals.monthlyCents).toBe(0);
    expect(eur(759)).not.toBe(12 * quote(CAT, { plan: "business", interval: "month" }).totals.monthlyCents);
  });
  it("Enterprise «desde 199 €/mes»: el motor da 199 € pero NO es contratable en línea (por contrato/propuesta)", () => {
    const r = quote(CAT, { plan: "enterprise", interval: "month" });
    expect(r.totals.monthlyCents).toBe(eur(199));
    expect(r.contractable).toBe("not_available");
    expect(r.contractable).not.toBe("self_service");
  });
  it("los importes son céntimos enteros y la misma petición da siempre el mismo resultado", () => {
    const req: QuoteRequest = { plan: "business", interval: "month", users: 20, items: [{ key: "connect-pack-finance" }, { key: "connect-people" }] };
    const a = quote(CAT, req);
    const b = quote(CAT, structuredClone(req));
    expect(b).toEqual(a);
    for (const l of a.lines) expect(Number.isInteger(l.amountCents)).toBe(true);
    for (const v of Object.values(a.totals)) expect(Number.isInteger(v)).toBe(true);
  });
});

describe("CAP-09 · lo que la página puede esperar de errores y estados", () => {
  it("producto o plan desconocido: ok=false con el motivo; la página no inventa un total", () => {
    expect(quote(CAT, { plan: "essential", interval: "month", items: [{ key: "no-existe" }] })).toMatchObject({ ok: false, errors: ["Producto desconocido: «no-existe»"] });
    expect(quote(CAT, { plan: "no-existe", interval: "month" }).ok).toBe(false);
  });
  it("cantidad inválida de un producto por empresa: error, nunca multiplicar el precio", () => {
    const r = quote(CAT, { plan: "business", interval: "month", items: [{ key: "connect-people", quantity: 3 }] });
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/por empresa/);
  });
  it("estado contratable: siempre uno de los tres valores y coherente con «blocking»", () => {
    for (const plan of ["essential", "business", "enterprise"]) {
      const r = quote(CAT, { plan, interval: "month" });
      expect(["self_service", "request", "not_available"]).toContain(r.contractable);
      if (r.contractable === "not_available") expect(r.totals.monthlyCents).toBeGreaterThan(0);
    }
  });
});

describe("CAP-09 · estado en la URL (especificación ejecutable, solo en esta prueba)", () => {
  it("?plan=business&periodo=anual da el mismo total que la petición directa", () => {
    const { request, ignored } = parseConfiguratorState("?plan=business&periodo=anual");
    expect(ignored).toEqual([]);
    expect(quote(CAT, request!).totals.yearlyCents).toBe(eur(759));
  });
  it("con productos y cantidades: se traduce a la petición del motor, sin cálculo propio", () => {
    const { request } = parseConfiguratorState("?plan=business&periodo=mensual&items=connect-pack-finance,hotel-net-pms:2&usuarios=10");
    expect(request).toEqual({ plan: "business", interval: "month", items: [{ key: "connect-pack-finance" }, { key: "hotel-net-pms", quantity: 2 }], users: 10 });
  });
  it("valores raros o manipulados se descartan y se avisa; sin plan válido no hay petición", () => {
    const r = parseConfiguratorState("?plan=essential&periodo=semanal&items=inventado,connect-tax:0,connect-tax:abc&usuarios=-4");
    expect(r.request).toEqual({ plan: "essential", interval: "month" });
    expect(r.ignored).toEqual(["periodo", "item:inventado", "item:connect-tax", "item:connect-tax", "usuarios"]);
    expect(parseConfiguratorState("?plan=<script>").request).toBeNull();
    expect(parseConfiguratorState("").request).toBeNull();
  });
  it("el estado serializado no lleva datos personales: solo claves del catálogo y números", () => {
    const { request } = parseConfiguratorState("?plan=essential&items=connect-tax&usuarios=3");
    expect(JSON.stringify(request)).not.toMatch(/@|\bhttp/i);
  });
});

/** Los 10 casos leídos (solo lectura, 18/12) del configurador publicado: los TOTALES coinciden con el motor. Los estados contratable
 *  difieren a propósito en la web viva (ver CONTRATOS_CAP08_CAP09.md §CAP-09): no se decide aquí. */
describe("CAP-09 · los 10 casos del configurador actual coinciden en importes con quote()", () => {
  const casos: Array<[string, "month" | "year", string[], number, number]> = [
    ["essential", "month", [], 29, 0], ["essential", "year", [], 0, 279], ["business", "month", [], 79, 0], ["business", "year", [], 0, 759],
    ["enterprise", "month", [], 199, 0], ["essential", "month", ["connect-tax"], 48, 0], ["business", "month", ["connect-pack-finance"], 124, 0],
    ["business", "year", ["hotel-net-complete"], 119, 759], ["essential", "month", ["restaurant-net-complete"], 88, 0],
    ["business", "month", ["extra-contracts-esign"], 94, 0],
  ];
  it.each(casos)("%s %s %j → %d €/mes · %d €/año", (plan, interval, items, m, y) => {
    const r = quote(CAT, { plan, interval, ...(items.length ? { items: items.map((key) => ({ key })) } : {}) });
    expect(r.ok).toBe(true);
    expect(r.totals.monthlyCents).toBe(eur(m));
    expect(r.totals.yearlyCents).toBe(eur(y));
  });
});

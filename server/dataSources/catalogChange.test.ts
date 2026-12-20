import { describe, it, expect } from "vitest";
import { classifySites, classifyChange, mustReconfirm } from "./catalogChange";
import { projectPlans } from "./planCatalogProjection";

type Site = Parameters<typeof projectPlans>[0];
const price = (kind: string, amountCents: number, o: Record<string, unknown> = {}) => ({ kind, amountCents, currency: "EUR", unit: null, taxRateBp: 2100, taxIncluded: false, ...o });
const base = () => ({ key: "essential", family: "core_plan", sortOrder: 1, name: "Essential", tagline: "Todo lo necesario", description: "Texto largo", presentation: { icon: "box", highlight: false, forWho: "Pymes" }, billingModel: "recurring", limits: [{ label: "Usuarios", value: "5" }], includes: ["CRM"], dependencies: [], thirdPartyCosts: null, prices: [price("monthly", 2900), price("yearly", 27900)], catalog: { commercialStatus: "available", capabilities: ["crm"], quotas: [{ metric: "users", included: 5 }] } });
const site = (version: string, p: Record<string, unknown> = base(), extra: unknown[] = []): Site => ({ version, generatedAt: 1, preview: false, catalog: { products: [p, ...extra] as never, promotions: [], capabilities: [] } });
const edit = (fn: (p: ReturnType<typeof base>) => void) => { const p = base(); fn(p); return p; };

describe("D2: cambios editoriales frente a cambios comerciales del catálogo", () => {
  const v1 = site("v1");
  it("sin cambios: none", () => {
    expect(classifySites(v1, site("v1"))).toEqual({ kind: "none", plans: [] });
  });
  it.each([
    ["nombre", (p: ReturnType<typeof base>) => { p.name = "Essential Plus"; }],
    ["eslogan", (p: ReturnType<typeof base>) => { p.tagline = "Nuevo eslogan"; }],
    ["descripción", (p: ReturnType<typeof base>) => { p.description = "Otro texto"; }],
    ["presentación (icono, destacado, para quién)", (p: ReturnType<typeof base>) => { p.presentation = { icon: "star", highlight: true, forWho: "Autónomos" }; }],
    ["orden en la web", (p: ReturnType<typeof base>) => { p.sortOrder = 99; }],
  ])("editorial: %s → la versión cambia pero NO hay que reconfirmar", (_n, fn) => {
    const next = site("v2", edit(fn));
    const c = classifySites(v1, next);
    expect(c.kind).toBe("editorial");
    expect(mustReconfirm(projectPlans(v1), projectPlans(next), "essential", "monthly")).toEqual({ reconfirm: false, reasons: [] });
  });
  it.each([
    ["importe", (p: ReturnType<typeof base>) => { p.prices = [price("monthly", 3100), price("yearly", 27900)]; }, "amount"],
    ["moneda (otra moneda no admitida: la tarifa deja de ser válida y cuenta como retirada)", (p: ReturnType<typeof base>) => { p.prices = [price("monthly", 2900, { currency: "USD" }), price("yearly", 27900)]; }, "period_removed"],
    ["periodicidad (se retira la anual)", (p: ReturnType<typeof base>) => { p.prices = [price("monthly", 2900)]; }, "period_removed"],
    ["IVA (pasa a incluido)", (p: ReturnType<typeof base>) => { p.prices = [price("monthly", 2900, { taxIncluded: true }), price("yearly", 27900)]; }, "tax"],
    ["IVA (cambia el tipo)", (p: ReturnType<typeof base>) => { p.prices = [price("monthly", 2900, { taxRateBp: 1000 }), price("yearly", 27900)]; }, "tax"],
    ["estado comercial", (p: ReturnType<typeof base>) => { p.catalog.commercialStatus = "on_request"; }, "status"],
    ["límite de usuarios", (p: ReturnType<typeof base>) => { p.limits = [{ label: "Usuarios", value: "3" }]; }, "conditions"],
    ["cuota incluida", (p: ReturnType<typeof base>) => { p.catalog.quotas = [{ metric: "users", included: 3 }]; }, "conditions"],
    ["lo que incluye", (p: ReturnType<typeof base>) => { p.includes = ["CRM", "TPV"]; }, "conditions"],
    ["costes de terceros", (p: ReturnType<typeof base>) => { p.thirdPartyCosts = "Comisión aparte"; }, "conditions"],
  ])("comercial: %s → hay que reconfirmar", (_n, fn, reason) => {
    const next = site("v2", edit(fn));
    const c = classifySites(v1, next);
    expect(c.kind).toBe("commercial");
    expect(c.plans[0].reasons).toContain(reason);
    // Quien contrata el periodo afectado debe reconfirmar (si se retiró la anual, quien iba a contratar la anual)
    const kind = _n.startsWith("periodicidad") ? "yearly" : "monthly";
    const m = mustReconfirm(projectPlans(v1), projectPlans(next), "essential", kind);
    expect(m.reconfirm).toBe(true);
    expect(m.reasons).toContain(reason);
  });
  it("se retira un plan o aparece otro", () => {
    const business = { ...base(), key: "business", name: "Business", prices: [price("monthly", 7900)] };
    expect(classifySites(site("v1", base(), [business]), v1)).toMatchObject({ kind: "commercial", plans: [{ key: "business", reasons: ["plan_removed"] }] });
    expect(classifySites(v1, site("v2", base(), [business]))).toMatchObject({ kind: "commercial", plans: [{ key: "business", reasons: ["plan_added"] }] });
  });
  it("un cambio comercial en OTRO plan no obliga a reconfirmar este", () => {
    const business = { ...base(), key: "business", name: "Business", prices: [price("monthly", 7900)] };
    const a = projectPlans(site("v1", base(), [business]));
    const b = projectPlans(site("v2", base(), [{ ...business, prices: [price("monthly", 8900)] }]));
    expect(classifyChange(a, b).kind).toBe("commercial");
    expect(mustReconfirm(a, b, "essential", "monthly").reconfirm).toBe(false);
    expect(mustReconfirm(a, b, "business", "monthly")).toEqual({ reconfirm: true, reasons: ["amount"] });
  });
  it("cambiar la tarifa anual no obliga a reconfirmar a quien contrata la mensual, y viceversa", () => {
    const next = site("v2", edit((p) => { p.prices = [price("monthly", 2900), price("yearly", 29900)]; }));
    expect(mustReconfirm(projectPlans(v1), projectPlans(next), "essential", "monthly").reconfirm).toBe(false);
    expect(mustReconfirm(projectPlans(v1), projectPlans(next), "essential", "yearly")).toEqual({ reconfirm: true, reasons: ["amount"] });
  });
  it("el orden de las claves no cambia la huella (no hay falsos positivos por serialización)", () => {
    const p = base();
    const reordered = { ...p, catalog: { quotas: p.catalog.quotas, capabilities: p.catalog.capabilities, commercialStatus: "available" } };
    expect(classifySites(v1, site("v2", reordered as never)).kind).toBe("editorial");
    expect(projectPlans(v1).plans[0].commercialFingerprint).toBe(projectPlans(site("v2", reordered as never)).plans[0].commercialFingerprint);
  });
});

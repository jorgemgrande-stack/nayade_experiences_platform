import { describe, expect, it } from "vitest";
import { moduleFiscalControls, type ModuleFiscalDeps } from "./fiscal";
import { CourtesyModuleService, type CourtesyModuleDeps } from "./service";
import { emptyModuleBilling, moduleBillingPayload } from "../../shared/moduleBilling";

const fiscal = (o: Partial<ModuleFiscalDeps> = {}) =>
  moduleFiscalControls({
    mode: "live",
    taxPolicy: "stripe_tax_exclusive",
    termsVersion: "v1",
    store: {} as never,
    eligibility: { scenarios: new Set(["business:es_mainland"]), taxExpectations: new Map(), countries: new Map(), consumerRates: new Map() },
    invoicingReady: true,
    ...o,
  });
const service = (o: Partial<CourtesyModuleDeps>) => new CourtesyModuleService({ mode: "live", ...o } as CourtesyModuleDeps);

describe("compra suelta en live: no se abre sin todos los controles", () => {
  it("con todo puesto no falta nada", () => {
    expect(service({ liveEnabled: true, fiscal: fiscal() }).liveMissing()).toEqual([]);
  });
  it.each([
    [{ liveEnabled: false }, fiscal(), "CP_COURTESY_MODULES_LIVE"],
    [{ liveEnabled: true }, fiscal({ taxPolicy: null }), "CP_STRIPE_TAX_POLICY"],
    [{ liveEnabled: true }, fiscal({ termsVersion: null }), "CP_TERMS_VERSION"],
    [{ liveEnabled: true }, fiscal({ eligibility: { scenarios: new Set(), taxExpectations: new Map(), countries: new Map(), consumerRates: new Map() } }), "CP_STRIPE_FISCAL_SCENARIOS"],
    [{ liveEnabled: true }, fiscal({ invoicingReady: false }), "migration_0061"],
  ])("falta %#: %s", async (deps, controls, missing) => {
    const s = service({ ...deps, fiscal: controls });
    expect(s.liveMissing()).toEqual([missing]);
    // El catálogo se entera por la misma regla: cerrado
    expect(await s.offer("empresa-prueba")).toEqual({ closed: true, anyPlan: false });
  });
  it("sin controles fiscales montados, cerrado", () => {
    expect(service({ liveEnabled: true }).liveMissing()).toEqual(["fiscal_controls"]);
  });
  it("en pruebas no falta nada", () => {
    expect(service({ mode: "test" }).liveMissing()).toEqual([]);
  });
});

describe("formulario de facturación", () => {
  const full = { ...emptyModuleBilling, legalName: "Cliente Ficticio SL", taxId: "B12345674", line1: "Calle Inventada 1", city: "Ciudad", postalCode: "28001", terms: true };
  it("no deja confirmar sin datos, sin aceptar o sin condiciones publicadas", () => {
    const req = { termsVersion: "v1", privacyVersion: null };
    expect(moduleBillingPayload(emptyModuleBilling, req)).toBeNull();
    expect(moduleBillingPayload({ ...full, terms: false }, req)).toBeNull();
    expect(moduleBillingPayload({ ...full, postalCode: "28" }, req)).toBeNull();
    expect(moduleBillingPayload(full, { termsVersion: null, privacyVersion: null })).toBeNull();
    expect(moduleBillingPayload(full, { termsVersion: "v1", privacyVersion: "p1" })).toBeNull();
  });
  it("envía empresa, domicilio y la versión aceptada", () => {
    expect(moduleBillingPayload(full, { termsVersion: "v1", privacyVersion: null })).toMatchObject({ billing: { type: "business", country: "ES" }, consents: { terms: true, termsVersion: "v1" } });
  });
});

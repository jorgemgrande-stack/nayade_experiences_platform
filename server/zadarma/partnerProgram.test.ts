/** Reglas puras del programa de socios. Valores ficticios: ninguno corresponde a un acuerdo real. */
import { describe, it, expect } from "vitest";
import { changedFields, emptyPartnerDoc, maskReferral, parsePartnerDoc, partnerReadiness, validReferralUrl, withdrawalOptions } from "../../shared/zadarmaPartner";

describe("enlace de socio", () => {
  it("solo https y solo el dominio del proveedor", () => {
    expect(validReferralUrl("https://my.zadarma.com/registration/?ref=PRUEBA")).toBe(true);
    for (const bad of ["", "http://my.zadarma.com/x", "https://zadarma.com.evil.test/x", "https://u:p@zadarma.com/x", "https://zadarma.com/x#a", "https://zadarma.com/a b", "javascript:alert(1)"]) expect(validReferralUrl(bad)).toBe(false);
  });
  it("la máscara nunca contiene el enlace entero", () => {
    const url = "https://my.zadarma.com/registration/?ref=PRUEBA-1234";
    expect(maskReferral(url)).toBe("https://my.zadarma.com/…1234");
    expect(maskReferral(url)).not.toContain("registration");
    expect(maskReferral(null)).toBeNull();
  });
});

describe("lectura tolerante", () => {
  it("descarta lo desconocido y lo inválido", () => {
    const d = parsePartnerDoc({ model: "otro", referralUrl: "http://x", commissionBps: 99999, currency: "XXX", withdrawalMinMinor: { paypal: -1, transfer: 5.5 }, contract: { state: "raro", signedOn: "no-fecha" } });
    expect(d).toEqual(emptyPartnerDoc());
  });
  it("conserva lo válido y acepta texto JSON", () => {
    const d = parsePartnerDoc(JSON.stringify({ model: "official_reseller", commissionBps: 500, contract: { state: "active", signedOn: "2026-01-02" } }));
    expect(d.model).toBe("official_reseller");
    expect(d.commissionBps).toBe(500);
    expect(d.contract).toMatchObject({ state: "active", signedOn: "2026-01-02" });
  });
});

describe("preparación", () => {
  const ok = { ...emptyPartnerDoc(), referralUrl: "https://my.zadarma.com/x?ref=1", referralVerifiedOn: "2026-12-17", commissionBps: 500, settlementTerms: "t", withdrawalMinMinor: { paypal: 1, transfer: null }, contract: { state: "active" as const, reference: null, signedOn: "2026-01-01" } };
  it("el enlace se puede entregar sin contrato, pero no se liquida sin contrato", () => {
    const r = partnerReadiness({ ...ok, contract: { state: "none", reference: null, signedOn: null } }, 500);
    expect(r.linkIssuable).toBe(true);
    expect(r.settlementReady).toBe(false);
  });
  it("el distribuidor oficial aplazado no abre el enlace", () => {
    expect(partnerReadiness({ ...ok, model: "official_reseller" }, 500).linkIssuable).toBe(false);
    // Un enlace sin comprobar en el panel del proveedor NO se entrega, aunque el resto esté listo
    const sinComprobar = partnerReadiness({ ...ok, referralVerifiedOn: null }, 500);
    expect(sinComprobar.linkIssuable).toBe(false);
    expect(sinComprobar.items.find((i) => i.id === "referral_verified")?.ok).toBe(false);
    expect(sinComprobar.items.find((i) => i.id === "referral")?.ok).toBe(true);
    // La comprobación no sobrevive sin enlace
    expect(parsePartnerDoc({ referralVerifiedOn: "2026-12-17" }).referralVerifiedOn).toBeNull();
  });
  it("avisa si el porcentaje de cálculo no coincide con el contractual", () => {
    expect(partnerReadiness(ok, 400).items.find((i) => i.id === "rate")!.ok).toBe(false);
    expect(partnerReadiness(ok, 500).items.find((i) => i.id === "rate")!.ok).toBe(true);
  });
});

describe("retirada (solo informativa)", () => {
  const doc = { ...emptyPartnerDoc(), withdrawalMinMinor: { paypal: 1000, transfer: 3000 } };
  it("compara el pendiente con cada umbral", () => {
    expect(withdrawalOptions(1000, doc).map((o) => o.reached)).toEqual([true, false]);
    expect(withdrawalOptions(3000, doc).map((o) => o.reached)).toEqual([true, true]);
    expect(withdrawalOptions(10, emptyPartnerDoc()).map((o) => o.reached)).toEqual([null, null]);
  });
});

describe("traza", () => {
  it("solo nombres de campos", () => {
    const a = emptyPartnerDoc();
    expect(changedFields(a, { ...a, commissionBps: 5, contract: { ...a.contract, state: "signed" } })).toEqual(["commissionBps", "contract"]);
  });
});

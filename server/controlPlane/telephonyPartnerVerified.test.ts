import { describe, expect, it } from "vitest";
import { emptyPartnerDoc } from "../../shared/zadarmaPartner";
import { mergePartner, partnerInput, type PartnerInput } from "./telephonyPartner";

const LINK = "https://my.zadarma.com/registration/?ref=ficticio";
const LINK2 = "https://my.zadarma.com/registration/?ref=otro";
const base = (o: Partial<PartnerInput> = {}): PartnerInput =>
  partnerInput.parse({
    model: "partner_program", commissionBps: null, commissionLifetime: null, settlementTerms: null, currency: "EUR",
    withdrawalMinMinor: { paypal: null, transfer: null }, contract: { state: "none", reference: null, signedOn: null },
    resellerRequirements: { cnmcRegistered: null, minMonthlyMinor: null }, reconciliation: { state: "not_started", checkedOn: null, note: null },
    expectedUpdatedAt: null, ...o,
  });

describe("comprobación del enlace propio en el panel del proveedor", () => {
  it("un enlace nuevo nace sin comprobar; anotar el día lo da por comprobado", () => {
    const sin = mergePartner(emptyPartnerDoc(), base({ referralUrl: LINK }));
    expect(sin.referralVerifiedOn).toBeNull();
    const con = mergePartner(emptyPartnerDoc(), base({ referralUrl: LINK, referralVerifiedOn: "2026-12-17" }));
    expect(con.referralVerifiedOn).toBe("2026-12-17");
  });
  it("conservar el enlace conserva la comprobación; cambiarlo la borra; quitarlo también", () => {
    const cur = mergePartner(emptyPartnerDoc(), base({ referralUrl: LINK, referralVerifiedOn: "2026-12-17" }));
    expect(mergePartner(cur, base()).referralVerifiedOn).toBe("2026-12-17");
    expect(mergePartner(cur, base({ referralUrl: LINK2 })).referralVerifiedOn).toBeNull();
    expect(mergePartner(cur, base({ referralUrl: null })).referralVerifiedOn).toBeNull();
    expect(mergePartner(cur, base({ referralVerifiedOn: null })).referralVerifiedOn).toBeNull();
  });
  it("no se puede anotar una comprobación sin enlace ni con una fecha mal formada", () => {
    expect(mergePartner(emptyPartnerDoc(), base({ referralVerifiedOn: "2026-12-17" })).referralVerifiedOn).toBeNull();
    expect(() => base({ referralUrl: LINK, referralVerifiedOn: "17/12/2026" })).toThrow();
  });
});

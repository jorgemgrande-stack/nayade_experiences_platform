import { describe, expect, it } from "vitest";
import { maskReferral, parsePartnerDoc, partnerReadiness, validReferralUrl } from "../../shared/zadarmaPartner";

// Formato comprobado en el panel oficial del proveedor: https://zadarma.com/es/?ref= + 32 caracteres hexadecimales.
// El valor es FICTICIO (no es un código real) y nunca se abre ni se comprueba contra el proveedor.
const FICTICIO = "https://zadarma.com/es/?ref=a1b2c3d4e5f60718293a4b5c6d7e8f90";

describe("enlace de asociado con el formato oficial (valor ficticio)", () => {
  it("se acepta tal cual y no se modifica al leerlo", () => {
    expect(FICTICIO.split("ref=")[1]).toMatch(/^[0-9a-f]{32}$/);
    expect(validReferralUrl(FICTICIO)).toBe(true);
    expect(parsePartnerDoc({ model: "partner_program", referralUrl: FICTICIO }).referralUrl).toBe(FICTICIO);
  });
  it("las pantallas solo ven dominio y los 4 últimos caracteres, nunca el enlace entero", () => {
    const m = maskReferral(FICTICIO)!;
    expect(m).toBe("https://zadarma.com/…8f90");
    expect(m).not.toContain("a1b2c3d4");
  });
  it("aceptarlo no lo da por comprobado: sin fecha de comprobación no es entregable", () => {
    const sin = parsePartnerDoc({ model: "partner_program", referralUrl: FICTICIO });
    expect(sin.referralVerifiedOn).toBeNull();
    expect(partnerReadiness(sin, null).linkIssuable).toBe(false);
    const con = parsePartnerDoc({ model: "partner_program", referralUrl: FICTICIO, referralVerifiedOn: "2026-12-17" });
    expect(partnerReadiness(con, null).linkIssuable).toBe(true);
  });
  it("sigue rechazando lo que no es https del proveedor, con datos de acceso o con fragmento", () => {
    expect(validReferralUrl(FICTICIO.replace("https", "http"))).toBe(false);
    expect(validReferralUrl("https://zadarma.com.otro.example/es/?ref=a1b2c3d4e5f60718293a4b5c6d7e8f90")).toBe(false);
    expect(validReferralUrl("https://usuario:clave@zadarma.com/es/?ref=a1b2c3d4e5f60718293a4b5c6d7e8f90")).toBe(false);
    expect(validReferralUrl(`${FICTICIO}#x`)).toBe(false);
  });
});

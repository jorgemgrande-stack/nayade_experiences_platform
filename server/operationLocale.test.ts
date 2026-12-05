import { describe, it, expect } from "vitest";
import { historicOperationLocale, pickCheckoutLocale, purchaseLocalesOf } from "./operationLocale";
import { consentLogEntry, localeLogEntry } from "../shared/checkoutExtras";
import { buildConfig } from "../shared/i18n";
import { SITE_UI_TEXT } from "../shared/siteUiText";
import { signOrderLink, verifyOrderLink } from "./_core/signedLinks";

const entry = (locale: string, isDefault = false, status: "draft" | "validated" = "validated") => ({ locale, isDefault, status, sortOrder: isDefault ? 0 : 1 });
const company = purchaseLocalesOf(buildConfig([entry("de", true), entry("es"), entry("en", false, "draft"), entry("fr")]));

describe("idioma de la operación", () => {
  it("solo se compra en idiomas publicados por la empresa y con textos de compra", () => {
    expect(company).toEqual({ defaultLocale: "de", allowed: ["de", "es"] });
    expect(pickCheckoutLocale("es", company)).toEqual({ locale: "es", source: "checkout" });
    expect(pickCheckoutLocale("de-AT", company)).toEqual({ locale: "de", source: "checkout" });
    // en borrador, fr sin textos de compra, basura o nada: principal, marcado como valor por defecto
    for (const raw of ["en", "fr", "<script>", undefined]) expect(pickCheckoutLocale(raw, company)).toEqual({ locale: "de", source: "default" });
  });

  it("pedido anterior: lo guardado, si no las condiciones aceptadas, si no el principal; lo guardado manda aunque ya no se publique", () => {
    const consent = consentLogEntry({ text: "t", textHash: "h", locale: "es", acceptedAt: 1, ip: null, urls: {} });
    expect(historicOperationLocale([localeLogEntry("en", 1)], company)).toEqual({ locale: "en", source: "checkout" });
    expect(historicOperationLocale([consent], company)).toEqual({ locale: "es", source: "consent" });
    expect(historicOperationLocale([], company)).toEqual({ locale: "de", source: "default" });
    expect(historicOperationLocale([localeLogEntry("de", 1, "default")], company)).toEqual({ locale: "de", source: "default" });
  });

  it("los textos de compra tienen las mismas claves y ninguna vacía en los tres idiomas", () => {
    const keys = Object.keys(SITE_UI_TEXT.es).filter((k) => /^(em|vch)/.test(k));
    expect(keys.length).toBeGreaterThan(30);
    for (const l of ["de", "en"] as const) {
      for (const k of keys) expect((SITE_UI_TEXT[l] as Record<string, string>)[k], `${l}.${k}`).toBeTruthy();
    }
  });

  it("el enlace de gestión está firmado por pedido", () => {
    process.env.JWT_SECRET ||= "x".repeat(40);
    expect(verifyOrderLink("ABC123", signOrderLink("ABC123"))).toBe(true);
    expect(verifyOrderLink("ABC124", signOrderLink("ABC123"))).toBe(false);
    expect(verifyOrderLink("ABC123", "")).toBe(false);
  });
});

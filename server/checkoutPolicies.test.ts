import { describe, expect, it, vi } from "vitest";
import { buildConsent } from "./checkoutExtrasDb";
import { checkoutConfigFrom, consentFromLog, consentLogEntry } from "../shared/checkoutExtras";
import { localizedPolicyUrl, ownPolicyPath, policiesChanged } from "../shared/checkoutPolicies";

const WEB = "https://tienda.ejemplo.test";
const translations: Record<string, unknown> = { "/es/cancelacion": { title: "Cancelación", blocks: [{ text: "14 días" }] } };
vi.mock("./i18nSqlRepo", () => ({ sqlI18nRepo: () => ({}) }));
vi.mock("./i18nService", () => ({
  resolveRequest: async (_repo: unknown, path: string) => {
    const alternates = [{ hreflang: "de", href: "/widerruf" }, { hreflang: "es", href: "/es/cancelacion" }, { hreflang: "x-default", href: "/widerruf" }];
    if (path === "/es/cancelacion") return { kind: "page", prefixed: true, locale: "es", principalSlug: "widerruf", decision: { kind: "translated" }, page: translations[path], seo: { htmlLang: "es", alternates } };
    return { kind: "passthrough" };
  },
}));

const cfg = checkoutConfigFrom({ checkout_cancellation_url: `${WEB}/widerruf` });

describe("textos legales del pago en el idioma del comprador", () => {
  it("solo se traducen las direcciones de la propia web, conservando la forma configurada", () => {
    expect(ownPolicyPath(`${WEB}/widerruf`, WEB)).toBe("/widerruf");
    expect(ownPolicyPath("/cancelacion?x=1", WEB)).toBe("/cancelacion");
    expect(ownPolicyPath("https://otro.test/terminos", WEB)).toBeNull();
    expect(ownPolicyPath("", WEB)).toBeNull();
    expect(localizedPolicyUrl(`${WEB}/widerruf`, "/es/cancelacion")).toBe(`${WEB}/es/cancelacion`);
    expect(localizedPolicyUrl("/widerruf", "/es/cancelacion")).toBe("/es/cancelacion");
  });

  it("la traducción validada da su dirección, su idioma y una versión que cambia con el texto", async () => {
    const { resolvePolicy } = await import("./checkoutPoliciesDb");
    const first = await resolvePolicy(`${WEB}/es/cancelacion`, "/es/cancelacion", "es");
    expect(first).toMatchObject({ url: `${WEB}/es/cancelacion`, locale: "es" });
    expect(first!.version).toMatch(/^[0-9a-f]{16}$/);
    translations["/es/cancelacion"] = { title: "Cancelación", blocks: [{ text: "30 días" }] };
    expect((await resolvePolicy(`${WEB}/es/cancelacion`, "/es/cancelacion", "es"))!.version).not.toBe(first!.version);
    expect(await resolvePolicy("/blog", "/blog", "es")).toBeNull();
  });

  it("el consentimiento guarda la dirección, el idioma y la versión que se enseñaron", () => {
    const policies = { cancellation: { url: `${WEB}/es/cancelacion`, version: "abc123", locale: "es" } };
    const c = buildConsent(cfg, "es", "1.2.3.4", 1000, policies);
    expect(c.locale).toBe("es");
    expect(c.urls.cancellation).toBe(`${WEB}/es/cancelacion`);
    expect(c.policies).toEqual(policies);
    expect(consentFromLog([consentLogEntry(c)])?.policies).toEqual(policies);
    expect(buildConsent(cfg, "es", null, 1000, { cancellation: { ...policies.cancellation, version: "otra" } }).textHash).not.toBe(c.textHash);
  });

  it("sin textos resueltos el consentimiento es el de siempre", () => {
    const c = buildConsent(cfg, "de", null, 1000);
    expect(c.urls.cancellation).toBe(`${WEB}/widerruf`);
    expect(c).not.toHaveProperty("policies");
  });

  it("si la versión cambió mientras compraba se detecta; un cliente que no la envía no se bloquea", () => {
    const now = { cancellation: { url: "/es/cancelacion", version: "nueva", locale: "es" } };
    expect(policiesChanged({ cancellation: "vieja" }, now)).toBe(true);
    expect(policiesChanged({ cancellation: "nueva" }, now)).toBe(false);
    expect(policiesChanged(undefined, now)).toBe(false);
  });
});

/** Mensajes del formulario de newsletter: nunca en español en una web alemana o inglesa. */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NEWSLETTER_MESSAGES, newsletterLang, newsletterMessage, type NewsletterMsgKey } from "../shared/newsletterMessages";

const KEYS = Object.keys(NEWSLETTER_MESSAGES.es) as NewsletterMsgKey[];

describe("newsletter · mensajes por idioma", () => {
  it("los tres idiomas tienen todos los textos y los de alemán e inglés no son el español", () => {
    for (const l of ["de", "en"] as const) for (const k of KEYS) {
      expect(NEWSLETTER_MESSAGES[l][k], `${l}.${k}`).toBeTruthy();
      expect(NEWSLETTER_MESSAGES[l][k], `${l}.${k}`).not.toBe(NEWSLETTER_MESSAGES.es[k]);
    }
  });
  it("el texto del bloque manda; el español de fábrica guardado en el bloque se sustituye en alemán e inglés", () => {
    expect(newsletterMessage("de", "invalidEmailMessage", "Eigener Text")).toBe("Eigener Text");
    expect(newsletterMessage("de", "invalidEmailMessage", NEWSLETTER_MESSAGES.es.invalidEmailMessage)).toBe(NEWSLETTER_MESSAGES.de.invalidEmailMessage);
    expect(newsletterMessage("en", "errorMessage", "")).toBe(NEWSLETTER_MESSAGES.en.errorMessage);
    expect(newsletterMessage("es", "invalidEmailMessage", NEWSLETTER_MESSAGES.es.invalidEmailMessage)).toBe(NEWSLETTER_MESSAGES.es.invalidEmailMessage);
  });
  it("idioma desconocido o ausente: alemán (idioma principal de la web)", () => {
    expect(newsletterLang(undefined)).toBe("de");
    expect(newsletterLang("fr")).toBe("de");
    expect(newsletterLang("EN-us")).toBe("en");
  });
});

describe("texto de fábrica del consentimiento: nunca la marca de otra empresa (ST-04)", () => {
  it("lleva el nombre de la empresa en curso", () => {
    expect(newsletterMessage("es", "consentText", "", "Acme Viajes")).toContain("newsletter semanal de Acme Viajes y acepto");
    expect(newsletterMessage("de", "consentText", "", "Acme Viajes")).toContain("Newsletter von Acme Viajes erhalten");
    expect(newsletterMessage("en", "consentText", "", "Acme Viajes")).toContain("weekly Acme Viajes newsletter");
  });
  it("sin nombre de empresa queda neutro, sin ninguna marca ni «{brand}»", () => {
    for (const l of ["es", "de", "en"] as const) {
      const t = newsletterMessage(l, "consentText", "");
      expect(t).not.toMatch(/Quantum|Soulrise|\{brand\}/);
      expect(t.length).toBeGreaterThan(40);
    }
    expect(newsletterMessage("es", "consentText", "")).toBe("Quiero recibir la newsletter semanal y acepto la política de privacidad. Puedo darme de baja en cualquier momento.");
  });
  it("una marca con llaves o saltos no rompe el texto", () => {
    expect(newsletterMessage("es", "consentText", "", "A{brand}\nB")).toContain("de A{brand} B y acepto");
  });
  it("el texto del bloque manda siempre; el español de fábrica de otra empresa no se pisa", () => {
    expect(newsletterMessage("de", "consentText", "Eigener Text", "Acme")).toBe("Eigener Text");
    const fabricaEs = newsletterMessage("es", "consentText", "", "Acme");
    expect(newsletterMessage("de", "consentText", fabricaEs, "Acme")).toContain("Newsletter von Acme");
  });
  it("el servidor pasa el nombre de la empresa y el código ya no nombra a Quantum en los textos de fábrica", () => {
    const src = readFileSync("server/newsletter/subscribe.ts", "utf8");
    expect(src).toContain("await companyBrand()");
    expect(readFileSync("shared/newsletterMessages.ts", "utf8")).not.toMatch(/Quantum|Soulrise/);
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_WELCOME, defaultWelcome, mailBrand, resolveTemplate, type TemplatesJson } from "./newsletter/core";
import { NewsletterService, type CrmPort, type MailPort } from "./newsletter/service";
import { MemoryNewsletterStore } from "./newsletter/memoryStore";

// Empresas FICTICIAS y un buzón de prueba en memoria: no se envía ningún correo ni se lee ninguna empresa real.
const AJENO = /Quantum|Soulrise|Indira/;
const SIN_PLANTILLA: TemplatesJson = {};
const SOLO_ASUNTO: TemplatesJson = { welcome: { es: { subject: "Hola desde Acme" } } };
const COMPLETA: TemplatesJson = { welcome: { es: { subject: "Asunto propio", body: "Cuerpo propio\n\nSegundo párrafo" }, de: { subject: "Eigener Betreff", body: "Eigener Text" } } };
// Una plantilla guardada por una empresa puede nombrar lo que quiera: no se toca nunca
const GUARDADA_CON_OTRA_MARCA: TemplatesJson = { welcome: { es: { subject: "Bienvenida a Quantum Soulrise ✨", body: "Hola,\n\nCon cariño,\n\nIndira\nQuantum Soulrise" } } };

describe("plantilla de bienvenida: lo que ya guardó cada empresa manda (por campo e idioma)", () => {
  it("una plantilla completa propia se respeta íntegra, con o sin nombre de empresa", () => {
    for (const brand of [undefined, "Acme Viajes"]) {
      expect(resolveTemplate("welcome", "es", COMPLETA, undefined, brand)).toEqual({ subject: "Asunto propio", body: "Cuerpo propio\n\nSegundo párrafo" });
      expect(resolveTemplate("welcome", "de", COMPLETA, undefined, brand)).toEqual({ subject: "Eigener Betreff", body: "Eigener Text" });
    }
  });
  it("si solo se personaliza un campo, el otro sale de la de fábrica de ESA empresa (por campo)", () => {
    const r = resolveTemplate("welcome", "es", SOLO_ASUNTO, undefined, "Acme Viajes");
    expect(r.subject).toBe("Hola desde Acme");
    expect(r.body).toBe(defaultWelcome("es", "Acme Viajes").body);
    expect(r.body).toContain("Acme Viajes");
  });
  it("un idioma sin plantilla propia usa el de fábrica de ese idioma con la marca", () => {
    expect(resolveTemplate("welcome", "en", COMPLETA, undefined, "Acme Viajes")).toEqual(defaultWelcome("en", "Acme Viajes"));
  });
  it("lo guardado se respeta tal cual aunque nombre a otra marca (nada se reescribe)", () => {
    const r = resolveTemplate("welcome", "es", GUARDADA_CON_OTRA_MARCA, undefined, "Acme Viajes");
    expect(r).toEqual({ subject: "Bienvenida a Quantum Soulrise ✨", body: "Hola,\n\nCon cariño,\n\nIndira\nQuantum Soulrise" });
  });
});

describe("bienvenida de fábrica (A): marca propia y texto neutro si falta", () => {
  it("con marca: asunto y firma con el nombre de la empresa, en los tres idiomas, sin nombrar a nadie más", () => {
    for (const l of ["es", "de", "en"] as const) {
      const r = defaultWelcome(l, "Acme Viajes");
      expect(r.subject, l).toContain("Acme Viajes");
      expect(r.body.trimEnd().endsWith("Acme Viajes"), l).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(AJENO);
    }
    expect(defaultWelcome("es", "Acme Viajes").subject).toBe("Bienvenida a Acme Viajes ✨");
  });
  it("sin marca (vacía, solo espacios, ausente): neutro, sin «undefined» ni nombres ajenos", () => {
    for (const brand of [undefined, "", "   ", "\n\t"]) for (const l of ["es", "de", "en"] as const) {
      const r = defaultWelcome(l, brand);
      expect(JSON.stringify(r)).not.toMatch(AJENO);
      expect(JSON.stringify(r)).not.toMatch(/undefined|null|\{brand\}/);
      expect(r.body.length).toBeGreaterThan(80);
      expect(r).toEqual(DEFAULT_WELCOME[l]);
    }
  });
  it("sin plantilla guardada y sin marca sale la neutra; el asunto es siempre una línea", () => {
    for (const l of ["es", "de", "en"] as const) expect(resolveTemplate("welcome", l, SIN_PLANTILLA)).toEqual(DEFAULT_WELCOME[l]);
    const r = defaultWelcome("es", "Acme\r\nBcc: otra@persona.example");
    expect(r.subject).not.toMatch(/[\r\n]/);
    expect(mailBrand("A\u0000B\u2028C")).toBe("A B C");
    expect(mailBrand("x".repeat(200))).toHaveLength(80);
    expect(mailBrand(undefined)).toBe("");
  });
  it("la confirmación de fábrica ya era neutra", () => {
    for (const l of ["es", "de", "en"] as const) expect(JSON.stringify(resolveTemplate("confirm", l, null))).not.toMatch(AJENO);
  });
});

class FakeCrm implements CrmPort {
  n = 0;
  async grant() { return ++this.n; }
  async withdraw() {}
}
class FakeMail implements MailPort {
  sent: Array<{ to: string; subject: string; text: string; idempotencyKey: string }> = [];
  async send(m: { to: string; subject: string; html: string; text: string; idempotencyKey: string; category: "operational" }) { this.sent.push(m); return { ok: true }; }
}

/** Alta y confirmación completas en una empresa ficticia; devuelve el correo de bienvenida que SE ENVIARÍA (al buzón de prueba). */
async function bienvenidaDe(tenantId: string, ownBrand: string | undefined, templates: TemplatesJson) {
  const store = new MemoryNewsletterStore();
  await store.saveSettings({ enabled: true, publicEnabled: true, templates });
  const mail = new FakeMail();
  const svc = new NewsletterService({ store, crm: new FakeCrm(), mail, tenantId, now: () => 1_800_000_000_000, secrets: () => ["s".repeat(40)], baseUrl: () => "https://empresa.example", identity: () => ({ brand: ownBrand || "Newsletter", ownBrand, legalLine: "Empresa de prueba S.L." }) });
  await svc.subscribe({ email: "ana@example.com", consent: true, locale: "es", source: "web:inicio", page: "/", consentText: "Acepto.", ipHash: "h" });
  const token = /\/newsletter\/confirmar\/([A-Za-z0-9_-]{43})/.exec(mail.sent.at(-1)!.text)![1];
  await svc.confirm(token);
  return mail.sent.filter((m) => m.idempotencyKey.startsWith("nl:welcome"));
}

describe("bienvenida de extremo a extremo con empresas ficticias (sin enviar nada)", () => {
  it("empresa con marca y sin plantilla: bienvenida con su nombre", async () => {
    const w = await bienvenidaDe("t-acme", "Acme Viajes", {});
    expect(w).toHaveLength(1);
    expect(w[0].subject).toBe("Bienvenida a Acme Viajes ✨");
    expect(w[0].text).toContain("Acme Viajes");
    expect(JSON.stringify(w[0])).not.toMatch(AJENO);
  });
  it("empresa sin nombre de marca y sin plantilla: bienvenida neutra", async () => {
    const w = await bienvenidaDe("t-sin-marca", undefined, {});
    expect(w[0].subject).toBe("Te damos la bienvenida ✨");
    expect(JSON.stringify(w[0])).not.toMatch(AJENO);
  });
  it("empresa con plantilla propia (incluso con otra marca escrita a mano): sale tal cual", async () => {
    const w = await bienvenidaDe("t-propia", "Acme Viajes", GUARDADA_CON_OTRA_MARCA);
    expect(w[0].subject).toBe("Bienvenida a Quantum Soulrise ✨");
    expect(w[0].text).toContain("Indira");
  });
  it("empresa con asunto propio y cuerpo de fábrica: asunto propio, cuerpo con SU marca", async () => {
    const w = await bienvenidaDe("t-mixta", "Acme Viajes", SOLO_ASUNTO);
    expect(w[0].subject).toBe("Hola desde Acme");
    expect(w[0].text).toContain("Acme Viajes");
    expect(w[0].text).not.toMatch(AJENO);
  });
});

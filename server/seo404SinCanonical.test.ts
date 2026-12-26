import { describe, expect, it } from "vitest";
import { applyLocaleSeo, withoutCanonical } from "./_core/i18nHtml";

const plantilla = `<html lang="es"><head>
    <meta charset="UTF-8" />
    <link rel="canonical" href="https://x.example/es/no-existe" />
    <meta property="og:url" content="https://x.example/es/no-existe" />
    <meta property="og:locale" content="es_ES" />
    <meta property="og:title" content="Titulo" />
  </head><body></body></html>`;

describe("404 sin canonical, og:url ni alternates", () => {
  it("quita canonical y og:url y conserva el resto de metadatos", () => {
    const out = withoutCanonical(plantilla);
    expect(out).not.toMatch(/rel="canonical"/);
    expect(out).not.toMatch(/property="og:url"/);
    expect(out).toContain('property="og:title"');
    expect(out).toContain('property="og:locale"');
  });

  it("quita también los hreflang que añade applyLocaleSeo", () => {
    const conAlternates = applyLocaleSeo(plantilla, {
      htmlLang: "de",
      canonical: "https://x.example/de/no-existe",
      noindex: false,
      alternates: [
        { hreflang: "de", href: "https://x.example/de/no-existe" },
        { hreflang: "es", href: "https://x.example/es/no-existe" },
      ],
    });
    expect(conAlternates).toMatch(/hreflang="es"/);
    const out = withoutCanonical(conAlternates);
    expect(out).not.toMatch(/hreflang=/);
    expect(out).not.toMatch(/rel="canonical"/);
  });

  it("no toca una página que no tiene canonical", () => {
    const sin = "<html><head><title>a</title></head></html>";
    expect(withoutCanonical(sin)).toBe(sin);
  });
});

import { describe, expect, it } from "vitest";
import { applyHtmlLang, applyLocaleSeo } from "./_core/i18nHtml";
import { buildConfig, requestHtmlLang } from "../shared/i18n";

const HTML = `<!doctype html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <title>x</title>
    <link rel="canonical" href="https://a.test/nosotros" />
    <meta property="og:url" content="https://a.test/nosotros" />
    <meta property="og:locale" content="es_ES" />
  </head>
</html>`;

describe("SEO por idioma en el HTML", () => {
  it("lang, canonical, og, hreflang y x-default", () => {
    const out = applyLocaleSeo(HTML, {
      htmlLang: "de", canonical: "https://a.test/de/ueber-uns", noindex: false,
      alternates: [{ hreflang: "es", href: "https://a.test/nosotros" }, { hreflang: "de", href: "https://a.test/de/ueber-uns" }, { hreflang: "x-default", href: "https://a.test/nosotros" }],
    });
    expect(out).toContain('<html lang="de"');
    expect(out).toContain('<link rel="canonical" href="https://a.test/de/ueber-uns" />');
    expect(out).toContain('<meta property="og:url" content="https://a.test/de/ueber-uns"');
    expect(out).toContain('<meta property="og:locale" content="de"');
    expect(out).toContain('<link rel="alternate" hreflang="es" href="https://a.test/nosotros" />');
    expect(out).toContain('<link rel="alternate" hreflang="x-default" href="https://a.test/nosotros" />');
    expect(out).toContain('<meta property="og:locale:alternate" content="es"');
    expect(out).not.toContain("noindex");
  });
  it("noindex en el fallback", () => {
    const out = applyLocaleSeo(HTML, { htmlLang: "es", canonical: "https://a.test/nosotros", noindex: true, alternates: [] });
    expect(out).toContain('<meta name="robots" content="noindex" />');
    expect(out).not.toContain("hreflang");
  });
  it("escapa valores hostiles", () => {
    const out = applyLocaleSeo(HTML, { htmlLang: 'de"><script>', canonical: 'https://a.test/"><script>$&', noindex: false, alternates: [{ hreflang: "de", href: 'https://a.test/"><b>$1' }, { hreflang: "es", href: "https://a.test/" }] });
    expect(out).not.toContain("<script>");
    expect(out).not.toContain("<b>");
  });
});

describe("idioma del documento en las rutas servidas como siempre", () => {
  it("cambia solo lang y og:locale; canónica y resto intactos", () => {
    const out = applyHtmlLang(HTML, "de");
    expect(out).toContain('<html lang="de"');
    expect(out).toContain('<meta property="og:locale" content="de"');
    expect(out).toContain('<link rel="canonical" href="https://a.test/nosotros" />');
    expect(out).not.toContain("hreflang");
    expect(applyHtmlLang(HTML, 'de"><script>')).not.toContain("<script>");
  });
  it("el idioma de una ruta: prefijo público → ese idioma; si no, el principal de la empresa (nunca «es» fijo)", () => {
    const cfg = buildConfig([{ locale: "de", isDefault: true, status: "validated", sortOrder: 0 }, { locale: "es", isDefault: false, status: "validated", sortOrder: 1 }, { locale: "fr", isDefault: false, status: "draft", sortOrder: 2 }], {});
    expect(requestHtmlLang(cfg, "/")).toBe("de");
    expect(requestHtmlLang(cfg, "/login")).toBe("de");
    expect(requestHtmlLang(cfg, "/no-existe")).toBe("de");
    expect(requestHtmlLang(cfg, "/es")).toBe("es");
    expect(requestHtmlLang(cfg, "/es/no-existe")).toBe("es");
    expect(requestHtmlLang(cfg, "/fr/x")).toBe("de"); // idioma sin validar: no es público
    expect(requestHtmlLang(cfg, "/admin/studio")).toBe("de");
    const single = buildConfig([{ locale: "de", isDefault: true, status: "validated", sortOrder: 0 }], {});
    expect(requestHtmlLang(single, "/checkout")).toBe("de");
  });
});

describe("og:locale en las rutas servidas como siempre", () => {
  it("con el idioma de la plantilla (es) no cambia nada; con otro idioma, el suyo", () => {
    const es = applyHtmlLang(HTML, "es");
    expect(es).toContain('<html lang="es"');
    expect(es).toContain('<meta property="og:locale" content="es_ES"');
    expect(applyHtmlLang(HTML, "de")).toContain('<meta property="og:locale" content="de"');
  });
});

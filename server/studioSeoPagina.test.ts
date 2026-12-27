/**
 * Fase C · SEO y publicación de Elephant Studio: ajustes por página, datos estructurados, migas, robots.txt y enlaces
 * con campaña. Pruebas ligeras (sin base de datos). Incluye la regresión: sin ajustes, el HTML y robots.txt no cambian.
 */
import { describe, it, expect } from "vitest";
import {
  breadcrumbsOn, buildCrumbs, buildRobotsTxt, homeCrumbLabel, parsePageSeoMap, parseSiteSeo, removePageSeo, renamePageSeo, robotsPath,
  sanitizePageSeoEntry, seoImageUrl, serializePageSeoMap, withPageSeo,
} from "../shared/studio/pageSeo";
import { buildStructuredData, collectFaqPairs, structuredDataScript } from "../shared/studio/structuredData";
import { keepsCampaign, resolveCampaignHref, setCampaignMark, stripCampaignMark } from "../shared/studio/campaignLink";
import { applyPageSeoHtml } from "./_core/pageSeoHtml";
import { robotsTxt } from "./searchIndexing";
import { createBlock, type PageBlock } from "../shared/pageBlocks";

describe("ajustes de SEO por página (sin migración, JSON saneado)", () => {
  it("descarta lo desconocido, las URL peligrosas y los ajustes vacíos", () => {
    const e = sanitizePageSeoEntry({ noindex: true, ogImageUrl: "javascript:alert(1)", extra: 1, breadcrumb: { mode: "x", label: "<b>Equipo</b>", parentSlug: "NO VALE" }, jsonLd: { faq: false, bogus: false } });
    expect(e).toEqual({ noindex: true, breadcrumb: { label: "Equipo" }, jsonLd: { faq: false } });
    expect(sanitizePageSeoEntry({ noindex: false, ogImageUrl: "" })).toEqual({});
  });
  it("acepta imagen https o propia y rechaza data:, http y rutas con //", () => {
    expect(seoImageUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
    expect(seoImageUrl("/files/abc/social.jpg")).toBe("/files/abc/social.jpg");
    expect(seoImageUrl("data:text/html,x")).toBe("");
    expect(seoImageUrl("http://x.es/a.jpg")).toBe("");
    expect(seoImageUrl("//evil.com/a.jpg")).toBe("");
    expect(seoImageUrl('/files/a"onload=1')).toBe("");
  });
  it("JSON roto o ajeno = sin ajustes; el mapa se sanea al leer", () => {
    expect(parsePageSeoMap("no es json")).toEqual({});
    expect(parsePageSeoMap("[1,2]")).toEqual({});
    expect(parsePageSeoMap(JSON.stringify({ "Mala Dir": { noindex: true }, ok: { noindex: true }, vacia: {} }))).toEqual({ ok: { noindex: true } });
  });
  it("renombrar y eliminar una página mantiene o limpia sus ajustes y las referencias de otras", () => {
    const map = withPageSeo(withPageSeo({}, "equipo", { noindex: true }), "hijo", { breadcrumb: { parentSlug: "equipo", label: "Hijo" } });
    const renamed = renamePageSeo(map, "equipo", "nosotros");
    expect(renamed.nosotros).toEqual({ noindex: true });
    expect(renamed.hijo.breadcrumb?.parentSlug).toBe("nosotros");
    const removed = removePageSeo(map, "equipo");
    expect(removed.equipo).toBeUndefined();
    expect(removed.hijo.breadcrumb).toEqual({ label: "Hijo" });
    expect(parsePageSeoMap(serializePageSeoMap(renamed))).toEqual(renamed);
  });
});

describe("migas configurables y traducibles", () => {
  const pages = new Map([["servicios", { title: "Servicios", urlSlug: "servicios" }], ["spa", { title: "Spa", urlSlug: "spa" }]]);
  const page = (s: string) => pages.get(s) ?? null;
  it("apagadas de serie: ninguna página cambia de aspecto", () => {
    expect(breadcrumbsOn(undefined, {})).toBe(false);
    expect(buildCrumbs({ slug: "spa", isHome: false, page, map: {}, site: {} })).toBeNull();
  });
  it("Inicio › superior › página, con el nombre de Inicio por idioma y editable", () => {
    const map = { spa: { breadcrumb: { mode: "on" as const, parentSlug: "servicios", labels: { de: "Wellness" } } } };
    const es = buildCrumbs({ slug: "spa", isHome: false, locale: "es", page, map, site: {} });
    expect(es).toEqual([{ name: "Inicio", path: "/" }, { name: "Servicios", path: "/servicios" }, { name: "Spa", path: "/spa" }]);
    const de = buildCrumbs({ slug: "spa", isHome: false, locale: "de", prefix: "/de", page: (s) => (s === "spa" ? { title: "Spa", urlSlug: "spa-de" } : page(s)), map, site: { homeLabels: { de: "Zuhause" } } });
    expect(de?.[0]).toEqual({ name: "Zuhause", path: "/de" });
    expect(de?.[2]).toEqual({ name: "Wellness", path: "/de/spa-de" });
    expect(homeCrumbLabel("de", {})).toBe("Startseite");
    expect(homeCrumbLabel("en-GB", {})).toBe("Home");
  });
  it("encendidas en todo el sitio salvo la página que las apaga; la portada nunca; un superior que no existe no sale", () => {
    const site = { breadcrumbsDefault: true };
    expect(buildCrumbs({ slug: "spa", isHome: false, page, map: { spa: { breadcrumb: { mode: "off" } } }, site })).toBeNull();
    expect(buildCrumbs({ slug: "inicio", isHome: true, page, map: {}, site })).toBeNull();
    const c = buildCrumbs({ slug: "spa", isHome: false, page, map: { spa: { breadcrumb: { parentSlug: "borrada" } } }, site });
    expect(c?.map((x) => x.name)).toEqual(["Inicio", "Spa"]);
  });
});

describe("JSON-LD según el contenido real de la página", () => {
  const faq = createBlock("faq", { title: "Dudas", items: [{ question: "¿Cuánto cuesta?", answer: "<p>Desde <b>10 €</b></p>" }, { question: "", answer: "sin pregunta" }] });
  const accordionPreguntas = createBlock("accordion", { title: "", items: [{ title: "¿Dónde estáis?", text: "En Madrid" }], firstOpen: "on", exclusive: "off" });
  const accordionApartados = createBlock("accordion", { title: "", items: [{ title: "Historia", text: "Fundada en 1990" }], firstOpen: "on", exclusive: "off" });
  const base = { origin: "https://acme.example", url: "https://acme.example/faq", siteName: "ACME", pageTitle: "FAQ", isHome: false };

  it("FAQPage solo con preguntas reales; un acordeón de apartados no lo es", () => {
    expect(collectFaqPairs([faq as PageBlock])).toEqual([{ question: "¿Cuánto cuesta?", answer: "Desde 10 €" }]);
    expect(collectFaqPairs([accordionPreguntas as PageBlock])).toHaveLength(1);
    expect(collectFaqPairs([accordionApartados as PageBlock])).toHaveLength(0);
    const ld = buildStructuredData({ ...base, blocks: [faq as PageBlock] });
    expect(ld.map((x) => x["@type"])).toEqual(["WebPage", "FAQPage"]);
    expect(buildStructuredData({ ...base, blocks: [] }).map((x) => x["@type"])).toEqual(["WebPage"]);
  });
  it("se puede apagar cada tipo desde los ajustes de la página", () => {
    const ld = buildStructuredData({ ...base, blocks: [faq as PageBlock], seo: { jsonLd: { faq: false, webPage: false } } });
    expect(ld).toEqual([]);
  });
  it("la portada lleva Organization y WebSite; las migas, BreadcrumbList enlazada desde WebPage", () => {
    const ld = buildStructuredData({ ...base, url: "https://acme.example", isHome: true, locale: "de", logoUrl: "/files/x/logo.png", crumbs: null });
    expect(ld.map((x) => x["@type"])).toEqual(["Organization", "WebSite", "WebPage"]);
    expect(ld[0].logo).toBe("https://acme.example/files/x/logo.png");
    expect(ld[2].inLanguage).toBe("de");
    const withCrumbs = buildStructuredData({ ...base, crumbs: [{ name: "Inicio", path: "/" }, { name: "FAQ", path: "/faq" }] });
    expect(withCrumbs.map((x) => x["@type"])).toEqual(["WebPage", "BreadcrumbList"]);
    expect((withCrumbs[1].itemListElement as Array<{ item: string }>).map((i) => i.item)).toEqual(["https://acme.example", "https://acme.example/faq"]);
    expect((withCrumbs[0].breadcrumb as { "@id": string })["@id"]).toBe("https://acme.example/faq#breadcrumb");
  });
  it("Product + Offer solo con precio válido de la ficha", () => {
    const product = { name: "Curso", price: 19.5, currency: "EUR", url: "https://acme.example/tienda/curso" };
    const ld = buildStructuredData({ ...base, url: product.url, product });
    const p = ld.find((x) => x["@type"] === "Product") as { offers: { price: string; priceCurrency: string } };
    expect(p.offers).toMatchObject({ price: "19.50", priceCurrency: "EUR" });
    expect(buildStructuredData({ ...base, product: { ...product, price: 0 } }).some((x) => x["@type"] === "Product")).toBe(false);
    expect(buildStructuredData({ ...base, product: { ...product, currency: "euros" } }).some((x) => x["@type"] === "Product")).toBe(false);
  });
  it("el script no puede cerrar la etiqueta ni inyectar HTML", () => {
    const s = structuredDataScript([{ "@type": "WebPage", name: "</script><script>alert(1)</script>" }])!;
    expect(s.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(s.slice(35, -9)).not.toContain("<");
    expect(structuredDataScript([])).toBeNull();
  });
});

describe("HTML: sin ajustes no cambia nada; con ellos, solo lo configurado", () => {
  const html = '<head>\n    <meta charset="UTF-8" />\n    <meta property="og:image" content="https://x/logo.png" />\n    <meta name="twitter:image" content="https://x/logo.png" />\n  </head>';
  it("regresión: sin ajustes el HTML es idéntico", () => {
    expect(applyPageSeoHtml(html, {})).toBe(html);
    expect(applyPageSeoHtml(html, { noindex: false, ldScript: null })).toBe(html);
  });
  it("imagen social propia en og y twitter, con su texto alternativo", () => {
    const out = applyPageSeoHtml(html, { ogImage: "https://x/pagina.jpg", imageAlt: "Mi página" });
    expect(out).toContain('og:image" content="https://x/pagina.jpg"');
    expect(out).toContain('twitter:image" content="https://x/pagina.jpg"');
    expect(out).toContain('og:image:alt" content="Mi página"');
    expect(out).not.toContain("logo.png");
  });
  it("noindex sin duplicar la etiqueta y JSON-LD antes de </head>", () => {
    const out = applyPageSeoHtml(applyPageSeoHtml(html, { noindex: true }), { noindex: true, ldScript: '<script type="application/ld+json">{}</script>' });
    expect(out.match(/name="robots"/g)).toHaveLength(1);
    expect(out).toContain('content="noindex"');
    expect(out).toMatch(/<script type="application\/ld\+json">\{\}<\/script><\/head>/);
  });
});

describe("robots.txt editable con valores seguros", () => {
  it("regresión: sin reglas propias es el de siempre, byte a byte", () => {
    expect(robotsTxt("https://acme.example", false)).toBe("User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /api/\n\nSitemap: https://acme.example/sitemap.xml\n");
    expect(robotsTxt("https://acme.example", true)).toBe("User-agent: *\nDisallow: /\n");
  });
  it("solo añade reglas: /admin/ y /api/ siguen protegidas y «/» no se admite", () => {
    const site = parseSiteSeo(JSON.stringify({ robotsDisallow: ["/privado/", "/", "sin-barra", "/a b", "/privado/"], robotsAllow: ["/privado/publico/"], robotsBlockAiBots: true }));
    expect(site.robotsDisallow).toEqual(["/privado/"]);
    const t = buildRobotsTxt("https://acme.example", site);
    expect(t).toContain("Disallow: /admin/\nDisallow: /api/\nDisallow: /privado/\nAllow: /privado/publico/");
    expect(t).toContain("User-agent: GPTBot\nDisallow: /");
    expect(t.trimEnd().endsWith("Sitemap: https://acme.example/sitemap.xml")).toBe(true);
    expect(robotsPath("/")).toBe("");
    expect(robotsPath("/ok/*")).toBe("/ok/*");
  });
});

describe("CAP-24: conservar campaña por enlace", () => {
  it("la marca se pone, se quita y no toca destinos sin sentido", () => {
    expect(setCampaignMark("/contratacion", true)).toBe("/contratacion?keep_utm=1");
    expect(setCampaignMark("/contratacion?plan=pro", true)).toBe("/contratacion?plan=pro&keep_utm=1");
    expect(stripCampaignMark("/contratacion?plan=pro&keep_utm=1")).toBe("/contratacion?plan=pro");
    expect(setCampaignMark("/contratacion?keep_utm=1", false)).toBe("/contratacion");
    expect(setCampaignMark("mailto:a@b.es", true)).toBe("mailto:a@b.es");
    expect(setCampaignMark("#contacto", true)).toBe("#contacto");
    expect(keepsCampaign("/x?keep_utm=1")).toBe(true);
    expect(keepsCampaign("/x")).toBe(false);
  });
  it("añade los utm_ de la visita; el destino que ya trae el suyo lo conserva; sin marca no cambia ni un carácter", () => {
    const search = "?utm_source=news&utm_medium=email&utm_campaign=otono&gclid=zzz&utm_content=%3Cx%3E";
    expect(resolveCampaignHref("/contratacion?keep_utm=1", search)).toBe("/contratacion?utm_source=news&utm_medium=email&utm_campaign=otono&utm_content=x");
    expect(resolveCampaignHref("/contratacion?utm_source=propio&keep_utm=1#plan", "?utm_source=news&utm_medium=email")).toBe("/contratacion?utm_source=propio&utm_medium=email#plan");
    expect(resolveCampaignHref("/contratacion?keep_utm=1", "")).toBe("/contratacion");
    expect(resolveCampaignHref("/contratacion?a=b%20c", search)).toBe("/contratacion?a=b%20c");
  });
});

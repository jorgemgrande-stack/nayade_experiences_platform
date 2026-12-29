import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { activeSectionId, applyChromeAdvHtml, chromeAdvCss, forcesMobileMenu, nextHeaderState, parseChromeAdv, sameDocumentHash } from "../shared/studio/chromeAdvanced";
import { parseSiteUi, serializeSiteUi } from "../shared/studio/siteUi";
import { STUDIO_DE_CABECERAS } from "../shared/i18n/studioLabels/cabeceras";

describe("ES-044 saneado de cabecera, pie y navegación avanzados", () => {
  it("sin ajustes no hay nada: las webs existentes se ven igual", () => {
    expect(parseChromeAdv(undefined)).toBeUndefined();
    expect(parseChromeAdv({})).toBeUndefined();
    expect(parseChromeAdv({ header: { scroll: "fixed", mobile: { breakpoint: "1024", panel: "dropdown" }, submenu: { open: "hover", style: "card" } } })).toBeUndefined();
    expect(chromeAdvCss(undefined)).toBe("");
    expect(applyChromeAdvHtml("<head></head>", undefined)).toBe("<head></head>");
    expect(parseSiteUi(JSON.stringify({ cta2: { label: "A", url: "/x" } }))?.chrome).toBeUndefined();
  });

  it("recorta medidas, descarta valores fuera de las listas cerradas y colores libres", () => {
    const c = parseChromeAdv({ header: { height: { desktop: 9999, tablet: 10, mobile: "64", x: 1 }, scroll: "evil", navAlign: "right", bg: "red;}body{display:none", text: "primary", mobile: { breakpoint: 1280, panel: "side" }, featured: { url: "javascript:alert(1)" } }, footer: { columns: { desktop: 9, mobile: 1 }, order: { mobile: "reverse", tablet: "zig" } } });
    expect(c?.header?.height).toEqual({ desktop: 240, tablet: 40, mobile: 64 });
    expect(c?.header?.scroll).toBeUndefined();
    expect(c?.header?.navAlign).toBe("right");
    expect(c?.header?.bg).toBeUndefined();
    expect(c?.header?.text).toBe("primary");
    expect(c?.header?.mobile).toEqual({ breakpoint: "1280", panel: "side" });
    expect(c?.header?.featured).toBeUndefined();
    expect(c?.footer?.columns).toEqual({ desktop: 6, mobile: 1 });
    expect(c?.footer?.order).toEqual({ mobile: "reverse" });
  });

  it("viaja dentro de studio_site_ui y sobrevive al guardar", () => {
    const json = serializeSiteUi({ cta2: { label: "Probar", url: "/prueba" }, chrome: { header: { scroll: "hide", after: 120, featured: { url: "/reservar", style: "outline" } } } });
    const back = parseSiteUi(json);
    expect(back?.cta2?.label).toBe("Probar");
    expect(back?.chrome?.header).toMatchObject({ scroll: "hide", after: 120, featured: { url: "/reservar", style: "outline" } });
  });
});

describe("ES-044 CSS generado", () => {
  const css = chromeAdvCss({
    header: { height: { desktop: 88, mobile: 60 }, padX: { desktop: 24 }, maxWidth: { desktop: 1200 }, logoHeight: { mobile: 32 }, logoPos: "center", navAlign: "right", gap: 20, scroll: "shrink", after: 100, shrinkHeight: 56, transparentTop: true, overlap: true, bg: "background", mobile: { panel: "side", bg: "primary" }, submenu: { style: "flat" }, featured: { url: "/reservar", style: "solid" }, active: { page: true, section: true, style: "pill" } },
    footer: { columns: { desktop: 4, mobile: 1 }, widths: "first", order: { mobile: "reverse" }, bottomAlign: "center", bottomBorder: false, social: { size: 40, shape: "round" }, bg: "primary", text: "background", shadow: "m" },
  });
  it("mide por dispositivo con las mismas consultas de medios que Studio", () => {
    expect(css).toContain("@media (min-width:1024px){:root{--hdr-h:88px}");
    expect(css).toContain("@media (max-width:767.98px){:root{--hdr-h:60px}");
    expect(css).toContain("max-width:1200px");
    expect(css).toContain("repeat(3,minmax(0,1fr))"); // 4 columnas, la primera ancha: 2fr + 3×1fr
    expect(css).toContain("grid-template-columns:minmax(0,1fr)"); // móvil, 1 columna
  });
  it("cubre comportamiento, menú móvil, destacado, activo y accesibilidad", () => {
    expect(css).toContain('[data-hdr-state="scrolled"]');
    expect(css).toContain('[data-hdr="panel"]');
    expect(css).toContain("translateX(100%)");
    expect(css).toContain('[data-featured="true"]');
    expect(css).toContain('[aria-current="page"]');
    expect(css).toContain('[data-active-section="true"]');
    expect(css).toContain(":focus-visible");
    expect(css).toContain("scroll-margin-top");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("var(--primary)");
  });
  it("nunca deja pasar texto libre al CSS", () => {
    const bad = chromeAdvCss(parseChromeAdv({ header: { bg: "red;}*{display:none", height: { desktop: "1;}x{" } }, footer: { text: "url(x)" } }));
    expect(bad).toBe("");
  });
  it("se escribe en el HTML inicial una sola vez", () => {
    const html = applyChromeAdvHtml("<head><title>x</title></head>", parseChromeAdv({ header: { gap: 10 } }));
    expect(html.match(/id="site-chrome-adv"/g)).toHaveLength(1);
  });
});

describe("ES-044 comportamiento al desplazar", () => {
  const cfg = { scroll: "hide" as const, after: 100 };
  it("arriba del todo siempre visible; se oculta al bajar y reaparece al subir", () => {
    let s = { y: 0, state: "top" as const } as ReturnType<typeof nextHeaderState>;
    s = nextHeaderState(s, 50, cfg);
    expect(s.state).toBe("top");
    s = nextHeaderState(s, 200, cfg);
    expect(s.state).toBe("hidden");
    s = nextHeaderState(s, 190, cfg);
    expect(s.state).toBe("scrolled");
    s = nextHeaderState(s, 400, cfg);
    expect(s.state).toBe("hidden");
  });
  it("no se oculta con el menú abierto o con el foco dentro, ni con pequeños rebotes", () => {
    expect(nextHeaderState({ y: 150, state: "scrolled" }, 400, cfg, true).state).toBe("scrolled");
    expect(nextHeaderState({ y: 400, state: "scrolled" }, 403, cfg).state).toBe("scrolled");
  });
  it("«reducir» pasa a scrolled tras N px y vuelve a top", () => {
    const c = { scroll: "shrink" as const, after: 80 };
    expect(nextHeaderState({ y: 0, state: "top" }, 81, c).state).toBe("scrolled");
    expect(nextHeaderState({ y: 300, state: "scrolled" }, 10, c).state).toBe("top");
  });
});

describe("ES-044 navegación, anclas y punto de ruptura", () => {
  it("sección activa: la última cuyo borde ya pasó la cabecera", () => {
    const secs = [{ id: "a", top: -400 }, { id: "b", top: 50 }, { id: "c", top: 700 }];
    expect(activeSectionId(secs, 96)).toBe("b");
    expect(activeSectionId([{ id: "a", top: 300 }], 96)).toBeNull();
  });
  it("solo los enlaces con ancla de esta misma página se desplazan en suave", () => {
    expect(sameDocumentHash("#planes", "/")).toBe("planes");
    expect(sameDocumentHash("/#planes", "/")).toBe("planes");
    expect(sameDocumentHash("/precios#planes", "/precios")).toBe("planes");
    expect(sameDocumentHash("/precios#planes", "/otra")).toBeNull();
    expect(sameDocumentHash("https://x.es/#a", "/")).toBeNull();
    expect(sameDocumentHash("/contacto", "/")).toBeNull();
  });
  it("punto de ruptura: 1024 no fuerza nada; 1280 y 1536 por debajo; «all» siempre", () => {
    expect(forcesMobileMenu(undefined, 800)).toBe(false);
    expect(forcesMobileMenu("1024", 800)).toBe(false);
    expect(forcesMobileMenu("1280", 1200)).toBe(true);
    expect(forcesMobileMenu("1280", 1300)).toBe(false);
    expect(forcesMobileMenu("all", 2000)).toBe(true);
  });
});

describe("ES-044 alemán del editor", () => {
  it("todas las etiquetas del editor están traducidas", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../client/src/components/admin/studio/ChromeAdvEditor.tsx"), "utf8");
    const used = new Set<string>();
    for (const m of src.matchAll(/(?:tx|seg|numField|colorField|perDev|section|flag)\(\s*(?:`[^`]*`\s*,\s*)?"((?:[^"\\]|\\.)+)"/g)) used.add(m[1]);
    for (const m of src.matchAll(/label: "((?:[^"\\]|\\.)+)"/g)) used.add(m[1]);
    for (const m of src.matchAll(/(?:Segmented|section\([^,]*,)\s*"([^"]+)"/g)) used.add(m[1]);
    const missing = Array.from(used).filter((k) => /\s|[A-ZÁ-Ú]/.test(k) && !/^(adv-|chrome|@|[a-z-]+$|\d+ px$)/.test(k) && !STUDIO_DE_CABECERAS[k] && !/^(Texto|Fondo)$/.test(k));
    expect(missing).toEqual([]);
    for (const v of Object.values(STUDIO_DE_CABECERAS)) expect(v.trim()).not.toBe("");
  });
});

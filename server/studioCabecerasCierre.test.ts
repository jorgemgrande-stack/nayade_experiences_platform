/** ES-044 (cierre): composición, megamenús, acciones, separadores, iconos, logotipo, animación de menús y cabeceras por página. Datos sintéticos. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ACTION_KEYS, chromeAdvCss, chromeForPath, chromeGlobalKeys, chromeIconFor, chromeMatches, megaFor, normalizeChromeMatch, parseChromeAdv, type ChromeAdv,
} from "../shared/studio/chromeAdvanced";
import { parseSiteUi, serializeSiteUi } from "../shared/studio/siteUi";
import { isPanelPath } from "../shared/siteAppearance";

const SVG_OK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 3h18v18H3z" fill="currentColor"/></svg>';

describe("ES-044 cierre: una web sin los ajustes nuevos no cambia", () => {
  it("ajustes antiguos: mismo resultado y nada de reglas nuevas", () => {
    const old: ChromeAdv = { header: { height: { desktop: 80 }, scroll: "hide", mobile: { panel: "side" }, submenu: { style: "flat" } } };
    const css = chromeAdvCss(parseChromeAdv(old));
    expect(css).toContain("--hdr-h:80px");
    expect(css).not.toMatch(/data-hdr-act|data-mega|panel-actions|separators/);
    // el panel lateral conserva su transición de siempre
    expect(css).toContain("transition:transform .28s ease,opacity .2s ease,visibility 0s linear .28s");
    expect(chromeForPath(old, "/loquesea")).toBe(old);
  });
  it("los valores nuevos por defecto no se guardan", () => {
    expect(parseChromeAdv({ header: { actionsPos: "end", mobile: { effect: "slide", closeOnLink: true }, submenu: { effect: "default" }, actions: { cart: { order: { desktop: 0 } } }, separators: {}, icons: [], mega: [] }, pages: [] })).toBeUndefined();
  });
});

describe("ES-044 cierre: saneado", () => {
  it("acciones, separadores, logotipo y animación quedan acotados", () => {
    const c = parseChromeAdv({ header: {
      logoWidth: { desktop: 9999, mobile: 5 }, logoFit: "cover", gapActions: 12, actionsPos: "afterLogo",
      actions: { phone: { order: { desktop: -3, mobile: 99 }, hidden: { mobile: true, tablet: false } }, hack: { order: { desktop: 1 } } },
      separators: { vertical: ["navItems", "bogus"], horizontal: ["bottom"], color: "primary", thickness: 99, length: 2, style: "dotted" },
      mobile: { duration: 5000, easing: "snappy", effect: "fade", closeOnOutside: true, closeOnLink: false },
      submenu: { duration: 10, effect: "none", closeDelay: 99999 },
    } });
    const h = c?.header;
    expect(h?.logoWidth).toEqual({ desktop: 600, mobile: 16 });
    expect(h?.logoFit).toBe("cover");
    expect(h?.actionsPos).toBe("afterLogo");
    expect(h?.actions).toEqual({ phone: { order: { desktop: -3, mobile: 20 }, hidden: { mobile: true } } });
    expect(h?.separators).toEqual({ vertical: ["navItems"], horizontal: ["bottom"], color: "primary", thickness: 6, length: 8, style: "dotted" });
    expect(h?.mobile).toMatchObject({ duration: 800, easing: "snappy", effect: "fade", closeOnOutside: true, closeOnLink: false });
    expect(h?.submenu).toMatchObject({ duration: 10, effect: "none", closeDelay: 1500 });
    expect(ACTION_KEYS).toContain("cart");
  });
  it("iconos: de serie o SVG saneado; un SVG peligroso se descarta", () => {
    const c = parseChromeAdv({ header: { icons: [
      { target: "/cuenta", icon: "users", only: true, size: 99 },
      { target: "action:cta", svg: SVG_OK },
      { target: "action:cta", icon: "star" },
      { target: "javascript:alert(1)", icon: "star" },
      { target: "action:cart", svg: '<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>' },
      { target: "/otro", icon: "Bad Name!" },
    ] } });
    const icons = c?.header?.icons ?? [];
    expect(icons.map((i) => i.target)).toEqual(["/cuenta", "action:cta"]);
    expect(icons[0]).toEqual({ target: "/cuenta", icon: "users", only: true, size: 48 });
    expect(icons[1].svg).toContain("<path");
    expect(icons[1].svg).not.toMatch(/script/i);
    expect(chromeIconFor(c?.header, "/cuenta")?.icon).toBe("users");
  });
  it("megamenús y composición: solo claves de bloque global válidas y sin repetir", () => {
    const c = parseChromeAdv({ header: { mega: [{ url: "/servicios", globalKey: "mega-servicios", width: "full" }, { url: "/servicios", globalKey: "otro" }, { url: "/x", globalKey: "Mala Clave" }], compose: { globalKey: "cabecera-propia", mode: "above" } }, footer: { compose: { globalKey: "../x" } } });
    expect(c?.header?.mega).toEqual([{ url: "/servicios", globalKey: "mega-servicios", width: "full" }]);
    expect(megaFor(c?.header, "/servicios")?.globalKey).toBe("mega-servicios");
    expect(c?.header?.compose).toEqual({ globalKey: "cabecera-propia", mode: "above" });
    expect(c?.footer?.compose).toBeUndefined();
    expect(chromeGlobalKeys(c).sort()).toEqual(["cabecera-propia", "mega-servicios"]);
  });
  it("sobrevive al guardar dentro de studio_site_ui", () => {
    const json = serializeSiteUi({ chrome: { header: { actions: { cta: { order: { desktop: -1 } } }, icons: [{ target: "/cuenta", icon: "users" }] }, pages: [{ match: "/precios", header: { hidden: true } }] } });
    const back = parseSiteUi(json)?.chrome;
    expect(back?.header?.actions?.cta?.order?.desktop).toBe(-1);
    expect(back?.header?.icons?.[0].icon).toBe("users");
    expect(back?.pages?.[0]).toEqual({ match: "/precios", header: { hidden: true } });
  });
});

describe("ES-044 cierre: cabeceras y pies por página", () => {
  const base: ChromeAdv = { header: { height: { desktop: 80 }, bg: "background", mobile: { panel: "side" } }, footer: { bg: "primary" }, pages: [
    { match: "/blog/*", header: { transparentTop: true, mobile: { effect: "fade" } } },
    { match: "/landing", header: { hidden: true }, footer: { hidden: true } },
  ] };
  it("normaliza y compara rutas (con y sin prefijo de idioma)", () => {
    expect(normalizeChromeMatch(" /Blog/* ")).toBe("/blog/*");
    expect(normalizeChromeMatch("/precios/")).toBe("/precios");
    expect(normalizeChromeMatch("precios")).toBe("");
    expect(normalizeChromeMatch("/a b")).toBe("");
    expect(chromeMatches("/blog/*", "/blog")).toBe(true);
    expect(chromeMatches("/blog/*", "/blog/mi-articulo")).toBe(true);
    expect(chromeMatches("/blog/*", "/blogs")).toBe(false);
    expect(chromeMatches("/landing", "/es/landing")).toBe(true);
    expect(chromeMatches("/landing", "/landing/otra")).toBe(false);
    expect(chromeMatches("/*", "/lo-que-sea")).toBe(true);
  });
  it("la página manda sobre lo general, mezclando apartados; otras páginas, lo general", () => {
    const blog = chromeForPath(base, "/blog/hola");
    expect(blog?.header).toMatchObject({ height: { desktop: 80 }, bg: "background", transparentTop: true, mobile: { panel: "side", effect: "fade" } });
    expect(blog?.footer).toEqual({ bg: "primary" });
    expect(blog?.pages).toBeUndefined();
    const other = chromeForPath(base, "/contacto");
    expect(other?.header).toEqual(base.header);
    const land = chromeForPath(base, "/landing");
    expect(land?.header?.hidden).toBe(true);
    expect(land?.footer?.hidden).toBe(true);
    expect(chromeAdvCss(land)).toContain("display:none!important");
    expect(chromeAdvCss(other)).not.toContain("display:none!important");
  });
});

describe("ES-044 cierre: CSS generado", () => {
  const css = chromeAdvCss(parseChromeAdv({
    header: {
      height: { desktop: 72 }, logoHeight: { desktop: 40 }, logoWidth: { desktop: 120 }, logoFit: "cover",
      actionsPos: "start", actions: { cta: { order: { desktop: -2 }, hidden: { mobile: true } } },
      separators: { vertical: ["afterLogo", "navItems", "beforeActions", "actionItems"], horizontal: ["top", "bottom", "panelItems"], color: "border", thickness: 2, length: 20 },
      mobile: { panel: "full", duration: 400, easing: "snappy", effect: "fade" }, submenu: { duration: 120, effect: "none", closeDelay: 200 },
      mega: [{ url: "/servicios", globalKey: "mega-servicios", width: "container" }],
    },
    footer: { separators: { vertical: true, top: true, color: "border", thickness: 2 } },
  }));
  it("acciones: orden y ocultación por dispositivo, y posición", () => {
    expect(css).toMatch(/\(min-width:1024px\)\{[^}]*\[data-hdr-act="cta"\]\{order:-2\}\}/);
    expect(css).toMatch(/\(max-width:767\.98px\)\{[^}]*\[data-hdr-act="cta"\]\{display:none!important\}\}/);
    expect(css).toContain('[data-hdr-layout="classic"] [data-hdr="end"]{order:-3}');
    expect(css).toContain('[data-hdr="panel-actions"]{display:flex');
  });
  it("logotipo: anchura propia con recorte", () => {
    expect(css).toContain("width:120px!important;max-width:none!important;object-fit:cover");
  });
  it("separadores verticales, horizontales y del pie", () => {
    expect(css).toContain('[data-hdr="logo"]::after');
    expect(css).toContain('[data-hdr="nav"]>*+*::before');
    expect(css).toContain('[data-hdr="end"]::before');
    expect(css).toContain('[data-hdr="end"]>*+*::before');
    expect(css).toMatch(/\[data-site-header\]\{border-top:2px solid/);
    expect(css).toContain('[data-hdr="panel"] .container>div+div{border-top:2px solid');
    expect(css).toContain('[data-hf="cols"]>*+*{border-left:2px solid');
    expect(css).toMatch(/\[data-hf="footer"\]\{border-top:2px solid/);
  });
  it("animación del menú móvil y de los submenús; megamenú", () => {
    expect(css).toContain("transition:transform .4s cubic-bezier(.2,.8,.2,1),opacity .2s cubic-bezier(.2,.8,.2,1)");
    expect(css).toContain("transform:none;opacity:0");
    expect(css).toContain('[data-hdr="submenu"]{transition-duration:120ms!important}');
    expect(css).toContain('[data-hdr="submenu"]{transition:none!important}');
    expect(css).toContain('[data-hdr="submenu"][data-mega-w="container"]');
    expect(css).toContain('[data-hdr="submenu"][data-mega]');
  });
  it("las animaciones se omiten con «reducir movimiento»", () => {
    for (const m of css.matchAll(/transition:transform[^}]*}/g)) {
      const before = css.slice(0, m.index);
      expect(before.lastIndexOf("@media (prefers-reduced-motion:no-preference)")).toBeGreaterThan(before.lastIndexOf("}}") - 1);
    }
  });
});

describe("ES-044 cierre: los estilos de la web pública no llegan al panel ni al inicio de sesión", () => {
  const full = chromeAdvCss(parseChromeAdv({
    header: { height: { desktop: 72, mobile: 60 }, bg: "primary", text: "background", scroll: "shrink", transparentTop: true, overlap: true, actions: { cta: { order: { desktop: 1 } } }, separators: { vertical: ["navItems"], horizontal: ["bottom"] }, mobile: { panel: "side", duration: 300 }, submenu: { style: "wide", effect: "fade" }, mega: [{ url: "/a", globalKey: "m" }], active: { page: true, section: true }, featured: { url: "/x" } },
    footer: { columns: { desktop: 3 }, bg: "primary", text: "background", social: { size: 40, shape: "round" }, separators: { vertical: true, top: true } },
  }));
  it("todas las reglas cuelgan de la cabecera, del pie o de la raíz pública (nunca de selectores globales)", () => {
    const flat = full.replace(/@media[^{]*\{/g, "").replace(/\}\}/g, "}");
    const selectors = flat.split("}").map((r) => r.split("{")[0].trim()).filter(Boolean);
    expect(selectors.length).toBeGreaterThan(10);
    // Se separa por comas solo fuera de paréntesis (`:is(a,button)` es un único selector)
    const parts = (s: string) => s.split(/,(?![^(]*\))/);
    for (const sel of selectors.flatMap(parts)) {
      const s = sel.trim();
      if (!s) continue;
      // `:root{--hdr-h}` es una variable que solo lee la cabecera pública; el resto, acotado por atributos de la web pública
      expect(s, s).toMatch(/^(:root$|:root:root:root \[data-(site-header|hf|site-root)\b)/);
    }
  });
  it("el panel y el inicio de sesión quedan fuera (el servidor y la web no aplican la hoja allí)", () => {
    for (const p of ["/admin", "/admin/studio", "/login", "/recuperar-contrasena"]) expect(isPanelPath(p), p).toBe(true);
    for (const p of ["/", "/precios", "/blog/articulo"]) expect(isPanelPath(p), p).toBe(false);
    const nav = fs.readFileSync(path.resolve(__dirname, "../client/src/components/TenantTheme.tsx"), "utf8");
    expect(nav).toMatch(/isPanelPath\(window\.location\.pathname\) \|\| !theme\.neutralSite \? "" : chromeAdvCss\(/);
    const vite = fs.readFileSync(path.resolve(__dirname, "../server/_core/vite.ts"), "utf8");
    expect(vite.indexOf("if (!isPanelPath(pathname)) {")).toBeGreaterThan(-1);
    expect(vite.indexOf("applyChromeAdvHtml(html, chromeForPath(")).toBeGreaterThan(vite.indexOf("if (!isPanelPath(pathname)) {"));
  });
});

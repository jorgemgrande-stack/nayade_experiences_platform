import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { sanitizeRichHtml, cleanRunStyle } from "./_core/htmlSanitize";
import { TYPO_LIMITS, normalizeTypo, resolveTypo, setTypoProp, sizeCss, typoCss, type BlockTypo } from "../shared/studio/typo";
import { isPartColor } from "../shared/studio/parts";
import { runStyle } from "../shared/studio/runMarks";
import type { PageBlock } from "../shared/pageBlocks";

const H = { isColor: isPartColor, safeUrl: (v: unknown) => String(v ?? "") };
const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "A", html: "<p>x</p>", align: "left" }, ...extra });
const one = (typo: unknown) => normalizeBlocks([text("a", { typo })])[0] as PageBlock;

const FULL = {
  title: {
    fontSize: { v: 17.5, u: "px" }, weight: 450, lineHeight: { v: 1.15, u: "n" }, letterSpacing: { v: -0.02, u: "em" }, wordSpacing: { v: 0.1, u: "em" },
    maxWidth: { v: 22, u: "ch" }, boxAlign: "center", wrap: "balance", hyphens: "manual", color: "primary", transform: "uppercase", fontStyle: "italic",
    gradient: { from: "#ff0000", to: "accent", mid: "#00ff00", angle: 45 }, stroke: { w: 1.5, color: "#112233" },
    shadows: [{ x: 1, y: 2, blur: 4, color: "#000000", opacity: 1 }], deco: { line: "underline", style: "wavy", color: "primary", thickness: 2, offset: 4 },
    decoHover: { line: "none" }, hideBr: ["mobile"], mobile: { fontSize: { min: 20, max: 40, from: 360, to: 1280 }, weight: 650, wrap: "nowrap" },
    tablet: { lineHeight: { v: 24, u: "px" } },
  },
  link: { deco: { line: "none" } },
  body: { inherit: ["lineHeight", "fontSize"], fontSize: { v: 20, u: "px" } },
};

describe("ES-043 tipografía: esquema y saneado", () => {
  it("sin typo el bloque no cambia", () => {
    expect("typo" in one(undefined)).toBe(false);
    expect("typo" in one({})).toBe(false);
    expect("typo" in one({ title: { fontSize: { v: "x", u: "px" }, weight: "bold", color: "javascript:1" } })).toBe(false);
    expect(typoCss({ id: "a" })).toBe("");
  });

  it("conserva todo lo válido, con decimales y pesos intermedios", () => {
    const t = one(FULL).typo!;
    expect(t.title?.fontSize).toEqual({ v: 17.5, u: "px" });
    expect(t.title?.weight).toBe(450);
    expect(t.title?.mobile?.weight).toBe(650);
    expect(t.title?.mobile?.fontSize).toEqual({ min: 20, max: 40, from: 360, to: 1280 });
    expect(t.title?.shadows?.[0].opacity).toBe(1);
    expect(t.title?.gradient).toEqual({ from: "#ff0000", to: "accent", mid: "#00ff00", angle: 45 });
    expect(t.title?.hideBr).toEqual(["mobile"]);
    expect(t.link?.deco).toEqual({ line: "none" });
  });

  it("lo heredado manda sobre el valor propio de esa propiedad", () => {
    const t = one(FULL).typo!;
    expect(t.body?.inherit).toEqual(["lineHeight", "fontSize"]);
    expect(t.body?.fontSize).toBeUndefined();
    expect(typoCss({ id: "a", typo: t })).toContain("font-size:inherit!important");
  });

  it("descarta lo no válido y recorta a los límites (nunca CSS libre)", () => {
    const t = one({
      title: {
        fontSize: { v: 5000, u: "px" }, weight: 5000, color: "red;}x{", wrap: "evil", hyphens: "x", transform: "url(x)",
        gradient: { from: "#ff0000", to: "url(javascript:1)", angle: 1 }, stroke: { w: 1, color: "expression(1)" },
        shadows: [{ x: 1, y: 1, blur: 1, color: "blue;" }, { x: 1, y: 1, blur: 1, color: "#00ff00", opacity: 500 }, 7, null],
        deco: { line: "blink" }, decoHover: { line: "underline", style: "zigzag", color: "x{", thickness: 999, offset: -999 },
        inherit: ["fontSize", "evil", "fontSize"], hideBr: ["mobile", "tv"], lineHeight: { v: 2, u: "vh" }, maxWidth: { v: 5, u: "ch" },
        mobile: { fontSize: { min: 10, max: 20, from: 500, to: 520 }, weight: 99999, color: "#f00" },
      },
      other: { fontSize: { v: 1, u: "px" } },
    }).typo!;
    const s = t.title!;
    expect(s.fontSize).toBeUndefined(); // heredado: manda lo heredado
    expect(s.weight).toBe(900);
    expect(s.color).toBeUndefined();
    expect(s.wrap).toBeUndefined();
    expect(s.hyphens).toBeUndefined();
    expect(s.transform).toBeUndefined();
    expect(s.gradient).toBeUndefined();
    expect(s.stroke).toBeUndefined();
    expect(s.shadows).toEqual([{ x: 1, y: 1, blur: 1, color: "#00ff00", opacity: 100 }]);
    expect(s.deco).toBeUndefined();
    expect(s.decoHover).toEqual({ line: "underline", thickness: 12, offset: -10 });
    expect(s.inherit).toEqual(["fontSize"]);
    expect(s.hideBr).toEqual(["mobile"]);
    expect(s.lineHeight).toBeUndefined();
    expect(s.maxWidth).toEqual({ v: 10, u: "ch" });
    expect(s.mobile).toEqual({ weight: 900 }); // el fluido con rango menor de 100 px de pantalla se descarta
    expect((t as Record<string, unknown>).other).toBeUndefined();
    expect(JSON.stringify(t) + typoCss({ id: "a", typo: t })).not.toMatch(/url\(|javascript|expression|red;|blue;|x\{|evil/);
  });

  it("inspector = esquema = saneado: cualquier valor dentro de los límites sobrevive tal cual, también el mínimo y el máximo", () => {
    const L = TYPO_LIMITS;
    for (const u of Object.keys(L.fontSize) as Array<keyof typeof L.fontSize>) for (const v of L.fontSize[u]) expect(normalizeTypo({ all: { fontSize: { v, u } } }, H)?.all?.fontSize).toEqual({ v, u });
    for (const u of Object.keys(L.lineHeight) as Array<keyof typeof L.lineHeight>) for (const v of L.lineHeight[u]) expect(normalizeTypo({ body: { lineHeight: { v, u } } }, H)?.body?.lineHeight).toEqual({ v, u });
    for (const u of Object.keys(L.letterSpacing) as Array<keyof typeof L.letterSpacing>) for (const v of L.letterSpacing[u]) expect(normalizeTypo({ body: { letterSpacing: { v, u } } }, H)?.body?.letterSpacing).toEqual({ v, u });
    for (const u of Object.keys(L.wordSpacing) as Array<keyof typeof L.wordSpacing>) for (const v of L.wordSpacing[u]) expect(normalizeTypo({ body: { wordSpacing: { v, u } } }, H)?.body?.wordSpacing).toEqual({ v, u });
    for (const u of Object.keys(L.maxWidth) as Array<keyof typeof L.maxWidth>) for (const v of L.maxWidth[u]) expect(normalizeTypo({ body: { maxWidth: { v, u } } }, H)?.body?.maxWidth).toEqual({ v, u });
    for (const w of [100, 450, 550, 650, 900]) expect(normalizeTypo({ body: { weight: w } }, H)?.body?.weight).toBe(w);
    for (const v of L.opacity) expect(normalizeTypo({ body: { shadows: [{ x: 0, y: 0, blur: 0, color: "#000000", opacity: v }] } }, H)?.body?.shadows?.[0].opacity).toBe(v);
    for (const v of L.angle) expect(normalizeTypo({ body: { gradient: { from: "#000000", to: "#ffffff", angle: v } } }, H)?.body?.gradient?.angle).toBe(v);
    for (const v of L.strokeW) expect(normalizeTypo({ body: { stroke: { w: v, color: "#000000" } } }, H)?.body?.stroke?.w).toBe(v);
    for (const v of L.thickness) expect(normalizeTypo({ body: { deco: { line: "underline", thickness: v } } }, H)?.body?.deco?.thickness).toBe(v);
    for (const v of L.offset) expect(normalizeTypo({ body: { deco: { line: "underline", offset: v } } }, H)?.body?.deco?.offset).toBe(v);
    expect(normalizeTypo({ body: { shadows: Array.from({ length: 9 }, () => ({ x: 0, y: 0, blur: 0, color: "#000000", opacity: 50 })) } }, H)?.body?.shadows).toHaveLength(L.maxShadows);
  });

  it("la opacidad de la sombra al 1 % se publica y se pinta al 1 %", () => {
    const b = one({ title: { shadows: [{ x: 0, y: 1, blur: 2, color: "#102030", opacity: 1 }] } });
    expect(b.typo?.title?.shadows?.[0].opacity).toBe(1);
    expect(typoCss(b as PageBlock)).toContain("text-shadow:0px 1px 2px rgb(16 32 48 / 1%)!important");
  });
});

describe("ES-043 tipografía: persistencia", () => {
  it("normalizeBlocks → fila publicada → bloque vuelve igual", () => {
    const [b] = normalizeBlocks([text("a", { typo: FULL })]) as PageBlock[];
    const row = blockToRowData(b);
    expect(row._typo).toEqual(b.typo);
    const back = rowToBlock({ ...JSON.parse(JSON.stringify(row)), type: b.type }) as PageBlock;
    expect(back.typo).toEqual(b.typo);
    // y el bloque que vuelve de la base sigue pasando por el saneado sin cambios
    expect(normalizeBlocks([back])[0].typo).toEqual(b.typo);
    expect(typoCss(back)).toBe(typoCss(b));
    expect("_typo" in (back as unknown as { data: object }).data).toBe(false);
  });
  it("un bloque sin typo no escribe nada en la fila", () => {
    const [b] = normalizeBlocks([text("a")]) as PageBlock[];
    expect("_typo" in blockToRowData(b)).toBe(false);
  });
});

describe("ES-043 tipografía: CSS", () => {
  const css = typoCss({ id: "blk-1", typo: normalizeTypo(FULL, H) as BlockTypo });
  it("acota al bloque, gana a los componentes y respeta el dispositivo", () => {
    expect(css).toContain('[data-qr="blk-1"] :is(h1,h2,h3,h4,h5,h6){');
    expect(css).toContain("font-size:17.5px!important");
    expect(css).toContain("font-weight:450!important");
    expect(css).toContain("line-height:1.15!important");
    expect(css).toContain("max-width:22ch!important");
    expect(css).toContain("margin-left:auto!important;margin-right:auto!important");
    expect(css).toContain("text-wrap:balance!important");
    expect(css).toContain("text-transform:uppercase!important");
    expect(css).toContain("-webkit-background-clip:text!important");
    expect(css).toContain("linear-gradient(45deg,#ff0000,#00ff00,var(--accent))");
    expect(css).toContain("-webkit-text-stroke:1.5px #112233!important");
    expect(css).toContain("text-decoration-style:wavy!important");
    expect(css).toContain("text-underline-offset:4px!important");
    expect(css).toContain('@media (max-width:767.98px){[data-qr="blk-1"] :is(h1,h2,h3,h4,h5,h6){font-size:clamp(');
    expect(css).toContain("font-weight:650!important");
    expect(css).toMatch(/@media \(min-width:768px\) and \(max-width:1023\.98px\)\{[^}]*line-height:24px/);
    expect(css).toContain('[data-qr="blk-1"] :is(h1,h2,h3,h4,h5,h6) br{display:none!important}}');
    // enlaces sin subrayado, también al pasar el ratón
    expect(css).toContain('[data-qr="blk-1"] :is(h1,h2,h3,h4,h5,h6,p,li,blockquote,dt,dd,figcaption) a{text-decoration:none!important;}');
    expect(css).toContain("a:is(:hover,:focus-visible){text-decoration:none!important;}");
    expect(css).not.toMatch(/url\(|expression|javascript/);
  });
  it("el tamaño fluido es un clamp() exacto", () => {
    // 16 px a 360 px de pantalla y 32 px a 1280 px: pendiente 16/920
    expect(sizeCss({ min: 16, max: 32, from: 360, to: 1280 })).toBe("clamp(1rem,calc(0.6087rem + 1.7391vw),2rem)");
    expect(sizeCss({ min: 16, max: 32, from: 360, to: 1280 })).not.toContain("--");
    expect(sizeCss({ v: 17.25, u: "px" })).toBe("17.25px");
  });
  it("resolveTypo da lo que vale en cada dispositivo (tableta y móvil heredan del base)", () => {
    const t = normalizeTypo(FULL, H)!;
    expect(resolveTypo(t, "title", "desktop").weight).toBe(450);
    expect(resolveTypo(t, "title", "mobile").weight).toBe(650);
    expect(resolveTypo(t, "title", "mobile").wrap).toBe("nowrap");
    expect(resolveTypo(t, "title", "tablet").weight).toBe(450);
    expect(resolveTypo(t, "title", "tablet").lineHeight).toEqual({ v: 24, u: "px" });
  });
  it("setTypoProp edita por destino y dispositivo y limpia lo vacío", () => {
    let t = setTypoProp(undefined, "title", "desktop", "weight", 550, H);
    expect(t).toEqual({ title: { weight: 550 } });
    t = setTypoProp(t, "title", "mobile", "weight", 650, H);
    expect(t?.title?.mobile).toEqual({ weight: 650 });
    t = setTypoProp(t, "title", "mobile", "color", "#ff0000", H); // el color no admite valor por dispositivo
    expect(t?.title?.mobile).toEqual({ weight: 650 });
    t = setTypoProp(t, "title", "mobile", "weight", undefined, H);
    t = setTypoProp(t, "title", "desktop", "weight", undefined, H);
    expect(t).toBeUndefined();
  });
});

describe("ES-043 marcas dentro del mismo titular", () => {
  it("conserva color, tamaño, grosor (también 450), espaciado y «no separar» en span", () => {
    const html = '<h2>Gran <span style="color:#FF0000;font-size:150%;font-weight:450;letter-spacing:0.05em;white-space:nowrap">oferta</span> hoy</h2>';
    expect(sanitizeRichHtml(html)).toBe('<h2>Gran <span style="color:#ff0000;font-size:150%;font-weight:450;letter-spacing:0.05em;white-space:nowrap">oferta</span> hoy</h2>');
    expect(sanitizeRichHtml(sanitizeRichHtml(html))).toBe(sanitizeRichHtml(html));
  });
  it("descarta lo que no está en la lista blanca", () => {
    expect(cleanRunStyle("font-weight:1000;letter-spacing:2em;white-space:pre;text-decoration:blink;position:fixed")).toBe("");
    expect(cleanRunStyle("font-weight:bold;text-decoration:underline;font-size:24px")).toBe("font-weight:700;text-decoration:underline;font-size:24px");
    expect(sanitizeRichHtml('<p style="font-weight:700">a</p>')).toBe("<p>a</p>");
  });
  it("lo que crea el editor lo conserva el saneado del servidor (sin recortes)", () => {
    const style = runStyle({ color: "#AABBCC", size: 123.5, weight: 450, spacing: -0.02, noBreak: true });
    expect(cleanRunStyle(style)).toBe(style.replace("#AABBCC", "#aabbcc"));
    expect(cleanRunStyle(runStyle({ size: 50 }))).toBe("font-size:50%");
    expect(cleanRunStyle(runStyle({ size: 300, weight: 100, spacing: 1 }))).toBe("font-size:300%;font-weight:100;letter-spacing:1em");
  });
});

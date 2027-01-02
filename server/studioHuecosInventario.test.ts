import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { Tabs } from "../client/src/components/site/ExtraBlocks";
import { createBlock } from "../shared/pageBlocks";
import { leadsToContract, normalizePeriodConfig } from "../shared/priceRef";
import { normalizePosition, posCss } from "../shared/studio/position";
import { normalizeLook } from "../shared/studio/look";
import { lookCss } from "../shared/studio/lookCss";
import { tabStripCss } from "../shared/studio/tabStrip";
import { DEFAULT_WHATSAPP_BUTTON, parseWhatsappButtonConfig } from "../shared/whatsappButton";
import { whatsappButtonInput } from "./routers/whatsappButton";
import { normalizeBlocks } from "./_core/pageBlocks";

const helpers = { isColor: (v: unknown) => typeof v === "string" && /^(#[0-9a-f]{6}|primary|background)$/i.test(v), safeUrl: (v: unknown) => (typeof v === "string" ? v : "") };

describe("031: origen de la transformación en %", () => {
  it("cada eje sustituye al del punto elegido; sin ellos no cambia nada", () => {
    expect(posCss(normalizePosition({ desktop: { rotate: 5, originX: 60 } }), "x")).toContain("transform-origin:60% 50%!important");
    expect(posCss(normalizePosition({ desktop: { rotate: 5, origin: "tl", originY: 30 } }), "x")).toContain("transform-origin:0 30%!important");
    expect(posCss(normalizePosition({ desktop: { rotate: 5, originX: 500, originY: 0 } }), "x")).toContain("transform-origin:100% 0%!important");
    expect(posCss(normalizePosition({ desktop: { rotate: 5 } }), "x")).not.toContain("transform-origin");
    expect(normalizePosition({ desktop: { rotate: 5, originX: "url(x)" } })?.desktop).toEqual({ rotate: 5 });
  });
});

describe("048 y 052: Pestañas en móvil y marca de los puntos", () => {
  const base = createBlock("tabs").data;
  const items = base.items.map((t) => ({ ...t, bullets: "Uno" }));
  const html = (extra: object) => renderToStaticMarkup(createElement(Tabs, { d: { ...base, items, ...extra } as typeof base }));

  it("sin configurar, o con varias líneas, no se emite nada nuevo", () => {
    expect(html({})).not.toContain("overflow-x:auto");
    expect(html({ mobileSelector: "wrap" })).not.toContain("overflow-x:auto");
    expect(html({})).not.toMatch(/lucide-check[^>]*style=/);
  });
  it("tira deslizable solo en móvil, también con la lista lateral", () => {
    expect(html({ mobileSelector: "scroll" })).toContain("overflow-x:auto");
    expect(html({ mobileSelector: "scroll", layout: "side" })).toContain("overflow-x:auto");
    expect(html({ mobileSelector: "scroll", selector: "hide" })).not.toContain("overflow-x:auto");
    const css = tabStripCss("t1");
    expect(css.startsWith("@media ")).toBe(true);
    expect(css).toContain('[data-tabs="t1"]>div>[role="tablist"]{flex-direction:row!important;flex-wrap:nowrap!important');
  });
  it("la marca toma el color elegido y el servidor conserva ambas opciones", () => {
    expect(html({ bulletColor: "#ff0000" })).toMatch(/lucide-check[^>]*style="color:#ff0000"/);
    const block = createBlock("tabs");
    const [saved] = normalizeBlocks([{ ...block, data: { ...block.data, mobileSelector: "scroll", bulletColor: "#FF0000" } }]) as unknown as Array<{ data: Record<string, unknown> }>;
    expect(saved.data).toMatchObject({ mobileSelector: "scroll", bulletColor: "#ff0000" });
    const [bad] = normalizeBlocks([{ ...block, data: { ...block.data, mobileSelector: "url(x)", bulletColor: "red;}" } }]) as unknown as Array<{ data: Record<string, string> }>;
    expect(bad.data.mobileSelector || "").toBe("");
    expect(bad.data.bulletColor || "").toBe("");
  });
});

describe("073: desenfoque del elemento y cónico de hasta cuatro paradas", () => {
  it("admite 60 px y más", () => {
    expect(lookCss(normalizeLook({ base: { blur: 80 } }, helpers), "b1")).toContain("filter:blur(80px)");
  });
  it("3 y 4 paradas; con 2 sale como siempre", () => {
    const fill = { kind: "conic", color: "#111111", color2: "#222222", angle: 10, cx: 40, cy: 60 };
    const css = (extra: object) => lookCss(normalizeLook({ base: { fill: { ...fill, ...extra } } }, helpers), "b1");
    expect(css({})).toContain("conic-gradient(from 10deg at 40% 60%, #111111, #222222, #111111)");
    expect(css({ color3: "#333333", color4: "#444444" })).toContain("conic-gradient(from 10deg at 40% 60%, #111111, #222222, #333333, #444444, #111111)");
    expect(css({ color3: "url(x)", color4: "#444444" })).not.toContain("#444444");
    expect(normalizeLook({ base: { fill: { ...fill, kind: "linear", color3: "#333333" } } }, helpers)?.base?.fill).not.toHaveProperty("color3");
  });
});

describe("092: «Ver en detalle» en un plan no contratable", () => {
  const cfg = normalizePeriodConfig({ contractPath: "/alta" });
  it("distingue los destinos de contratación de los informativos", () => {
    for (const u of ["/contratacion?plan=x", "/de/contratacion", "/pagina/contratacion", "/de/pagina/contratacion", "/Alta/", "/prueba-gratuita", "https://pago.example.com/x", "//pago.example.com"]) expect(leadsToContract(u, cfg), u).toBe(true);
    for (const u of ["/planes/pro", "/de/funciones#detalle", "#detalle", "", "mailto:hola@example.com", "/contratacion-extra"]) expect(leadsToContract(u, cfg), u).toBe(false);
  });
});

describe("BE-34: icono propio del botón flotante de WhatsApp", () => {
  const svg = '<svg viewBox="0 0 24 24" onload="x()"><script>1</script><path d="M0 0h24v24z" fill="currentColor"/></svg>';
  it("se sanea como el resto; sin icono la configuración no cambia", () => {
    const saved = parseWhatsappButtonConfig(JSON.stringify({ iconSvg: svg })).iconSvg ?? "";
    expect(saved).toContain("<path");
    expect(saved).not.toMatch(/script|onload/);
    for (const iconSvg of ["", "<script>1</script>", 5]) expect(parseWhatsappButtonConfig(JSON.stringify({ iconSvg }))).toEqual(DEFAULT_WHATSAPP_BUTTON);
    expect(whatsappButtonInput.safeParse({ enabled: false, whatsapp: "", position: "right", messages: {}, iconSvg: svg }).success).toBe(true);
    expect(readFileSync("client/src/components/WhatsAppFloatingButton.tsx", "utf8")).toContain("svgDataUri(config.iconSvg, color)");
  });
});

describe("formulario a medida: la casilla con error anuncia su mensaje", () => {
  it("enlaza aria-describedby", () => {
    const src = readFileSync("client/src/components/site/StudioForm.tsx", "utf8");
    expect(src).toContain('aria-invalid={!!err || undefined} aria-describedby={common["aria-describedby"]} className="mt-0.5" />');
  });
});

// @vitest-environment node
/**
 * BE-16: la tipografía profesional debe llegar a las preguntas de los acordeones/FAQ (y a las pestañas).
 * Causa: los destinos de `typo` solo alcanzaban h1-h6/p/li…; la pregunta es un <span> dentro de <summary> y el
 * inspector leía el tamaño de un titular o respuesta, no de la pregunta (decía 20,52 px; la pregunta seguía en 16).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { normalizeBlocks } from "./_core/pageBlocks";
import { normalizeTypo, resolveTypo, sizeCss, typoCss, TYPO_TRIGGER_SELECTOR, type BlockTypo } from "../shared/studio/typo";
import { isPartColor, partCss } from "../shared/studio/parts";
import type { PageBlock } from "../shared/pageBlocks";

const H = { isColor: isPartColor, safeUrl: (v: unknown) => String(v ?? "") };
const faq = (id: string, extra: object = {}) => ({ id, type: "faq", data: { title: "Preguntas", items: [{ question: "¿Una?", answer: "Sí." }, { question: "¿Dos?", answer: "No." }] }, ...extra });
const accordion = (id: string, extra: object = {}) => ({ id, type: "accordion", data: { title: "A", items: [{ title: "Uno", text: "x" }] }, ...extra });
const TRIG = { fontSize: { v: 20.52, u: "px" }, weight: 700, lineHeight: { v: 1.4, u: "n" } };

describe("BE-16 destino «preguntas y pestañas»", () => {
  it("el CSS emitido apunta al summary con !important y acotado al bloque", () => {
    const css = typoCss({ id: "f1", typo: normalizeTypo({ trigger: TRIG }, H) as BlockTypo });
    expect(css).toContain(`[data-qr="f1"] ${TYPO_TRIGGER_SELECTOR}{`);
    expect(css).toContain("font-size:20.52px!important");
    expect(css).toContain("font-weight:700!important");
    expect(css).toContain("line-height:1.4!important");
    expect(TYPO_TRIGGER_SELECTOR).toContain("summary");
    expect(TYPO_TRIGGER_SELECTOR).toContain("[data-typo-trigger]");
  });
  it("«todo el texto» también alcanza a las preguntas", () => {
    const css = typoCss({ id: "f1", typo: normalizeTypo({ all: { fontSize: { v: 18, u: "px" } } }, H) as BlockTypo });
    expect(css).toMatch(/\[data-qr="f1"\] :is\([^)]*summary[^)]*\)\{font-size:18px!important/);
  });
  it("valor fluido (clamp) y por dispositivo", () => {
    const t = normalizeTypo({ trigger: { fontSize: { min: 16, max: 24, from: 360, to: 1280 }, mobile: { fontSize: { v: 17, u: "px" } } } }, H) as BlockTypo;
    const css = typoCss({ id: "f1", typo: t });
    expect(css).toContain(`font-size:${sizeCss({ min: 16, max: 24, from: 360, to: 1280 })}!important`);
    expect(css).toMatch(/@media \(max-width:767\.98px\)\{\[data-qr="f1"\] :is\(summary,\[data-typo-trigger\]\)\{font-size:17px!important/);
    expect(resolveTypo(t, "trigger", "mobile").fontSize).toEqual({ v: 17, u: "px" });
  });
  it("sin typo no cambia nada y las partes de cada pregunta siguen ganando", () => {
    expect(typoCss({ id: "f1" })).toBe("");
    const b = normalizeBlocks([faq("f1", { typo: { trigger: TRIG }, parts: { "items.0.question": { type: { fontSize: { v: 30, u: "px" } } } } })])[0] as PageBlock;
    const css = typoCss(b) + partCss(b);
    expect(css).toContain('[data-qr="f1"] [data-part="items.0.question"]{font-size:30px!important');
  });
  it("persistencia: el destino sobrevive a normalizar y volver a normalizar (ida y vuelta)", () => {
    const b = normalizeBlocks([accordion("a1", { typo: { trigger: TRIG, title: { weight: 600 } } })])[0] as PageBlock;
    expect(b.typo?.trigger?.fontSize).toEqual({ v: 20.52, u: "px" });
    const back = normalizeBlocks([JSON.parse(JSON.stringify(b))])[0] as PageBlock;
    expect(back.typo).toEqual(b.typo);
    expect(typoCss(back)).toBe(typoCss(b));
  });
});

describe("BE-16 marcado de los componentes (el render completo necesita router; se comprueba la fuente)", () => {
  const src = (f: string) => readFileSync(f, "utf8");
  it("FAQ y acordeón pintan la pregunta dentro de un summary y las pestañas llevan data-typo-trigger", () => {
    const view = src("client/src/components/site/PageBlocksView.tsx");
    expect(view).toMatch(/<summary[\s\S]{0,400}?<\/summary>/);
    expect(view).toMatch(/<summary[\s\S]{0,400}?<Txt k=\{`items\.\${i}\.question`\}/);
    expect(view).toMatch(/<summary[\s\S]{0,500}?<Txt k=\{`items\.\${i}\.title`\}/);
    expect(src("client/src/components/site/ExtraBlocks.tsx")).toContain("data-typo-trigger");
    expect(src("client/src/components/admin/studio/TypographyEditor.tsx")).toContain("trigger: \"summary,[data-typo-trigger]\"");
  });
});

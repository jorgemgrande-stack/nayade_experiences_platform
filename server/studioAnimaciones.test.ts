import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { ANIM_LIMITS, animCss, animProgress, normalizeAnim, parallaxOffset, scrollProgress, valueAt, ANIM_PRESETS } from "../shared/studio/anim";
import type { PageBlock } from "../shared/pageBlocks";

const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "A", html: "<p>x</p>", align: "left" }, ...extra });
const H = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v), safeUrl: (v: unknown) => String(v ?? "") };
const base = { keyframes: [{ at: 0, opacity: 0, y: 40 }, { at: 100, opacity: 1, y: 0 }], timing: { duration: 800, delay: 100, easing: "ease-out" } };

describe("ES-042 modelo de animaciones", () => {
  it("conserva una línea de tiempo válida y ordena los fotogramas", () => {
    const a = normalizeAnim({ ...base, keyframes: [{ at: 100, opacity: 1 }, { at: 0, opacity: 0 }, { at: 50, scale: 1.2 }] }, H)!;
    expect(a.keyframes!.map((k) => k.at)).toEqual([0, 50, 100]);
  });
  it("descarta propiedades fuera de la lista cerrada, valores no numéricos y colores inseguros", () => {
    const a = normalizeAnim({ ...base, keyframes: [{ at: 0, opacity: 0, evil: "x", bg: "red;}body{" }, { at: 100, x: "10;}", bg: "#ff0000" }] }, H)!;
    expect(JSON.stringify(a)).not.toContain("evil");
    expect(JSON.stringify(a)).not.toContain("body{");
    expect(a.keyframes![1]).toEqual({ at: 100, bg: "#ff0000" });
  });
  it("acota números, duraciones y cantidad de fotogramas", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ at: i * 2, opacity: 0.5 }));
    const a = normalizeAnim({ keyframes: many, timing: { duration: 9e9, delay: -5, easing: "raro" }, iterations: 999 }, H)!;
    expect(a.keyframes!.length).toBe(ANIM_LIMITS.keyframes);
    expect(a.timing).toEqual({ duration: ANIM_LIMITS.durationMax, delay: 0, easing: "ease-out" });
    expect(a.iterations).toBe(ANIM_LIMITS.iterations);
    expect(normalizeAnim({ keyframes: [{ at: 0, x: 99999 }, { at: 1, x: -99999 }] }, H)!.keyframes!.map((k) => k.x)).toEqual([2000, -2000]);
  });
  it("sin nada útil no guarda nada (las páginas existentes no cambian)", () => {
    expect(normalizeAnim(undefined, H)).toBeUndefined();
    expect(normalizeAnim({}, H)).toBeUndefined();
    expect(normalizeAnim({ keyframes: [{ at: 0, opacity: 1 }] }, H)).toBeUndefined();
    expect(normalizeBlocks([text("a")])[0].anim).toBeUndefined();
  });
  it("el disparador por estado exige una clave válida", () => {
    expect(normalizeAnim({ ...base, trigger: "state", stateKey: "mala clave!" }, H)!.trigger).toBeUndefined();
    const ok = normalizeAnim({ ...base, trigger: "state", stateKey: "menu", stateIs: "abierto" }, H)!;
    expect(ok).toMatchObject({ trigger: "state", stateKey: "menu", stateIs: "abierto" });
  });
  it("parallax y trazado solos son válidos y acotados", () => {
    expect(normalizeAnim({ parallax: 500 }, H)).toEqual({ parallax: 100 });
    expect(normalizeAnim({ draw: { duration: 1000 } }, H)!.draw).toEqual({ duration: 1000, delay: 0, easing: "ease-out" });
  });
  it("todos los ejemplos listos son válidos tal cual", () => {
    for (const p of ANIM_PRESETS) expect(normalizeAnim(p.anim, H), p.key).toBeTruthy();
  });
});

describe("ES-042 CSS generado", () => {
  const a = normalizeAnim(base, H)!;
  it("solo usa números y selectores acotados a [data-qr=id]", () => {
    const css = animCss("blk_1", a);
    expect(css).toContain('[data-qr="blk_1"]');
    expect(css).toContain("@keyframes qa-blk_1");
    expect(css).toContain("transform:translate(0px,40px)");
    expect(css).toContain("@media (prefers-reduced-motion:reduce)");
    expect(css).toContain("animation:none!important");
  });
  it("rechaza un id con caracteres peligrosos", () => {
    expect(animCss('x"]{}*{', a)).toBe("");
  });
  it("un color en un fotograma queda sin llaves ni punto y coma", () => {
    const css = animCss("b", normalizeAnim({ keyframes: [{ at: 0, bg: "#112233" }, { at: 100, bg: "#abcdef" }], timing: { duration: 500, delay: 0, easing: "linear" } }, H)!);
    expect(css).toContain("background-color:#112233");
  });
  it("al aparecer arranca en pausa; al cargar y por scroll no usan el mismo modelo", () => {
    expect(animCss("b", a)).toContain("paused");
    expect(animCss("b", a)).toContain('[data-qr="b"][data-qa="on"]{animation-play-state:running}');
    expect(animCss("b", { ...a, trigger: "load" })).not.toContain("both paused");
    expect(animCss("b", { ...a, trigger: "scroll" })).toContain("var(--qa-p,0)");
    expect(animCss("b", { ...a, trigger: "state", stateKey: "k" })).toContain(":not([data-qa=\"on\"]){animation:none}");
  });
  it("repeticiones infinitas y dirección salen de la lista cerrada", () => {
    const css = animCss("b", { ...a, iterations: 0, direction: "alternate" });
    expect(css).toContain("infinite alternate");
  });
  it("parallax y trazado SVG generan solo CSS acotado y se anulan con reduced-motion", () => {
    const css = animCss("b", { parallax: 30, draw: { duration: 900, delay: 0, easing: "linear" } });
    expect(css).toContain("translate:0 calc(var(--qa-py,0) * 1px)");
    expect(css).toContain("stroke-dashoffset");
    expect(css).toMatch(/prefers-reduced-motion:reduce\)\{.*stroke-dashoffset:0!important/);
  });
  it("sin animación no hay CSS", () => {
    expect(animCss("b", undefined)).toBe("");
    expect(animCss("b", {})).toBe("");
  });
  it("la prueba en el lienzo fuerza la marcha", () => {
    expect(animCss("b", a, { force: true })).toContain("running");
  });
});

describe("ES-042 cálculos de scroll y valores", () => {
  it("progreso por pantalla acotado y tramo configurable", () => {
    expect(scrollProgress(800, 200, 800)).toBe(0);
    expect(scrollProgress(-200, 200, 800)).toBe(1);
    expect(scrollProgress(300, 200, 800)).toBeCloseTo(0.5);
    expect(animProgress({ scrollFrom: 25, scrollTo: 75 }, 0.5)).toBeCloseTo(0.5);
    expect(animProgress({ scrollFrom: 25, scrollTo: 75 }, 0.1)).toBe(0);
  });
  it("parallax centrado en la mitad y proporcional", () => {
    expect(parallaxOffset(50, 0.5)).toBe(0);
    expect(parallaxOffset(50, 1)).toBe(100);
    expect(parallaxOffset(-50, 1)).toBe(-100);
  });
  it("valor interpolado entre fotogramas", () => {
    const f = normalizeAnim(base, H)!.keyframes!;
    expect(valueAt(f, "y", 50)).toBe(20);
    expect(valueAt(f, "scale", 50)).toBeUndefined();
  });
});

describe("ES-042 persistencia", () => {
  it("sobrevive a la publicación (fila) y vuelve igual", () => {
    const [b] = normalizeBlocks([text("a", { anim: { ...base, trigger: "scroll", scrollFrom: 10, scrollTo: 90, iterations: 3, direction: "alternate", parallax: 20, draw: { duration: 700, delay: 50, easing: "linear" } } })]);
    expect(b.anim).toBeTruthy();
    const back = rowToBlock(blockToRowData(b)) as PageBlock;
    expect(back.anim).toEqual(b.anim);
  });
  it("un bloque sin animación no gana la clave tras la ida y vuelta", () => {
    const [b] = normalizeBlocks([text("a")]);
    expect((rowToBlock(blockToRowData(b)) as PageBlock).anim).toBeUndefined();
  });
});

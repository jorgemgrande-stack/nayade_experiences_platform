import { describe, expect, it } from "vitest";
import { normalizeBlocks } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { applyAction, effectiveBlock, interactionProblems, stateTriggered, openPanels, type IxBlockInfo } from "../shared/studio/interactions";
import { stateIs, parseOpen, STATE_KEY_RE } from "../shared/studio/ixState";
import { effectiveVecStyle, normalizeVector, vectorEmits } from "../shared/studio/vector";
import { animCss, animKeyframesCss, animMotionCss, hasMotionPath, normalizeAnim } from "../shared/studio/anim";
import { normalizeMotionPath, parseMotionPath, pointAlong } from "../shared/studio/motionPath";
import type { PageBlock } from "../shared/pageBlocks";

const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "A", html: "<p>x</p>", align: "left" }, ...extra });
const accordion = (id: string, extra: object = {}, data: object = {}) => ({ id, type: "accordion", data: { title: "", items: [{ title: "a", text: "1" }, { title: "b", text: "2" }, { title: "c", text: "3" }], ...data }, ...extra });
const H = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v), safeUrl: (v: unknown) => String(v ?? "") };

describe("ES-038 cierre: eventos, paneles y estados", () => {
  it("el evento «al cambiar una selección» se conserva con su valor y su estado de destino", () => {
    const [b] = normalizeBlocks([text("a", { interact: { on: [{ on: "change", is: "rojo", key: "color", do: [{ kind: "show", target: "x" }] }, { on: "change", do: [{ kind: "hide", target: "x" }] }] } })]);
    expect(b.interact?.on?.[0]).toMatchObject({ on: "change", is: "rojo", key: "color" });
    expect(b.interact?.on?.[1].is).toBeUndefined();
  });
  it("las reglas de estado y las reacciones admiten claves de pestañas, acordeones y selección", () => {
    for (const k of ["tab:t1", "open:ac1", "sel:b1", "play:x", "pause:x", "libre"]) expect(STATE_KEY_RE.test(k), k).toBe(true);
    expect(STATE_KEY_RE.test("evil:x")).toBe(false);
    const [b] = normalizeBlocks([text("a", { interact: { on: [{ on: "state", key: "tab:t1", is: "2", do: [{ kind: "show", target: "x" }] }], react: [{ key: "open:ac1", is: "0", hidden: true }] } })]);
    expect(b.interact?.on?.[0]).toMatchObject({ key: "tab:t1", is: "2" });
    expect(b.interact?.react?.[0].key).toBe("open:ac1");
    const rule = b.interact!.on![0];
    expect(stateTriggered({}, { "tab:t1": "2" }, rule)).toBe(true);
    expect(stateTriggered({ "tab:t1": "2" }, { "tab:t1": "2" }, rule)).toBe(false);
    expect(stateTriggered({ "tab:t1": "2" }, { "tab:t1": "1" }, rule)).toBe(false);
  });
  it("abrir, cerrar y alternar un panel de un acordeón por acción", () => {
    const map = new Map<string, IxBlockInfo>([["ac1", accordion("ac1") as unknown as IxBlockInfo]]);
    let s = applyAction({}, { kind: "openPanel", target: "ac1", index: 1 }, map);
    expect(s["open:ac1"]).toBe("1");
    s = applyAction(s, { kind: "openPanel", target: "ac1", index: 2 }, map);
    expect(s["open:ac1"]).toBe("1,2");
    s = applyAction(s, { kind: "closePanel", target: "ac1", index: 1 }, map);
    expect(s["open:ac1"]).toBe("2");
    s = applyAction(s, { kind: "togglePanel", target: "ac1", index: 2 }, map);
    expect(s["open:ac1"]).toBe("");
    s = applyAction(s, { kind: "togglePanel", target: "ac1", index: 0 }, map);
    expect(s["open:ac1"]).toBe("0");
    expect(applyAction({}, { kind: "openPanel", target: "ac1" }, map)["open:ac1"]).toBe("0,1,2");
    expect(applyAction({ "open:ac1": "0,1" }, { kind: "closePanel", target: "ac1" }, map)["open:ac1"]).toBe("");
  });
  it("un acordeón exclusivo solo deja abierto un apartado y el estado inicial cuenta «abrir el primero»", () => {
    const ac = accordion("ac1", {}, { exclusive: "on", firstOpen: "on" });
    const map = new Map<string, IxBlockInfo>([["ac1", ac as unknown as IxBlockInfo]]);
    expect(openPanels({}, "ac1", map.get("ac1"))).toEqual([0]);
    expect(applyAction({}, { kind: "openPanel", target: "ac1", index: 2 }, map)["open:ac1"]).toBe("2");
    expect(applyAction({}, { kind: "togglePanel", target: "ac1", index: 0 }, map)["open:ac1"]).toBe("");
  });
  it("estado abierto / cerrado: «2» significa que el apartado 3 está abierto; vacío, todo cerrado", () => {
    expect(stateIs({ "open:a": "0,2" }, "open:a", "2")).toBe(true);
    expect(stateIs({ "open:a": "0,2" }, "open:a", "1")).toBe(false);
    expect(stateIs({}, "open:a", "")).toBe(true);
    expect(stateIs({ "open:a": "1" }, "open:a", "")).toBe(false);
    expect(parseOpen("2, 0,x,2")).toEqual([0, 2]);
    expect(stateIs({ k: "1" }, "k", "1")).toBe(true);
  });
  it("seleccionar, ejecutar y pausar una animación por acción", () => {
    let s = applyAction({}, { kind: "select", target: "b", value: "toggle" });
    expect(s["sel:b"]).toBe("1");
    s = applyAction(s, { kind: "select", target: "b", value: "toggle" });
    expect(s["sel:b"]).toBeUndefined();
    expect(applyAction({}, { kind: "select", target: "b", value: "on" })["sel:b"]).toBe("1");
    expect(applyAction({ "sel:b": "1" }, { kind: "select", target: "b", value: "off" })["sel:b"]).toBeUndefined();
    s = applyAction({}, { kind: "playAnim", target: "b" });
    s = applyAction(s, { kind: "playAnim", target: "b" });
    expect(s["play:b"]).toBe("2");
    expect(applyAction({}, { kind: "pauseAnim", target: "b" })["pause:b"]).toBe("1");
    expect(applyAction({ "pause:b": "1" }, { kind: "resumeAnim", target: "b" })["pause:b"]).toBeUndefined();
  });
  it("las acciones nuevas se sanean y se validan sus destinos", () => {
    const bs = normalizeBlocks([
      accordion("ac1"),
      text("t1"),
      text("a", { interact: { on: [{ on: "click", do: [{ kind: "togglePanel", target: "t1", index: 1 }, { kind: "openPanel", target: "ac1" }, { kind: "playAnim", target: "t1" }, { kind: "select", target: "a", value: "raro" }, { kind: "openPanel" }] }] } }),
    ]);
    const acts = bs[2].interact!.on![0].do;
    expect(acts).toHaveLength(4);
    expect(acts[0]).toMatchObject({ kind: "togglePanel", index: 1 });
    expect(acts[1].index).toBeUndefined();
    expect(acts[3]).toMatchObject({ kind: "select", value: "toggle" });
    const problems = interactionProblems(bs as PageBlock[]);
    expect(problems.some((p) => p.code === "panel-target")).toBe(true);
    expect(problems.some((p) => p.code === "anim-target")).toBe(true);
  });
  it("una reacción cambia también estilos y efectos, tipografía, posición y dimensiones, con el mismo saneado", () => {
    const [b] = normalizeBlocks([text("a", {
      look: { base: { opacity: 80, fill: { kind: "solid", color: "#112233", alpha: 100 } } },
      interact: { react: [{ key: "sel:a", is: "1", look: { base: { opacity: 40 } }, typo: { all: { color: "#ff0000" } }, pos: { desktop: { rotate: 5, scale: 1.2 } } }] },
    })]);
    const r = b.interact!.react![0];
    expect(r.look).toEqual({ base: { opacity: 40 } });
    expect(r.typo).toEqual({ all: { color: "#ff0000" } });
    expect(r.pos).toEqual({ desktop: { rotate: 5, scale: 1.2 } });
    const on = effectiveBlock(b, { "sel:a": "1" }) as PageBlock & { look?: { base?: { opacity?: number; fill?: unknown } }; typo?: unknown };
    expect(on.look?.base?.opacity).toBe(40);
    expect(on.look?.base?.fill).toBeTruthy();
    expect(on.typo).toEqual({ all: { color: "#ff0000" } });
    expect((effectiveBlock(b, {}) as typeof on).look?.base?.opacity).toBe(80);
  });
  it("una reacción no puede colar valores inseguros en estilos o tipografía", () => {
    const [b] = normalizeBlocks([text("a", { interact: { react: [{ key: "s", is: "1", typo: { all: { color: "red;}x{" } }, look: { base: { fill: { kind: "solid", color: "javascript:1" } } } }] } })]);
    expect(JSON.stringify(b.interact ?? {})).not.toContain("red;");
    expect(JSON.stringify(b.interact ?? {})).not.toContain("javascript");
  });
  it("persistencia: ida y vuelta por la fila publicada", () => {
    const [b] = normalizeBlocks([text("a", { interact: { on: [{ on: "change", is: "x", key: "k", do: [{ kind: "togglePanel", target: "ac1", index: 0 }] }], react: [{ key: "open:ac1", is: "0", look: { base: { opacity: 30 } } }] } })]);
    const back = rowToBlock(blockToRowData(b as never) as never);
    expect(JSON.stringify((back as PageBlock).interact)).toBe(JSON.stringify(b.interact));
  });
  it("un bloque sin las propiedades nuevas no cambia", () => {
    const [b] = normalizeBlocks([text("a", { interact: { on: [{ on: "click", do: [{ kind: "show", target: "x" }] }], react: [{ key: "s", is: "1", style: { bgColor: "#00ff00", background: "color" } }] } })]);
    expect(b.interact).toEqual({ on: [{ id: "r1", on: "click", do: [{ kind: "show", target: "x" }] }], react: [{ key: "s", is: "1", style: { bgColor: "#00ff00", background: "color" } }] });
  });
});

describe("ES-038 conexión gráfica: estado seleccionado y eventos de formas", () => {
  const h = { isColor: (v: unknown) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) };
  it("un conector cambia de estilo según la pestaña activa, el apartado abierto o la selección", () => {
    const v = normalizeVector({ connectors: [{ id: "c", from: "a", to: "b", style: { stroke: "#111111" }, react: [{ key: "tab:t1", is: "1", style: { stroke: "#ff0000", width: 5 } }, { key: "sel:a", is: "1", style: { stroke: "#00ff00" } }, { key: "open:ac1", is: "0", style: { width: 8 } }] }] }, h)!;
    const c = v.connectors![0];
    expect(c.react).toHaveLength(3);
    expect(effectiveVecStyle(c.style, c.react, {}).stroke).toBe("#111111");
    expect(effectiveVecStyle(c.style, c.react, { "tab:t1": "1" })).toMatchObject({ stroke: "#ff0000", width: 5 });
    expect(effectiveVecStyle(c.style, c.react, { "sel:a": "1" }).stroke).toBe("#00ff00");
    expect(effectiveVecStyle(c.style, c.react, { "open:ac1": "0,2" }).width).toBe(8);
  });
  it("formas y conectores originan eventos: ponen un estado al pulsar o al pasar el cursor", () => {
    const v = normalizeVector({
      shapes: [{ id: "s", kind: "rect", x: 1, y: 1, w: 10, h: 10, emit: { key: "tab:t1", value: "2", on: "click", label: "Ir a la pestaña 3" } }],
      connectors: [{ id: "c", from: "a", to: "b", emit: { key: "ver", value: "x", on: "hover" } }, { id: "d", from: "a", to: "b", emit: { key: "mal clave!", value: "x" } }],
    }, h)!;
    expect(v.shapes![0].emit).toEqual({ key: "tab:t1", value: "2", on: "click", label: "Ir a la pestaña 3" });
    expect(v.connectors![0].emit).toEqual({ key: "ver", value: "x", on: "hover" });
    expect(v.connectors![1].emit).toBeUndefined();
    expect(vectorEmits(v)).toBe(true);
    expect(vectorEmits(undefined)).toBe(false);
  });
});

describe("ES-042 cierre: sombras, degradados, color, trayectoria, pausa, final y dispositivos", () => {
  const frames = [{ at: 0, shadow: { x: 0, y: 0, blur: 0, color: "#000000", alpha: 0 }, gradient: { from: "#ff0000", to: "#0000ff", angle: 0 }, color: "#111111" }, { at: 100, shadow: { x: 0, y: 12, blur: 24, color: "#000000", alpha: 40 }, gradient: { from: "#00ff00", to: "#ffff00", angle: 180 }, color: "#ffffff" }];
  const rich = normalizeAnim({ keyframes: frames, timing: { duration: 900, delay: 0, easing: "ease" } }, H)!;
  it("conserva sombra, degradado y color y descarta lo inseguro", () => {
    expect(rich.keyframes![1].shadow).toEqual({ x: 0, y: 12, blur: 24, color: "#000000", alpha: 40 });
    expect(rich.keyframes![0].gradient).toEqual({ from: "#ff0000", to: "#0000ff", angle: 0 });
    const bad = normalizeAnim({ keyframes: [{ at: 0, color: "red;}x{", shadow: { color: "url(x)" }, opacity: 0 }, { at: 100, gradient: { from: "#fff", to: "#000000" }, opacity: 1 }], timing: { duration: 500 } }, H)!;
    expect(JSON.stringify(bad)).not.toContain("red");
    expect(JSON.stringify(bad)).not.toContain("url(");
    expect(bad.keyframes![0].shadow).toBeUndefined();
    expect(bad.keyframes![1].gradient).toBeUndefined();
  });
  it("CSS: sombra que sigue al contenido, degradado interpolable, color del texto", () => {
    const css = animCss("b", rich);
    expect(css).toContain("drop-shadow(0px 12px 24px rgba(0,0,0,0.4))");
    expect(css).toContain("@property --qa-g1");
    expect(css).toContain("--qa-ga:180deg");
    expect(css).toContain("linear-gradient(var(--qa-ga),var(--qa-g1),var(--qa-g2))");
    expect(css).toContain("color:#ffffff");
    expect(css).toContain("@media (prefers-reduced-motion:reduce)");
  });
  it("las propiedades de un fotograma se separan con punto y coma (varias a la vez)", () => {
    const css = animKeyframesCss("b", normalizeAnim({ keyframes: [{ at: 0, opacity: 0, y: 20, bg: "#112233" }, { at: 100, opacity: 1, y: 0, bg: "#445566" }], timing: { duration: 500 } }, H)!);
    expect(css).toContain("0%{opacity:0;transform:translate(0px,20px);background-color:#112233}");
  });
  it("trayectoria: trazado seguro, muestreo y movimiento relativo al punto de partida", () => {
    expect(normalizeMotionPath("M0 0 C60 -120 180 -120 240 0")).toBeTruthy();
    expect(normalizeMotionPath("M0 0 A10 10 0 0 1 20 20")).toBeUndefined();
    expect(normalizeMotionPath("M0 0 <script>")).toBeUndefined();
    expect(normalizeMotionPath("L0 0 L10 10")).toBeUndefined();
    expect(normalizeMotionPath("M5 5 L5 5")).toBeUndefined();
    const pts = parseMotionPath("M10 10 L110 10 L110 110")!;
    expect(pointAlong(pts, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAlong(pts, 0.5)).toEqual({ x: 100, y: 0 });
    expect(pointAlong(pts, 1)).toEqual({ x: 100, y: 100 });
  });
  it("una animación con trayectoria genera la animación de movimiento (translate) junto a la principal", () => {
    const a = normalizeAnim({ path: "M0 0 L200 0", keyframes: [{ at: 0, along: 0, opacity: 0 }, { at: 100, along: 100, opacity: 1 }], timing: { duration: 1000, delay: 0, easing: "linear" } }, H)!;
    expect(hasMotionPath(a)).toBe(true);
    const m = animMotionCss("b", a);
    expect(m).toContain("0%{translate:0px 0px}");
    expect(m).toContain("50%{translate:100px 0px}");
    expect(m).toContain("100%{translate:200px 0px}");
    const css = animCss("b", a);
    expect(css).toContain("qm-b 1000ms linear");
    expect(css).toContain("translate:none!important");
    expect(normalizeAnim({ path: "M0 0 L200 0", keyframes: [{ at: 0, opacity: 0 }, { at: 100, opacity: 1 }], timing: { duration: 500 } }, H)!.path).toBeUndefined();
  });
  it("con aceleración, el avance es menor al principio y llega entero al final", () => {
    const a = normalizeAnim({ path: "M0 0 L200 0", keyframes: [{ at: 0, along: 0 }, { at: 100, along: 100 }], timing: { duration: 1000, delay: 0, easing: "ease-in" } }, H)!;
    const m = animMotionCss("b", a);
    expect(Number(/25%\{translate:([\d.]+)px/.exec(m)![1])).toBeLessThan(50);
    expect(m).toContain("100%{translate:200px 0px}");
  });
  it("pausa, control y final: se guardan, y el CSS lo refleja", () => {
    const a = normalizeAnim({ ...rich, pauseOnHover: true, control: true, end: "reset", trigger: "load" }, H)!;
    expect(a).toMatchObject({ pauseOnHover: true, control: true, end: "reset" });
    const css = animCss("b", a);
    expect(css).toContain('[data-qr="b"][data-qp="paused"]{animation-play-state:paused!important}');
    expect(css).toContain('@media (hover:hover){[data-qr="b"]:hover{animation-play-state:paused!important}}');
    expect(css).toContain("backwards");
    expect(normalizeAnim({ ...rich, end: "otra", control: "si" }, H)!.end).toBeUndefined();
    expect(normalizeAnim({ ...rich, control: "si" }, H)!.control).toBeUndefined();
  });
  it("por dispositivo: sin animación o con otra duración y retardo; sin `dev` no cambia nada", () => {
    const base = normalizeAnim({ keyframes: [{ at: 0, opacity: 0 }, { at: 100, opacity: 1 }], timing: { duration: 800, delay: 100, easing: "ease" } }, H)!;
    const a = normalizeAnim({ ...base, dev: { mobile: { off: true }, tablet: { duration: 300, delay: 0 }, desktop: { off: true } } }, H)!;
    expect(a.dev).toEqual({ mobile: { off: true }, tablet: { duration: 300, delay: 0 } });
    const css = animCss("b", a);
    expect(css).toContain('@media (max-width:767.98px){[data-qr="b"]{animation:none!important');
    expect(css).toContain('@media (min-width:768px) and (max-width:1023.98px){[data-qr="b"]{animation-duration:300ms}[data-qr="b"]{animation-delay:0ms}}');
    expect(animCss("b", base)).not.toContain("max-width");
  });
  it("cabezal del editor: la animación queda quieta en el punto elegido", () => {
    const css = animCss("b", rich, { scrub: 0.25 });
    expect(css).toContain("-225ms 1 normal both paused");
    expect(css).not.toContain("[data-qp");
    expect(animCss("b", rich, { scrub: 7 })).toContain("-900ms");
  });
  it("lo ya guardado no cambia: mismo CSS que antes para una animación simple", () => {
    const a = normalizeAnim({ keyframes: [{ at: 0, opacity: 0, y: 40 }, { at: 100, opacity: 1, y: 0 }], timing: { duration: 800, delay: 100, easing: "ease-out" }, trigger: "load" }, H)!;
    const css = animCss("b", a);
    expect(css.startsWith('@keyframes qa-b{0%{opacity:0;transform:translate(0px,40px)}100%{opacity:1;transform:translate(0px,0px)}}[data-qr="b"]{animation:qa-b 800ms cubic-bezier(0.22, 0.61, 0.36, 1) 100ms 1 normal both}')).toBe(true);
    expect(css).not.toContain("@property");
    expect(css).not.toContain("qm-");
  });
  it("persistencia de la animación con las propiedades nuevas", () => {
    const [b] = normalizeBlocks([text("a", { anim: { ...rich, pauseOnHover: true, end: "reset", dev: { mobile: { off: true } } } })]);
    const back = rowToBlock(blockToRowData(b as never) as never) as PageBlock;
    expect(JSON.stringify(back.anim)).toBe(JSON.stringify(b.anim));
    expect(back.anim?.keyframes?.[0].shadow).toBeTruthy();
  });
});

describe("ES-042 cierre: animaciones encadenadas y secuencias coordinadas", () => {
  const kf = { keyframes: [{ at: 0, opacity: 0 }, { at: 100, opacity: 1 }], timing: { duration: 500, delay: 100, easing: "linear" } };
  it("«después de otra animación» se conserva solo con un destino válido y suma su retraso", () => {
    const a = normalizeAnim({ ...kf, trigger: "after", after: { id: "ab", delay: 300 } }, H)!;
    expect(a.trigger).toBe("after");
    expect(a.after).toEqual({ id: "ab", delay: 300 });
    expect(normalizeAnim({ ...kf, trigger: "after", after: { id: "mal id!" } }, H)!.trigger).toBeUndefined();
    expect(normalizeAnim({ ...kf, trigger: "after" }, H)!.after).toBeUndefined();
    const css = animCss("b", a);
    expect(css).toContain("400ms 1 normal both paused");
    expect(css).toContain(':not([data-qa="on"]){animation:none}');
  });
  it("secuencia coordinada: orden × escalonado como retraso, y solo con claves válidas", () => {
    const a = normalizeAnim({ ...kf, seq: { group: "hero", order: 3, stagger: 150 } }, H)!;
    expect(a.seq).toEqual({ group: "hero", order: 3, stagger: 150 });
    expect(animCss("b", { ...a, trigger: "load" })).toContain("550ms 1 normal both");
    expect(normalizeAnim({ ...kf, seq: { group: "mal grupo!", order: 1, stagger: 1 } }, H)!.seq).toBeUndefined();
    expect(animCss("b", normalizeAnim(kf, H)!)).toContain("100ms 1 normal both paused");
  });
  it("las cadenas rotas o circulares se detectan antes de publicar", () => {
    const mk = (id: string, after?: string) => text(id, { anim: { ...kf, ...(after ? { trigger: "after", after: { id: after } } : {}) } });
    const ok = normalizeBlocks([mk("a"), mk("b", "a"), mk("c", "b")]);
    expect(interactionProblems(ok as PageBlock[]).filter((p) => p.code.startsWith("anim-chain"))).toEqual([]);
    const cyc = normalizeBlocks([mk("a", "b"), mk("b", "a")]);
    expect(interactionProblems(cyc as PageBlock[]).some((p) => p.code === "anim-chain-cycle")).toBe(true);
    const self = normalizeBlocks([mk("a", "a")]);
    expect(interactionProblems(self as PageBlock[]).some((p) => p.code === "anim-chain-cycle")).toBe(true);
    const miss = normalizeBlocks([mk("a", "zz")]);
    expect(interactionProblems(miss as PageBlock[]).some((p) => p.code === "anim-chain-missing")).toBe(true);
  });
  it("persistencia de cadena y secuencia", () => {
    const [b] = normalizeBlocks([text("a", { anim: { ...kf, trigger: "after", after: { id: "x", delay: 50 }, seq: { group: "g", order: 1, stagger: 100 } } })]);
    const back = rowToBlock(blockToRowData(b as never) as never) as PageBlock;
    expect(back.anim).toMatchObject({ trigger: "after", after: { id: "x", delay: 50 }, seq: { group: "g", order: 1, stagger: 100 } });
  });
  it("una reacción puede cambiar dimensiones y los estados visuales (hover, activo, deshabilitado)", () => {
    const [b] = normalizeBlocks([text("a", { interact: { react: [{ key: "sel:a", is: "1", box: { desktop: { w: { kind: "len", len: { v: 50, u: "%" } } } }, look: { hover: { opacity: 70 }, disabled: { opacity: 30 } } }] } })]);
    const r = b.interact!.react![0];
    expect(r.box).toBeTruthy();
    expect(r.look).toEqual({ hover: { opacity: 70 }, disabled: { opacity: 30 } });
  });
});

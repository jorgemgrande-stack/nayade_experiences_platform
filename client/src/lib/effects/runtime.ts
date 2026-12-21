/**
 * Motor de efectos de Elephant Studio (API de animaciones del navegador). Solo se carga en las páginas que tienen
 * efectos. Esquema y fotogramas: shared/studio/effects.ts.
 *
 * Los movimientos usan `translate`, `scale` y `rotate` con composición «add»: la entrada, el ratón, el scroll y el
 * puntero se suman sobre el mismo elemento sin pisarse. Sin movimiento (`reduced`) solo quedan las acciones que dan
 * acceso a contenido (mostrar un panel, girar una tarjeta), sin animar.
 */
import type { PageBlock } from "@shared/pageBlocks";
import {
  FX_EASING_CSS, framesFor, optionsFor, scrollProgress, sequenceStarts,
  groupMembers, type BlockEffect, type FxFrame, type FxOptions, type FxPart,
} from "@shared/studio/effects";

export interface FxRuntimeOptions {
  device: "desktop" | "tablet" | "mobile";
  reduced: boolean;
  labels: { pause: string; play: string };
}

export interface FxRuntime {
  destroy(): void;
  /** ¿Siguen en la página los elementos sobre los que se montó? Si React rehízo el HTML tras el montaje, no. */
  intact(): boolean;
  /** Reproduce los efectos de un bloque en orden; con `step`, los anteriores ya terminados y solo ese en marcha */
  play(blockId: string, step?: number, effectId?: string): void;
}

interface Step { e: BlockEffect; o: FxOptions; owner: HTMLElement; targetBlock: HTMLElement; targets: HTMLElement[] }

const PART_FALLBACK: Partial<Record<FxPart, string>> = {
  title: "h1,h2", text: "p", image: 'img:not([aria-hidden="true"])', button: '[data-slot="button"]',
};

export function partsOf(block: HTMLElement, part: FxPart): HTMLElement[] {
  if (part === "self") return [block];
  const marked = Array.from(block.querySelectorAll<HTMLElement>(`[data-fx="${part}"]`));
  if (marked.length || !PART_FALLBACK[part]) return marked;
  return Array.from(block.querySelectorAll<HTMLElement>(PART_FALLBACK[part]!));
}

const ADDITIVE = ["translate", "scale", "rotate", "transformOrigin"];

/** Separa lo que se suma (movimiento) de lo que se sustituye (opacidad, color, recorte…) */
function animate(el: HTMLElement, frames: FxFrame[], timing: KeyframeAnimationOptions): Animation[] {
  if (!el.animate || !frames.length) return [];
  const split = (additive: boolean) => frames.map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k === "offset" || ADDITIVE.includes(k) === additive)));
  const has = (list: Array<Record<string, unknown>>) => list.some((f) => Object.keys(f).some((k) => k !== "offset" && k !== "transformOrigin"));
  const out: Animation[] = [];
  const move = split(true);
  const paint = split(false);
  if (has(move)) out.push(el.animate(move as Keyframe[], { ...timing, composite: "add" }));
  if (has(paint)) out.push(el.animate(paint as Keyframe[], timing));
  return out;
}

const timingOf = (o: FxOptions, delay: number): KeyframeAnimationOptions => ({ duration: o.duration, delay, easing: FX_EASING_CSS[o.easing], fill: "both" });
const pageTop = (el: HTMLElement): number => {
  let y = 0;
  for (let n: HTMLElement | null = el; n; n = n.offsetParent as HTMLElement | null) y += n.offsetTop;
  return y;
};
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]';

function collect(root: HTMLElement, blocks: ReadonlyArray<PageBlock>, device: FxRuntimeOptions["device"]): Map<string, Step[]> {
  const out = new Map<string, Step[]>();
  const elOf = (id: string) => root.querySelector<HTMLElement>(`[data-fx-block="${CSS.escape(id)}"]`);
  const groups = groupMembers(blocks);
  const walk = (list: ReadonlyArray<PageBlock>) => {
    for (const b of list) {
      const owner = b.effects?.length ? elOf(b.id) : null;
      if (owner) {
        const steps: Step[] = [];
        for (const e of b.effects!) {
          const o = optionsFor(e, device);
          // Un bloque o todos los de un conjunto
          const roots = (e.target.groupId ? (groups.get(e.target.groupId) ?? []).map(elOf) : [e.target.blockId ? elOf(e.target.blockId) : owner]).filter((x): x is HTMLElement => !!x);
          const targetBlock = roots[0];
          // Objetivo eliminado o apagado en este dispositivo: la página sigue igual
          if (!o || !targetBlock) continue;
          const targets = roots.flatMap((r) => partsOf(r, e.target.part));
          if (targets.length) steps.push({ e, o, owner, targetBlock, targets });
        }
        if (steps.length) out.set(b.id, steps);
      }
      const cols = (b.data as { columns?: unknown }).columns;
      if (Array.isArray(cols)) for (const c of cols) if (c && Array.isArray((c as { blocks?: unknown }).blocks)) walk((c as { blocks: PageBlock[] }).blocks);
    }
  };
  walk(blocks);
  return out;
}

export function mountEffects(root: HTMLElement, blocks: ReadonlyArray<PageBlock>, opts: FxRuntimeOptions): FxRuntime {
  const undo: Array<() => void> = [];
  const anims = new Set<Animation>();
  const byBlock = collect(root, blocks, opts.device);
  const all = Array.from(byBlock.values()).flat();
  const run = (el: HTMLElement, frames: FxFrame[], timing: KeyframeAnimationOptions) => {
    const list = animate(el, frames, timing);
    list.forEach((a) => anims.add(a));
    return list;
  };
  const on = (el: EventTarget, type: string, fn: (ev: Event) => void, o?: AddEventListenerOptions) => {
    el.addEventListener(type, fn, o);
    undo.push(() => el.removeEventListener(type, fn, o));
  };
  const setStyle = (el: HTMLElement, styles: Partial<CSSStyleDeclaration>) => {
    for (const [k, v] of Object.entries(styles)) {
      const prev = (el.style as unknown as Record<string, string>)[k];
      (el.style as unknown as Record<string, string>)[k] = v as string;
      undo.push(() => { (el.style as unknown as Record<string, string>)[k] = prev; });
    }
  };
  const setAttr = (el: HTMLElement, name: string, value: string) => {
    const prev = el.getAttribute(name);
    el.setAttribute(name, value);
    undo.push(() => (prev === null ? el.removeAttribute(name) : el.setAttribute(name, prev)));
  };
  /** Con teclado y pantalla táctil se llega a lo mismo que con el ratón */
  const focusable = (el: HTMLElement, button: boolean) => {
    if (el.matches(FOCUSABLE) || el.querySelector(FOCUSABLE)) return;
    setAttr(el, "tabindex", "0");
    if (button) {
      setAttr(el, "role", "button");
      on(el, "keydown", (ev) => {
        const k = (ev as KeyboardEvent).key;
        if (k === "Enter" || k === " ") { ev.preventDefault(); el.click(); }
      });
    }
  };
  const triggersOf = (s: Step) => partsOf(s.owner, s.e.on);
  /** Los objetivos de un disparador concreto: los que están dentro de él (cada tarjeta mueve lo suyo) o todos */
  const paired = (trigger: HTMLElement, targets: HTMLElement[]) => {
    const inside = targets.filter((t) => trigger === t || trigger.contains(t));
    return inside.length ? inside : targets;
  };
  const prepare = (s: Step, el: HTMLElement) => {
    if (s.e.preset === "underline") setStyle(el, { textDecorationLine: "underline", textDecorationColor: "transparent", textUnderlineOffset: "0.2em" });
    if ((s.e.preset === "imageZoom" || s.e.preset === "parallax") && el.tagName === "IMG" && el.parentElement) setStyle(el.parentElement, { overflow: "hidden" });
    if (s.e.preset === "parallax" && el.tagName === "IMG") setStyle(el, { scale: String(1 + Math.min(0.4, (s.o.distance * 2) / Math.max(200, el.offsetHeight))) });
  };
  const flip = (el: HTMLElement, to?: boolean) => {
    const card = el.matches('[data-card="flip"]') ? el : el.querySelector<HTMLElement>('[data-card="flip"]');
    if (!card) return;
    if (to !== undefined && (card.dataset.flipped === "true") === to) return;
    card.querySelector<HTMLButtonElement>("button[aria-pressed]")?.click();
  };

  // ── Entrada y salida ──────────────────────────────────────
  for (const [, steps] of Array.from(byBlock)) {
    for (const trigger of ["load", "enter", "exit"] as const) {
      const chain = steps.filter((s) => s.e.trigger === trigger);
      if (!chain.length || opts.reduced) continue;
      const starts = sequenceStarts(chain.map((s) => ({ order: s.e.order, duration: s.o.duration, delay: s.o.delay, stagger: s.o.stagger, count: s.targets.length })));
      const sequenced = chain.some((s) => s.e.order === "after");
      chain.forEach((s, i) => {
        const together = sequenced || s.o.stagger > 0;
        s.targets.forEach((el, n) => {
          prepare(s, el);
          const frames = framesFor(s.e.preset, s.o);
          const list = run(el, trigger === "exit" ? [...frames].reverse().map(({ offset, ...f }) => (offset === undefined ? f : { ...f, offset: 1 - Number(offset) })) : frames, {
            ...timingOf(s.o, starts[i] + n * s.o.stagger), fill: trigger === "exit" ? "forwards" : "both",
          });
          if (trigger === "load") return;
          list.forEach((a) => a.pause());
          if (typeof IntersectionObserver === "undefined") return list.forEach((a) => a.play());
          // Lo que entra recortado o desde fuera se vigila por su contenedor, que no se mueve
          const watched = together ? s.targetBlock : (s.e.preset === "slide" || s.e.preset === "reveal") && el !== s.targetBlock ? el.parentElement ?? el : el;
          const ratio = s.o.threshold / 100;
          let seen = false;
          const io = new IntersectionObserver(([entry]) => {
            const visible = entry.isIntersecting && (entry.intersectionRatio >= ratio - 0.01 || entry.intersectionRect.height >= window.innerHeight * ratio);
            if (trigger === "enter") {
              if (visible) { list.forEach((a) => a.play()); if (s.o.repeat === "once") io.disconnect(); }
              else if (!entry.isIntersecting && s.o.repeat === "always") list.forEach((a) => { a.pause(); a.currentTime = 0; });
            } else if (visible) {
              if (seen) list.forEach((a) => a.cancel());
              seen = false;
            } else if (entry.intersectionRect.height > 0 || entry.boundingClientRect.top < 0) {
              if (!seen) list.forEach((a) => a.play());
              seen = true;
            }
          }, { threshold: Array.from(new Set([0, ratio, 1])) });
          io.observe(watched);
          undo.push(() => io.disconnect());
        });
      });
    }
  }

  // ── Ratón y foco ──────────────────────────────────────────
  for (const s of all) {
    if (s.e.trigger !== "hover" && s.e.trigger !== "focus") continue;
    if (opts.reduced && s.e.preset !== "flip") continue;
    const reveals = s.e.preset === "layer" || s.e.preset === "flip";
    for (const trigger of triggersOf(s)) {
      const targets = paired(trigger, s.targets);
      let list: Animation[] = [];
      let active = false;
      // La capa que sube parte de oculta; el resto no existe hasta que se usa
      const build = () => targets.flatMap((el) => { prepare(s, el); return run(el, framesFor(s.e.preset, s.o), { ...timingOf(s.o, s.o.delay), fill: "both" }); });
      if (s.e.preset === "layer") { list = build(); list.forEach((a) => a.pause()); }
      else if (s.e.preset === "underline") targets.forEach((el) => prepare(s, el));
      const set = (value: boolean) => {
        if (value === active) return;
        active = value;
        if (s.e.preset === "flip") return targets.forEach((el) => flip(el, value));
        if (!list.length) { if (!value) return; list = build(); }
        else list.forEach((a) => { a.playbackRate = value ? 1 : -1; a.play(); });
        if (!value) return;
        list.forEach((a) => { a.playbackRate = 1; a.play(); });
      };
      if (reveals) focusable(trigger, false);
      if (s.e.trigger === "hover") {
        on(trigger, "pointerenter", (ev) => { if ((ev as PointerEvent).pointerType !== "touch") set(true); });
        on(trigger, "pointerleave", (ev) => { if ((ev as PointerEvent).pointerType !== "touch") set(false); });
        on(trigger, "pointerup", (ev) => {
          if ((ev as PointerEvent).pointerType === "touch" && !(ev.target as Element).closest("a,button,input,select,textarea")) set(!active);
        });
      }
      on(trigger, "focusin", () => set(true));
      on(trigger, "focusout", (ev) => { if (!trigger.contains((ev as FocusEvent).relatedTarget as Node | null)) set(false); });
    }
  }

  // ── Pulsación y clic ──────────────────────────────────────
  for (const s of all) {
    if (s.e.trigger !== "click") continue;
    for (const trigger of triggersOf(s)) {
      const targets = paired(trigger, s.targets);
      if (s.e.preset === "toggle") {
        // Un panel que contiene a su propio disparador no se puede volver a abrir
        const panels = targets.filter((t) => !t.contains(trigger));
        if (!panels.length) continue;
        panels.forEach((p, n) => {
          if (!p.id) setAttr(p, "id", `fx-panel-${s.e.id}-${n}`);
          setAttr(p, "data-fx-collapsed", "true");
        });
        focusable(trigger, true);
        const control = trigger.matches(FOCUSABLE) ? trigger : trigger.querySelector<HTMLElement>(FOCUSABLE) ?? trigger;
        setAttr(control, "aria-controls", panels.map((p) => p.id).join(" "));
        setAttr(control, "aria-expanded", "false");
        on(trigger, "click", (ev) => {
          const link = (ev.target as Element).closest("a[href]");
          if (link && (link.getAttribute("href") ?? "").startsWith("#")) ev.preventDefault();
          const open = control.getAttribute("aria-expanded") !== "true";
          control.setAttribute("aria-expanded", String(open));
          panels.forEach((p) => {
            p.setAttribute("data-fx-collapsed", String(!open));
            if (open && !opts.reduced) run(p, framesFor("fadeSlide", { ...s.o, direction: "up", distance: 24 }), { ...timingOf(s.o, 0), fill: "none" });
          });
        });
        continue;
      }
      if (opts.reduced && s.e.preset !== "flip") continue;
      focusable(trigger, true);
      on(trigger, "click", (ev) => {
        if (s.e.preset === "flip") {
          if (!(ev.target as Element).closest("a,button[aria-pressed]")) targets.forEach((el) => flip(el));
          return;
        }
        targets.forEach((el) => run(el, framesFor(s.e.preset, s.o), { ...timingOf(s.o, s.o.delay), fill: "none" }));
      });
    }
  }

  // ── Desplazamiento de página ──────────────────────────────
  const scrolling: Array<{ s: Step; el: HTMLElement; list: Animation[] }> = [];
  if (!opts.reduced) {
    for (const s of all.filter((x) => x.e.trigger === "scroll")) {
      for (const el of s.targets) {
        prepare(s, el);
        const list = run(el, framesFor(s.e.preset, s.o), { duration: 1000, fill: "both", easing: "linear" });
        list.forEach((a) => a.pause());
        scrolling.push({ s, el, list });
      }
    }
  }
  if (scrolling.length) {
    let raf = 0;
    const update = () => {
      raf = 0;
      for (const { s, list } of scrolling) {
        // Se mide el bloque sin transformar: el propio movimiento no altera el progreso
        const top = pageTop(s.targetBlock) - window.scrollY;
        const p = scrollProgress(top, s.targetBlock.offsetHeight, window.innerHeight, s.o.start, s.o.end);
        list.forEach((a) => { a.currentTime = p * 999.9; });
      }
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };
    on(window, "scroll", schedule, { passive: true, capture: true });
    on(window, "resize", schedule);
    undo.push(() => cancelAnimationFrame(raf));
    update();
  }

  // ── Puntero ───────────────────────────────────────────────
  const fine = typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const followers = opts.reduced || !fine ? [] : all.filter((s) => s.e.trigger === "pointer").flatMap((s) => s.targets.map((el) => ({ s, el, x: 0, y: 0 })));
  if (followers.length) {
    let raf = 0;
    let mouse: { x: number; y: number } | null = null;
    followers.forEach(({ el }) => setStyle(el, { translate: el.style.translate, transform: el.style.transform }));
    const clamp = (v: number) => Math.max(-1, Math.min(1, v));
    const tick = () => {
      raf = 0;
      let moving = false;
      for (const f of followers) {
        const box = f.el.getBoundingClientRect();
        const tx = mouse ? clamp((mouse.x - (box.left + box.width / 2)) / (window.innerWidth / 2)) : 0;
        const ty = mouse ? clamp((mouse.y - (box.top + box.height / 2)) / (window.innerHeight / 2)) : 0;
        const k = Math.min(1, 16 / Math.max(16, f.s.o.duration / 3));
        f.x += (tx - f.x) * k;
        f.y += (ty - f.y) * k;
        if (Math.abs(tx - f.x) > 0.002 || Math.abs(ty - f.y) > 0.002) moving = true;
        if (f.s.e.preset === "tilt3d") {
          const deg = (f.s.o.intensity / 100) * 25;
          f.el.style.transform = `perspective(800px) rotateX(${(-f.y * deg).toFixed(2)}deg) rotateY(${(f.x * deg).toFixed(2)}deg)`;
        } else {
          const d = f.s.o.distance * (f.s.e.preset === "followInverse" ? -1 : 1);
          f.el.style.translate = `${(f.x * d).toFixed(1)}px ${(f.y * d).toFixed(1)}px`;
        }
      }
      if (moving) schedule();
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(tick); };
    on(window, "pointermove", (ev) => { const p = ev as PointerEvent; if (p.pointerType === "touch") return; mouse = { x: p.clientX, y: p.clientY }; schedule(); }, { passive: true });
    on(document.documentElement, "pointerleave", () => { mouse = null; schedule(); });
    undo.push(() => cancelAnimationFrame(raf));
  }

  // ── Bucles ────────────────────────────────────────────────
  const loops = new Map<HTMLElement, Animation[]>();
  if (!opts.reduced) {
    for (const s of all.filter((x) => x.e.trigger === "loop")) {
      const iterations = s.o.count > 0 ? s.o.count : Infinity;
      let list: Animation[] = [];
      if (s.e.preset === "marquee") {
        const track = s.targets[0].parentElement;
        const view = track?.parentElement;
        if (!track || !view) continue;
        setStyle(view, { overflow: "hidden" });
        setStyle(track, { flexWrap: "nowrap", width: "max-content", minWidth: "0", justifyContent: "flex-start" });
        const originals = s.targets.filter((t) => t.parentElement === track);
        const copy = () => originals.map((o) => {
          const c = o.cloneNode(true) as HTMLElement;
          c.setAttribute("aria-hidden", "true");
          c.setAttribute("inert", "");
          c.removeAttribute("data-fx");
          track.appendChild(c);
          undo.push(() => c.remove());
          return c;
        });
        const first = copy();
        const shift = first[0].offsetLeft - originals[0].offsetLeft;
        if (shift <= 0) continue;
        for (let total = shift; total < view.clientWidth && total < shift * 20; total += shift) copy();
        const from = { translate: "0px 0px" };
        const to = { translate: `${-shift}px 0px` };
        list = run(track, s.o.direction === "right" ? [to, from] : [from, to], { duration: s.o.duration, iterations: Infinity, easing: "linear" });
      } else {
        list = s.targets.flatMap((el, n) => run(el, framesFor(s.e.preset, s.o), { duration: s.o.duration, delay: s.o.delay + n * s.o.stagger, iterations, easing: FX_EASING_CSS[s.e.preset === "rotateLoop" ? "linear" : "ease-in-out"], fill: "none" }));
      }
      if (iterations === Infinity || s.o.count * s.o.duration > 5000) loops.set(s.owner, [...(loops.get(s.owner) ?? []), ...list]);
    }
  }
  // Todo lo que se mueve más de cinco segundos se puede parar
  for (const [owner, list] of Array.from(loops)) {
    const btn = document.createElement("button");
    let paused = false;
    btn.type = "button";
    btn.className = "fx-pause";
    btn.setAttribute("data-fx-pause", "");
    const paint = () => { btn.textContent = paused ? "▶" : "❚❚"; btn.setAttribute("aria-label", paused ? opts.labels.play : opts.labels.pause); btn.title = btn.getAttribute("aria-label")!; };
    paint();
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      paused = !paused;
      list.forEach((a) => (paused ? a.pause() : a.play()));
      paint();
    });
    setStyle(owner, { position: "relative" });
    owner.appendChild(btn);
    undo.push(() => btn.remove());
  }

  // Todo preparado: ya no hace falta mantener oculto lo que espera su entrada
  root.querySelectorAll("[data-fx-wait]").forEach((el) => el.removeAttribute("data-fx-wait"));

  return {
    intact() {
      return all.every((s) => s.owner.isConnected && s.targets.every((t) => t.isConnected));
    },
    destroy() {
      anims.forEach((a) => a.cancel());
      anims.clear();
      undo.splice(0).reverse().forEach((fn) => fn());
    },
    play(blockId, step, effectId) {
      let steps = (byBlock.get(blockId) ?? []).filter((s) => s.e.trigger !== "pointer" && s.e.preset !== "marquee");
      if (effectId) steps = steps.filter((s) => s.e.id === effectId);
      if (step !== undefined) steps = steps.slice(0, step + 1);
      if (!steps.length) return;
      // En la prueba los pasos se ven uno tras otro salvo los marcados «con el anterior»
      const starts = sequenceStarts(steps.map((s) => ({ order: s.e.order, duration: Math.min(s.o.duration, 4000), delay: s.o.delay, stagger: s.o.stagger, count: s.targets.length })));
      const made: Animation[] = [];
      let end = 0;
      steps.forEach((s, i) => {
        const done = step !== undefined && i < steps.length - 1;
        const start = step !== undefined ? 0 : starts[i];
        const duration = Math.min(s.o.duration, 4000);
        s.targets.forEach((el, n) => {
          prepare(s, el);
          if (s.e.preset === "toggle") {
            const list = run(el, framesFor("fadeSlide", { ...s.o, direction: "up", distance: 24 }), { duration, delay: start, fill: "both" });
            made.push(...list);
          } else if (s.e.preset === "flip") {
            const t = window.setTimeout(() => { flip(el); window.setTimeout(() => flip(el), 1200); }, start);
            undo.push(() => window.clearTimeout(t));
          } else {
            const list = run(el, framesFor(s.e.preset, s.o), { duration, delay: start + n * s.o.stagger, easing: FX_EASING_CSS[s.o.easing], fill: "both" });
            if (done) list.forEach((a) => a.finish());
            made.push(...list);
          }
          end = Math.max(end, start + n * s.o.stagger + duration);
        });
      });
      const t = window.setTimeout(() => made.forEach((a) => a.cancel()), end + 1200);
      undo.push(() => window.clearTimeout(t));
    },
  };
}

/**
 * Elephant Studio: editor de animaciones (ES-042). Línea de tiempo por bloque con fotogramas clave editables sin escribir código:
 * propiedades de lista cerrada (opacidad, X/Y, escala, rotación, color de fondo y desenfoque), duración, retardo, curva,
 * repeticiones, dirección, disparador, parallax y trazado de formas SVG. Amplía los efectos de entrada de siempre; no los sustituye.
 */
import { useEffect, useState } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { setAnimPreview } from "@/lib/anim/AnimFrame";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { FX_EASINGS } from "@shared/studio/effects";
import { ANIM_DIRECTIONS, ANIM_LIMITS, ANIM_PRESETS, ANIM_TRIGGERS, DEFAULT_TIMING, normalizeAnim, type AnimKeyframe, type AnimProp, type BlockAnim } from "@shared/studio/anim";

const TRIGGER_LABEL: Record<string, string> = { view: "Al aparecer en pantalla", load: "Al cargar la página", scroll: "Ligada al desplazamiento (scroll)", state: "Cuando cambia un estado" };
const DIR_LABEL: Record<string, string> = { normal: "Normal", reverse: "Al revés", alternate: "Ida y vuelta", "alternate-reverse": "Vuelta e ida" };
const EASE_LABEL: Record<string, string> = { "ease-out": "Suave al final", ease: "Suave", "ease-in": "Suave al inicio", "ease-in-out": "Suave en ambos", linear: "Constante", bounce: "Con rebote" };
const PROP_LABEL: Record<AnimProp, string> = { opacity: "Opacidad (%)", x: "Mover en X (px)", y: "Mover en Y (px)", scale: "Escala (%)", rotate: "Rotación (°)", bg: "Color de fondo", blur: "Desenfoque (px)" };
const PROP_DEFAULT: Record<AnimProp, number | string> = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, bg: "#ffffff", blur: 0 };
const PROP_RANGE: Partial<Record<AnimProp, [number, number, number]>> = { opacity: [0, 100, 1], x: [-2000, 2000, 1], y: [-2000, 2000, 1], scale: [0, 1000, 1], rotate: [-3600, 3600, 1], blur: [0, 100, 1] };
const PROPS = ["opacity", "x", "y", "scale", "rotate", "bg", "blur"] as const;

const shown = (p: AnimProp, v: number) => (p === "opacity" || p === "scale" ? Math.round(v * 100) : v);
const stored = (p: AnimProp, v: number) => (p === "opacity" || p === "scale" ? v / 100 : v);

export function AnimationEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const anim: BlockAnim = block.anim ?? {};
  const frames = anim.keyframes ?? [];
  const [sel, setSel] = useState(0);
  const [testing, setTesting] = useState(false);
  const cur = frames[Math.min(sel, Math.max(0, frames.length - 1))];
  const timing = anim.timing ?? DEFAULT_TIMING;

  useEffect(() => () => setAnimPreview(null), []);
  useEffect(() => { setTesting(false); setAnimPreview(null); }, [block.id]);

  const write = (next: BlockAnim | undefined, key: string) =>
    update((b) => {
      const { anim: _old, ...rest } = b as PageBlock & { anim?: unknown };
      const n = next ? normalizeAnim(next, { isColor: (v) => typeof v === "string" && /^#[0-9a-f]{3,8}$/i.test(v), safeUrl: (v) => String(v ?? "") }) : undefined;
      return (n ? { ...rest, anim: n } : rest) as PageBlock;
    }, `${block.id}:anim:${key}`);
  const patch = (p: Partial<BlockAnim>, key: string) => write({ ...anim, ...p }, key);
  const setFrames = (fs: AnimKeyframe[], key: string) => write({ ...anim, keyframes: fs, timing: anim.timing ?? DEFAULT_TIMING }, key);
  const setFrame = (i: number, f: AnimKeyframe, key: string) => setFrames(frames.map((x, j) => (j === i ? f : x)), key);

  const addAt = (at: number) => {
    const a = Math.round(Math.min(100, Math.max(0, at)));
    if (frames.some((f) => f.at === a) || frames.length >= ANIM_LIMITS.keyframes) return;
    const base = frames.length >= 2 ? frames : [{ at: 0, opacity: 1 }, { at: 100, opacity: 1 }];
    const next = [...base, { at: a, opacity: 1 }].sort((p, q) => p.at - q.at);
    setSel(next.findIndex((f) => f.at === a));
    setFrames(next, "add");
  };
  const toggle = (p: AnimProp, on: boolean) => {
    if (!cur) return;
    const f = { ...cur } as Record<string, unknown>;
    if (on) f[p] = PROP_DEFAULT[p]; else delete f[p];
    // un fotograma no puede quedarse sin ninguna propiedad
    if (!PROPS.some((k) => f[k] !== undefined)) f.opacity = 1;
    setFrame(frames.indexOf(cur), f as unknown as AnimKeyframe, `prop-${p}`);
  };
  const setNum = (p: AnimProp, raw: string) => {
    if (!cur) return;
    const n = Number(raw);
    if (raw.trim() === "" || !Number.isFinite(n)) return;
    setFrame(frames.indexOf(cur), { ...cur, [p]: stored(p, n) }, `val-${p}`);
  };
  const remove = () => {
    if (!cur) return;
    const rest = frames.filter((f) => f !== cur);
    setSel(0);
    if (rest.length < 2) write({ ...anim, keyframes: undefined, timing: undefined }, "del"); else setFrames(rest, "del");
  };
  const test = () => {
    const on = !testing;
    setTesting(on);
    setAnimPreview(on ? block.id : null);
    if (on && anim.iterations !== 0) window.setTimeout(() => { setTesting(false); setAnimPreview(null); }, (timing.duration + timing.delay) * (anim.iterations ?? 1) + 600);
  };
  const used = anim.keyframes || anim.parallax || anim.draw;
  const trig = anim.trigger ?? "view";
  const lbl = "text-xs text-muted-foreground";

  return (
    <fieldset className="space-y-3 rounded-md border border-border p-3">
      <legend className="px-1 text-sm font-semibold">{tx("Animación")}</legend>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Anima este componente con una línea de tiempo, sin escribir código. Se suma a los efectos de entrada y respeta a quien tiene activado «reducir movimiento».")}</p>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label={tx("Animaciones listas")}>
        {ANIM_PRESETS.map((p) => (
          <button key={p.key} type="button" onClick={() => { setSel(0); write({ ...anim, ...p.anim }, `preset-${p.key}`); }}
            className="rounded border border-border bg-background px-2 py-1 text-xs hover:bg-muted">{tx(p.label)}</button>
        ))}
      </div>

      <div className="space-y-1">
        <label className={lbl} htmlFor={`an-trig-${block.id}`}>{tx("Cuándo se anima")}</label>
        <select id={`an-trig-${block.id}`} className={fieldCls} value={trig} onChange={(e) => patch({ trigger: e.target.value as BlockAnim["trigger"] }, "trig")}>
          {ANIM_TRIGGERS.map((t) => <option key={t} value={t}>{tx(TRIGGER_LABEL[t])}</option>)}
        </select>
        {trig === "state" && (
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl} htmlFor={`an-sk-${block.id}`}>{tx("Estado (clave)")}</label><input id={`an-sk-${block.id}`} className={fieldCls} value={anim.stateKey ?? ""} maxLength={40} onChange={(e) => patch({ stateKey: e.target.value }, "sk")} /></div>
            <div><label className={lbl} htmlFor={`an-si-${block.id}`}>{tx("Cuando vale")}</label><input id={`an-si-${block.id}`} className={fieldCls} value={anim.stateIs ?? ""} maxLength={60} onChange={(e) => patch({ stateIs: e.target.value }, "si")} /></div>
          </div>
        )}
        {trig === "scroll" && (
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl} htmlFor={`an-sf-${block.id}`}>{tx("Empieza al (%)")}</label><input id={`an-sf-${block.id}`} type="number" min={0} max={100} className={fieldCls} value={anim.scrollFrom ?? 0} onChange={(e) => patch({ scrollFrom: Number(e.target.value) }, "sf")} /></div>
            <div><label className={lbl} htmlFor={`an-st-${block.id}`}>{tx("Termina al (%)")}</label><input id={`an-st-${block.id}`} type="number" min={0} max={100} className={fieldCls} value={anim.scrollTo ?? 100} onChange={(e) => patch({ scrollTo: Number(e.target.value) }, "st")} /></div>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium">{tx("Línea de tiempo")}</p>
        <div className="relative h-8 rounded bg-muted" role="group" aria-label={tx("Línea de tiempo: pulsa en la barra para añadir un fotograma")}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); if (e.target === e.currentTarget) addAt(((e.clientX - r.left) / r.width) * 100); }}>
          {frames.map((f, i) => (
            <button key={f.at} type="button" aria-label={`${tx("Fotograma")} ${f.at}%`} aria-pressed={cur === f} onClick={() => setSel(i)}
              style={{ left: `calc(${f.at}% - 8px)` }}
              className={cn("absolute top-2 h-4 w-4 rotate-45 rounded-sm border border-border", cur === f ? "bg-primary" : "bg-background hover:bg-accent")} />
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => addAt(frames.length ? 50 : 0)} disabled={frames.length >= ANIM_LIMITS.keyframes} className="rounded border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40">{frames.length ? tx("Añadir fotograma") : tx("Crear animación")}</button>
          {cur && <button type="button" onClick={remove} className="rounded border border-border px-2 py-1 text-xs hover:bg-muted">{tx("Quitar fotograma")}</button>}
        </div>

        {cur && (
          <div className="space-y-1.5 rounded border border-border p-2">
            <div className="flex items-center gap-2">
              <label className={lbl} htmlFor={`an-at-${block.id}`}>{tx("Posición (%)")}</label>
              <input id={`an-at-${block.id}`} type="number" min={0} max={100} className={cn(fieldCls, "w-20")} value={cur.at}
                onChange={(e) => { const n = Math.round(Number(e.target.value)); if (Number.isFinite(n) && !frames.some((f) => f !== cur && f.at === n)) setFrame(frames.indexOf(cur), { ...cur, at: Math.min(100, Math.max(0, n)) }, "at"); }} />
            </div>
            {PROPS.map((p) => {
              const on = cur[p] !== undefined;
              const id = `an-${p}-${block.id}`;
              const range = PROP_RANGE[p];
              return (
                <div key={p} className="flex items-center gap-2">
                  <input id={`${id}-on`} type="checkbox" checked={on} onChange={(e) => toggle(p, e.target.checked)} aria-label={`${tx("Usar")}: ${tx(PROP_LABEL[p])}`} />
                  <label htmlFor={id} className="w-32 shrink-0 text-xs">{tx(PROP_LABEL[p])}</label>
                  {p === "bg" ? (
                    <input id={id} type="color" disabled={!on} value={cur.bg && /^#[0-9a-f]{6}$/i.test(cur.bg) ? cur.bg : "#ffffff"} onChange={(e) => setFrame(frames.indexOf(cur), { ...cur, bg: e.target.value }, "bg")} className="h-8 w-12 rounded border border-border" />
                  ) : (
                    <input id={id} type="number" disabled={!on} min={range?.[0]} max={range?.[1]} step={range?.[2]} className={fieldCls} value={on ? shown(p, cur[p] as number) : ""} onChange={(e) => setNum(p, e.target.value)} />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {frames.length >= 2 && (
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl} htmlFor={`an-du-${block.id}`}>{tx("Duración (ms)")}</label><input id={`an-du-${block.id}`} type="number" min={ANIM_LIMITS.durationMin} max={ANIM_LIMITS.durationMax} step={50} className={fieldCls} value={timing.duration} onChange={(e) => patch({ timing: { ...timing, duration: Number(e.target.value) } }, "du")} /></div>
            <div><label className={lbl} htmlFor={`an-de-${block.id}`}>{tx("Retardo (ms)")}</label><input id={`an-de-${block.id}`} type="number" min={0} max={ANIM_LIMITS.delayMax} step={50} className={fieldCls} value={timing.delay} onChange={(e) => patch({ timing: { ...timing, delay: Number(e.target.value) } }, "de")} /></div>
            <div><label className={lbl} htmlFor={`an-ea-${block.id}`}>{tx("Curva")}</label>
              <select id={`an-ea-${block.id}`} className={fieldCls} value={timing.easing} onChange={(e) => patch({ timing: { ...timing, easing: e.target.value as typeof timing.easing } }, "ea")}>{FX_EASINGS.map((x) => <option key={x} value={x}>{tx(EASE_LABEL[x])}</option>)}</select></div>
            <div><label className={lbl} htmlFor={`an-di-${block.id}`}>{tx("Dirección")}</label>
              <select id={`an-di-${block.id}`} className={fieldCls} value={anim.direction ?? "normal"} onChange={(e) => patch({ direction: e.target.value as BlockAnim["direction"] }, "di")}>{ANIM_DIRECTIONS.map((x) => <option key={x} value={x}>{tx(DIR_LABEL[x])}</option>)}</select></div>
            <div><label className={lbl} htmlFor={`an-it-${block.id}`}>{tx("Repeticiones")}</label>
              <input id={`an-it-${block.id}`} type="number" min={1} max={ANIM_LIMITS.iterations} disabled={anim.iterations === 0} className={fieldCls} value={anim.iterations === 0 ? "" : anim.iterations ?? 1} onChange={(e) => patch({ iterations: Number(e.target.value) }, "it")} /></div>
            <label className="flex items-end gap-1.5 pb-1.5 text-xs"><input type="checkbox" checked={anim.iterations === 0} onChange={(e) => patch({ iterations: e.target.checked ? 0 : 1 }, "inf")} />{tx("Sin fin")}</label>
          </div>
        )}
      </div>

      <div className="space-y-1">
        <label className={lbl} htmlFor={`an-pa-${block.id}`}>{tx("Parallax (velocidad de esta capa)")}: {anim.parallax ?? 0}</label>
        <input id={`an-pa-${block.id}`} type="range" min={-ANIM_LIMITS.parallax} max={ANIM_LIMITS.parallax} step={5} value={anim.parallax ?? 0} onChange={(e) => patch({ parallax: Number(e.target.value) }, "pa")} className="w-full" />
        <p className="text-xs text-muted-foreground">{tx("Positivo: se queda atrás al desplazar (lejano). Negativo: se adelanta (cercano).")}</p>
      </div>

      <div className="space-y-1">
        <label className="flex items-center gap-1.5 text-xs font-medium"><input type="checkbox" checked={!!anim.draw} onChange={(e) => patch({ draw: e.target.checked ? { duration: 1600, delay: 0, easing: "ease-in-out" } : undefined }, "draw")} />{tx("Dibujar las formas SVG del bloque (trazado)")}</label>
        {anim.draw && (
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl} htmlFor={`an-dd-${block.id}`}>{tx("Duración (ms)")}</label><input id={`an-dd-${block.id}`} type="number" min={ANIM_LIMITS.durationMin} max={ANIM_LIMITS.durationMax} step={50} className={fieldCls} value={anim.draw.duration} onChange={(e) => patch({ draw: { ...anim.draw!, duration: Number(e.target.value) } }, "dd")} /></div>
            <div><label className={lbl} htmlFor={`an-dl-${block.id}`}>{tx("Retardo (ms)")}</label><input id={`an-dl-${block.id}`} type="number" min={0} max={ANIM_LIMITS.delayMax} step={50} className={fieldCls} value={anim.draw.delay} onChange={(e) => patch({ draw: { ...anim.draw!, delay: Number(e.target.value) } }, "dl")} /></div>
          </div>
        )}
      </div>

      {used && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={test} aria-pressed={testing} className="rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">{testing ? tx("Detener la prueba") : tx("Probar en el lienzo")}</button>
          <button type="button" onClick={() => { setAnimPreview(null); setTesting(false); write(undefined, "clear"); }} className="rounded border border-border px-3 py-1.5 text-xs hover:bg-muted">{tx("Quitar la animación")}</button>
        </div>
      )}
    </fieldset>
  );
}

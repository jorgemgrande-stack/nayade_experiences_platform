/**
 * Elephant Studio: editor de animaciones (ES-042). Línea de tiempo por bloque con fotogramas clave editables sin escribir código:
 * propiedades de lista cerrada (opacidad, X/Y, escala, rotación, color de fondo y desenfoque), duración, retardo, curva,
 * repeticiones, dirección, disparador, parallax y trazado de formas SVG. Amplía los efectos de entrada de siempre; no los sustituye.
 */
import { useContext, useEffect, useState } from "react";
import { StudioEditContext } from "@/components/site/PageBlocksView";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { restartAnimPreview, setAnimPreview } from "@/lib/anim/AnimFrame";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { FX_EASINGS } from "@shared/studio/effects";
import { ANIM_DEVICES, ANIM_DIRECTIONS, ANIM_LIMITS, ANIM_PRESETS, ANIM_TRIGGERS, DEFAULT_TIMING, normalizeAnim, type AnimDevice, type AnimGradient, type AnimKeyframe, type AnimProp, type AnimShadow, type BlockAnim } from "@shared/studio/anim";
import { normalizeMotionPath } from "@shared/studio/motionPath";

const TRIGGER_LABEL: Record<string, string> = { view: "Al aparecer en pantalla", load: "Al cargar la página", scroll: "Ligada al desplazamiento (scroll)", state: "Cuando cambia un estado", after: "Cuando termina la animación de otro componente" };
const DIR_LABEL: Record<string, string> = { normal: "Normal", reverse: "Al revés", alternate: "Ida y vuelta", "alternate-reverse": "Vuelta e ida" };
const EASE_LABEL: Record<string, string> = { "ease-out": "Suave al final", ease: "Suave", "ease-in": "Suave al inicio", "ease-in-out": "Suave en ambos", linear: "Constante", bounce: "Con rebote" };
const PROP_LABEL: Record<AnimProp, string> = { opacity: "Opacidad (%)", x: "Mover en X (px)", y: "Mover en Y (px)", scale: "Escala (%)", rotate: "Rotación (°)", bg: "Color de fondo", blur: "Desenfoque (px)", color: "Color del texto", shadow: "Sombra", gradient: "Degradado de fondo", along: "Avance por la trayectoria (%)" };
const PROP_DEFAULT: Record<AnimProp, number | string | AnimShadow | AnimGradient> = { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0, bg: "#ffffff", blur: 0, color: "#000000", shadow: { x: 0, y: 8, blur: 16, color: "#000000", alpha: 30 }, gradient: { from: "#ffffff", to: "#999999", angle: 90 }, along: 0 };
const PATH_PRESETS: Array<{ key: string; label: string; d: string }> = [
  { key: "arc", label: "Arco", d: "M0 0 C60 -120 180 -120 240 0" },
  { key: "wave", label: "Onda", d: "M0 0 C40 -60 80 60 120 0 S200 -60 240 0" },
  { key: "loop", label: "Vuelta", d: "M0 0 C0 -55 110 -55 110 0 C110 55 0 55 0 0" },
  { key: "zig", label: "Zigzag", d: "M0 0 L60 -50 L120 0 L180 -50 L240 0" },
  { key: "drop", label: "Caída", d: "M0 0 Q120 0 120 140" },
];
const END_LABEL: Record<string, string> = { keep: "Se queda como acaba", reset: "Vuelve al aspecto de partida" };
const DEVICE_NAME: Record<string, string> = { tablet: "Tableta", mobile: "Móvil" };
const PROP_RANGE: Partial<Record<AnimProp, [number, number, number]>> = { opacity: [0, 100, 1], x: [-2000, 2000, 1], y: [-2000, 2000, 1], scale: [0, 1000, 1], rotate: [-3600, 3600, 1], blur: [0, 100, 1], along: [0, 100, 1] };
const PROPS = ["opacity", "x", "y", "scale", "rotate", "bg", "blur", "color", "shadow", "gradient", "along"] as const;
const COLOR_PROPS = ["bg", "color"] as const;
const hex6 = (v: unknown, fallback: string): string => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : fallback);

const shown = (p: AnimProp, v: number) => (p === "opacity" || p === "scale" ? Math.round(v * 100) : v);
const stored = (p: AnimProp, v: number) => (p === "opacity" || p === "scale" ? v / 100 : v);

export function AnimationEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const anim: BlockAnim = block.anim ?? {};
  const frames = anim.keyframes ?? [];
  const [sel, setSel] = useState(0);
  const [testing, setTesting] = useState(false);
  const [head, setHead] = useState(0);
  // Otros componentes con animación (para encadenar) y grupos de secuencia ya usados en la página
  const pageBlocks = useContext(StudioEditContext)?.raw;
  const others: Array<{ id: string; label: string }> = [];
  const groups = new Set<string>();
  pageBlocks?.forEach((b) => {
    if (b.anim?.seq) groups.add(b.anim.seq.group);
    if (b.id !== block.id && b.anim && (b.anim.keyframes || b.anim.draw)) others.push({ id: b.id, label: `${b.label || b.type}` });
  });
  const cur = frames[Math.min(sel, Math.max(0, frames.length - 1))];
  const timing = anim.timing ?? DEFAULT_TIMING;

  useEffect(() => () => setAnimPreview(null), []);
  useEffect(() => { setTesting(false); setHead(0); setAnimPreview(null); }, [block.id]);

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
    if (on) f[p] = p === "along" ? (cur.at >= 100 ? 100 : 0) : PROP_DEFAULT[p]; else delete f[p];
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
    if (on) setHead(0);
    if (on && anim.iterations !== 0) window.setTimeout(() => { setTesting(false); setAnimPreview(null); }, (timing.duration + timing.delay) * (anim.iterations ?? 1) + 600);
  };
  // Reiniciar: vuelve al principio y reproduce; cabezal: deja la animación quieta en ese punto del recorrido
  const restart = () => { setHead(0); setTesting(true); setAnimPreview(block.id); restartAnimPreview(); };
  const scrubTo = (pct: number) => { setHead(pct); setTesting(true); setAnimPreview(block.id, { scrub: pct / 100 }); };
  const setPath = (d: string | undefined) => {
    if (!d) { write({ ...anim, path: undefined, keyframes: frames.map(({ along: _a, ...f }) => f).map((f) => (Object.keys(f).length > 1 ? f : { ...f, opacity: 1 })) }, "path-off"); return; }
    const withAlong = frames.length >= 2 ? frames.map((f, i) => (f.along === undefined && (i === 0 || i === frames.length - 1) ? { ...f, along: i === 0 ? 0 : 100 } : f)) : [{ at: 0, along: 0 }, { at: 100, along: 100 }];
    write({ ...anim, path: d, keyframes: withAlong, timing: anim.timing ?? DEFAULT_TIMING }, "path");
  };
  const setDev = (d: (typeof ANIM_DEVICES)[number], v: AnimDevice | undefined) => patch({ dev: { ...anim.dev, [d]: v } }, `dev-${d}`);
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
        <select id={`an-trig-${block.id}`} className={fieldCls} value={trig} onChange={(e) => patch(e.target.value === "after" ? { trigger: "after", after: anim.after ?? (others[0] ? { id: others[0].id } : undefined) } : { trigger: e.target.value as BlockAnim["trigger"] }, "trig")}>
          {ANIM_TRIGGERS.map((t) => <option key={t} value={t}>{tx(TRIGGER_LABEL[t])}</option>)}
        </select>
        {trig === "state" && (
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl} htmlFor={`an-sk-${block.id}`}>{tx("Estado (clave)")}</label><input id={`an-sk-${block.id}`} className={fieldCls} value={anim.stateKey ?? ""} maxLength={40} onChange={(e) => patch({ stateKey: e.target.value }, "sk")} /></div>
            <div><label className={lbl} htmlFor={`an-si-${block.id}`}>{tx("Cuando vale")}</label><input id={`an-si-${block.id}`} className={fieldCls} value={anim.stateIs ?? ""} maxLength={60} onChange={(e) => patch({ stateIs: e.target.value }, "si")} /></div>
          </div>
        )}
        {trig === "after" && (
          <div className="grid grid-cols-2 gap-2">
            <div><label className={lbl} htmlFor={`an-af-${block.id}`}>{tx("Espera a la animación de")}</label>
              <select id={`an-af-${block.id}`} className={fieldCls} value={anim.after?.id ?? ""} onChange={(e) => patch({ after: { ...anim.after, id: e.target.value } }, "af")}>
                {!others.some((o) => o.id === anim.after?.id) && <option value={anim.after?.id ?? ""}>{tx("(elige un componente con animación)")}</option>}
                {others.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select></div>
            <div><label className={lbl} htmlFor={`an-ad-${block.id}`}>{tx("Retardo extra (ms)")}</label><input id={`an-ad-${block.id}`} type="number" min={0} max={ANIM_LIMITS.delayMax} step={50} className={fieldCls} value={anim.after?.delay ?? 0} onChange={(e) => anim.after && patch({ after: { ...anim.after, delay: Number(e.target.value) } }, "ad")} /></div>
            {!others.length && <p className="col-span-2 text-xs text-muted-foreground">{tx("Ningún otro componente de la página tiene animación todavía.")}</p>}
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
            {PROPS.filter((p) => p !== "along" || !!anim.path).map((p) => {
              const on = cur[p] !== undefined;
              const id = `an-${p}-${block.id}`;
              const range = PROP_RANGE[p];
              return (
                <div key={p} className="flex items-center gap-2">
                  <input id={`${id}-on`} type="checkbox" checked={on} onChange={(e) => toggle(p, e.target.checked)} aria-label={`${tx("Usar")}: ${tx(PROP_LABEL[p])}`} />
                  <label htmlFor={id} className="w-32 shrink-0 text-xs">{tx(PROP_LABEL[p])}</label>
                  {p === "bg" || p === "color" ? (
                    <input id={id} type="color" disabled={!on} value={hex6(cur[p], p === "bg" ? "#ffffff" : "#000000")} onChange={(e) => setFrame(frames.indexOf(cur), { ...cur, [p]: e.target.value }, p)} className="h-8 w-12 rounded border border-border" />
                  ) : p === "shadow" ? (
                    <div className="grid w-full grid-cols-5 gap-1" role="group" aria-label={tx("Sombra")}>
                      {(["x", "y", "blur", "alpha"] as const).map((f) => (
                        <input key={f} type="number" disabled={!on} aria-label={{ x: tx("Sombra: desplazamiento X (px)"), y: tx("Sombra: desplazamiento Y (px)"), blur: tx("Sombra: desenfoque (px)"), alpha: tx("Sombra: opacidad (%)") }[f]} title={{ x: "X", y: "Y", blur: "px", alpha: "%" }[f]} min={f === "alpha" || f === "blur" ? 0 : -200} max={f === "alpha" ? 100 : 200} className={fieldCls} value={on ? (cur.shadow?.[f] ?? 0) : ""} onChange={(e) => cur.shadow && setFrame(frames.indexOf(cur), { ...cur, shadow: { ...cur.shadow, [f]: Number(e.target.value) } }, `sh-${f}`)} />
                      ))}
                      <input type="color" disabled={!on} aria-label={tx("Sombra: color")} value={hex6(cur.shadow?.color, "#000000")} onChange={(e) => cur.shadow && setFrame(frames.indexOf(cur), { ...cur, shadow: { ...cur.shadow, color: e.target.value } }, "sh-c")} className="h-8 w-full rounded border border-border" />
                    </div>
                  ) : p === "gradient" ? (
                    <div className="grid w-full grid-cols-3 gap-1" role="group" aria-label={tx("Degradado de fondo")}>
                      <input type="color" disabled={!on} aria-label={tx("Degradado: color inicial")} value={hex6(cur.gradient?.from, "#ffffff")} onChange={(e) => cur.gradient && setFrame(frames.indexOf(cur), { ...cur, gradient: { ...cur.gradient, from: e.target.value } }, "gr-f")} className="h-8 w-full rounded border border-border" />
                      <input type="color" disabled={!on} aria-label={tx("Degradado: color final")} value={hex6(cur.gradient?.to, "#999999")} onChange={(e) => cur.gradient && setFrame(frames.indexOf(cur), { ...cur, gradient: { ...cur.gradient, to: e.target.value } }, "gr-t")} className="h-8 w-full rounded border border-border" />
                      <input type="number" disabled={!on} aria-label={tx("Degradado: ángulo (°)")} min={0} max={360} className={fieldCls} value={on ? (cur.gradient?.angle ?? 90) : ""} onChange={(e) => cur.gradient && setFrame(frames.indexOf(cur), { ...cur, gradient: { ...cur.gradient, angle: Number(e.target.value) } }, "gr-a")} />
                    </div>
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

      {frames.length >= 2 && (
        <div className="space-y-1.5 rounded border border-border p-2">
          <p className="text-xs font-medium">{tx("Movimiento por una trayectoria")}</p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={tx("Trayectorias listas")}>
            {PATH_PRESETS.map((p) => (
              <button key={p.key} type="button" aria-pressed={anim.path === p.d} onClick={() => setPath(p.d)} className={cn("rounded border border-border px-2 py-1 text-xs hover:bg-muted", anim.path === p.d && "bg-muted")}>{tx(p.label)}</button>
            ))}
            {anim.path && <button type="button" onClick={() => setPath(undefined)} className="rounded border border-border px-2 py-1 text-xs hover:bg-muted">{tx("Sin trayectoria")}</button>}
          </div>
          {anim.path && (
            <>
              <svg viewBox="-20 -150 300 300" className="h-16 w-full rounded bg-muted/50" aria-hidden focusable="false"><path d={anim.path} fill="none" stroke="currentColor" strokeWidth={3} vectorEffect="non-scaling-stroke" /></svg>
              <p className="text-xs text-muted-foreground">{tx("Cada fotograma con «Avance por la trayectoria» marca en qué punto del recorrido está el componente (0 % = salida, 100 % = llegada). Sale desde donde está.")}</p>
              <label className={lbl} htmlFor={`an-path-${block.id}`}>{tx("Trazado (avanzado, en píxeles desde el punto de partida)")}</label>
              <input id={`an-path-${block.id}`} className={fieldCls} defaultValue={anim.path} key={anim.path} maxLength={800} onBlur={(e) => { const d = normalizeMotionPath(e.target.value); if (d && d !== anim.path) setPath(d); else e.target.value = anim.path ?? ""; }} />
            </>
          )}
        </div>
      )}

      {(anim.keyframes || anim.draw) && (
        <div className="space-y-1.5 rounded border border-border p-2">
          <p className="text-xs font-medium">{tx("Pausa y final")}</p>
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!anim.pauseOnHover} onChange={(e) => patch({ pauseOnHover: e.target.checked || undefined }, "poh")} />{tx("Pausar al pasar el cursor o con el foco dentro")}</label>
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={!!anim.control} onChange={(e) => patch({ control: e.target.checked || undefined }, "ctl")} />{tx("Mostrar un botón para pausar y reanudar")}</label>
          <div><label className={lbl} htmlFor={`an-end-${block.id}`}>{tx("Al terminar")}</label>
            <select id={`an-end-${block.id}`} className={fieldCls} value={anim.end ?? "keep"} onChange={(e) => patch({ end: e.target.value === "reset" ? "reset" : undefined }, "end")}>
              {(["keep", "reset"] as const).map((x) => <option key={x} value={x}>{tx(END_LABEL[x])}</option>)}
            </select></div>
        </div>
      )}

      {(anim.keyframes || anim.draw) && (
        <div className="space-y-1.5 rounded border border-border p-2">
          <p className="text-xs font-medium">{tx("Secuencia coordinada con otros componentes")}</p>
          <datalist id={`an-groups-${block.id}`}>{Array.from(groups).map((g) => <option key={g} value={g} />)}</datalist>
          <div className="grid grid-cols-3 gap-2">
            <div><label className={lbl} htmlFor={`an-sg-${block.id}`}>{tx("Grupo")}</label><input id={`an-sg-${block.id}`} list={`an-groups-${block.id}`} className={fieldCls} maxLength={40} placeholder={tx("Sin grupo")} value={anim.seq?.group ?? ""} onChange={(e) => patch({ seq: e.target.value.trim() ? { order: 0, stagger: 200, ...anim.seq, group: e.target.value.trim() } : undefined }, "sg")} /></div>
            <div><label className={lbl} htmlFor={`an-so-${block.id}`}>{tx("Orden")}</label><input id={`an-so-${block.id}`} type="number" min={0} max={99} disabled={!anim.seq} className={fieldCls} value={anim.seq?.order ?? 0} onChange={(e) => anim.seq && patch({ seq: { ...anim.seq, order: Number(e.target.value) } }, "so")} /></div>
            <div><label className={lbl} htmlFor={`an-ss-${block.id}`}>{tx("Escalonado (ms)")}</label><input id={`an-ss-${block.id}`} type="number" min={0} max={5000} step={50} disabled={!anim.seq} className={fieldCls} value={anim.seq?.stagger ?? 0} onChange={(e) => anim.seq && patch({ seq: { ...anim.seq, stagger: Number(e.target.value) } }, "ss")} /></div>
          </div>
          <p className="text-xs text-muted-foreground">{tx("Los componentes del mismo grupo (con «Al aparecer en pantalla») empiezan a la vez; cada uno espera su orden × el escalonado.")}</p>
        </div>
      )}

      <div className="space-y-1.5 rounded border border-border p-2">
        <p className="text-xs font-medium">{tx("Animación por dispositivo")}</p>
        {ANIM_DEVICES.map((d) => {
          const o = anim.dev?.[d];
          const mode = o?.off ? "off" : o ? "custom" : "same";
          return (
            <div key={d} className="space-y-1">
              <div className="flex items-center gap-2">
                <label className="w-16 shrink-0 text-xs" htmlFor={`an-dev-${d}-${block.id}`}>{tx(DEVICE_NAME[d])}</label>
                <select id={`an-dev-${d}-${block.id}`} className={fieldCls} value={mode} onChange={(e) => setDev(d, e.target.value === "off" ? { off: true } : e.target.value === "custom" ? { duration: timing.duration, delay: timing.delay } : undefined)}>
                  <option value="same">{tx("Igual que en ordenador")}</option><option value="off">{tx("Sin animación")}</option><option value="custom">{tx("Otra duración y retardo")}</option>
                </select>
              </div>
              {mode === "custom" && (
                <div className="grid grid-cols-2 gap-2 pl-[4.5rem]">
                  <input type="number" aria-label={`${tx(DEVICE_NAME[d])}: ${tx("Duración (ms)")}`} min={ANIM_LIMITS.durationMin} max={ANIM_LIMITS.durationMax} step={50} className={fieldCls} value={o?.duration ?? timing.duration} onChange={(e) => setDev(d, { ...o, duration: Number(e.target.value) })} />
                  <input type="number" aria-label={`${tx(DEVICE_NAME[d])}: ${tx("Retardo (ms)")}`} min={0} max={ANIM_LIMITS.delayMax} step={50} className={fieldCls} value={o?.delay ?? timing.delay} onChange={(e) => setDev(d, { ...o, delay: Number(e.target.value) })} />
                </div>
              )}
            </div>
          );
        })}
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
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={test} aria-pressed={testing} className="rounded bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground">{testing ? tx("Detener la prueba") : tx("Probar en el lienzo")}</button>
          <button type="button" onClick={restart} className="rounded border border-border px-3 py-1.5 text-xs hover:bg-muted">{tx("Reiniciar")}</button>
          {anim.keyframes && (
            <label className="flex w-full items-center gap-2 text-xs">{tx("Cabezal")}
              <input type="range" min={0} max={100} step={1} value={head} onChange={(e) => scrubTo(Number(e.target.value))} aria-valuetext={`${head} %`} className="flex-1" />
              <span className="w-9 text-right tabular-nums">{head} %</span>
            </label>
          )}
          <button type="button" onClick={() => { setAnimPreview(null); setTesting(false); write(undefined, "clear"); }} className="rounded border border-border px-3 py-1.5 text-xs hover:bg-muted">{tx("Quitar la animación")}</button>
        </div>
      )}
    </fieldset>
  );
}

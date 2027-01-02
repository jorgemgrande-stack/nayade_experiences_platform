/**
 * Elephant Studio — «Comportamiento › Efectos e interacciones». Se agrupan por lo que los dispara; cada efecto elige a
 * qué apunta (este bloque, una parte u otro bloque de la página), sus opciones, su sitio en la secuencia y los ajustes
 * de tableta y móvil. Esquema: shared/studio/effects.ts.
 */
import { useId, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Play, Plus, SkipForward, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { useFollowedDevice } from "@/components/admin/studio/DeviceDesign";
import type { FxPlay } from "@/lib/effects/useEffectsRuntime";
import { blockLabel, type Device, type PageBlock } from "@shared/pageBlocks";
import { walk } from "@shared/studio/tree";
import {
  FX_DIRECTIONS, FX_EASINGS, FX_MAX_PER_BLOCK, FX_ORIGINS, FX_PARTS, FX_PART_LABEL, FX_PRESET_DEFS, FX_TRIGGERS, FX_TRIGGER_LABEL,
  createEffect, framesFor, isInteractive, optionsFor, presetsFor, FX_DEFAULTS,
  type BlockEffect, type FxControl, type FxDeviceOverride, type FxOptions, type FxPart, type FxPreset, type FxTrigger,
} from "@shared/studio/effects";

const DIRECTION_FROM: Record<string, string> = { left: "Desde la izquierda", right: "Desde la derecha", up: "Desde arriba", down: "Desde abajo" };
const DIRECTION_TO: Record<string, string> = { left: "Hacia la izquierda", right: "Hacia la derecha", up: "Hacia arriba", down: "Hacia abajo" };
const EASING_LABEL: Record<string, string> = { "ease-out": "Frena al llegar", ease: "Suave", "ease-in": "Arranca despacio", "ease-in-out": "Suave al empezar y al acabar", linear: "Constante", bounce: "Con rebote" };
const ORIGIN_LABEL: Record<string, string> = {
  center: "Centro", top: "Arriba", bottom: "Abajo", left: "Izquierda", right: "Derecha",
  "top left": "Arriba a la izquierda", "top right": "Arriba a la derecha", "bottom left": "Abajo a la izquierda", "bottom right": "Abajo a la derecha",
};
const NUMBERS: Partial<Record<FxControl, { key: keyof FxOptions; label: string; min: number; max: number; step: number }>> = {
  duration: { key: "duration", label: "Duración (ms)", min: 50, max: 60000, step: 50 },
  delay: { key: "delay", label: "Retraso (ms)", min: 0, max: 20000, step: 50 },
  distance: { key: "distance", label: "Distancia (px)", min: 0, max: 600, step: 4 },
  intensity: { key: "intensity", label: "Intensidad (%)", min: 1, max: 100, step: 1 },
  stagger: { key: "stagger", label: "Escalonado entre elementos (ms)", min: 0, max: 3000, step: 20 },
  threshold: { key: "threshold", label: "Parte visible para empezar (%)", min: 0, max: 100, step: 5 },
  count: { key: "count", label: "Repeticiones (0 = sin fin)", min: 0, max: 100, step: 1 },
};

const select = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
const input = "h-9 w-full rounded-md border border-input bg-background px-2 text-sm";

/** Muestra del movimiento al pasar o enfocar el botón, con los mismos fotogramas que la web */
function preview(el: HTMLElement, preset: FxPreset) {
  const dot = el.querySelector<HTMLElement>("[data-dot]");
  if (!dot?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const o = { ...FX_DEFAULTS, ...FX_PRESET_DEFS[preset].defaults };
  const frames = framesFor(preset, { ...o, distance: Math.min(o.distance, 14), color: "#f59e0b" });
  if (frames.length) dot.animate(frames as Keyframe[], { duration: 700, easing: "ease-out" });
}

export function EffectsPanel({ block, blocks, onChange, onPlay, live, onLive }: {
  block: PageBlock;
  /** La página entera: otros bloques a los que se puede apuntar */
  blocks: PageBlock[];
  onChange: (effects: BlockEffect[]) => void;
  onPlay: (p: Omit<FxPlay, "nonce">) => void;
  live: boolean;
  onLive: (v: boolean) => void;
}) {
  const tx = useStudioText();
  const ids = useId();
  const effects = block.effects ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<FxTrigger | "">("");
  const [step, setStep] = useState(-1);

  const others: Array<{ id: string; label: string }> = [];
  const seen = new Map<string, number>();
  walk(blocks, ({ block: b }) => {
    const n = (seen.get(b.type) ?? 0) + 1;
    seen.set(b.type, n);
    const d = b.data as { title?: string; text?: string };
    const name = (d.title || d.text || "").toString().replace(/\s+/g, " ").slice(0, 28);
    if (b.id !== block.id) others.push({ id: b.id, label: `${tx(blockLabel(b.type))} ${n}${name ? ` · ${name}` : ""}` });
  });
  const groups = Array.from(new Map(blocks.flatMap((b) => (b.group ? [[b.group.id, b.group.name] as const] : []))), ([id, name]) => ({ id, label: tx("Conjunto «{name}»", { name }) }));
  const exists = (t: BlockEffect["target"]) => (t.groupId ? groups.some((g) => g.id === t.groupId) : !t.blockId || t.blockId === block.id || others.some((o) => o.id === t.blockId));

  const patch = (id: string, fn: (e: BlockEffect) => BlockEffect) => onChange(effects.map((e) => (e.id === id ? fn(e) : e)));
  const move = (id: string, dir: -1 | 1) => {
    const list = [...effects];
    const i = list.findIndex((e) => e.id === id);
    let j = i + dir;
    while (j >= 0 && j < list.length && list[j].trigger !== list[i].trigger) j += dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    onChange(list);
  };
  const add = (trigger: FxTrigger, preset: FxPreset) => {
    const e = createEffect(trigger, preset);
    onChange([...effects, e]);
    setOpen(e.id);
    setAdding("");
  };
  const playable = effects.filter((e) => e.trigger !== "pointer" && e.preset !== "marquee");

  return (
    <section className="space-y-3 border-t border-border pt-4" aria-labelledby={`${ids}-h`}>
      <h3 id={`${ids}-h`} className="text-sm font-semibold">{tx("Efectos e interacciones")}</h3>
      <label className="flex items-center justify-between gap-3 text-sm">
        {tx("Probar los efectos en el lienzo")}
        <Switch checked={live} onCheckedChange={onLive} />
      </label>
      {playable.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => { setStep(-1); onPlay({ blockId: block.id }); }}>
            <Play className="mr-1 h-3.5 w-3.5" /> {tx("Reproducir desde el inicio")}
          </Button>
          {playable.length > 1 && (
            <Button type="button" size="sm" variant="outline" onClick={() => { const next = (step + 1) % playable.length; setStep(next); onPlay({ blockId: block.id, step: next }); }}>
              <SkipForward className="mr-1 h-3.5 w-3.5" /> {tx("Siguiente paso")} {step >= 0 ? `(${step + 1}/${playable.length})` : ""}
            </Button>
          )}
        </div>
      )}

      {FX_TRIGGERS.filter((t) => effects.some((e) => e.trigger === t)).map((trigger) => (
        <div key={trigger} className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx(FX_TRIGGER_LABEL[trigger])}</h4>
          <ul className="space-y-2">
            {effects.filter((e) => e.trigger === trigger).map((e, i, group) => (
              <li key={e.id} className="rounded-lg border border-border">
                <div className="flex items-center gap-1 p-1.5">
                  <button type="button" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)} className="flex min-w-0 flex-1 items-center gap-1.5 rounded p-1 text-left text-sm">
                    <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open === e.id ? "" : "-rotate-90"}`} aria-hidden />
                    <span className="min-w-0 truncate">{tx(FX_PRESET_DEFS[e.preset].label)} · {tx(FX_PART_LABEL[e.target.part])}</span>
                    {!exists(e.target) && <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-warning" aria-label={tx("El objetivo ya no existe")} />}
                  </button>
                  <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-30" disabled={i === 0} onClick={() => move(e.id, -1)} aria-label={tx("Subir en la secuencia")}><ArrowUp className="h-3.5 w-3.5" /></button>
                  <button type="button" className="rounded p-1 hover:bg-muted disabled:opacity-30" disabled={i === group.length - 1} onClick={() => move(e.id, 1)} aria-label={tx("Bajar en la secuencia")}><ArrowDown className="h-3.5 w-3.5" /></button>
                  {e.trigger !== "pointer" && e.preset !== "marquee" && (
                    <button type="button" className="rounded p-1 hover:bg-muted" onClick={() => onPlay({ blockId: block.id, effectId: e.id })} aria-label={tx("Reproducir efecto")}><Play className="h-3.5 w-3.5" /></button>
                  )}
                  <button type="button" className="rounded p-1 text-muted-foreground hover:text-destructive" onClick={() => onChange(effects.filter((x) => x.id !== e.id))} aria-label={tx("Quitar el efecto")}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
                {!exists(e.target) && <p className="px-3 pb-2 text-xs text-warning">{tx("El bloque al que apuntaba se ha eliminado. Elige otro objetivo o quita el efecto; en tu web no se ejecuta.")}</p>}
                {open === e.id && <EffectFields effect={e} first={i === 0} blockId={block.id} others={others} groups={groups} onPatch={(fn) => patch(e.id, fn)} />}
              </li>
            ))}
          </ul>
        </div>
      ))}

      {effects.length < FX_MAX_PER_BLOCK && (
        <div className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span className="flex items-center gap-1 font-medium"><Plus className="h-3.5 w-3.5" aria-hidden /> {tx("Añadir un efecto")}</span>
            <select className={select} value={adding} onChange={(e) => setAdding(e.target.value as FxTrigger | "")}>
              <option value="">{tx("¿Qué lo pone en marcha?")}</option>
              {FX_TRIGGERS.map((t) => <option key={t} value={t}>{tx(FX_TRIGGER_LABEL[t])}</option>)}
            </select>
          </label>
          {adding && (
            <div className="grid grid-cols-2 gap-2">
              {presetsFor(adding).map((p) => (
                <button key={p} type="button" onClick={() => add(adding, p)} onPointerEnter={(e) => preview(e.currentTarget, p)} onFocus={(e) => preview(e.currentTarget, p)} className="flex items-center gap-2 rounded-lg border border-border p-2 text-left text-xs hover:border-primary">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded bg-muted" aria-hidden><span data-dot className="block h-4 w-4 rounded-sm bg-primary" /></span>
                  <span className="min-w-0">{tx(FX_PRESET_DEFS[p].label)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{tx("Quien prefiera menos movimiento verá la página quieta y completa.")}</p>
    </section>
  );
}

function EffectFields({ effect: e, first, blockId, others, groups, onPatch }: {
  effect: BlockEffect;
  first: boolean;
  blockId: string;
  others: Array<{ id: string; label: string }>;
  groups: Array<{ id: string; label: string }>;
  onPatch: (fn: (e: BlockEffect) => BlockEffect) => void;
}) {
  const tx = useStudioText();
  const [device, setDevice] = useFollowedDevice();
  const def = FX_PRESET_DEFS[e.preset];
  const own: FxDeviceOverride = device === "desktop" ? {} : e.devices?.[device] ?? {};
  // Lo que valdría en ese dispositivo aunque esté apagado, para enseñar sus valores
  const shown = optionsFor({ ...e, devices: { tablet: { ...e.devices?.tablet, off: false }, mobile: { ...e.devices?.mobile, off: false } } }, device) ?? e.options;
  const off = optionsFor(e, device) === null;
  const setOption = <K extends keyof FxOptions>(key: K, value: FxOptions[K]) =>
    onPatch((x) => (device === "desktop" ? { ...x, options: { ...x.options, [key]: value } } : { ...x, devices: { ...x.devices, [device]: { ...x.devices?.[device], [key]: value } } }));
  const controls = def.controls.filter((c) => (c !== "stagger" || e.target.part !== "self") && (c !== "threshold" && c !== "repeat" ? true : e.trigger === "enter" || e.trigger === "exit") && (c !== "range" || e.trigger === "scroll") && ((c !== "duration" && c !== "delay" && c !== "easing") || e.trigger !== "scroll"));
  const field = (label: string, node: React.ReactNode) => (
    <label key={label} className="block space-y-1 text-xs"><span className="font-medium">{label}</span>{node}</label>
  );
  const choose = <K extends "easing" | "direction" | "origin">(key: K, label: string, values: readonly string[], names: Record<string, string>) =>
    field(label, (
      <select className={select} value={shown[key]} onChange={(ev) => setOption(key, ev.target.value as FxOptions[K])}>
        {values.map((v) => <option key={v} value={v}>{tx(names[v])}</option>)}
      </select>
    ));
  const number = (key: keyof FxOptions, label: string, min: number, max: number, step: number) =>
    field(tx(label), <input type="number" className={input} min={min} max={max} step={step} value={shown[key] as number} onChange={(ev) => setOption(key, Math.min(max, Math.max(min, Number(ev.target.value) || 0)) as never)} />);

  return (
    <div className="space-y-3 border-t border-border p-3">
      {field(tx("Efecto"), (
        <select className={select} value={e.preset} onChange={(ev) => onPatch((x) => { const n = createEffect(x.trigger, ev.target.value as FxPreset); return { ...n, id: x.id, order: x.order, target: { ...n.target, blockId: x.target.blockId, ...(x.target.groupId ? { groupId: x.target.groupId } : {}) } }; })}>
          {presetsFor(e.trigger).map((p) => <option key={p} value={p}>{tx(FX_PRESET_DEFS[p].label)}</option>)}
        </select>
      ))}
      {isInteractive(e.trigger) && field(tx("Qué hay que señalar o pulsar (en este bloque)"), (
        <select className={select} value={e.on} onChange={(ev) => onPatch((x) => ({ ...x, on: ev.target.value as FxPart }))}>
          {FX_PARTS.map((p) => <option key={p} value={p}>{tx(FX_PART_LABEL[p])}</option>)}
        </select>
      ))}
      {field(tx("Bloque afectado"), (
        <select className={select} value={e.target.groupId ? `group:${e.target.groupId}` : e.target.blockId === blockId ? "" : e.target.blockId} onChange={(ev) => onPatch((x) => { const v = ev.target.value; return { ...x, target: v.startsWith("group:") ? { blockId: "", part: x.target.part, groupId: v.slice(6) } : { blockId: v, part: x.target.part } }; })}>
          <option value="">{tx("Este bloque")}</option>
          {groups.map((g) => <option key={g.id} value={`group:${g.id}`}>{g.label}</option>)}
          {others.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          {e.target.groupId && !groups.some((g) => g.id === e.target.groupId) && <option value={`group:${e.target.groupId}`}>{tx("El objetivo ya no existe")}</option>}
          {e.target.blockId && e.target.blockId !== blockId && !others.some((o) => o.id === e.target.blockId) && <option value={e.target.blockId}>{tx("El objetivo ya no existe")}</option>}
        </select>
      ))}
      {field(tx("Parte afectada"), (
        <select className={select} value={e.target.part} onChange={(ev) => onPatch((x) => ({ ...x, target: { ...x.target, part: ev.target.value as FxPart } }))}>
          {FX_PARTS.map((p) => <option key={p} value={p}>{tx(FX_PART_LABEL[p])}</option>)}
        </select>
      ))}
      {!first && ["load", "enter", "exit"].includes(e.trigger) && field(tx("En la secuencia"), (
        <select className={select} value={e.order} onChange={(ev) => onPatch((x) => ({ ...x, order: ev.target.value === "after" ? "after" : "with" }))}>
          <option value="with">{tx("A la vez que el anterior")}</option>
          <option value="after">{tx("Cuando termine el anterior")}</option>
        </select>
      ))}

      <div role="group" aria-label={tx("Ajustes por dispositivo")} className="flex gap-0.5 rounded-md bg-muted p-0.5 text-xs">
        {([["desktop", "Todos"], ["tablet", "Tableta"], ["mobile", "Móvil"]] as const).map(([d, label]) => (
          <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)} className={`flex-1 rounded px-2 py-1 ${device === d ? "bg-background font-medium shadow-sm" : "text-muted-foreground"}`}>
            {tx(label)}
          </button>
        ))}
      </div>
      {device !== "desktop" && (
        <div className="space-y-2">
          <label className="flex items-center justify-between gap-3 text-xs">
            {tx("Desactivado en este dispositivo")}
            <Switch checked={off} onCheckedChange={(v) => onPatch((x) => ({ ...x, devices: { ...x.devices, [device]: { ...x.devices?.[device], off: v } } }))} />
          </label>
          {Object.keys(own).length > 0 ? (
            <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => onPatch((x) => { const { [device]: _gone, ...rest } = x.devices ?? {}; return { ...x, devices: rest }; })}>{tx("Volver a heredar")}</button>
          ) : <p className="text-xs text-muted-foreground">{tx("Hereda los ajustes de la pantalla mayor.")}</p>}
        </div>
      )}
      {!off && (
        <div className="space-y-3">
          {controls.map((c) => {
            const n = NUMBERS[c];
            if (n) return number(n.key, n.label, n.min, n.max, n.step);
            if (c === "easing") return choose("easing", tx("Aceleración"), FX_EASINGS, EASING_LABEL);
            if (c === "direction") return choose("direction", tx("Dirección"), FX_DIRECTIONS, ["slide", "fadeSlide", "reveal"].includes(e.preset) ? DIRECTION_FROM : DIRECTION_TO);
            if (c === "origin") return choose("origin", tx("Punto de apoyo"), FX_ORIGINS, ORIGIN_LABEL);
            if (c === "color") return field(tx("Color"), <input type="color" className="h-9 w-16 cursor-pointer rounded-md border border-border" value={shown.color} onChange={(ev) => setOption("color", ev.target.value)} />);
            if (c === "repeat") return field(tx("Repetición"), (
              <select className={select} value={shown.repeat} onChange={(ev) => setOption("repeat", ev.target.value === "always" ? "always" : "once")}>
                <option value="once">{tx("Una sola vez")}</option>
                <option value="always">{tx("Cada vez que vuelve a verse")}</option>
              </select>
            ));
            if (c === "range") return (
              <div key="range" className="grid grid-cols-2 gap-2">
                {number("start", "Empieza en (%)", 0, 100, 5)}
                {number("end", "Termina en (%)", 0, 100, 5)}
              </div>
            );
            return null;
          })}
          {e.trigger === "scroll" && <p className="text-xs text-muted-foreground">{tx("0 % es cuando el bloque asoma por abajo y 100 % cuando sale por arriba.")}</p>}
        </div>
      )}
    </div>
  );
}

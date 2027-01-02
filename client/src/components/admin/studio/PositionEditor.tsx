/**
 * Elephant Studio: posicionamiento avanzado y composición libre (ES-035). Modo, anclaje respecto al contenedor, coordenadas X e Y,
 * profundidad, rotación, escala, origen y desbordamiento, de la vista activa (escritorio, tableta o móvil). Sin valores propios el
 * bloque se coloca como siempre.
 */
import { useContext, useState } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioDeviceContext, ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { LenInput, fieldCls } from "@/components/admin/studio/LenInput";
import { NumInput } from "@/components/admin/studio/NumInput";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { POS_ANCHORS, POS_MODES, POS_OVERFLOW, circularLayout, copyPosToAll, setPosSpec, normalizePosition, type PosAnchor, type PosSpec } from "@shared/studio/position";

const MODE_LABEL: Record<string, string> = { static: "Normal (en el flujo)", relative: "Relativo (desplazado)", absolute: "Absoluto (libre dentro del contenedor)", fixed: "Fijo en la pantalla", sticky: "Pegajoso al desplazarse" };
const OVERFLOW_LABEL: Record<string, string> = { visible: "Visible", hidden: "Recortar", clip: "Recortar (sin scroll)", auto: "Desplazable" };
const ANCHOR_LABEL: Record<PosAnchor, string> = { tl: "Arriba izquierda", tc: "Arriba centro", tr: "Arriba derecha", cl: "Centro izquierda", c: "Centro", cr: "Centro derecha", bl: "Abajo izquierda", bc: "Abajo centro", br: "Abajo derecha" };
const linkClass = "text-xs font-medium text-primary underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-40 disabled:no-underline";

function AnchorGrid({ value, onPick, label }: { value: PosAnchor; onPick: (a: PosAnchor) => void; label: string }) {
  const tx = useStudioText();
  return (
    <div role="radiogroup" aria-label={label} className="grid w-24 grid-cols-3 gap-1">
      {POS_ANCHORS.map((a) => (
        <button key={a} type="button" role="radio" aria-checked={value === a} aria-label={tx(ANCHOR_LABEL[a])} title={tx(ANCHOR_LABEL[a])} onClick={() => onPick(a)}
          className={cn("h-6 rounded border border-border", value === a ? "bg-primary" : "bg-background hover:bg-muted")} />
      ))}
    </div>
  );
}

export function PositionEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const own: PosSpec = block.pos?.[device] ?? {};
  const mode = own.mode ?? "static";
  const free = mode === "absolute" || mode === "fixed";
  const [radius, setRadius] = useState(180);
  const [col, setCol] = useState(0);

  const write = (fn: (pos: PageBlock["pos"]) => PageBlock["pos"], key: string) =>
    update((b) => {
      const pos = fn(b.pos);
      const { pos: _old, ...rest } = b as PageBlock & { pos?: unknown };
      return (pos ? { ...rest, pos } : rest) as PageBlock;
    }, `${block.id}:${device}:pos:${key}`);
  const patch = (p: Partial<PosSpec>, key: string) => write((pos) => setPosSpec(pos, device, { ...(pos?.[device] ?? {}), ...p }), key);
  const clear = (k: keyof PosSpec) => write((pos) => { const { [k]: _x, ...rest } = pos?.[device] ?? {}; return setPosSpec(pos, device, rest); }, `clear-${k}`);

  const section = block.type === "section" ? block : null;
  const circle = () => {
    if (!section) return;
    update((b) => {
      if (b.type !== "section") return b;
      const columns = b.data.columns.map((c, i) => {
        if (i !== col) return c;
        const specs = circularLayout(c.blocks.length, radius);
        return { ...c, blocks: c.blocks.map((cb, j) => ({ ...cb, pos: normalizePosition({ ...(cb.pos ?? {}), [device]: { ...(cb.pos?.[device] ?? {}), ...specs[j] } }) } as PageBlock)) };
      });
      return { ...b, data: { ...b.data, columns } } as PageBlock;
    }, `${block.id}:${device}:pos:circle`);
  };

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Posición y composición")} data-studio-position>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Posición y composición")}</h3>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Coloca este componente donde quieras, también encima de otros. Los valores valen solo para este tamaño; sin valores propios se coloca como siempre.")}</p>
      <label className="block space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{tx("Modo de posición")}</span>
        <select value={mode} onChange={(e) => patch({ mode: e.target.value as PosSpec["mode"] }, "mode")} className={fieldCls}>
          {POS_MODES.map((m) => <option key={m} value={m}>{tx(MODE_LABEL[m])}</option>)}
        </select>
      </label>
      {free && (
        <div className="flex items-start gap-3">
          <div className="space-y-1">
            <span className="text-xs text-muted-foreground">{tx("Anclar a")}</span>
            <AnchorGrid value={own.anchor ?? "tl"} onPick={(a) => patch({ anchor: a }, "anchor")} label={tx("Anclaje respecto al contenedor")} />
          </div>
          <p className="flex-1 text-xs leading-relaxed text-muted-foreground">{tx("X e Y se miden desde ese punto del contenedor (la columna que lo contiene). En el centro, valores negativos suben o van a la izquierda.")}</p>
        </div>
      )}
      {(free || mode === "relative" || mode === "sticky") && (
        <div className="grid gap-2">
          {mode !== "sticky" && <LenInput id={`${block.id}-${device}-px`} label="X" value={own.x} onChange={(v) => (v ? patch({ x: v }, "x") : clear("x"))} />}
          <LenInput id={`${block.id}-${device}-py`} label={mode === "sticky" ? tx("Distancia arriba") : "Y"} value={own.y} onChange={(v) => (v ? patch({ y: v }, "y") : clear("y"))} />
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Profundidad")}
          <input type="number" step="1" min={-100} max={1000} value={own.z ?? ""} placeholder="—" onChange={(e) => (e.target.value === "" ? clear("z") : patch({ z: Number(e.target.value) }, "z"))} className={fieldCls} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Rotación (°)")}
          <input type="number" step="any" value={own.rotate ?? ""} placeholder="0" onChange={(e) => (e.target.value === "" ? clear("rotate") : patch({ rotate: Number(e.target.value) }, "rotate"))} className={fieldCls} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Escala")}
          <input type="number" step="0.05" min={0.05} max={20} value={own.scale ?? ""} placeholder="1" onChange={(e) => (e.target.value === "" ? clear("scale") : patch({ scale: Number(e.target.value) }, "scale"))} className={fieldCls} /></label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Giro 3D lateral (°)")}
          <NumInput step="any" min={-60} max={60} value={own.tiltY ?? ""} placeholder="0" onCommit={(e) => (e.target.value === "" ? clear("tiltY") : patch({ tiltY: Number(e.target.value) }, "tiltY"))} className={fieldCls} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Giro 3D vertical (°)")}
          <NumInput step="any" min={-60} max={60} value={own.tiltX ?? ""} placeholder="0" onCommit={(e) => (e.target.value === "" ? clear("tiltX") : patch({ tiltX: Number(e.target.value) }, "tiltX"))} className={fieldCls} /></label>
        <label className="space-y-1 text-xs text-muted-foreground">{tx("Perspectiva (px)")}
          <NumInput step="100" min={200} max={5000} value={own.perspective ?? ""} placeholder="1200" onCommit={(e) => (e.target.value === "" ? clear("perspective") : patch({ perspective: Number(e.target.value) }, "perspective"))} className={fieldCls} /></label>
      </div>
      {(own.rotate || own.scale || own.tiltX || own.tiltY) && (
        <div className="flex items-center gap-3">
          <div className="space-y-1"><span className="text-xs text-muted-foreground">{tx("Origen de la transformación")}</span>
            <AnchorGrid value={own.origin ?? "c"} onPick={(a) => patch({ origin: a, originX: undefined, originY: undefined }, "origin")} label={tx("Origen de la transformación")} /></div>
          <div className="grid flex-1 grid-cols-2 gap-2">
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Origen X (%)")}
              <NumInput step="any" min={0} max={100} value={own.originX ?? ""} placeholder="—" onCommit={(e) => (e.target.value === "" ? clear("originX") : patch({ originX: Number(e.target.value) }, "originX"))} className={fieldCls} /></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Origen Y (%)")}
              <NumInput step="any" min={0} max={100} value={own.originY ?? ""} placeholder="—" onCommit={(e) => (e.target.value === "" ? clear("originY") : patch({ originY: Number(e.target.value) }, "originY"))} className={fieldCls} /></label>
          </div>
        </div>
      )}
      <label className="block space-y-1 text-sm">
        <span className="text-xs text-muted-foreground">{tx("Desbordamiento del contenido")}</span>
        <select value={own.overflow ?? "visible"} onChange={(e) => patch({ overflow: e.target.value as PosSpec["overflow"] }, "overflow")} className={fieldCls}>
          {POS_OVERFLOW.map((o) => <option key={o} value={o}>{tx(OVERFLOW_LABEL[o])}</option>)}
        </select>
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="button" className={linkClass} disabled={!block.pos?.[device]} onClick={() => write((pos) => setPosSpec(pos, device, undefined), "reset")}>{tx("Restablecer este tamaño")}</button>
        <button type="button" className={linkClass} disabled={!block.pos?.[device]} onClick={() => write((pos) => copyPosToAll(pos, device), "all")}>{tx("Aplicar a todos los tamaños")}</button>
      </div>
      {section && (
        <fieldset className="space-y-2 rounded-md border border-border p-2">
          <legend className="px-1 text-xs font-medium">{tx("Distribuir en círculo")}</legend>
          <p className="text-xs text-muted-foreground">{tx("Coloca los módulos de una columna alrededor del centro de la columna (el primero arriba, en sentido horario). Después puedes ajustar cada uno por separado.")}</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Columna")}
              <select value={col} onChange={(e) => setCol(Number(e.target.value))} className={fieldCls}>{section.data.columns.map((_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></label>
            <label className="space-y-1 text-xs text-muted-foreground">{tx("Radio (px)")}
              <input type="number" min={0} max={2000} value={radius} onChange={(e) => setRadius(Math.max(0, Number(e.target.value) || 0))} className={fieldCls} /></label>
          </div>
          <button type="button" className={linkClass} onClick={circle}>{tx("Distribuir")}</button>
        </fieldset>
      )}
    </section>
  );
}

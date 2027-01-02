/** Elephant Studio: tamaño propio, anclaje y ocultación por dispositivo de una forma vectorial. */
import { useContext } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { StudioDeviceContext, ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { LenInput, fieldCls } from "@/components/admin/studio/LenInput";
import { DEVICES } from "@shared/pageBlocks";
import { POS_ANCHORS, type PosAnchor } from "@shared/studio/position";
import type { VecShape } from "@shared/studio/vector";
import type { VecFrame, VecFrames } from "@shared/studio/vectorFrame";

const ANCHOR_LABEL: Record<PosAnchor, string> = { tl: "Arriba izquierda", tc: "Arriba centro", tr: "Arriba derecha", cl: "Centro izquierda", c: "Centro", cr: "Centro derecha", bl: "Abajo izquierda", bc: "Abajo centro", br: "Abajo derecha" };
const DEVICE_LABEL = { desktop: "Escritorio", tablet: "Tableta", mobile: "Móvil" } as const;
const NEW_FRAME: VecFrame = { anchor: "tl", w: { v: 120, u: "px" }, h: { v: 120, u: "px" } };

export function VecFrameFields({ id, shape, onChange }: { id: string; shape: VecShape; onChange: (p: Partial<VecShape>) => void }) {
  const tx = useStudioText();
  const device = useContext(StudioDeviceContext);
  const frames = shape.frames;
  const cur = frames?.[device] ?? frames?.desktop;
  const patch = (p: Partial<VecFrame>) => frames && cur && onChange({ frames: { ...frames, [device]: { ...cur, ...p } } });
  const inherit = () => {
    if (!frames || device === "desktop") return;
    const next: VecFrames = { ...frames };
    delete next[device];
    onChange({ frames: next });
  };
  return (
    <div className="space-y-1.5 rounded bg-muted/50 p-1.5" data-vec-frame-fields>
      {!shape.maskOf && (
        <label className="flex items-center gap-1.5 text-xs font-medium">
          <input type="checkbox" className="accent-primary" checked={!!frames} onChange={(e) => onChange({ frames: e.target.checked ? { desktop: NEW_FRAME } : undefined })} />
          {tx("Tamaño propio y anclaje (no se deforma)")}
        </label>
      )}
      {!shape.maskOf && frames && cur && (
        <div className="space-y-1.5">
          <ScopeBadge device={device} />
          <label className="block space-y-1 text-xs text-muted-foreground">{tx("Anclar a")}
            <select value={cur.anchor} onChange={(e) => patch({ anchor: e.target.value as PosAnchor })} className={fieldCls}>{POS_ANCHORS.map((a) => <option key={a} value={a}>{tx(ANCHOR_LABEL[a])}</option>)}</select></label>
          <LenInput id={`${id}-fx`} label="X" value={cur.x} onChange={(v) => patch({ x: v })} />
          <LenInput id={`${id}-fy`} label="Y" value={cur.y} onChange={(v) => patch({ y: v })} />
          <LenInput id={`${id}-fw`} label={tx("Anchura")} value={cur.w} onChange={(v) => v && patch({ w: v })} />
          <LenInput id={`${id}-fh`} label={tx("Altura")} value={cur.h} onChange={(v) => v && patch({ h: v })} />
          {device !== "desktop" && frames[device] && <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={inherit}>{tx("Usar las medidas del ordenador")}</button>}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={tx("Ocultar esta forma en")}>
        <span className="text-xs text-muted-foreground">{tx("Ocultar esta forma en")}</span>
        {DEVICES.map((d) => (
          <label key={d} className="flex items-center gap-1 text-xs">
            <input type="checkbox" className="accent-primary" checked={!!shape.hideOn?.includes(d)}
              onChange={(e) => { const next = DEVICES.filter((x) => (x === d ? e.target.checked : shape.hideOn?.includes(x))); onChange({ hideOn: next.length ? next : undefined }); }} />
            {tx(DEVICE_LABEL[d])}
          </label>
        ))}
      </div>
    </div>
  );
}

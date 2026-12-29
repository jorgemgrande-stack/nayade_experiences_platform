/**
 * Elephant Studio BE-07: «Apariencia de esta tarjeta». Fondo, degradado, imagen, superposición, borde, radio, sombra, opacidad y tono
 * del texto PROPIOS de un elemento de lista (tarjeta, plan, opinión, cifra, ventaja). Sin nada elegido, el elemento hereda el estilo
 * común del bloque. Reutiliza el editor de capas de fondo (ES-009) y el motor de aspecto (ES-041): no hay otro motor.
 */
import { useId } from "react";
import { LayerListEditor, Swatches } from "@/components/admin/studio/LayersEditor";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { LAYERS_MAX, type BgLayer, type LayerKind } from "@shared/studio/layers";
import { ITEM_TEXT_TONES, itemTextAdvice, type ItemAppearance, type ItemLook, type ItemTextTone } from "@shared/studio/itemAppearance";

const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
const NEW_LAYER: Record<LayerKind, BgLayer> = {
  color: { kind: "color", color: "primary", opacity: 100, blend: "normal" },
  gradient: { kind: "gradient", color: "primary", color2: "background", angle: 180, opacity: 100, blend: "normal" },
  image: { kind: "image", url: "", fit: "cover", position: "center", opacity: 100, blend: "normal" },
};
const OVERLAY: BgLayer = { kind: "color", color: "#000000", opacity: 45, blend: "normal" };
const KIND_LABEL: Record<LayerKind, string> = { color: "Color", gradient: "Degradado", image: "Imagen" };
const SHADOWS = {
  none: undefined,
  s: [{ x: 0, y: 2, blur: 8, spread: 0, color: "#000000", alpha: 15 }],
  m: [{ x: 0, y: 8, blur: 24, spread: 0, color: "#000000", alpha: 25 }],
  l: [{ x: 0, y: 18, blur: 44, spread: 0, color: "#000000", alpha: 35 }],
} as const;
type ShadowKey = keyof typeof SHADOWS;
const SHADOW_LABEL: Record<ShadowKey, string> = { none: "De serie", s: "Suave", m: "Media", l: "Fuerte" };
const TONE_LABEL: Record<ItemTextTone | "auto", string> = { auto: "Del tema", light: "Claro (para fondos oscuros)", dark: "Oscuro (para fondos claros)" };
const SIDES = ["top", "right", "bottom", "left"] as const;
const CORNERS = ["tl", "tr", "br", "bl"] as const;

const shadowKeyOf = (look: ItemLook | undefined): ShadowKey => {
  const s = look?.shadows?.[0];
  if (!s) return "none";
  return s.y >= 16 ? "l" : s.y >= 6 ? "m" : "s";
};

export function ItemAppearanceEditor({ app, onChange, onApplyAll, canApplyAll }: {
  app: ItemAppearance | undefined;
  onChange: (next: ItemAppearance | undefined, coalesceKey: string) => void;
  onApplyAll: (app: ItemAppearance | undefined) => void;
  canApplyAll: boolean;
}) {
  const tx = useStudioText();
  const uid = useId();
  const layers = app?.layers ?? [];
  const look = app?.look;
  const borderW = look?.border?.top?.w ?? 0;
  const borderColor = look?.border?.top?.color ?? "foreground";
  const radius = look?.radius?.tl ?? "";
  const advice = itemTextAdvice(app);
  // Todo cambio parte de lo que ya hay y se limpia: sin nada propio, la propiedad desaparece (se hereda el estilo del bloque)
  const commit = (patch: Partial<ItemAppearance>, key: string) => {
    const merged: ItemAppearance = { ...(app ?? {}), ...patch };
    for (const k of Object.keys(merged) as Array<keyof ItemAppearance>) {
      const v = merged[k];
      if (v === undefined || (Array.isArray(v) && !v.length) || (k === "look" && !Object.keys(v as object).length)) delete merged[k];
    }
    onChange(Object.keys(merged).length ? merged : undefined, key);
  };
  const setLook = (patch: Partial<ItemLook>, key: string) => {
    const next: ItemLook = { ...(look ?? {}), ...patch };
    for (const k of Object.keys(next) as Array<keyof ItemLook>) if (next[k] === undefined) delete next[k];
    commit({ look: Object.keys(next).length ? next : undefined }, key);
  };
  const setBorder = (w: number, color: string) =>
    setLook({ border: w > 0 ? Object.fromEntries(SIDES.map((s) => [s, { w, style: "solid", color }])) as ItemLook["border"] : undefined }, "border");
  const setRadius = (r: number | undefined) =>
    setLook({ radius: r === undefined ? undefined : Object.fromEntries(CORNERS.map((c) => [c, r])) as ItemLook["radius"] }, "radius");
  return (
    <details className="rounded-md border border-border bg-background" data-testid="apariencia-tarjeta" open={!!app || undefined}>
      <summary className="cursor-pointer select-none px-2.5 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
        {tx("Apariencia de esta tarjeta")}{app ? ` · ${tx("personalizada")}` : ""}
      </summary>
      <div className="space-y-3 border-t border-border p-2.5">
        <p className="text-xs leading-relaxed text-muted-foreground">
          {tx("Fondo, degradado, imagen y superposición propios de esta tarjeta. Sin nada elegido, usa el estilo común del bloque. Los cambios se ven al momento en la página.")}
        </p>
        <LayerListEditor layers={layers} onChange={(next, key) => commit({ layers: next }, `layers${key}`)} idp={`${uid}-ly`} />
        {layers.length < LAYERS_MAX && (
          <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Añadir fondo a esta tarjeta")}>
            {(Object.keys(NEW_LAYER) as LayerKind[]).map((k) => (
              <button key={k} type="button" onClick={() => commit({ layers: [...layers, NEW_LAYER[k]] }, `add${k}`)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">+ {tx(KIND_LABEL[k])}</button>
            ))}
            <button type="button" onClick={() => commit({ layers: [...layers, OVERLAY] }, "addOverlay")} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">+ {tx("Superposición oscura")}</button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{tx("La primera capa queda abajo; la superposición va encima de la imagen (ajusta su opacidad).")}</p>
        <div className="space-y-2 rounded-md border border-border p-2">
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${uid}-bw`}>{tx("Borde (px)")}</label>
            <input id={`${uid}-bw`} type="number" min={0} max={32} step="1" value={borderW} onChange={(e) => e.target.value !== "" && setBorder(Math.min(32, Math.max(0, Number(e.target.value))), borderColor)} className={field} />
          </div>
          {borderW > 0 && <Swatches value={borderColor} label={tx("Color del borde")} onPick={(c) => setBorder(borderW, c)} />}
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${uid}-rd`}>{tx("Radio (px)")}</label>
            <input id={`${uid}-rd`} type="number" min={0} max={240} step="1" value={radius} placeholder={tx("De serie")} onChange={(e) => setRadius(e.target.value === "" ? undefined : Math.min(240, Math.max(0, Number(e.target.value))))} className={field} />
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${uid}-sh`}>{tx("Sombra")}</label>
            <select id={`${uid}-sh`} value={shadowKeyOf(look)} onChange={(e) => { const v = SHADOWS[e.target.value as ShadowKey]; setLook({ shadows: v ? (v as unknown as ItemLook["shadows"]) : undefined }, "shadow"); }} className={field}>
              {(Object.keys(SHADOWS) as ShadowKey[]).map((k) => <option key={k} value={k}>{tx(SHADOW_LABEL[k])}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${uid}-op`}>{tx("Opacidad (%)")}</label>
            <input id={`${uid}-op`} type="number" min={0} max={100} step="1" value={look?.opacity ?? 100} onChange={(e) => e.target.value !== "" && setLook({ opacity: Number(e.target.value) >= 100 ? undefined : Math.min(100, Math.max(0, Number(e.target.value))) }, "opacity")} className={field} />
          </div>
          <div className="flex items-center gap-2">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${uid}-tx`}>{tx("Texto")}</label>
            <select id={`${uid}-tx`} value={app?.text ?? "auto"} onChange={(e) => commit({ text: e.target.value === "auto" ? undefined : (e.target.value as ItemTextTone) }, "text")} className={field}>
              {(["auto", ...ITEM_TEXT_TONES] as const).map((k) => <option key={k} value={k}>{tx(TONE_LABEL[k])}</option>)}
            </select>
          </div>
          {app?.text && (
            <p className="text-xs text-muted-foreground" role="status" data-testid="aviso-contraste" data-estado={advice.status}>
              {advice.status === "ok" && tx("Contraste del texto medido: {r}:1 (suficiente).", { r: advice.ratio ?? 0 })}
              {advice.status === "low" && tx("Contraste del texto medido: {r}:1 (insuficiente, mínimo 4,5:1). Cambia el tono o el fondo.", { r: advice.ratio ?? 0 })}
              {advice.status === "unknown" && tx("Con imagen, colores del tema o mezclas no se puede medir el contraste: comprueba que el texto se lee en la página.")}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!app} onClick={() => onChange(undefined, "reset")} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-40">{tx("Quitar la apariencia propia")}</button>
          {canApplyAll && (
            <button type="button" onClick={() => onApplyAll(app)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted" data-testid="aplicar-a-todas">{tx("Aplicar a todas las tarjetas")}</button>
          )}
        </div>
      </div>
    </details>
  );
}

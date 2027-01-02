/**
 * Elephant Studio BE-07: «Apariencia de esta tarjeta». Fondo, degradado, imagen, superposición, borde, radio, sombra, opacidad y tono
 * del texto PROPIOS de un elemento de lista (tarjeta, plan, opinión, cifra, ventaja). Sin nada elegido, el elemento hereda el estilo
 * común del bloque. Reutiliza el editor de capas de fondo (ES-009) y el motor de aspecto (ES-041): no hay otro motor.
 */
import { useId } from "react";
import { LayerListEditor, Swatches } from "@/components/admin/studio/LayersEditor";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { LAYERS_MAX, type BgLayer } from "@shared/studio/layers";
import { ITEM_MEASURE_RANGES, ITEM_TEXT_TONES, itemTextAdvice, type ItemAppearance, type ItemLook, type ItemMeasures, type ItemTextTone } from "@shared/studio/itemAppearance";

const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
const OVERLAY: BgLayer = { kind: "color", color: "#000000", opacity: 45, blend: "normal" };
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
const SIDE_NAME: Record<(typeof SIDES)[number], string> = { top: "Arriba", right: "Derecha", bottom: "Abajo", left: "Izquierda" };
const MEASURE_LABEL: Record<keyof ItemMeasures, string> = { pad: "Relleno (px)", minH: "Alto mín. (px)", maxW: "Ancho máx. (px)" };

const shadowKeyOf = (look: ItemLook | undefined): ShadowKey => {
  const s = look?.shadows?.[0];
  if (!s) return "none";
  return s.y >= 16 ? "l" : s.y >= 6 ? "m" : "s";
};

export function ItemAppearanceEditor({ app, onChange, onApplyAll, canApplyAll, measures }: {
  /** Ofrece relleno, alto mínimo y ancho propios */
  measures?: boolean;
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
  const setSide = (side: (typeof SIDES)[number], patch: { w?: number; color?: string; alpha?: number }) => {
    const edge = { w: 0, style: "solid" as const, color: borderColor, ...(look?.border?.[side] ?? {}), ...patch };
    const next = { ...(look?.border ?? {}), [side]: edge };
    if (!(edge.w > 0)) delete next[side];
    setLook({ border: Object.keys(next).length ? next : undefined }, `border-${side}`);
  };
  const setMeasure = (k: keyof ItemMeasures, raw: string) => {
    const box: ItemMeasures = { ...(app?.box ?? {}) };
    if (raw === "") delete box[k];
    else box[k] = Math.max(0, Number(raw));
    commit({ box: Object.keys(box).length ? box : undefined }, `box-${k}`);
  };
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
            {/* «+ Color / + Degradado / + Imagen» ya los ofrece el editor de capas de arriba: aquí solo la superposición */}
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
          <details className="rounded border border-border">
            <summary className="cursor-pointer select-none px-2 py-1 text-xs">{tx("Borde por lado")}</summary>
            <div className="space-y-2 border-t border-border p-2">
              {SIDES.map((side) => {
                const edge = look?.border?.[side];
                return (
                  <div key={side} className="space-y-1" data-item-border={side}>
                    <span className="text-xs font-medium">{tx(SIDE_NAME[side])}</span>
                    <div className="grid grid-cols-2 gap-2">
                      <input type="number" min={0} max={32} step="1" aria-label={`${tx(SIDE_NAME[side])}: ${tx("Borde (px)")}`} placeholder={tx("Borde (px)")} value={edge?.w ?? ""} onChange={(e) => setSide(side, { w: Math.min(32, Math.max(0, Number(e.target.value))) })} className={field} />
                      <input type="number" min={0} max={100} step="1" aria-label={`${tx(SIDE_NAME[side])}: ${tx("Opacidad (%)")}`} placeholder={tx("Opacidad (%)")} disabled={!edge} value={edge ? edge.alpha ?? 100 : ""} onChange={(e) => e.target.value !== "" && setSide(side, { alpha: Math.min(100, Math.max(0, Number(e.target.value))) })} className={field} />
                    </div>
                    {edge && <Swatches value={edge.color} label={tx("Color del borde")} onPick={(c) => setSide(side, { color: c })} />}
                  </div>
                );
              })}
            </div>
          </details>
          {measures && (Object.keys(ITEM_MEASURE_RANGES) as Array<keyof ItemMeasures>).map((k) => (
            <div key={k} className="flex items-center gap-2">
              <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`${uid}-${k}`}>{tx(MEASURE_LABEL[k])}</label>
              <input id={`${uid}-${k}`} type="number" min={ITEM_MEASURE_RANGES[k][0]} max={ITEM_MEASURE_RANGES[k][1]} step="1" value={app?.box?.[k] ?? ""} placeholder={tx("De serie")} onChange={(e) => setMeasure(k, e.target.value)} className={field} />
            </div>
          ))}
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

/**
 * Elephant Studio: sombra, transformación y subrayado de enlaces exactos de una parte (ES-015, ES-016, ES-018),
 * para el tamaño de pantalla activo. Vacío = sin efecto; «Restablecer» lo quita.
 */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import type { Device } from "@shared/pageBlocks";
import type { PartStyle } from "@shared/studio/parts";
import { IMAGE_CLIPS, IMAGE_FILTER_LIMITS, IMAGE_RATIOS, LINK_UNDERLINES, SHADOW_LIMITS, TRANSFORM_LIMITS, type ImageFilter, type LinkUnderline, type PartFx, type PartImage, type PartShadow, type PartTransform } from "@shared/studio/visualFx";

type OnChange = <K extends keyof PartFx>(prop: K, value: PartFx[K] | undefined) => void;
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
const UNDERLINE_LABEL: Record<LinkUnderline, string> = { none: "Nunca", always: "Siempre", hover: "Subrayar al pasar el ratón" };
const CLIP_LABEL: Record<string, string> = { circle: "Círculo", ellipse: "Elipse", hexagon: "Hexágono", diamond: "Rombo", arch: "Arco" };
const FILTER_LABEL: Record<keyof ImageFilter, string> = { blur: "Desenfoque (px)", brightness: "Brillo (%)", contrast: "Contraste (%)", grayscale: "Gris (%)", saturate: "Saturación (%)" };
const DEFAULT_SHADOW: PartShadow = { x: 0, y: 4, blur: 12, spread: 0, alpha: 0.25, color: "foreground" };

export function ExactEffects({ style, device, where, text, image = false, onChange }: { style: PartStyle | undefined; device: Device; where: string; text: boolean; image?: boolean; onChange: OnChange }) {
  const tx = useStudioText();
  const own: PartFx = (device === "desktop" ? style?.fx : style?.[device]?.fx) ?? {};
  const sh = own.shadow;
  const tr = own.transform ?? {};
  const n = (raw: string) => (raw.trim() === "" || !Number.isFinite(Number(raw)) ? undefined : Number(raw));
  const setShadow = (k: keyof PartShadow, raw: string) => {
    const v = n(raw);
    if (v === undefined) return;
    onChange("shadow", { ...(sh ?? DEFAULT_SHADOW), [k]: v });
  };
  const setTr = (k: keyof PartTransform, raw: string) => {
    const v = n(raw);
    const next: PartTransform = { ...tr, [k]: v };
    onChange("transform", Object.values(next).some((x) => x !== undefined) ? next : undefined);
  };
  const num = (id: string, label: string, value: number | undefined, on: (raw: string) => void, min: number, max: number, step: string) => (
    <div className="flex items-center gap-1" data-fx-prop={id}>
      <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`fx-${id}-${device}`}>{tx(label)}</label>
      <input id={`fx-${id}-${device}`} type="number" step={step} min={min} max={max} placeholder="—" value={value ?? ""} onChange={(e) => on(e.target.value)} className={field} />
    </div>
  );
  const im: PartImage = own.image ?? {};
  const setIm = (patch: Partial<PartImage>) => {
    const next = { ...im, ...patch } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    onChange("image", Object.keys(next).length ? (next as PartImage) : undefined);
  };
  const setFilter = (k: keyof ImageFilter, raw: string) => {
    const v = n(raw);
    const f = { ...(im.filter ?? {}), [k]: v } as Record<string, unknown>;
    if (v === undefined) delete f[k];
    setIm({ filter: Object.keys(f).length ? (f as ImageFilter) : undefined });
  };
  const has = Object.keys(own).length > 0;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Sombra, giro y enlaces")} data-part-exact-fx>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Sombra, giro y enlaces")}</h4>
        <ScopeBadge device={device} />
      </div>
      <fieldset className="space-y-2">
        <legend className="flex w-full items-center justify-between text-sm font-medium">
          <span>{tx("Sombra exacta")}</span>
          <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => onChange("shadow", sh ? undefined : DEFAULT_SHADOW)}>{sh ? tx("Quitar sombra") : tx("Añadir sombra")}</button>
        </legend>
        {sh && (
          <>
            {num("sx", "Horizontal (px)", sh.x, (r) => setShadow("x", r), SHADOW_LIMITS.offset[0], SHADOW_LIMITS.offset[1], "1")}
            {num("sy", "Vertical (px)", sh.y, (r) => setShadow("y", r), SHADOW_LIMITS.offset[0], SHADOW_LIMITS.offset[1], "1")}
            {num("sb", "Desenfoque (px)", sh.blur, (r) => setShadow("blur", r), SHADOW_LIMITS.blur[0], SHADOW_LIMITS.blur[1], "1")}
            {!text && num("ss", "Dispersión (px)", sh.spread, (r) => setShadow("spread", r), SHADOW_LIMITS.spread[0], SHADOW_LIMITS.spread[1], "1")}
            {num("sa", "Opacidad (0–1)", sh.alpha, (r) => setShadow("alpha", r), 0.05, 1, "0.05")}
            {!text && (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" checked={!!sh.inset} onChange={(e) => onChange("shadow", { ...sh, inset: e.target.checked ? true : undefined })} />{tx("Sombra interior")}
              </label>
            )}
          </>
        )}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{tx("Giro y desplazamiento")}</legend>
        {num("tr", "Giro (grados)", tr.rotate, (r) => setTr("rotate", r), TRANSFORM_LIMITS.rotate[0], TRANSFORM_LIMITS.rotate[1], "1")}
        {num("tsc", "Factor de escala", tr.scale, (r) => setTr("scale", r), TRANSFORM_LIMITS.scale[0], TRANSFORM_LIMITS.scale[1], "0.05")}
        {num("tx", "Mover X (px)", tr.x, (r) => setTr("x", r), TRANSFORM_LIMITS.move[0], TRANSFORM_LIMITS.move[1], "1")}
        {num("ty", "Mover Y (px)", tr.y, (r) => setTr("y", r), TRANSFORM_LIMITS.move[0], TRANSFORM_LIMITS.move[1], "1")}
        <p className="text-xs text-muted-foreground">{tx("Los límites evitan que la parte se salga de la página; revísalo en cada tamaño.")}</p>
      </fieldset>
      {image && (
        <fieldset className="space-y-2" data-fx-prop="image">
          <legend className="text-sm font-medium">{tx("Recorte, proporción y filtros")}</legend>
          <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Recorte")}>
            {IMAGE_CLIPS.map((c) => (
              <button key={c} type="button" aria-pressed={im.clip === c} onClick={() => setIm({ clip: im.clip === c ? undefined : c })}
                className={`rounded-md border px-2 py-1 text-xs hover:bg-muted ${im.clip === c ? "border-primary bg-primary/10 font-semibold" : "border-border"}`}>{tx(CLIP_LABEL[c])}</button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`fx-ratio-${device}`}>{tx("Proporción")}</label>
            <select id={`fx-ratio-${device}`} value={im.ratio ?? ""} onChange={(e) => setIm({ ratio: (e.target.value || undefined) as PartImage["ratio"] })} className={field}>
              <option value="">—</option>
              {IMAGE_RATIOS.map((r) => <option key={r} value={r}>{r.replace("/", ":")}</option>)}
            </select>
          </div>
          {num("ifx", "Enfoque X (%)", im.focusX, (r) => setIm({ focusX: n(r) }), 0, 100, "1")}
          {num("ify", "Enfoque Y (%)", im.focusY, (r) => setIm({ focusY: n(r) }), 0, 100, "1")}
          {(Object.keys(IMAGE_FILTER_LIMITS) as Array<keyof ImageFilter>).map((k) => num(`if-${k}`, FILTER_LABEL[k], im.filter?.[k], (r) => setFilter(k, r), IMAGE_FILTER_LIMITS[k][0], IMAGE_FILTER_LIMITS[k][1], "1"))}
        </fieldset>
      )}
      {text && (
        <div className="space-y-1" data-fx-prop="underline">
          <span className="text-sm font-medium">{tx("Subrayado de enlaces")}</span>
          <div className="flex gap-1" role="group" aria-label={tx("Subrayado de enlaces")}>
            {LINK_UNDERLINES.map((u) => (
              <button key={u} type="button" aria-pressed={own.underline === u} onClick={() => onChange("underline", own.underline === u ? undefined : u)}
                className={`flex-1 rounded-md border px-1.5 py-1.5 text-xs hover:bg-muted ${own.underline === u ? "border-primary bg-primary/10 font-semibold" : "border-border"}`}>{tx(UNDERLINE_LABEL[u])}</button>
            ))}
          </div>
        </div>
      )}
      {has && (
        <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" aria-label={tx("Restablecer «{p}» de «{v}»", { p: tx("Sombra, giro y enlaces"), v: where })}
          onClick={() => { for (const k of Object.keys(own) as Array<keyof PartFx>) onChange(k, undefined); }}>{tx("Restablecer efectos")}</button>
      )}
    </section>
  );
}

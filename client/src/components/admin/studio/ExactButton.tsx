/**
 * Elephant Studio: botón exacto (ES-011). Variante, radio, borde, relleno interior y ancho completo del botón,
 * para el tamaño de pantalla activo. Vacío = el ajuste predefinido; «Restablecer» lo quita.
 */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { cn } from "@/lib/utils";
import type { Device } from "@shared/pageBlocks";
import { PART_TOKENS, isPartColor, type PartStyle } from "@shared/studio/parts";
import { BUTTON_LIMITS, BUTTON_VARIANTS, type ButtonVariant, type PartButton } from "@shared/studio/buttonStyle";

type OnChange = <K extends keyof PartButton>(prop: K, value: PartButton[K] | undefined) => void;
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";
const VARIANT_LABEL: Record<ButtonVariant, string> = { solid: "Relleno", outline: "Contorno", ghost: "Transparente" };

export function ExactButton({ style, device, where, onChange }: { style: PartStyle | undefined; device: Device; where: string; onChange: OnChange }) {
  const tx = useStudioText();
  const own: PartButton = (device === "desktop" ? style?.button : style?.[device]?.button) ?? {};
  const n = (raw: string) => (raw.trim() === "" || !Number.isFinite(Number(raw)) ? undefined : Number(raw));
  const num = (prop: "radius" | "borderWidth" | "padX" | "padY", label: string) => (
    <div className="flex items-center gap-1" data-btn-prop={prop}>
      <label className="w-28 shrink-0 text-xs text-muted-foreground" htmlFor={`xb-${prop}-${device}`}>{tx(label)}</label>
      <input id={`xb-${prop}-${device}`} type="number" step="1" min={BUTTON_LIMITS[prop][0]} max={prop === "radius" ? 999 : BUTTON_LIMITS[prop][1]} placeholder="—" value={own[prop] ?? ""} onChange={(e) => onChange(prop, n(e.target.value))} className={field} />
    </div>
  );
  const has = Object.keys(own).length > 0;
  return (
    <section className="space-y-2 rounded-lg border border-border bg-card p-3" aria-label={tx("Botón exacto")} data-part-exact-button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Botón exacto")}</h4>
        <ScopeBadge device={device} />
      </div>
      <div className="space-y-1" data-btn-prop="variant">
        <span className="text-sm font-medium">{tx("Variante")}</span>
        <div className="flex gap-1" role="group" aria-label={tx("Variante")}>
          {BUTTON_VARIANTS.map((v) => (
            <button key={v} type="button" aria-pressed={own.variant === v} onClick={() => onChange("variant", own.variant === v ? undefined : v)}
              className={cn("flex-1 rounded-md border px-1.5 py-1.5 text-xs hover:bg-muted", own.variant === v ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{tx(VARIANT_LABEL[v])}</button>
          ))}
        </div>
      </div>
      {num("radius", "Radio de esquinas (px)")}
      <p className="text-xs text-muted-foreground">{tx("999 = píldora")}</p>
      {num("borderWidth", "Grosor del borde (px)")}
      <div className="flex flex-wrap items-center gap-1.5" data-btn-prop="borderColor">
        <span className="w-28 shrink-0 text-xs text-muted-foreground">{tx("Color del borde")}</span>
        {PART_TOKENS.map((t) => (
          <button key={t} type="button" aria-label={`${tx("Color del borde")}: ${t}`} aria-pressed={own.borderColor === t} onClick={() => onChange("borderColor", own.borderColor === t ? undefined : t)}
            className={cn("h-6 w-6 rounded-full border border-border", own.borderColor === t && "ring-2 ring-primary ring-offset-1")} style={{ background: `var(--${t})` }} />
        ))}
        <input type="color" value={own.borderColor && /^#[0-9a-f]{6}$/i.test(own.borderColor) ? own.borderColor : "#000000"} onChange={(e) => isPartColor(e.target.value) && onChange("borderColor", e.target.value)}
          className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0.5" aria-label={`${tx("Color del borde")}: ${tx("Color personalizado")}`} />
      </div>
      {num("padX", "Relleno horizontal (px)")}
      {num("padY", "Relleno vertical (px)")}
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={!!own.fullWidth} onChange={(e) => onChange("fullWidth", e.target.checked ? true : undefined)} />{tx("Ancho completo")}
      </label>
      {has && (
        <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" aria-label={tx("Restablecer «{p}» de «{v}»", { p: tx("Botón exacto"), v: where })}
          onClick={() => { for (const k of Object.keys(own) as Array<keyof PartButton>) onChange(k, undefined); }}>{tx("Restablecer botón")}</button>
      )}
    </section>
  );
}

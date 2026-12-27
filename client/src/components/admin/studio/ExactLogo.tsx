/**
 * Elephant Studio: medidas exactas del logotipo (ES-001). Alto y ancho máximo con unidad, para el tamaño de pantalla activo.
 * Vacío = el tamaño predefinido (S/M/L/XL); «Restablecer» lo quita.
 */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import type { Device } from "@shared/pageBlocks";
import type { PartStyle } from "@shared/studio/parts";
import type { LogoBox, TypeUnit, TypeValue } from "@shared/studio/typography";

const UNITS: Record<keyof LogoBox, TypeUnit[]> = { height: ["px", "rem"], maxWidth: ["px", "rem", "%", "vw"] };
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";

export function ExactLogo({ style, device, where, onChange }: { style: PartStyle | undefined; device: Device; where: string; onChange: (prop: keyof LogoBox, value: TypeValue | undefined) => void }) {
  const tx = useStudioText();
  const own: LogoBox = (device === "desktop" ? style?.logo : style?.[device]?.logo) ?? {};
  const row = (prop: keyof LogoBox, label: string) => {
    const cur = own[prop];
    const set = (raw: string, u: TypeUnit) => onChange(prop, raw.trim() === "" || !Number.isFinite(Number(raw)) ? undefined : { v: Number(raw), u });
    return (
      <div className="flex items-center gap-1" data-logo-prop={prop}>
        <label className="w-20 shrink-0 text-xs text-muted-foreground" htmlFor={`xl-${prop}-${device}`}>{tx(label)}</label>
        <input id={`xl-${prop}-${device}`} type="number" step="any" inputMode="decimal" placeholder="—" value={cur ? cur.v : ""} onChange={(e) => set(e.target.value, cur?.u ?? "px")} className={field} />
        <select aria-label={tx("Unidad de medida")} value={cur?.u ?? "px"} disabled={!cur} onChange={(e) => cur && set(String(cur.v), e.target.value as TypeUnit)} className="h-8 rounded border border-border bg-background px-1 text-xs">
          {UNITS[prop].map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>
    );
  };
  return (
    <section className="space-y-2 rounded-lg border border-border bg-card p-3" aria-label={tx("Medidas exactas del logotipo")} data-part-exact-logo>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Medidas exactas del logotipo")}</h4>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Valores exactos para este tamaño. Vacío = el tamaño predefinido.")}</p>
      {row("height", "Alto")}
      {row("maxWidth", "Ancho máximo")}
      {(own.height || own.maxWidth) && (
        <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" aria-label={tx("Restablecer «{p}» de «{v}»", { p: tx("Medidas exactas del logotipo"), v: where })}
          onClick={() => { onChange("height", undefined); onChange("maxWidth", undefined); }}>{tx("Restablecer medidas del logotipo")}</button>
      )}
    </section>
  );
}

/**
 * Elephant Studio: tipografía exacta de una parte (ES-002). Tamaño (px, rem, em, %, vw o fluido), interlineado, espaciado de
 * letras y grosor 100–900, para el tamaño de pantalla activo. Vacío = el ajuste predefinido; «Restablecer» lo quita.
 */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { ScopeBadge } from "@/components/admin/studio/DeviceDesign";
import { WeightField } from "@/components/admin/studio/ButtonPrecisionEditor";
import type { Device } from "@shared/pageBlocks";
import type { PartStyle } from "@shared/studio/parts";
import { TYPE_UNITS, TYPE_WEIGHTS, isFluid, normalizeTypeValue, type PartType, type TypeUnit } from "@shared/studio/typography";

type OnChange = <K extends keyof PartType>(prop: K, value: PartType[K] | undefined) => void;
const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";

export function ExactTypography({ style, device, where, onChange }: { style: PartStyle | undefined; device: Device; where: string; onChange: OnChange }) {
  const tx = useStudioText();
  const own: PartType = (device === "desktop" ? style?.type : style?.[device]?.type) ?? {};
  const fs = own.fontSize;
  const fluid = !!fs && isFluid(fs);
  const num = (raw: string) => (raw.trim() === "" ? undefined : Number.isFinite(Number(raw)) ? Number(raw) : undefined);
  const setSize = (raw: string, unit: TypeUnit) => {
    const n = num(raw);
    onChange("fontSize", n === undefined ? undefined : normalizeTypeValue({ v: n, u: unit }));
  };
  const setFluid = (which: "min" | "max", raw: string) => {
    const n = num(raw);
    const cur = fs && isFluid(fs) ? fs : { min: 1, max: 2 };
    onChange("fontSize", n === undefined ? undefined : normalizeTypeValue({ ...cur, [which]: n }));
  };
  const has = Object.keys(own).length > 0;
  return (
    <section className="space-y-2 rounded-lg border border-border bg-card p-3" aria-label={tx("Tipografía exacta")} data-part-exact-type>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Tipografía exacta")}</h4>
        <ScopeBadge device={device} />
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Valores exactos para este tamaño. Vacío = el ajuste predefinido.")}</p>
      <div className="flex items-center gap-1">
        <label className="w-20 shrink-0 text-xs text-muted-foreground" htmlFor={`xt-size-${device}`}>{tx("Tamaño")}</label>
        {fluid ? (
          <>
            <input id={`xt-size-${device}`} type="number" step="0.1" aria-label={tx("Tamaño mínimo (rem)")} value={fs.min} onChange={(e) => setFluid("min", e.target.value)} className={field} />
            <input type="number" step="0.1" aria-label={tx("Tamaño máximo (rem)")} value={fs.max} onChange={(e) => setFluid("max", e.target.value)} className={field} />
          </>
        ) : (
          <>
            <input id={`xt-size-${device}`} type="number" step="any" inputMode="decimal" placeholder="—" value={fs && !isFluid(fs) ? fs.v : ""} onChange={(e) => setSize(e.target.value, fs && !isFluid(fs) ? fs.u : "px")} className={field} />
            <select aria-label={tx("Unidad de medida")} value={fs && !isFluid(fs) ? fs.u : "px"} disabled={!fs} onChange={(e) => fs && !isFluid(fs) && setSize(String(fs.v), e.target.value as TypeUnit)} className="h-8 rounded border border-border bg-background px-1 text-xs">
              {TYPE_UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </>
        )}
      </div>
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        <input type="checkbox" checked={fluid} onChange={(e) => (e.target.checked ? onChange("fontSize", { min: 1, max: 2 }) : onChange("fontSize", undefined))} />
        {tx("Fluido: crece con el ancho de pantalla (rem)")}
      </label>
      <div className="flex items-center gap-1">
        <label className="w-20 shrink-0 text-xs text-muted-foreground" htmlFor={`xt-lh-${device}`}>{tx("Altura de línea")}</label>
        <input id={`xt-lh-${device}`} type="number" step="0.05" min={0.8} max={3} placeholder="—" value={own.lineHeight ?? ""} onChange={(e) => onChange("lineHeight", num(e.target.value))} className={field} />
      </div>
      <div className="flex items-center gap-1">
        <label className="w-20 shrink-0 text-xs text-muted-foreground" htmlFor={`xt-ls-${device}`}>{tx("Letras (em)")}</label>
        <input id={`xt-ls-${device}`} type="number" step="0.01" min={-0.1} max={1} placeholder="—" value={own.letterSpacing ?? ""} onChange={(e) => onChange("letterSpacing", num(e.target.value))} className={field} />
      </div>
      <div className="flex items-center gap-1">
        <label className="w-20 shrink-0 text-xs text-muted-foreground" htmlFor={`xt-fw-${device}`}>{tx("Peso de la letra")}</label>
        <WeightField id={`xt-fw-${device}`} value={own.fontWeight} placeholder="—" listId={`xt-fw-${device}-list`} onCommit={(n) => onChange("fontWeight", n)} />
        <datalist id={`xt-fw-${device}-list`}>{TYPE_WEIGHTS.map((w) => <option key={w} value={w} />)}</datalist>
      </div>
      {has && (
        <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" aria-label={tx("Restablecer «{p}» de «{v}»", { p: tx("Tipografía exacta"), v: where })}
          onClick={() => { for (const k of Object.keys(own) as Array<keyof PartType>) onChange(k, undefined); }}>{tx("Restablecer tipografía exacta")}</button>
      )}
    </section>
  );
}

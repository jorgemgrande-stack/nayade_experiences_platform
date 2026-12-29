/** Campo de medida con unidad (px, %, rem, em, vw, vh, dvh) para los paneles de composición (ES-035/036). */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { LEN_UNITS, type Len, type LenUnit } from "@shared/studio/lengths";

export const fieldCls = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";

export function LenInput({ id, label, value, onChange, placeholder = "—", units = LEN_UNITS, step = "any" }: { id: string; label: string; value: Len | undefined; onChange: (v: Len | undefined) => void; placeholder?: string; units?: readonly LenUnit[]; step?: string }) {
  const tx = useStudioText();
  return (
    <div className="flex items-center gap-1">
      <label className="w-14 shrink-0 text-xs text-muted-foreground" htmlFor={id}>{label}</label>
      <input id={id} type="number" step={step} inputMode="decimal" value={value ? value.v : ""} placeholder={placeholder}
        onChange={(e) => { const n = e.target.value.trim() === "" ? NaN : Number(e.target.value); onChange(Number.isFinite(n) ? { v: n, u: value?.u ?? "px" } : undefined); }} className={fieldCls} />
      <select aria-label={`${label}: ${tx("unidad")}`} value={value?.u ?? "px"} disabled={!value} onChange={(e) => value && onChange({ v: value.v, u: e.target.value as LenUnit })} className="h-8 rounded border border-border bg-background px-1 text-xs">
        {units.map((u) => <option key={u} value={u}>{u}</option>)}
      </select>
    </div>
  );
}

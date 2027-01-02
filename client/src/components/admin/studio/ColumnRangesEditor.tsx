/** Elephant Studio: columnas de una sección por intervalos de anchura de pantalla (px exactos). */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { MAX_WIDTH_RULES, WIDTH_BOUNDS } from "@shared/studio/breakpointRules";
import { normalizeColumnRange, type ColumnRange } from "@shared/studio/boxModel";

interface Draft { from: string; to: string; columns: string }
const toRule = (d: Draft) => normalizeColumnRange({ from: d.from, to: d.to, columns: Number(d.columns) });
const LABEL = { from: "Desde (px)", to: "Hasta (px)", columns: "Columnas" } as const;

export function ColumnRangesEditor({ value, onChange }: { value: ColumnRange[] | undefined; onChange: (next: ColumnRange[] | undefined) => void }) {
  const tx = useStudioText();
  const [drafts, setDrafts] = useState<Draft[]>(() => (value ?? []).map((r) => ({ from: String(r.from), to: r.to === undefined ? "" : String(r.to), columns: String(r.columns) })));
  const write = (next: Draft[]) => {
    setDrafts(next);
    const rules = next.map(toRule).filter((r): r is ColumnRange => !!r);
    onChange(rules.length ? rules : undefined);
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2" data-column-ranges>
      <legend className="px-1 text-xs font-medium">{tx("Columnas por intervalos de anchura")}</legend>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Número de columnas según la anchura exacta de la pantalla; manda sobre el reparto de cada tamaño. «Hasta» vacío = sin límite. Si dos intervalos se pisan, gana el último.")}</p>
      {drafts.map((d, i) => (
        <div key={i} className="space-y-1">
          <div className="flex items-end gap-1">
            {(["from", "to", "columns"] as const).map((k) => (
              <label key={k} className="min-w-0 flex-1 text-xs text-muted-foreground">{tx(LABEL[k])}
                <input type="number" step={1} min={k === "columns" ? 1 : WIDTH_BOUNDS.min} max={k === "columns" ? 12 : WIDTH_BOUNDS.max} value={d[k]} onChange={(e) => write(drafts.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} className={fieldCls} />
              </label>
            ))}
            <button type="button" aria-label={tx("Quitar intervalo")} onClick={() => write(drafts.filter((_, j) => j !== i))} className="rounded p-1.5 text-destructive hover:bg-muted"><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
          </div>
          {!toRule(d) && <p className="text-xs text-warning">{tx("Escribe números enteros entre {min} y {max} px.", { min: WIDTH_BOUNDS.min, max: WIDTH_BOUNDS.max })}</p>}
        </div>
      ))}
      {drafts.length < MAX_WIDTH_RULES && (
        <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" onClick={() => write([...drafts, { from: "768", to: "", columns: "2" }])}><Plus className="h-3 w-3" aria-hidden />{tx("Añadir un intervalo")}</button>
      )}
    </fieldset>
  );
}

/** Elephant Studio: columnas de una sección por intervalos de anchura de pantalla (px exactos). */
import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { MAX_WIDTH_RULES, WIDTH_BOUNDS } from "@shared/studio/breakpointRules";
import { normalizeColumnRange, twelfthList, type ColumnRange } from "@shared/studio/boxModel";

interface Draft { from: string; to: string; columns: string; spans: string; order: string }
const LABEL = { from: "Desde (px)", to: "Hasta (px)", columns: "Columnas" } as const;
const LISTS = [["spans", "Doceavos por columna", "8-4"], ["order", "Orden de las columnas", "2-1"]] as const;

/** La lista vale si está vacía o trae un número por columna (la de orden, sin repetir ni salirse). */
function listOk(k: "spans" | "order", value: string, count: number): boolean {
  if (!value.trim()) return true;
  const list = twelfthList(value);
  return !!list && list.length === count && (k === "spans" || (new Set(list).size === count && list.every((n) => n <= count)));
}
const toRule = (d: Draft, count: number) =>
  listOk("spans", d.spans, count) && listOk("order", d.order, count)
    ? normalizeColumnRange({ from: d.from, to: d.to, columns: d.columns.trim() ? Number(d.columns) : undefined, spans: d.spans, order: d.order })
    : undefined;

export function ColumnRangesEditor({ value, count, onChange }: { value: ColumnRange[] | undefined; /** Columnas de la sección */ count: number; onChange: (next: ColumnRange[] | undefined) => void }) {
  const tx = useStudioText();
  const [drafts, setDrafts] = useState<Draft[]>(() => (value ?? []).map((r) => ({ from: String(r.from), to: r.to === undefined ? "" : String(r.to), columns: r.columns === undefined ? "" : String(r.columns), spans: r.spans ?? "", order: r.order ?? "" })));
  const write = (next: Draft[]) => {
    setDrafts(next);
    const rules = next.map((d) => toRule(d, count)).filter((r): r is ColumnRange => !!r);
    onChange(rules.length ? rules : undefined);
  };
  return (
    <fieldset className="space-y-2 rounded-md border border-border p-2" data-column-ranges>
      <legend className="px-1 text-xs font-medium">{tx("Columnas por intervalos de anchura")}</legend>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Número de columnas según la anchura exacta de la pantalla; manda sobre el reparto de cada tamaño. «Hasta» vacío = sin límite. Si dos intervalos se pisan, gana el último.")}</p>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("«Doceavos por columna» reparte una rejilla de 12 (un número por columna, separados por guiones) y sustituye al número de columnas. «Orden de las columnas» dice cuál se ve en cada puesto; la lectura con teclado y lector de pantalla sigue el orden del documento.")}</p>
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
          <div className="flex items-end gap-1">
            {LISTS.map(([k, label, example]) => (
              <label key={k} className="min-w-0 flex-1 text-xs text-muted-foreground">{tx(label)}
                <input type="text" inputMode="numeric" maxLength={35} placeholder={example} value={d[k]} aria-invalid={!listOk(k, d[k], count) || undefined} onChange={(e) => write(drafts.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} className={fieldCls} />
              </label>
            ))}
          </div>
          {!(listOk("spans", d.spans, count) && listOk("order", d.order, count)) && <p className="text-xs text-warning">{tx("Escribe {n} números separados por guiones, uno por columna.", { n: count })}</p>}
          {!d.columns.trim() && !d.spans.trim() && !d.order.trim() && <p className="text-xs text-warning">{tx("Indica las columnas, los doceavos o el orden de este intervalo.")}</p>}
          {!toRule({ ...d, spans: "", order: "", columns: d.columns || "1" }, count) && <p className="text-xs text-warning">{tx("Escribe números enteros entre {min} y {max} px.", { min: WIDTH_BOUNDS.min, max: WIDTH_BOUNDS.max })}</p>}
        </div>
      ))}
      {drafts.length < MAX_WIDTH_RULES && (
        <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline" onClick={() => write([...drafts, { from: "768", to: "", columns: "2", spans: "", order: "" }])}><Plus className="h-3 w-3" aria-hidden />{tx("Añadir un intervalo")}</button>
      )}
    </fieldset>
  );
}

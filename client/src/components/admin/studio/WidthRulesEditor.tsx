/**
 * Elephant Studio BE-13: intervalos personalizados de anchura para la visibilidad de cualquier bloque (Avanzado → Dispositivos).
 * Reglas «visible desde / hasta / entre» y «oculto entre» en píxeles exactos, hasta 6. Se añaden a los tres interruptores de
 * dispositivo, que siguen siendo la configuración predeterminada. Sin reglas, el bloque es el de siempre.
 */
import { useId, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { fieldCls } from "@/components/admin/studio/LenInput";
import { Button } from "@/components/ui/button";
import type { PageBlock } from "@shared/pageBlocks";
import { MAX_WIDTH_RULES, WIDTH_BOUNDS } from "@shared/studio/breakpointRules";
import { hiddenRanges, normalizeVis, normalizeVisRule, visNeedsTwo, VIS_KINDS, type BlockVis, type VisKind } from "@shared/studio/widthVisibility";

type Update = (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;
interface Draft { k: VisKind; a: string; b: string }

const KIND_LABEL: Record<VisKind, string> = {
  from: "Visible desde una anchura",
  until: "Visible hasta una anchura",
  between: "Visible entre dos anchuras",
  hideBetween: "Oculto entre dos anchuras",
};

const toDrafts = (vis: BlockVis | undefined): Draft[] => (vis?.rules ?? []).map((r) => ({ k: r.k, a: String(r.a), b: r.b === undefined ? "" : String(r.b) }));
const toRule = (d: Draft) => normalizeVisRule({ k: d.k, a: d.a, b: visNeedsTwo(d.k) ? d.b : undefined });

export function WidthRulesEditor({ block, update }: { block: PageBlock; update: Update }) {
  const tx = useStudioText();
  const uid = useId();
  const [drafts, setDrafts] = useState<Draft[]>(() => toDrafts(block.vis));
  const write = (next: Draft[]) => {
    setDrafts(next);
    const vis = normalizeVis({ rules: next.map(toRule).filter(Boolean) });
    update((b) => {
      const { vis: _old, ...rest } = b as PageBlock & { vis?: BlockVis };
      return (vis ? { ...rest, vis } : rest) as PageBlock;
    }, `${block.id}:vis`);
  };
  const patch = (i: number, p: Partial<Draft>) => write(drafts.map((d, j) => (j === i ? { ...d, ...p } : d)));
  const ranges = hiddenRanges(normalizeVis({ rules: drafts.map(toRule).filter(Boolean) }));
  const rangeText = (r: { min: number; max: number }) =>
    r.min === 0 ? tx("hasta {max} px", { max: r.max }) : r.max === Infinity ? tx("desde {min} px", { min: r.min }) : tx("de {min} a {max} px", { min: r.min, max: r.max });
  const invalid = (d: Draft) => !toRule(d);
  const hint = (d: Draft) => (Number(d.a) > Number(d.b) && visNeedsTwo(d.k) && d.b !== "" ? tx("El primer valor no puede ser mayor que el segundo.") : tx("Escribe números enteros entre {min} y {max} px.", { min: WIDTH_BOUNDS.min, max: WIDTH_BOUNDS.max }));

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{tx("Intervalos personalizados de anchura")}</legend>
      <p className="text-xs text-muted-foreground">{tx("Muestra u oculta el bloque según la anchura exacta de la pantalla, en píxeles. Se suma a los tres dispositivos de arriba: si el bloque está oculto en un dispositivo, sigue oculto en todo su intervalo. Sin reglas, se comporta como siempre. Ejemplo: «Visible desde una anchura» 561 oculta el bloque solo hasta 560 px.")}</p>
      {drafts.map((d, i) => {
        const two = visNeedsTwo(d.k);
        const bad = invalid(d);
        const base = `${uid}-${i}`;
        return (
          <div key={i} role="group" aria-label={tx("Regla {n}", { n: i + 1 })} className="space-y-1.5 rounded-md border border-border p-2">
            <div className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`${base}-k`}>{tx("Tipo de regla")}</label>
              <select id={`${base}-k`} className={fieldCls} value={d.k} onChange={(e) => patch(i, { k: e.target.value as VisKind })}>
                {VIS_KINDS.map((k) => <option key={k} value={k}>{tx(KIND_LABEL[k])}</option>)}
              </select>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={tx("Quitar la regla {n}", { n: i + 1 })} onClick={() => write(drafts.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" aria-hidden />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="text-xs font-normal text-muted-foreground" htmlFor={`${base}-a`}>{d.k === "until" ? tx("Hasta (px)") : tx("Desde (px)")}</label>
                <input id={`${base}-a`} type="number" inputMode="numeric" step={1} min={WIDTH_BOUNDS.min} max={WIDTH_BOUNDS.max} className={fieldCls} value={d.a} aria-invalid={bad || undefined} aria-describedby={bad ? `${base}-err` : undefined} onChange={(e) => patch(i, { a: e.target.value })} />
              </div>
              {two && (
                <div className="space-y-1">
                  <label className="text-xs font-normal text-muted-foreground" htmlFor={`${base}-b`}>{tx("Hasta (px)")}</label>
                  <input id={`${base}-b`} type="number" inputMode="numeric" step={1} min={WIDTH_BOUNDS.min} max={WIDTH_BOUNDS.max} className={fieldCls} value={d.b} aria-invalid={bad || undefined} aria-describedby={bad ? `${base}-err` : undefined} onChange={(e) => patch(i, { b: e.target.value })} />
                </div>
              )}
            </div>
            {bad && <p id={`${base}-err`} role="alert" className="text-xs font-medium text-destructive">{tx("Regla incompleta o no válida: no se guarda.")} {hint(d)}</p>}
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" disabled={drafts.length >= MAX_WIDTH_RULES} onClick={() => write([...drafts, { k: "from", a: "", b: "" }])}>
        <Plus className="mr-1 h-4 w-4" aria-hidden /> {tx("Añadir regla")}
      </Button>
      {drafts.length >= MAX_WIDTH_RULES && <p className="text-xs text-muted-foreground">{tx("Máximo {n} reglas por bloque.", { n: MAX_WIDTH_RULES })}</p>}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {ranges.length ? tx("Con estas reglas se oculta {list}.", { list: ranges.map(rangeText).join("; ") }) : tx("Las reglas no ocultan el bloque a ninguna anchura.")}
      </p>
    </fieldset>
  );
}

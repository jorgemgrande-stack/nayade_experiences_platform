/**
 * Elephant Studio: separadores de sección (ES-014). Forma, color, altura y espejo en el borde superior y/o inferior del bloque.
 * Sin separador = el bloque se ve como siempre; «Quitar» lo elimina.
 */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { cn } from "@/lib/utils";
import type { PageBlock } from "@shared/pageBlocks";
import { DIVIDER_HEIGHT, DIVIDER_SHAPES, setDivider, type Divider, type DividerShape } from "@shared/studio/divider";
import { PART_TOKENS, isPartColor } from "@shared/studio/parts";

const SHAPE_LABEL: Record<DividerShape, string> = { wave: "Onda", curve: "Arco", tilt: "Inclinada", triangle: "Triángulo", zigzag: "Dientes" };
const EDGES = [["top", "Borde superior"], ["bottom", "Borde inferior"]] as const;
const DEFAULT: Divider = { shape: "wave", color: "background", height: 80 };

export function DividerEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const change = (edge: "top" | "bottom", value: Divider | undefined) =>
    update((b) => {
      const divider = setDivider(b.divider, edge, value, isPartColor);
      const { divider: _old, ...rest } = b as PageBlock & { divider?: unknown };
      return (divider ? { ...rest, divider } : rest) as PageBlock;
    }, `${block.id}:divider:${edge}`);
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3" aria-label={tx("Separadores de sección")} data-studio-divider>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Separadores de sección")}</h3>
      <p className="text-xs leading-relaxed text-muted-foreground">{tx("Una forma en el borde del bloque. Usa el color del bloque contiguo para que encajen.")}</p>
      {EDGES.map(([edge, label]) => {
        const cur = block.divider?.[edge];
        return (
          <fieldset key={edge} className="space-y-2" data-divider-edge={edge}>
            <legend className="flex w-full items-center justify-between text-sm font-medium">
              <span>{tx(label)}</span>
              <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={() => change(edge, cur ? undefined : DEFAULT)}>{cur ? tx("Quitar separador") : tx("Añadir separador")}</button>
            </legend>
            {cur && (
              <>
                <div className="flex flex-wrap gap-1" role="group" aria-label={tx("Forma")}>
                  {DIVIDER_SHAPES.map((s) => (
                    <button key={s} type="button" aria-pressed={cur.shape === s} onClick={() => change(edge, { ...cur, shape: s })}
                      className={cn("rounded-md border px-2 py-1 text-xs hover:bg-muted", cur.shape === s ? "border-primary bg-primary/10 font-semibold" : "border-border")}>{tx(SHAPE_LABEL[s])}</button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {PART_TOKENS.map((t) => (
                    <button key={t} type="button" aria-label={`${tx("Color del separador")}: ${t}`} aria-pressed={cur.color === t} onClick={() => change(edge, { ...cur, color: t })}
                      className={cn("h-6 w-6 rounded-full border border-border", cur.color === t && "ring-2 ring-primary ring-offset-1")} style={{ background: `var(--${t})` }} />
                  ))}
                  <input type="color" value={/^#[0-9a-f]{6}$/i.test(cur.color) ? cur.color : "#ffffff"} onChange={(e) => isPartColor(e.target.value) && change(edge, { ...cur, color: e.target.value })}
                    className="h-6 w-8 cursor-pointer rounded border border-border bg-transparent p-0.5" aria-label={`${tx("Color del separador")}: ${tx("Color personalizado")}`} />
                </div>
                <div className="flex items-center gap-2">
                  <label className="w-24 shrink-0 text-xs text-muted-foreground" htmlFor={`dv-h-${edge}`}>{tx("Altura del separador (px)")}</label>
                  <input id={`dv-h-${edge}`} type="number" min={DIVIDER_HEIGHT[0]} max={DIVIDER_HEIGHT[1]} step="1" value={cur.height} onChange={(e) => Number.isFinite(Number(e.target.value)) && e.target.value !== "" && change(edge, { ...cur, height: Number(e.target.value) })}
                    className="h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm" />
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={!!cur.flip} onChange={(e) => change(edge, { ...cur, flip: e.target.checked ? true : undefined })} />{tx("Invertir en horizontal")}
                </label>
              </>
            )}
          </fieldset>
        );
      })}
    </section>
  );
}

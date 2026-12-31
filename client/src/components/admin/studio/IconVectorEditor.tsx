/**
 * Elephant Studio: dibujar el icono interior de un componente (una ventaja, una tarjeta) con el editor vectorial de siempre
 * (VectorEditor en modo icono). Lo que se guarda es el código SVG del icono; aquí solo se convierte en formas y se vuelve a escribir.
 */
import { useId, useMemo, useRef, useState, type ComponentType } from "react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { VectorEditor } from "@/components/admin/studio/VectorEditor";
import { createBlock, type PageBlock } from "@shared/pageBlocks";
import { iconSvgToShapes, shapesToIconSvg } from "@shared/studio/iconVector";
import { SVG_LIMITS } from "@shared/studio/svgSafe";
import type { VecShape } from "@shared/studio/vector";

export function IconVectorEditor({ svg, base: Base, onChange }: { svg: string; /** Icono de serie del que se puede partir */ base?: ComponentType<{ className?: string }>; onChange: (svg: string) => void }) {
  const tx = useStudioText();
  const id = `icono${useId().replace(/[^a-z0-9]/gi, "")}`;
  const baseRef = useRef<HTMLSpanElement>(null);
  const [error, setError] = useState("");
  // Las formas tal y como se están editando; si el código cambia por otro lado (deshacer, código pegado), se leen de él
  const [draft, setDraft] = useState<{ svg: string; shapes: VecShape[] } | null>(null);
  const read = useMemo(() => iconSvgToShapes(svg), [svg]);
  const own = !!draft && draft.svg === svg;
  const shapes = own ? draft.shapes : read.shapes;
  const save = (next: VecShape[]) => {
    const out = shapesToIconSvg(next);
    if (out.length > SVG_LIMITS.chars) return setError(tx("El dibujo es demasiado grande para un icono: quita formas o simplifica los trazados."));
    setError("");
    setDraft({ svg: out, shapes: next });
    onChange(out);
  };
  const lienzo = useMemo(() => ({ ...createBlock("section"), id, vec: { shapes } }) as PageBlock, [id, shapes]);
  return (
    <details className="space-y-2 rounded-lg border border-border p-3" open={!!svg || undefined} data-part-icon-vector>
      <summary className="cursor-pointer text-sm font-medium">{tx("Editor vectorial del icono")}</summary>
      <div className="mt-3 space-y-2">
        <p className="text-xs leading-relaxed text-muted-foreground">{tx("Las medidas son porcentajes del icono. Si alguna forma usa «Color del icono», todo el dibujo toma ese color; para varios colores, elige uno propio en cada forma.")}</p>
        {!svg && Base && (
          <>
            <span ref={baseRef} hidden><Base /></span>
            <button type="button" className="w-full rounded-md border border-border px-3 py-2 text-sm hover:bg-muted" onClick={() => save(iconSvgToShapes(baseRef.current?.querySelector("svg")?.outerHTML ?? "").shapes)}>{tx("Editar este icono como dibujo")}</button>
          </>
        )}
        {!own && read.notes.length > 0 && (
          <div role="note" className="rounded border border-warning/40 bg-warning/10 p-2 text-xs">
            {tx("Este icono tiene elementos que el editor no conserva: se perderán al cambiarlo aquí.")}
            <ul className="mt-1 list-disc pl-4">{read.notes.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        )}
        {svg && read.error && <p role="alert" className="text-xs text-danger">{read.error}</p>}
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <VectorEditor icon block={lienzo} update={(fn) => save((fn(lienzo) as { vec?: { shapes?: VecShape[] } }).vec?.shapes ?? [])} />
        {svg && <button type="button" className="text-xs font-medium text-primary underline-offset-2 hover:underline" onClick={() => save([])}>{tx("Quitar el dibujo y volver al icono anterior")}</button>}
      </div>
    </details>
  );
}

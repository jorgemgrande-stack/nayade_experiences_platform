/** Elephant Studio: medidas efectivas del bloque seleccionado y por qué no crece más (ES-030). Solo lectura. */
import { useState } from "react";
import { Ruler } from "lucide-react";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { measureBlock } from "@/lib/studioMeasure";
import { measureRows, widthLimit, type RawMeasures } from "@shared/studio/measures";

export function MeasuresButton({ blockId }: { blockId: string }) {
  const tx = useStudioText();
  const [m, setM] = useState<RawMeasures | null>(null);
  const limit = m ? widthLimit(m) : null;
  return (
    <Popover onOpenChange={(o) => { if (o) setM(measureBlock(blockId)); }}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-9 rounded-full bg-background shadow-md" title={tx("Medidas de este bloque en el lienzo")}>
          <Ruler className="mr-1.5 h-3.5 w-3.5" aria-hidden />{tx("Medidas")}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2 text-xs">
        {!m ? <p className="text-muted-foreground">{tx("Este bloque no está a la vista en el lienzo.")}</p> : (
          <>
            <dl className="space-y-1">
              {measureRows(m).map((r) => (
                <div key={r.label} className="flex justify-between gap-3"><dt className="text-muted-foreground">{tx(r.label)}</dt><dd className="font-medium tabular-nums">{r.value}</dd></div>
              ))}
            </dl>
            {limit === "max" && <p className="rounded bg-muted p-2">{tx("No crece más porque tiene un ancho máximo ({v}).", { v: m.maxWidth })}</p>}
            {limit === "parent" && <p className="rounded bg-muted p-2">{tx("Ocupa menos que la caja que lo contiene ({v} px): se ajusta a su contenido o a su reparto de columnas.", { v: Math.round(m.parentWidth ?? 0) })}</p>}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Elephant Studio: anchura, altura y márgenes propios de la parte seleccionada, para el dispositivo activo. */
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { LenInput } from "@/components/admin/studio/LenInput";
import type { Device } from "@shared/pageBlocks";
import type { Len } from "@shared/studio/lengths";
import { PART_BOX_MARGINS, type PartBoxProp } from "@shared/studio/partBox";
import type { PartStyle } from "@shared/studio/parts";

const MARGIN_LABEL = { mt: "Margen arriba", mr: "Margen derecha", mb: "Margen abajo", ml: "Margen izquierda" } as const;

export function PartBoxFields({ style, device, image, onChange }: { style: PartStyle | undefined; device: Device; image: boolean; onChange: (prop: PartBoxProp, value: Len | undefined) => void }) {
  const tx = useStudioText();
  const own = device === "desktop" ? style?.box : style?.[device]?.box;
  const field = (prop: PartBoxProp, label: string) => <LenInput id={`part-box-${device}-${prop}`} label={tx(label)} value={own?.[prop]} onChange={(v) => onChange(prop, v)} />;
  return (
    <details className="rounded-lg border border-border p-3" data-part-box open={!!own}>
      <summary className="cursor-pointer text-sm font-medium">{tx("Medidas y márgenes")}</summary>
      <div className="mt-2 space-y-2">
        <p className="text-xs leading-relaxed text-muted-foreground">{tx("Solo de esta parte y de este tamaño de pantalla. Vacío = como siempre; tableta y móvil heredan lo del ordenador.")}</p>
        {field("w", "Anchura")}
        {field("maxW", "Anchura máx.")}
        {field("h", image ? "Altura" : "Altura mín.")}
        {PART_BOX_MARGINS.map((m) => <div key={m}>{field(m, MARGIN_LABEL[m])}</div>)}
      </div>
    </details>
  );
}

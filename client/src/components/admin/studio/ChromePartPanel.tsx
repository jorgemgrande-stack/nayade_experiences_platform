/**
 * Elephant Studio › parte de la cabecera o del pie seleccionada en el lienzo (logotipo, navegación, teléfono, botón,
 * enlaces del pie): los mismos controles y el mismo «Restablecer» que las partes de un bloque. Es un ajuste de toda la web:
 * se ve en el lienzo al momento y se aplica a todas las páginas al guardar.
 */
import { useMemo } from "react";
import { Loader2 } from "lucide-react";
import type { PageBlock } from "@shared/pageBlocks";
import { CHROME_PARTS } from "@shared/studio/chrome";
import type { PartStyles } from "@shared/studio/parts";
import { Button } from "@/components/ui/button";
import { PartInspector } from "./PartInspector";
import { useStudioText } from "./useStudioText";

export function ChromePartPanel({ partKey, inDraft = false, parts, dirty, saving, onChange, onSave, onDiscard, onClose }: {
  partKey: string;
  /** Con la cabecera y el pie en borrador, guardar no publica */
  inDraft?: boolean;
  parts: PartStyles | undefined;
  dirty: boolean;
  saving: boolean;
  onChange: (parts: PartStyles | undefined) => void;
  onSave: () => void;
  onDiscard: () => void;
  onClose: () => void;
}) {
  const tx = useStudioText();
  const def = CHROME_PARTS.find((p) => p.key === partKey);
  // Las partes de la web se editan con el mismo inspector que las de un bloque, sobre un bloque de apoyo sin contenido
  const block = useMemo(() => ({ id: "chrome", type: "text", data: {}, parts }) as unknown as PageBlock, [parts]);
  return (
    <div className="space-y-4" data-chrome-panel={partKey}>
      <nav className="flex items-center gap-1 text-sm" aria-label={tx("Dónde estás")}>
        <button type="button" className="text-muted-foreground hover:text-foreground hover:underline" onClick={onClose}>{tx("Ajustes de la página")}</button>
        <span className="text-muted-foreground">›</span>
        <span className="font-medium">{tx(def?.area === "footer" ? "Pie" : "Cabecera")}</span>
        <span className="text-muted-foreground">›</span>
        <span className="font-medium">{tx(def?.label ?? "Parte")}</span>
      </nav>
      <p role="note" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-foreground">
        {inDraft ? tx("Este ajuste es común a todas las páginas. Con el borrador activo, «Guardar» no cambia tu web hasta que publiques la cabecera y el pie.") : tx("Este ajuste es común a todas las páginas de tu web. Se ve aquí al momento y se aplica en la web al pulsar «Guardar ajustes de la web»; no espera a «Publicar».")}
      </p>
      <PartInspector
        key={partKey}
        block={block}
        partKey={partKey}
        update={(fn) => onChange(fn(block).parts)}
        onBlock={onClose}
      />
      <div className="sticky bottom-0 flex gap-2 border-t border-border bg-background pt-3">
        <Button type="button" size="sm" disabled={!dirty || saving} onClick={onSave} data-chrome-save>
          {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden /> : null}{inDraft ? tx("Guardar en el borrador") : tx("Guardar ajustes de la web")}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={!dirty || saving} onClick={onDiscard}>{tx("Descartar cambios")}</Button>
      </div>
    </div>
  );
}

/**
 * «Estilos y efectos» de una parte del bloque (imagen, marco, panel, botón o número de pestaña, recuadro del icono): el mismo panel que
 * el del bloque (`LookEditor`), aplicado a `block.partLooks[parte]`.
 */
import { useState } from "react";
import { LookEditor } from "@/components/admin/studio/LookEditor";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import type { PageBlock } from "@shared/pageBlocks";
import type { BlockLook } from "@shared/studio/look";
import { PART_LOOK_STATES, PART_LOOK_TARGETS, type PartLooks } from "@shared/studio/partLooks";

const field = "h-8 w-full min-w-0 rounded border border-border bg-background px-1.5 text-sm";

/** Guarda (o quita) el estilo de una parte; sin ninguna, la propiedad desaparece del bloque. */
export function setPartLook<T extends PageBlock>(block: T, key: string, look: BlockLook | undefined): T {
  const all: PartLooks = { ...(block.partLooks ?? {}) };
  if (look && Object.keys(look).length) all[key] = look;
  else delete all[key];
  const { partLooks: _old, ...rest } = block;
  return (Object.keys(all).length ? { ...rest, partLooks: all } : rest) as T;
}

export function PartLooksEditor({ block, update }: { block: PageBlock; update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void }) {
  const tx = useStudioText();
  const targets = PART_LOOK_TARGETS[block.type];
  const [target, setTarget] = useState(targets?.[0]?.value ?? "");
  const [item, setItem] = useState("");
  if (!targets) return null;
  const current = targets.find((t) => t.value === target) ?? targets[0];
  const items = (block.data as { items?: Array<{ label?: string }> }).items ?? [];
  const key = current.perItem && item && items[Number(item)] ? `${current.value}.${item}` : current.value;
  const view = { ...block, look: block.partLooks?.[key] } as PageBlock;
  return (
    <details data-studio-part-looks className="rounded-lg border border-border">
      <summary className="cursor-pointer px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{tx("Estilo de una parte")}{block.partLooks ? " •" : ""}</summary>
      <div className="space-y-2 p-2">
        <select aria-label={tx("Parte")} value={current.value} onChange={(e) => setTarget(e.target.value)} className={field}>
          {targets.map((t) => <option key={t.value} value={t.value}>{tx(t.label)}</option>)}
        </select>
        {current.perItem && items.length > 0 && (
          <select aria-label={tx("En qué pestaña")} value={item} onChange={(e) => setItem(e.target.value)} className={field}>
            <option value="">{tx("Todas las pestañas")}</option>
            {items.map((t, i) => <option key={i} value={String(i)}>{t.label || i + 1}</option>)}
          </select>
        )}
        <LookEditor
          key={key}
          part
          only={["normal", ...PART_LOOK_STATES]}
          block={view}
          update={(fn, k) => update((b) => setPartLook(b, key, (fn({ ...b, look: b.partLooks?.[key] } as PageBlock) as PageBlock & { look?: BlockLook }).look), `${k}:${key}`)}
        />
      </div>
    </details>
  );
}

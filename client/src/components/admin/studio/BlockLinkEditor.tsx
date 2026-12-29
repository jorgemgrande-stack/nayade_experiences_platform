/**
 * BE-14: «Enlace del componente completo». Destino de navegación para TODA la superficie del bloque (Avanzado → Enlace): página de la
 * web, sección de la página, otra web, correo o teléfono (mismo selector que los botones), apertura y nombre accesible. Vacío = sin enlace.
 */
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { Input as PlainInput } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { LinkPicker, type LinkTarget } from "@/components/admin/pageBuilder/BlockEditors";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { BLOCK_LINK_LABEL_MAX, type BlockLink } from "@shared/studio/blockLink";
import type { PageBlock } from "@shared/pageBlocks";

type Update = (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;

export function setBlockLink(b: PageBlock, next: Partial<BlockLink> | null): PageBlock {
  const { link: _old, ...rest } = b as PageBlock & { link?: BlockLink };
  if (!next) return rest as PageBlock;
  // Con la dirección vacía se conserva lo demás escrito (apertura, nombre) para no perderlo al reeditar el destino
  const merged = { ...(b.link ?? { url: "" }), ...next } as Record<string, unknown>;
  if (!merged.newTab) delete merged.newTab;
  if (!merged.label) delete merged.label;
  return { ...rest, link: merged as unknown as BlockLink } as PageBlock;
}

export function BlockLinkEditor({ block, update, targets }: { block: PageBlock; update: Update; targets: LinkTarget[] }) {
  const tx = useStudioText();
  const id = useId();
  const link = block.link;
  const set = (p: Partial<BlockLink> | null) => update((b) => setBlockLink(b, p), `${block.id}:link`);
  const hasUrl = !!link?.url;
  return (
    <div className="space-y-3" data-testid="block-link-editor">
      <p className="text-xs text-muted-foreground">{tx("Toda la superficie de este componente (fondo, imágenes, iconos y textos) llevará a este destino. Los botones y enlaces que haya dentro siguen funcionando por su cuenta. En el editor no navega.")}</p>
      <LinkPicker value={link?.url ?? ""} onChange={(url) => set(url ? { url } : null)} targets={targets} />
      {hasUrl && (
        <>
          <div className="flex items-center gap-2">
            <Checkbox id={`${id}-new`} checked={!!link?.newTab} onCheckedChange={(v) => set({ newTab: v === true ? true : undefined })} />
            <Label htmlFor={`${id}-new`} className="font-normal">{tx("Abrir en una pestaña nueva")}</Label>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-label`}>{tx("Nombre accesible del enlace")}</Label>
            <PlainInput id={`${id}-label`} value={link?.label ?? ""} maxLength={BLOCK_LINK_LABEL_MAX} placeholder={tx("Vacío = el título del componente")} onChange={(e) => set({ label: e.target.value })} />
            <p className="text-xs text-muted-foreground">{tx("Lo leen los lectores de pantalla al llegar al enlace con el teclado.")}</p>
          </div>
          <button type="button" onClick={() => set(null)} className="text-xs font-medium text-primary hover:underline">{tx("Quitar el enlace del componente")}</button>
        </>
      )}
    </div>
  );
}

/** ¿Este bloque admite enlace de componente? Todos salvo la ventana emergente (no tiene superficie en la página). */
export const supportsBlockLink = (b: PageBlock): boolean => b.type !== "modal";

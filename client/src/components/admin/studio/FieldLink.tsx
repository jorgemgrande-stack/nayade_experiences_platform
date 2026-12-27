/**
 * «Enlazar con campo» (CAP-03): en la plantilla de ficha de una colección, cada texto, imagen o enlace puede apuntar a un campo
 * de la ficha. El enlace se guarda como `{{campo.clave}}` en el propio bloque y se resuelve al servir CADA ficha: rediseñar la
 * plantilla actualiza todas las fichas. Solo aparece al editar la plantilla de una colección (página `ficha-plantilla-…`).
 */
import { createContext, useContext, useId, type ReactNode } from "react";
import { Link2 } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { isCollectionTemplateSlug, tokenFor, type FieldType } from "@shared/studio/collections";
import { useStudioText } from "./useStudioText";

export interface LinkableField { key: string; label: string; type: FieldType }
const Ctx = createContext<{ name: string; fields: LinkableField[] } | null>(null);
export const useCollectionFields = () => useContext(Ctx);

export function CollectionFieldsProvider({ slug, children }: { slug: string | null; children: ReactNode }) {
  const isTemplate = !!slug && isCollectionTemplateSlug(slug);
  const q = trpc.studioCollections.byTemplate.useQuery({ slug: slug ?? "" }, { enabled: isTemplate, staleTime: 30_000, retry: false });
  return <Ctx.Provider value={isTemplate && q.data ? { name: q.data.name, fields: q.data.fields.map((f) => ({ key: f.key, label: f.label, type: f.type })) } : null}>{children}</Ctx.Provider>;
}

type Target = "text" | "rich" | "image" | "link";

/** Qué opciones se ofrecen según el campo del bloque que se está enlazando. */
export function linkChoices(target: Target, fields: LinkableField[], tx: (s: string) => string): Array<{ token: string; label: string }> {
  const out: Array<{ token: string; label: string }> = [];
  if (target === "image") {
    for (const f of fields) if (f.type === "image") out.push({ token: tokenFor(f.key, "url"), label: f.label });
    return out;
  }
  if (target === "link") {
    out.push({ token: tokenFor("url"), label: tx("Esta misma ficha") });
    for (const f of fields) if (f.type === "link") out.push({ token: tokenFor(f.key, "url"), label: f.label });
    for (const f of fields) if (f.type === "relation") out.push({ token: tokenFor(f.key, "url"), label: f.label });
    return out;
  }
  out.push({ token: tokenFor("titulo"), label: tx("Título de la ficha") }, { token: tokenFor("categoria"), label: tx("Categoría de la ficha") });
  for (const f of fields) out.push({ token: tokenFor(f.key), label: f.label });
  return out;
}

export function FieldLinkPicker({ target, onPick }: { target: Target; onPick: (token: string) => void }) {
  const ctx = useCollectionFields();
  const tx = useStudioText();
  const id = useId();
  if (!ctx) return null;
  const choices = linkChoices(target, ctx.fields, tx);
  if (!choices.length) return null;
  return (
    <div className="mt-1 flex items-center gap-2" data-testid="enlazar-campo">
      <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <label htmlFor={id} className="sr-only">{tx("Enlazar con campo")}</label>
      <select
        id={id}
        value=""
        onChange={(e) => { if (e.target.value) onPick(e.target.value); }}
        className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value="">{tx("Enlazar con campo…")}</option>
        {choices.map((c) => <option key={c.token} value={c.token}>{c.label}</option>)}
      </select>
    </div>
  );
}

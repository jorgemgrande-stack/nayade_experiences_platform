/**
 * Listado de una colección de Studio (CAP-03). Pide al servidor las fichas PUBLICADAS de la colección (la empresa sale del
 * Host, nunca de un parámetro) y las pinta con la lista filtrable de siempre: mismo buscador, filtros, grupos, contadores y
 * accesibilidad. En el editor, sin colección o sin fichas, explica qué falta; en la web pública, sin fichas no muestra nada.
 */
import { useMemo, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { FilterListView } from "@/components/site/FilterListView";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import type { BlockDataMap } from "@shared/pageBlocks";

export function CollectionListView({ d, blockId, lang, editing, renderLink }: { d: BlockDataMap["collection_list"]; blockId: string; lang?: string; editing?: boolean; renderLink: (href: string, children: ReactNode, className?: string) => ReactNode }) {
  const tx = useStudioText();
  const q = trpc.studioCollections.publicListing.useQuery(
    {
      collection: d.collection || "x",
      typeField: d.typeField || undefined,
      modeField: d.modeField || undefined,
      groupByCategory: d.groupByCategory === "on",
      sort: (d.sort || undefined) as never,
      maxItems: Number(d.maxItems) || 60,
      buttonLabel: d.buttonLabel || undefined,
    },
    { enabled: !!d.collection, retry: false, staleTime: 30_000 },
  );
  const data = useMemo<BlockDataMap["filter_list"] | null>(() => {
    if (!q.data?.items.length) return null;
    return { title: "", intro: "", typeLabel: q.data.typeLabel || "Categoría", modeLabel: q.data.modeLabel || "", layout: d.layout === "list" ? "list" : "grid", showIndex: d.showIndex === "on" ? "on" : "off", startOpen: "open", anchorPrefix: "", items: q.data.items, pageSize: Number(d.pageSize) || undefined };
  }, [q.data, d.layout, d.showIndex, d.pageSize]);

  if (!d.collection) return editing ? <Hint>{tx("Elige una colección en el panel de la derecha.")}</Hint> : null;
  if (q.isLoading) return editing ? <Hint>{tx("Cargando…")}</Hint> : null;
  if (!data) return editing ? <Hint>{q.data && !q.data.found ? tx("La colección elegida ya no existe.") : tx("Todavía no hay fichas publicadas en esta colección.")}</Hint> : null;
  return <FilterListView d={data} blockId={blockId} lang={lang} editing={editing} renderLink={renderLink} />;
}

function Hint({ children }: { children: ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-border p-8 text-center text-muted-foreground">{children}</div>;
}

/**
 * Elephant Studio · CAP-20: piezas del editor de páginas para los bloques globales vinculados.
 *   - `useGlobalCatalog`: los globales de esta empresa y el expansor del lienzo (modo «annotate»: solo lectura, con su contenido publicado).
 *   - `GlobalRefInspector`: panel del bloque global seleccionado en una página (uso, acento de este uso, editar el global, desvincular).
 *   - `ConvertToGlobalDialog`: convertir bloques de la página en un bloque global (la página pasa a llevar la referencia).
 *   - `GlobalsGroup`: contenido del grupo «Globales» de la biblioteca (insertar como vinculado; se distingue de «Mis diseños», que son copias).
 * El documento de la página solo guarda la referencia; lo expandido vive únicamente en el lienzo y nunca se guarda.
 */
import { useId, useMemo, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, ExternalLink, Link2, Loader2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { BlockOf, PageBlock } from "@shared/pageBlocks";
import { GLOBAL_ACCENTS, GLOBAL_ACCENT_LABELS, GLOBAL_CATEGORIES, GLOBAL_CATEGORY_LABELS, expandGlobalRefs, type GlobalAccent, type GlobalCategory, type GlobalLookupEntry } from "@shared/studio/globalBlocks";
import { BlockThumb } from "./BlockThumb";
import { ComponentInstanceInspector } from "./ComponentsStudio";
import { defOf } from "@shared/studio/components";
import { useStudioText } from "./useStudioText";

/** Dirección del gestor de bloques globales (lista, edición, versiones y publicación con vista previa del alcance). */
export const GLOBAL_BLOCKS_PATH = "/admin/studio-globales";
export const globalEditPath = (id: number) => `${GLOBAL_BLOCKS_PATH}?id=${id}`;

export function useGlobalCatalog() {
  const q = trpc.studioGlobalBlocks.list.useQuery(undefined, { staleTime: 20_000, refetchOnWindowFocus: true, retry: false });
  const items = q.data ?? [];
  const lookup = useMemo(() => {
    const map = new Map(items.map((i) => [i.key, i]));
    return (key: string): GlobalLookupEntry | undefined => {
      const i = map.get(key);
      return i ? { key: i.key, name: i.name, status: i.status, published: i.blocksArePublished ? (i.blocks as PageBlock[]) : null } : undefined;
    };
  }, [items]);
  const loaded = q.data !== undefined;
  /** Bloques para el lienzo: con los globales expandidos (solo lectura). Sin catálogo todavía, tal cual (el lienzo muestra «cargando»). */
  const forCanvas = useMemo(() => (blocks: PageBlock[]) => (loaded ? expandGlobalRefs(blocks, lookup, "annotate") : blocks), [loaded, lookup]);
  return { items, lookup, loaded, error: q.error, forCanvas, refetch: q.refetch };
}
export type GlobalCatalog = ReturnType<typeof useGlobalCatalog>;
type Item = GlobalCatalog["items"][number];

const STATUS_TEXT: Record<string, string> = { draft: "Borrador", published: "Publicado", unpublished: "Retirado" };

// ─── Panel del bloque global seleccionado ─────────────────────────────────────

export function GlobalRefInspector({ block, catalog, update, onUnlinked }: {
  block: BlockOf<"global_ref">;
  catalog: GlobalCatalog;
  update: (fn: (b: PageBlock) => PageBlock, coalesceKey?: string) => void;
  /** Sustituye la referencia por la copia independiente (un solo paso de deshacer) */
  onUnlinked: (copy: PageBlock[]) => void;
}) {
  const tx = useStudioText();
  const accentId = useId();
  const item = catalog.items.find((i) => i.key === block.data.globalKey);
  const unlink = trpc.studioGlobalBlocks.unlinkCopy.useMutation({
    onSuccess: (copy) => {
      onUnlinked(copy as PageBlock[]);
      toast.success(tx("Desvinculado: ahora es una copia independiente, ya no cambia con el bloque global."));
    },
    onError: (e) => toast.error(e.message),
  });
  const problem = !catalog.loaded ? null : !item ? "missing" : item.status !== "published" ? "unpublished" : null;
  return (
    <div className="space-y-4" data-global-inspector>
      <div className="rounded-lg border border-primary/40 bg-primary/5 p-3">
        <p className="flex items-center gap-1.5 text-sm font-semibold"><Link2 className="h-4 w-4 text-primary" aria-hidden />{item?.name ?? block.data.globalKey ?? tx("Bloque global")}</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{tx("Este bloque está vinculado a un bloque global: su contenido se edita una sola vez y se actualiza en todas las páginas que lo usan. Aquí solo se elige su acento.")}</p>
        {item && (
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">{tx("Estado")}</dt>
            <dd className="font-medium">{tx(STATUS_TEXT[item.status] ?? item.status)}{item.pending && item.status === "published" ? ` · ${tx("con cambios sin publicar")}` : ""}</dd>
            <dt className="text-muted-foreground">{tx("Se usa en")}</dt>
            <dd className="font-medium">{tx("{live} páginas publicadas, {draft} en borrador o sin publicar", { live: item.livePages, draft: item.draftPages })}</dd>
          </dl>
        )}
      </div>
      {problem && (
        <div role="alert" className="flex gap-2 rounded-lg border border-warning/60 bg-warning/10 p-3 text-xs leading-relaxed">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <p>
            {problem === "missing"
              ? tx("Este bloque global ya no existe. En tu web no se muestra. Quítalo de la página (no se puede recuperar su contenido).")
              : tx("Este bloque global no está publicado, así que la web no lo muestra y esta página no se podrá publicar con él. Publícalo en Bloques globales o desvincúlalo para conservar su contenido como copia.")}
          </p>
        </div>
      )}
      {item && !!defOf(item.blocks as PageBlock[]) && <ComponentInstanceInspector block={block} master={item.blocks as PageBlock[]} update={update} />}
      <div className="space-y-1.5">
        <Label htmlFor={accentId}>{tx("Variante de acento en esta página")}</Label>
        <Select value={block.data.accent} onValueChange={(v) => update((b) => ({ ...b, data: { ...(b.data as object), accent: v as GlobalAccent } }) as PageBlock, `${block.id}:accent`)}>
          <SelectTrigger id={accentId} className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{GLOBAL_ACCENTS.map((a) => <SelectItem key={a} value={a}>{tx(GLOBAL_ACCENT_LABELS[a])}</SelectItem>)}</SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">{tx("Solo cambia el fondo en esta página; el contenido sigue siendo el del bloque global.")}</p>
      </div>
      <div className="flex flex-col gap-2">
        {item && (
          <Button asChild variant="outline" size="sm" className="justify-start">
            <Link href={globalEditPath(item.id)}><ExternalLink className="mr-2 h-4 w-4" aria-hidden />{tx("Editar el bloque global (afecta a todas sus páginas)")}</Link>
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" className="justify-start" disabled={unlink.isPending || problem === "missing"} onClick={() => unlink.mutate({ key: block.data.globalKey, accent: block.data.accent, ...(block.comp?.inst ? { comp: block.comp.inst } : {}) })}>
          {unlink.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> : <Unlink className="mr-2 h-4 w-4" aria-hidden />}{tx("Desvincular: convertir en copia independiente")}
        </Button>
      </div>
    </div>
  );
}

// ─── Convertir en global ──────────────────────────────────────────────────────

export function ConvertToGlobalDialog({ open, blocks, defaultName, onClose, onConverted }: {
  open: boolean;
  /** Bloques de primer nivel de la página que pasarán a ser el global */
  blocks: PageBlock[];
  defaultName: string;
  onClose: () => void;
  /** Con la clave del global creado: el editor sustituye esos bloques por la referencia */
  onConverted: (key: string) => void;
}) {
  const tx = useStudioText();
  const [name, setName] = useState<string | null>(null);
  const [category, setCategory] = useState<GlobalCategory>("other");
  const utils = trpc.useUtils();
  const create = trpc.studioGlobalBlocks.create.useMutation({
    onError: (e) => toast.error(e.message),
  });
  const effective = name ?? defaultName;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setName(null); onClose(); } }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{tx("Convertir en bloque global")}</DialogTitle>
          <DialogDescription>{tx("El contenido pasa a un bloque global que puedes usar, vinculado, en otras páginas. Esta página lo usará por referencia: si lo editas, cambiará en todas. Mientras no lo publiques, no se verá en la web.")}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!effective.trim() || !blocks.length) return;
            const r = await create.mutateAsync({ name: effective.trim(), category, blocks }).catch(() => null);
            if (!r) return;
            await utils.studioGlobalBlocks.list.invalidate();
            toast.success(tx("«{name}» creado como bloque global (en borrador). Publícalo en Bloques globales para que se vea en la web.", { name: effective.trim() }));
            setName(null);
            onConverted(r.key);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="global-name">{tx("Nombre del bloque global")}</Label>
            <Input id="global-name" value={effective} maxLength={120} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="global-cat">{tx("Para qué sirve")}</Label>
            <Select value={category} onValueChange={(v) => setCategory(v as GlobalCategory)}>
              <SelectTrigger id="global-cat" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{GLOBAL_CATEGORIES.map((c) => <SelectItem key={c} value={c}>{tx(GLOBAL_CATEGORY_LABELS[c])}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground">{tx("Un bloque global admite hasta 12 bloques y no puede contener otros globales.")}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => { setName(null); onClose(); }}>{tx("Cancelar")}</Button>
            <Button type="submit" disabled={!effective.trim() || !blocks.length || create.isPending}>{create.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />}{tx("Convertir")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Biblioteca: grupo «Globales» ─────────────────────────────────────────────

export function GlobalsGroup({ items, loaded, error, query, onInsert, insertable }: {
  items: Item[];
  loaded: boolean;
  error: unknown;
  query: string;
  onInsert: (payload: string) => void;
  /** Propiedades de arrastre/clic de la biblioteca para un payload */
  insertable: (payload: string) => Record<string, unknown>;
}) {
  const tx = useStudioText();
  void onInsert;
  const list = items.filter((i) => !query.trim() || `${i.name} ${tx(GLOBAL_CATEGORY_LABELS[i.category as GlobalCategory] ?? "")}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="space-y-2">
      <p className="rounded-md bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">{tx("Bloques vinculados: se definen una vez y se actualizan en todas las páginas que los usan. Para una copia que puedas cambiar solo en una página, usa «Mis diseños» o desvincula el bloque.")}</p>
      {!loaded && !error && <p className="px-1 text-xs text-muted-foreground">{tx("Cargando…")}</p>}
      {!!error && <p className="px-1 text-xs text-destructive" role="alert">{tx("No se han podido cargar los bloques globales.")}</p>}
      {loaded && !list.length && <p className="px-1 text-xs text-muted-foreground">{items.length ? tx("Ningún bloque global coincide.") : tx("Aún no tienes bloques globales. Selecciona un bloque de la página y usa «Convertir en bloque global».")}</p>}
      <div className="space-y-1.5">
        {list.map((g) => (
          <button
            key={g.key}
            type="button"
            {...insertable(`global:${g.key}`)}
            className={cn("flex w-full cursor-grab items-center gap-2.5 rounded-lg border border-border bg-background px-2 py-2 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing")}
          >
            <BlockThumb blocks={g.blocks as PageBlock[]} width={56} ratio={16 / 10} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-sm font-medium"><Link2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden /><span className="overflow-hidden text-ellipsis whitespace-nowrap">{g.name}</span></span>
              <span className="block text-xs text-muted-foreground">
                {tx(GLOBAL_CATEGORY_LABELS[g.category as GlobalCategory] ?? "Otro")} · {tx(STATUS_TEXT[g.status] ?? g.status)}
                {g.status === "published" ? ` · ${tx("{n} páginas", { n: g.livePages + g.draftPages })}` : ""}
              </span>
            </span>
          </button>
        ))}
      </div>
      <Button asChild variant="outline" size="sm" className="w-full justify-center">
        <Link href={GLOBAL_BLOCKS_PATH}>{tx("Gestionar bloques globales")}</Link>
      </Button>
    </div>
  );
}

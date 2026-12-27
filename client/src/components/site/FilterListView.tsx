/**
 * Lista filtrable (CAP-06). Mismo componente en el editor, la vista previa y la web publicada.
 * Buscador sin tildes, filtros por tipo y modalidad (desplegables nativos), grupos plegables con contador, índice lateral con
 * anclas, estado en la dirección (?tipo=&modalidad=&q=) y avisos para lectores de pantalla.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { applyFilters, filterListModel, filtersFromSearch, isFiltering, limitResult, NO_FILTERS, searchWithFilters, type FlFilters, type FlItem } from "@shared/studio/filterList";
import type { BlockDataMap } from "@shared/pageBlocks";

const WORDS = {
  es: { search: "Buscar", placeholder: "Escribe para buscar", all: "Todos", more: "Mostrar más", clear: "Limpiar filtros", showing: "Mostrando {n} de {total}", groupCount: "{n} de {total}", empty: "No hay resultados con estos filtros.", index: "Grupos", open: "Abrir o cerrar el grupo {name}", noGroup: "Otros", filters: "Filtros", group: "Grupo", tags: "Etiquetas" },
  de: { search: "Suchen", placeholder: "Zum Suchen tippen", all: "Alle", more: "Mehr anzeigen", clear: "Filter zurücksetzen", showing: "{n} von {total} werden angezeigt", groupCount: "{n} von {total}", empty: "Keine Ergebnisse mit diesen Filtern.", index: "Gruppen", open: "Gruppe {name} öffnen oder schließen", noGroup: "Weitere", filters: "Filter", group: "Gruppe", tags: "Schlagwörter" },
  en: { search: "Search", placeholder: "Type to search", all: "All", more: "Show more", clear: "Clear filters", showing: "Showing {n} of {total}", groupCount: "{n} of {total}", empty: "No results with these filters.", index: "Groups", open: "Open or close the group {name}", noGroup: "Other", filters: "Filters", group: "Group", tags: "Tags" },
} as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));
const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const field = "w-full min-h-11 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground";

function Card({ it, layout, renderLink, w }: { w: { tags: string }; it: FlItem; layout: "grid" | "list"; renderLink: (href: string, children: ReactNode, className?: string) => ReactNode }) {
  return (
    <li data-testid="lista-elemento" className={cn("flex min-w-0 flex-col gap-2 rounded-2xl border border-border bg-card p-5 text-card-foreground", layout === "list" && "sm:flex-row sm:items-start sm:gap-4")}>
      <div className="min-w-0 flex-1 space-y-2">
        <h4 className="font-heading text-base font-semibold [overflow-wrap:anywhere]">{it.title}</h4>
        {(it.type || it.mode) && (
          <p className="flex flex-wrap gap-1.5 text-xs">
            {it.type && <span className="rounded-full bg-primary/10 px-2.5 py-0.5 font-medium [overflow-wrap:anywhere]">{it.type}</span>}
            {it.mode && <span className="rounded-full border border-border px-2.5 py-0.5 [overflow-wrap:anywhere]">{it.mode}</span>}
          </p>
        )}
        {it.text && <p className="whitespace-pre-line text-sm text-muted-foreground [overflow-wrap:anywhere]">{it.text}</p>}
        {it.tagList.length > 0 && (
          <ul className="flex flex-wrap gap-1.5 text-xs text-muted-foreground" aria-label={w.tags}>
            {it.tagList.map((t, i) => <li key={i} className="rounded bg-muted px-2 py-0.5 [overflow-wrap:anywhere]">{t}</li>)}
          </ul>
        )}
      </div>
      {it.linkUrl && renderLink(it.linkUrl, it.linkLabel || it.title, cn("inline-flex min-h-11 items-center font-semibold text-accent-text underline-offset-2 hover:underline", ring, layout === "list" && "sm:shrink-0"))}
    </li>
  );
}

export function FilterListView({ d, blockId, lang: langIn, editing, renderLink }: { d: BlockDataMap["filter_list"]; blockId: string; lang?: string; editing?: boolean; renderLink: (href: string, children: ReactNode, className?: string) => ReactNode }) {
  const lang = (langIn ?? (typeof document === "undefined" ? "es" : document.documentElement.lang) ?? "es").slice(0, 2).toLowerCase();
  const w = WORDS[lang as keyof typeof WORDS] ?? WORDS.es;
  const model = useMemo(() => filterListModel(d), [d]);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const syncUrl = !editing && typeof window !== "undefined";
  // El estado de la dirección se aplica al cargar (solo en la web y la vista previa; el editor no toca su propia dirección)
  const [filters, setFilters] = useState<FlFilters>(() => (syncUrl ? filtersFromSearch(window.location.search, model) : NO_FILTERS));
  const [closed, setClosed] = useState<Set<string>>(() => new Set(d.startOpen === "closed" ? model.groups.map((g) => g.id) : []));
  const focusAnchor = useRef<string | null>(null);
  const [tick, setTick] = useState(0);
  const full = useMemo(() => applyFilters(model, filters), [model, filters]);
  // Paginación opcional (listado de una colección): «Mostrar más» añade otra página; al filtrar vuelve a la primera
  const pageSize = typeof d.pageSize === "number" && d.pageSize > 0 ? Math.floor(d.pageSize) : 0;
  const [pages, setPages] = useState(1);
  const result = useMemo(() => (pageSize ? limitResult(full, pageSize * pages) : { ...full, hidden: 0 }), [full, pageSize, pages]);
  const filtering = isFiltering(filters);
  const layout = d.layout === "list" ? "list" : "grid";

  const update = useCallback((next: FlFilters) => {
    setFilters(next);
    setPages(1);
    // Al filtrar, los grupos con resultados se abren para que no queden ocultos
    if (isFiltering(next)) setClosed(new Set());
    if (syncUrl) window.history.replaceState(window.history.state, "", `${window.location.pathname}${searchWithFilters(window.location.search, next)}${window.location.hash}`);
  }, [syncUrl]);

  // Ancla de un grupo (de la dirección o del índice): se abre, se muestra y recibe el foco
  const reveal = useCallback((anchor: string) => {
    const g = model.groups.find((x) => x.anchor === anchor);
    if (!g) return false;
    setClosed((c) => { if (!c.has(g.id)) return c; const n = new Set(c); n.delete(g.id); return n; });
    setFilters((f) => (isFiltering(f) && !applyFilters(model, f).groups.find((x) => x.id === g.id)?.shown.length ? NO_FILTERS : f));
    focusAnchor.current = anchor;
    setTick((n) => n + 1);
    return true;
  }, [model]);
  useEffect(() => {
    if (!focusAnchor.current) return;
    const el = document.getElementById(focusAnchor.current);
    if (el) {
      focusAnchor.current = null;
      el.scrollIntoView({ block: "start" });
      el.focus({ preventScroll: true });
    }
  }, [tick]);
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  useEffect(() => {
    if (editing) return;
    const go = () => { if (window.location.hash.length > 1) { try { revealRef.current(decodeURIComponent(window.location.hash.slice(1))); } catch { /* ancla mal escrita */ } } };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, [editing]);

  if (!model.items.length) return null;
  const toggle = (id: string) => setClosed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const visible = result.groups.filter((g) => g.shown.length > 0);
  const named = model.groups.some((g) => g.name);
  const showIndex = d.showIndex === "on" && named;
  const status = fill(w.showing, { n: result.shown, total: result.total });

  const index = showIndex && (
    <nav aria-label={w.index} className="lg:sticky lg:top-24 lg:self-start" data-testid="lista-indice">
      <p className="mb-2 text-sm font-semibold">{w.index}</p>
      <ul className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
        {result.groups.map((g) => (
          <li key={g.id} className="min-w-0">
            <a href={`#${g.anchor}`} data-testid="lista-indice-enlace" className={cn("flex min-h-11 items-center justify-between gap-2 rounded-md border border-border px-3 py-1 text-sm hover:bg-muted lg:border-transparent", ring, filtering && !g.shown.length && "opacity-60")} onClick={(e) => { if (reveal(g.anchor)) { e.preventDefault(); window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}#${g.anchor}`); } }}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{g.name || w.noGroup}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{filtering ? fill(w.groupCount, { n: g.shown.length, total: g.items.length }) : g.items.length}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );

  return (
    <div className={cn("mx-auto max-w-6xl", showIndex && "grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)]")} data-testid="lista-filtrable">
      {index}
      <div className="min-w-0 space-y-5">
        <div role="group" aria-label={w.filters} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
          <div className="min-w-0 sm:col-span-2 lg:col-span-1">
            <label htmlFor={`${uid}-q`} className="mb-1 flex items-center gap-1.5 text-sm font-medium"><Search className="h-4 w-4" aria-hidden="true" />{w.search}</label>
            <input id={`${uid}-q`} type="search" autoComplete="off" value={filters.q} placeholder={w.placeholder} onChange={(e) => update({ ...filters, q: e.target.value })} className={cn(field, ring)} data-testid="lista-buscar" />
          </div>
          {model.types.length > 0 && (
            <div className="min-w-0">
              <label htmlFor={`${uid}-t`} className="mb-1 block text-sm font-medium">{d.typeLabel || "Tipo"}</label>
              <select id={`${uid}-t`} value={filters.type} onChange={(e) => update({ ...filters, type: e.target.value })} className={cn(field, ring)} data-testid="lista-tipo">
                <option value="">{w.all}</option>
                {model.types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          )}
          {model.modes.length > 0 && (
            <div className="min-w-0">
              <label htmlFor={`${uid}-m`} className="mb-1 block text-sm font-medium">{d.modeLabel || "Modalidad"}</label>
              <select id={`${uid}-m`} value={filters.mode} onChange={(e) => update({ ...filters, mode: e.target.value })} className={cn(field, ring)} data-testid="lista-modalidad">
                <option value="">{w.all}</option>
                {model.modes.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          )}
          <button type="button" disabled={!filtering} onClick={() => update(NO_FILTERS)} className={cn("min-h-11 rounded-md border border-border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50", ring)} data-testid="lista-limpiar">{w.clear}</button>
        </div>

        <p role="status" aria-live="polite" aria-atomic="true" className="text-sm text-muted-foreground" data-testid="lista-contador">{status}</p>

        {result.shown === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-8 text-center" data-testid="lista-vacia">
            <p className="mb-3 text-muted-foreground">{w.empty}</p>
            <button type="button" onClick={() => update(NO_FILTERS)} className={cn("min-h-11 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground", ring)} data-testid="lista-limpiar-vacia">{w.clear}</button>
          </div>
        ) : (
          visible.map((g) => {
            const isClosed = !!g.name && closed.has(g.id);
            const count = filtering ? fill(w.groupCount, { n: g.shown.length, total: g.items.length }) : String(g.items.length);
            return (
              <section key={g.id} aria-labelledby={`${uid}-${g.id}`} data-testid="lista-grupo" className="space-y-3">
                {g.name ? (
                  <h3 id={g.anchor} tabIndex={-1} className={cn("scroll-mt-24 font-heading text-xl font-semibold", ring)}>
                    <button type="button" id={`${uid}-${g.id}`} aria-expanded={!isClosed} aria-controls={`${uid}-${g.id}-p`} aria-label={`${g.name} (${count})`} onClick={() => toggle(g.id)} data-testid="lista-grupo-boton" className={cn("flex min-h-11 w-full items-center gap-2 rounded-md text-left", ring)}>
                      <ChevronDown className={cn("h-5 w-5 shrink-0 transition-transform motion-reduce:transition-none", isClosed && "-rotate-90")} aria-hidden="true" />
                      <span className="min-w-0 [overflow-wrap:anywhere]">{g.name}</span>
                      <span className="ml-auto shrink-0 text-sm font-normal text-muted-foreground" data-testid="lista-grupo-contador" aria-hidden="true">{count}</span>
                    </button>
                  </h3>
                ) : (
                  <h3 id={g.anchor} tabIndex={-1} className="sr-only"><span id={`${uid}-${g.id}`}>{w.noGroup}</span></h3>
                )}
                <ul id={`${uid}-${g.id}-p`} hidden={isClosed} className={cn("grid gap-4", isClosed && "hidden", layout === "grid" ? "sm:grid-cols-2 xl:grid-cols-3" : "grid-cols-1")}>
                  {g.shown.map((it) => <Card key={it.index} w={w} it={it} layout={layout} renderLink={renderLink} />)}
                </ul>
              </section>
            );
          })
        )}
        {result.hidden > 0 && (
          <p className="text-center">
            <button type="button" onClick={() => setPages((n) => n + 1)} className={cn("min-h-11 rounded-md border border-border px-5 py-2 text-sm font-semibold hover:bg-muted", ring)} data-testid="lista-mas">{w.more} ({result.hidden})</button>
          </p>
        )}
      </div>
    </div>
  );
}

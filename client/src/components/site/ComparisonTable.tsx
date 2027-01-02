/**
 * Comparador avanzado (CAP-05). Mismo componente en el editor, la vista previa y la web publicada.
 * Resúmenes de columna, diferencias clave con ancla, grupos plegables, «solo diferencias» con contador accesible y tabla con
 * desplazamiento horizontal enfocable. El precio de una columna enlazada sale SIEMPRE del catálogo (regla de oro de priceRef).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronDown, CircleDot, Link2, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { SmartLink } from "@/components/site/SmartLink";
import { buttonVariants } from "@/components/ui/button";
import { linkedPriceView, readPriceRef } from "@shared/priceRef";
import { cellKind, comparisonModel, rowAnchor, rowDiffers, type CmpCol, type CmpRow } from "@shared/studio/comparison";
import { readWithPeriod } from "@shared/priceRef";
import { useBillingPeriod, usePeriodControlled } from "@/lib/billingPeriod";
import { usePriceProjection } from "@/lib/priceCatalog";
import type { BlockDataMap } from "@shared/pageBlocks";

const WORDS = {
  es: { region: "Tabla comparativa", feature: "Característica", recommended: "Recomendado", keyDiffs: "Diferencias clave", openAll: "Abrir todo", closeAll: "Cerrar todo", onlyDiffs: "Mostrar solo diferencias", showing: "Mostrando {n} de {total} filas", diffsOnly: "Mostrando solo las {n} filas que difieren", link: "Enlace a la fila {name}", yes: "Incluido", no: "No incluido", partial: "Parcial", none: "Sin información", price: "Precio", group: "Grupo {name}", noRows: "Ninguna fila difiere entre las opciones." },
  de: { region: "Vergleichstabelle", feature: "Merkmal", recommended: "Empfohlen", keyDiffs: "Wichtigste Unterschiede", openAll: "Alle öffnen", closeAll: "Alle schließen", onlyDiffs: "Nur Unterschiede anzeigen", showing: "{n} von {total} Zeilen werden angezeigt", diffsOnly: "Nur die {n} abweichenden Zeilen werden angezeigt", link: "Link zur Zeile {name}", yes: "Enthalten", no: "Nicht enthalten", partial: "Teilweise", none: "Keine Angabe", price: "Preis", group: "Gruppe {name}", noRows: "Keine Zeile unterscheidet sich zwischen den Optionen." },
  en: { region: "Comparison table", feature: "Feature", recommended: "Recommended", keyDiffs: "Key differences", openAll: "Open all", closeAll: "Close all", onlyDiffs: "Show only differences", showing: "Showing {n} of {total} rows", diffsOnly: "Showing only the {n} rows that differ", link: "Link to row {name}", yes: "Included", no: "Not included", partial: "Partial", none: "No information", price: "Price", group: "Group {name}", noRows: "No row differs between the options." },
} as const;
type Words = (typeof WORDS)[keyof typeof WORDS];
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""));

/** Estilos de la cabecera y de las filas de grupo; `soft` es el aspecto de siempre. Los literales van aquí para que Tailwind los vea. */
const HEADER = {
  soft: { row: "bg-muted", corner: "bg-muted", hl: "border-t-4 border-primary bg-primary/10" },
  accent: { row: "bg-primary text-primary-foreground", corner: "bg-primary", hl: "border-t-4 border-primary-foreground" },
  plain: { row: "border-b-2 border-border", corner: "bg-background", hl: "border-t-4 border-primary bg-primary/10" },
} as const;
const GROUP = {
  soft: { row: "border-t border-border bg-muted/60", name: "" },
  accent: { row: "border-t border-border bg-primary/10", name: "" },
  line: { row: "border-t-2 border-primary", name: "" },
  caps: { row: "border-t border-border bg-muted/60", name: "text-xs uppercase tracking-wide" },
} as const;

/**
 * «En pantallas estrechas» (por debajo de 900 px): el nombre de la fila encima y los valores en una rejilla de tantas
 * columnas como opciones. Las clases van aquí para que Tailwind las vea; sin la opción no se añade ninguna.
 */
const STACK = {
  table: "max-[900px]:block min-[900px]:[min-width:var(--cmp-min)]",
  group: "max-[900px]:block",
  row: "max-[900px]:grid max-[900px]:[grid-template-columns:repeat(var(--cmp-n),minmax(0,1fr))]",
  head: "max-[900px]:static max-[900px]:col-span-full max-[900px]:w-full max-[900px]:bg-muted/40 max-[900px]:py-2",
  cell: "max-[900px]:min-w-0 max-[900px]:px-1.5 max-[900px]:text-xs",
  corner: "max-[900px]:sr-only",
  empty: "max-[900px]:hidden",
  sticky: "max-[900px]:sticky max-[900px]:top-0 max-[900px]:z-20 max-[900px]:bg-background",
} as const;

/** Precio de una columna enlazada: nunca el texto manual; sin fuente conectada, «No disponible». */
function ColPrice({ col, lang, compact, follow }: { col: CmpCol; lang: string; compact?: boolean; follow?: boolean }) {
  const base = readPriceRef(col.ref);
  // CAP-04: si la página tiene el conmutador mensual/anual, la columna enlazada sigue el periodo elegido
  const [period] = useBillingPeriod();
  const controlled = usePeriodControlled();
  const read = readWithPeriod(base, follow && controlled ? period : null);
  const status = usePriceProjection(read, lang);
  if (read.kind === "none") return compact ? <span aria-hidden="true">–</span> : null;
  const view = linkedPriceView(read, status, lang);
  return (
    <span data-testid="precio-catalogo" data-estado={view.state} aria-busy={view.state === "loading" || undefined} className="inline-flex flex-wrap items-baseline justify-center gap-x-1.5">
      {view.priceText ? (
        <>
          <span className={cn("font-heading font-bold text-foreground", compact ? "text-base" : "text-2xl")}>{view.priceText}</span>
          <span className="text-xs text-muted-foreground">{view.periodText}</span>
        </>
      ) : (
        <span className={cn("font-semibold text-foreground", compact ? "text-sm" : "text-lg")}>{view.statusText}</span>
      )}
    </span>
  );
}

function CellValue({ value, w }: { value: string; w: Words }) {
  switch (cellKind(value)) {
    case "yes": return <><Check className="mx-auto h-5 w-5 text-primary" aria-hidden="true" /><span className="sr-only">{w.yes}</span></>;
    case "no": return <><Minus className="mx-auto h-5 w-5 text-muted-foreground" aria-hidden="true" /><span className="sr-only">{w.no}</span></>;
    case "partial": return <><CircleDot className="mx-auto h-5 w-5 text-primary" aria-hidden="true" /><span className="sr-only">{w.partial}</span></>;
    case "empty": return <><span aria-hidden="true" className="text-muted-foreground">–</span><span className="sr-only">{w.none}</span></>;
    default: return <span className="[overflow-wrap:anywhere]">{value}</span>;
  }
}

export function AdvancedComparison({ d, blockId, lang: langIn, preview }: { d: BlockDataMap["comparison"]; blockId: string; lang?: string; /** Lienzo y vista previa: los botones del pie no navegan */ preview?: boolean }) {
  const lang = (langIn ?? (typeof document === "undefined" ? "es" : document.documentElement.lang) ?? "es").slice(0, 2).toLowerCase();
  const w: Words = WORDS[lang as keyof typeof WORDS] ?? WORDS.es;
  const model = useMemo(() => comparisonModel(d as unknown as Record<string, unknown>), [d]);
  const { cols, sections } = model;
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [closed, setClosed] = useState<Set<number>>(() => new Set(d.startOpen === "closed" ? sections.filter((s) => s.fold).map((s) => s.id) : []));
  const [onlyDiffs, setOnlyDiffs] = useState(false);
  const pending = useRef<string | null>(null);
  const [tick, setTick] = useState(0);
  // Solo los grupos plegables se abren y cierran; sin ninguno no se ofrece «Abrir todo» / «Cerrar todo»
  const foldable = sections.filter((s) => s.fold);
  const header = HEADER[d.headerStyle ?? "soft"] ?? HEADER.soft;
  const groupLook = GROUP[d.groupStyle ?? "soft"] ?? GROUP.soft;
  const hasFooter = cols.some((c) => c.cta);

  const visible = (r: CmpRow) => !onlyDiffs || rowDiffers(r);
  const shown = sections.reduce((n, s) => n + s.rows.filter((r) => visible(r) && (r.pin || s.name === null || !closed.has(s.id))).length, 0);
  // Apilado en pantallas estrechas: al cambiar el `display` de la tabla se declaran sus papeles para los lectores de pantalla
  const stack = d.narrow === "stack" || d.narrow === "stackHeader";
  const stickyHead = d.narrow === "stackHeader";
  const st = (cls: string) => (stack ? cls : undefined);
  const role = (name: "table" | "rowgroup" | "row" | "columnheader" | "rowheader" | "cell") => (stack ? name : undefined);
  const differing = sections.reduce((n, s) => n + s.rows.filter(rowDiffers).length, 0);
  const status = onlyDiffs ? fill(w.diffsOnly, { n: differing }) : fill(w.showing, { n: shown, total: model.rowCount });

  const follow = d.followPeriod !== "off";
  const reveal = useCallback((anchor: string) => {
    const sec = sections.find((s) => s.rows.some((r) => rowAnchor(blockId || uid, r) === anchor));
    if (!sec) return false;
    const row = sec.rows.find((r) => rowAnchor(blockId || uid, r) === anchor)!;
    if (sec.name !== null) setClosed((c) => { if (!c.has(sec.id)) return c; const n = new Set(c); n.delete(sec.id); return n; });
    if (onlyDiffs && !rowDiffers(row)) setOnlyDiffs(false);
    pending.current = anchor;
    setTick((n) => n + 1); // aunque el grupo ya esté abierto, hay que llevar el foco a la fila
    return true;
  }, [sections, blockId, uid, onlyDiffs]);

  // Tras abrir el grupo, se lleva el foco a la fila (ya pintada)
  useEffect(() => {
    if (!pending.current) return;
    const el = document.getElementById(pending.current);
    if (el && !el.hidden) {
      pending.current = null;
      el.scrollIntoView({ block: "center" });
      el.querySelector<HTMLElement>("[data-row-head]")?.focus({ preventScroll: true });
    }
  }, [tick]);
  // La ancla de la dirección solo se atiende al cargar y al cambiar (no al marcar «solo diferencias»)
  const revealRef = useRef(reveal);
  revealRef.current = reveal;
  useEffect(() => {
    const go = () => { if (window.location.hash.length > 1) revealRef.current(decodeURIComponent(window.location.hash.slice(1))); };
    go();
    window.addEventListener("hashchange", go);
    return () => window.removeEventListener("hashchange", go);
  }, []);

  if (!cols.length || !model.rowCount) return null;
  const toggle = (id: number) => setClosed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const minWidth = `${12 + cols.length * 8}rem`;
  const gridCols = cols.length >= 4 ? "lg:grid-cols-4" : cols.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2";
  const colCell = (c: CmpCol) => cn("p-3 text-center align-middle", c.highlighted && "bg-primary/10");

  return (
    <div className="mx-auto max-w-5xl space-y-6" data-testid="comparador">
      <ul className={cn("grid gap-4 sm:grid-cols-2", gridCols)} aria-label={w.region}>
        {cols.map((c, i) => (
          <li key={i} data-testid="comparador-resumen" className={cn("relative flex min-w-0 flex-col gap-2 rounded-2xl border bg-card p-5 text-center text-card-foreground", c.highlighted ? "border-primary ring-1 ring-primary" : "border-border")}>
            {c.highlighted && <span className="mx-auto rounded-full bg-primary px-3 py-0.5 text-xs font-semibold text-primary-foreground">{w.recommended}</span>}
            <p className="font-heading text-lg font-semibold [overflow-wrap:anywhere]">{c.name}</p>
            {c.summary && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{c.summary}</p>}
            <ColPrice col={c} lang={lang} follow={follow} />
          </li>
        ))}
      </ul>

      {model.keyDiffs.length > 0 && (
        <section aria-labelledby={`${uid}-kd`} className="rounded-2xl border border-border bg-muted/40 p-5">
          <h3 id={`${uid}-kd`} className="mb-3 font-heading text-base font-semibold">{w.keyDiffs}</h3>
          <ol className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2" data-testid="comparador-clave">
            {model.keyDiffs.map((r) => {
              const a = rowAnchor(blockId || uid, r);
              return (
                <li key={r.index} className="min-w-0">
                  <a href={`#${a}`} className="underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [overflow-wrap:anywhere]" onClick={(e) => { if (reveal(a)) { e.preventDefault(); window.history.replaceState(null, "", `#${a}`); } }}>
                    {r.feature || w.feature}
                  </a>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" role="group" aria-label={w.region}>
        {foldable.length > 0 && (
          <>
            <button type="button" className="rounded-md border border-border px-3 py-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setClosed(new Set())} data-testid="comparador-abrir">{w.openAll}</button>
            <button type="button" className="rounded-md border border-border px-3 py-1.5 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setClosed(new Set(foldable.map((s) => s.id)))} data-testid="comparador-cerrar">{w.closeAll}</button>
          </>
        )}
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={onlyDiffs} onChange={(e) => setOnlyDiffs(e.target.checked)} data-testid="comparador-solo-diferencias" />
          {w.onlyDiffs}
        </label>
        <span role="status" aria-live="polite" className="text-muted-foreground" data-testid="comparador-contador">{status}</span>
      </div>

      {/* Desplazamiento horizontal dentro de su caja (nunca de la página); enfocable para usarlo con teclado */}
      <div className={cn("max-w-full overflow-x-auto rounded-xl border border-border", stickyHead && "max-[900px]:overflow-visible")} tabIndex={0} role="region" aria-label={d.title ? `${w.region}: ${d.title}` : w.region} data-testid="comparador-tabla">
        <table role={role("table")} className={cn("w-full border-collapse text-sm", st(STACK.table))} style={(stack ? { "--cmp-min": minWidth, "--cmp-n": cols.length } : { minWidth }) as CSSProperties}>
          <thead role={role("rowgroup")} className={cn(st(STACK.group), stickyHead && STACK.sticky) || undefined}>
            <tr role={role("row")} className={cn(header.row, st(STACK.row))}>
              <th role={role("columnheader")} scope="col" className={cn("sticky left-0 z-10 w-48 p-3 text-left", header.corner, st(STACK.corner))}><span className="sr-only">{w.feature}</span></th>
              {cols.map((c, i) => (
                <th key={i} role={role("columnheader")} scope="col" className={cn("p-3 text-center font-semibold [overflow-wrap:anywhere]", c.highlighted && header.hl, st(STACK.cell))}>{c.name}</th>
              ))}
            </tr>
          </thead>
          {sections.map((s) => {
            const rows = s.rows.filter(visible);
            const isClosed = s.name !== null && closed.has(s.id);
            if (s.name !== null && onlyDiffs && !rows.length) return null;
            return (
              <tbody key={s.id} role={role("rowgroup")} className={st(STACK.group)}>
                {s.name !== null && (
                  <tr role={role("row")} className={cn(groupLook.row, st(STACK.group))}>
                    <th role={role("rowheader")} scope="rowgroup" colSpan={cols.length + 1} className={cn("p-0 text-left", st(STACK.group))}>
                      {s.fold ? (
                        <button type="button" aria-expanded={!isClosed} aria-label={s.note ? `${fill(w.group, { name: s.name })}. ${s.note}` : fill(w.group, { name: s.name })} onClick={() => toggle(s.id)} data-testid="comparador-grupo" className="flex w-full items-center gap-2 p-3 text-left font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                          <ChevronDown className={cn("h-4 w-4 shrink-0 transition-transform", isClosed && "-rotate-90")} aria-hidden="true" />
                          <span className={cn("min-w-0 [overflow-wrap:anywhere]", groupLook.name)}>{s.name}</span>
                          {s.note && <span className="min-w-0 text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{s.note}</span>}
                        </button>
                      ) : (
                        <div data-testid="comparador-grupo-fijo" className="flex w-full items-center gap-2 p-3 font-semibold">
                          <span className={cn("min-w-0 [overflow-wrap:anywhere]", groupLook.name)}>{s.name}</span>
                          {s.note && <span className="min-w-0 text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{s.note}</span>}
                        </div>
                      )}
                    </th>
                  </tr>
                )}
                {rows.map((r) => {
                  const anchor = rowAnchor(blockId || uid, r);
                  const hidden = isClosed && !r.pin;
                  return (
                    <tr key={r.index} role={role("row")} id={anchor} hidden={hidden} className={cn("border-t border-border", !hidden && st(STACK.row))} data-testid="comparador-fila">
                      <th role={role("rowheader")} scope="row" tabIndex={-1} data-row-head className={cn("sticky left-0 z-10 bg-background p-3 text-left font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", st(STACK.head))}>
                        <span className="flex items-start gap-1.5">
                          <span className="min-w-0 [overflow-wrap:anywhere]">{r.kind === "price" ? (r.feature || w.price) : r.feature}</span>
                          <a href={`#${anchor}`} aria-label={fill(w.link, { name: r.feature || w.price })} className="shrink-0 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={(e) => { e.preventDefault(); window.history.replaceState(null, "", `#${anchor}`); }}>
                            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        </span>
                      </th>
                      {cols.map((c, i) => (
                        <td key={i} role={role("cell")} className={cn(colCell(c), st(STACK.cell))}>
                          {r.kind === "price" ? <ColPrice col={c} lang={lang} compact follow={follow} /> : <CellValue value={r.cells[i] ?? ""} w={w} />}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
          {hasFooter && (
            <tfoot role={role("rowgroup")} className={st(STACK.group)}>
              <tr role={role("row")} className={cn("border-t-2 border-border", st(STACK.row))} data-testid="comparador-pie">
                <td role={role("cell")} className={cn("sticky left-0 z-10 bg-background p-3", st(STACK.empty))} />
                {cols.map((c, i) => (
                  <td key={i} role={role("cell")} className={cn(colCell(c), st(STACK.cell))}>
                    {c.cta && (
                      <SmartLink href={c.cta.url} preview={preview} className={cn(buttonVariants({ variant: c.cta.style === "primary" ? "default" : c.cta.style }), "h-auto min-h-11 w-full whitespace-normal text-center")}>
                        {c.cta.label}
                      </SmartLink>
                    )}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {onlyDiffs && differing === 0 && <p className="text-center text-sm text-muted-foreground">{w.noRows}</p>}
    </div>
  );
}

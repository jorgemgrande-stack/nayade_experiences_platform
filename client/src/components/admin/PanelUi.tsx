/**
 * Patrones visuales comunes del panel (línea visual de Essential): cabecera de página, insignia de estado y listado
 * que es tabla en pantallas anchas y tarjetas en móvil. Colores siempre por significado (`@/lib/panelTones`) o de la
 * marca (`primary`), nunca tonos fijos. El estado vacío común es `PanelEmpty` (PanelStates.tsx).
 * Basados en shadcn/ui; sin bibliotecas nuevas.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { MoreHorizontal } from "lucide-react";
import { TONE_BADGE, type Tone } from "@/lib/panelTones";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

export type { Tone } from "@/lib/panelTones";

/** Cabecera de página: icono, título, descripción y acciones (la principal, la última). */
export function PanelPageHeader({
  icon,
  title,
  description,
  actions,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-5", className)}>
      <div className="flex min-w-0 items-center gap-3">
        {icon && (
          <div className="shrink-0 rounded-xl bg-primary/10 p-2.5 text-primary [&_svg]:h-5 [&_svg]:w-5" aria-hidden="true">
            {icon}
          </div>
        )}
        <div className="min-w-0">
          <h1 className="break-words text-xl font-bold leading-tight text-foreground">{title}</h1>
          {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/** Insignia de estado con color semántico (éxito, aviso, error, información, neutro o marca). */
export function StatusBadge({ tone, icon, children, className }: { tone: Tone; icon?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium [&_svg]:h-3 [&_svg]:w-3", TONE_BADGE[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export interface PanelColumn<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  align?: "left" | "right";
  /** Solo en la tabla: en la tarjeta de móvil no se repite (p. ej. porque ya va en el título). */
  hideOnMobile?: boolean;
  /**
   * Tarjeta compacta de móvil (la misma gramática que `CrmTable`): con al menos una columna que lo indique, la primera
   * columna es el título, «amount» va a su derecha, «body» se encadena en una línea y «footer» cierra la tarjeta.
   */
  mobile?: "amount" | "body" | "footer";
  className?: string;
  /** Clases solo de la cabecera (p. ej. «w-px whitespace-nowrap» en la columna de acciones). */
  headerClassName?: string;
}

/**
 * Listado del panel con la misma densidad en todas las pantallas: tabla desde 768 px y tarjetas por debajo. La
 * primera columna es el título de la tarjeta; las demás, filas «etiqueta: valor».
 */
export function PanelDataList<T>({
  rows,
  columns,
  rowKey,
  caption,
  className,
  tableFrom = "md",
}: {
  rows: T[];
  columns: PanelColumn<T>[];
  rowKey: (row: T) => string | number;
  /** Nombre del listado para lectores de pantalla. */
  caption: string;
  className?: string;
  /** Ancho desde el que es tabla (768 px por defecto; `lg` = 1024 px, para tablas con muchas columnas). */
  tableFrom?: "md" | "lg";
}) {
  const [first, ...rest] = columns;
  const compact = rest.some((c) => c.mobile);
  const amountCol = rest.find((c) => c.mobile === "amount");
  const bodyCols = rest.filter((c) => !c.hideOnMobile && c !== amountCol && c.mobile !== "footer");
  const footerCols = rest.filter((c) => !c.hideOnMobile && c.mobile === "footer");
  return (
    <div className={cn("overflow-x-auto rounded-xl border border-border bg-card", className)}>
      <table className={cn("hidden w-full text-sm", tableFrom === "lg" ? "lg:table" : "md:table")}>
        <caption className="sr-only">{caption}</caption>
        <thead className="text-left text-xs">
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cn("px-4 py-2.5 font-medium", c.align === "right" && "text-right", c.headerClassName)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={rowKey(r)} className="hover:bg-muted/30">
              {columns.map((c) => (
                <td key={c.key} className={cn("px-4 py-2.5 align-top", c.align === "right" && "text-right", c.className)}>
                  {c.cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className={cn("divide-y divide-border", tableFrom === "lg" ? "lg:hidden" : "md:hidden")} aria-label={caption}>
        {rows.map((r) => (
          compact ? (
            <li key={rowKey(r)} className="px-3 py-2.5 text-sm">
              <div className="flex items-start gap-2.5">
                <div className="min-w-0 flex-1 font-medium text-foreground">{first.cell(r)}</div>
                {amountCol && <div className="shrink-0 text-right font-semibold tabular-nums">{amountCol.cell(r)}</div>}
              </div>
              <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground [&>div]:min-w-0 [&>div]:max-w-full">
                {bodyCols.map((c) => (
                  <div key={c.key} className="w-full">
                    <span className="sr-only">{c.header}: </span>
                    {c.cell(r)}
                  </div>
                ))}
              </div>
              {footerCols.length > 0 && (
                <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  {footerCols.map((c) => (
                    <div key={c.key} className="min-w-0">
                      <span className="sr-only">{c.header}: </span>
                      {c.cell(r)}
                    </div>
                  ))}
                </div>
              )}
            </li>
          ) : (
            <li key={rowKey(r)} className="space-y-1.5 p-4 text-sm">
              <div className="min-w-0 break-words font-medium text-foreground">{first.cell(r)}</div>
              {rest
                .filter((c) => !c.hideOnMobile)
                .map((c) => (
                  <div key={c.key} className="flex items-start justify-between gap-3">
                    <span className="shrink-0 text-xs text-muted-foreground">{c.header}</span>
                    <span className="min-w-0 break-words text-right">{c.cell(r)}</span>
                  </div>
                ))}
            </li>
          )
        ))}
      </ul>
    </div>
  );
}

/**
 * Celda principal de una fila: el dato que identifica la fila (más destacado) y, debajo, el secundario en un tono más
 * suave. Los textos largos se cortan con puntos suspensivos y llevan el texto completo en `title`.
 */
export function PanelCellMain({ icon, title, subtitle, lang, onOpen, muted, mono }: { icon?: ReactNode; title: string; subtitle?: ReactNode; lang?: string; onOpen?: () => void; muted?: boolean; /** Direcciones y códigos en tipografía de ancho fijo. */ mono?: boolean }) {
  const label = cn("block min-w-0 max-w-full overflow-hidden text-ellipsis whitespace-nowrap font-semibold", mono && "font-mono text-xs");
  return (
    <div className="flex min-w-0 items-start gap-2">
      {icon && <span className="mt-0.5 shrink-0 text-muted-foreground [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">{icon}</span>}
      <div className="min-w-0">
        {onOpen && !muted ? (
          <button type="button" lang={lang} title={title} onClick={onOpen} className={cn(label, "-my-0.5 max-sm:-my-1.5 max-sm:py-1.5 rounded-sm py-0.5 text-left text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring")}>{title}</button>
        ) : (
          <span lang={lang} title={title} className={cn(label, muted ? "text-muted-foreground" : "text-foreground")}>{title}</span>
        )}
        {subtitle && <div className="mt-0.5 break-all text-xs text-muted-foreground">{subtitle}</div>}
      </div>
    </div>
  );
}

export interface PanelRowAction {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  disabled?: boolean;
  /** Línea separadora encima (para agrupar las acciones destructivas). */
  separated?: boolean;
}

/**
 * Acciones de una fila, alineadas a la derecha en la última columna: la más habitual visible con su texto, las sueltas
 * (`quick`, solo icono con nombre accesible) y las de uso ocasional agrupadas en «⋯». `name` identifica la fila para
 * lectores de pantalla («Más opciones de …»).
 */
export function PanelRowActions({ primary, quick = [], menu = [], name, moreLabel }: { primary?: PanelRowAction; quick?: PanelRowAction[]; menu?: PanelRowAction[]; name: string; moreLabel: string }) {
  return (
    <div className="flex items-center justify-end gap-1">
      {primary && (
        <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5" aria-label={`${primary.label}: ${name}`} onClick={primary.onSelect} disabled={primary.disabled}>
          {primary.icon}
          {primary.label}
        </Button>
      )}
      {quick.map((a) => (
        <Button key={a.label} type="button" size="icon" variant="ghost" className="h-8 w-8" title={a.label} aria-label={`${a.label}: ${name}`} onClick={a.onSelect} disabled={a.disabled}>
          {a.icon}
        </Button>
      ))}
      {menu.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" aria-label={`${moreLabel}: ${name}`}>
              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {menu.map((a) => (
              <div key={a.label}>
                {a.separated && <DropdownMenuSeparator />}
                <DropdownMenuItem className={a.destructive ? "text-destructive focus:text-destructive" : undefined} disabled={a.disabled} onSelect={a.onSelect}>
                  {a.icon && <span className="mr-2 [&_svg]:h-4 [&_svg]:w-4" aria-hidden="true">{a.icon}</span>}
                  {a.label}
                </DropdownMenuItem>
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

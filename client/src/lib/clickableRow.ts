/**
 * Filas de tabla clicables operables con teclado (WCAG 2.1.1 / 2.4.7).
 *
 * `clickableRow(fn)` devuelve las props que hay que esparcir sobre un `<tr>`/`<TableRow>`: `tabIndex=0`, clic de ratón y
 * activación con Enter o Espacio. Mantiene el rol implícito `row` (un `role="button"` rompería la semántica de tabla).
 *
 * Reglas:
 *  - Ni el clic ni la tecla activan la fila si el evento viene de un control interior (botón, enlace, campo, select,
 *    textarea, contenteditable, menú, role=menuitem/checkbox/combobox/…): ese control gestiona lo suyo y no hay doble acción.
 *  - La tecla solo cuenta con el foco en la propia fila; Espacio no desplaza la página.
 *  - Un clic que termina una selección de texto (selección no colapsada) no abre la fila.
 *  - Para filas SIN acción no se llama a `clickableRow`: así no son enfocables (`onRowClick ? clickableRow(..) : {}`).
 *  - Si la fila ya contiene un enlace al mismo destino, no la hagas focusable: el enlace es la vía de teclado.
 */
import type { KeyboardEvent, MouseEvent } from "react";

/** Anillo de foco visible para la fila (se concatena a su className). */
export const ROW_FOCUS_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

/** Controles interiores que gestionan su propio clic/teclado. */
export const INTERACTIVE_SELECTOR = [
  "a[href]",
  "button",
  "input",
  "select",
  "textarea",
  "summary",
  "label",
  "[contenteditable]:not([contenteditable=false])",
  "[role=button]",
  "[role=link]",
  "[role=menu]",
  "[role=menuitem]",
  "[role=menuitemcheckbox]",
  "[role=menuitemradio]",
  "[role=checkbox]",
  "[role=radio]",
  "[role=switch]",
  "[role=combobox]",
  "[role=listbox]",
  "[role=option]",
  "[role=tab]",
  "[role=textbox]",
  "[data-row-ignore]",
].join(",");

type Node_ = { closest?: (sel: string) => Node_ | null; contains?: (n: unknown) => boolean };

/** ¿El evento nace en un control interior de la fila (no en la fila misma ni en texto/celdas inertes)? */
export function isFromInteractiveChild(target: unknown, row: unknown): boolean {
  const t = target as Node_ | null;
  const r = row as Node_ | null;
  if (!t || !r || t === r || typeof t.closest !== "function") return false;
  const hit = t.closest(INTERACTIVE_SELECTOR);
  if (!hit || hit === r) return false;
  return typeof r.contains === "function" ? r.contains(hit) : true;
}

/** ¿Hay texto seleccionado (arrastre previo al clic)? */
export function hasTextSelection(): boolean {
  if (typeof window === "undefined" || typeof window.getSelection !== "function") return false;
  const sel = window.getSelection();
  return !!sel && !sel.isCollapsed && sel.toString().length > 0;
}

type KeyLike = Pick<KeyboardEvent<HTMLElement>, "key" | "target" | "currentTarget" | "defaultPrevented" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;
type ClickLike = Pick<MouseEvent<HTMLElement>, "target" | "currentTarget" | "defaultPrevented">;

/** ¿Debe esta pulsación activar la fila? */
export function isRowActivation(e: KeyLike): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false;
  if (e.target !== e.currentTarget) return false; // el foco está en un control interior
  return e.key === "Enter" || e.key === " " || e.key === "Spacebar";
}

/** ¿Debe este clic activar la fila? */
export function isRowClick(e: ClickLike): boolean {
  if (e.defaultPrevented) return false;
  if (isFromInteractiveChild(e.target, e.currentTarget)) return false;
  return !hasTextSelection();
}

export function clickableRow<E extends HTMLElement = HTMLTableRowElement>(onActivate: () => void) {
  return {
    tabIndex: 0,
    onClick: (e: MouseEvent<E>) => {
      if (isRowClick(e)) onActivate();
    },
    onKeyDown: (e: KeyboardEvent<E>) => {
      if (!isRowActivation(e)) return;
      e.preventDefault(); // Espacio no desplaza la página
      onActivate();
    },
  };
}

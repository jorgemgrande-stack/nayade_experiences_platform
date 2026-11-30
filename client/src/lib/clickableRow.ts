/**
 * Filas de tabla clicables operables con teclado (WCAG 2.1.1 / 2.4.7).
 *
 * `clickableRow(fn)` devuelve las props que hay que esparcir sobre un `<tr>`/`<TableRow>`: conserva el clic de ratón tal
 * cual, añade `tabIndex=0` y activa la fila con Enter o Espacio. El rol implícito `row` se mantiene a propósito (un
 * `role="button"` rompería la semántica de tabla). La tecla solo cuenta cuando el foco está en la propia fila: Enter o
 * Espacio sobre un botón, enlace o campo de dentro siguen siendo de ese control, así que nunca se activa dos veces.
 * Si la fila ya trae un enlace al mismo destino, no la hagas focusable: el enlace ya es la vía de teclado.
 */
import type { KeyboardEvent } from "react";

/** Anillo de foco visible para la fila (se concatena a su className). */
export const ROW_FOCUS_CLASS =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

type RowKeyEvent = Pick<KeyboardEvent<HTMLElement>, "key" | "target" | "currentTarget" | "defaultPrevented" | "altKey" | "ctrlKey" | "metaKey" | "preventDefault">;

/** ¿Debe esta pulsación activar la fila? (separado para poder probarlo sin DOM). */
export function isRowActivation(e: Pick<RowKeyEvent, "key" | "target" | "currentTarget" | "defaultPrevented" | "altKey" | "ctrlKey" | "metaKey">): boolean {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (e.target !== e.currentTarget) return false;
  return e.key === "Enter" || e.key === " " || e.key === "Spacebar";
}

export function clickableRow<E extends HTMLElement = HTMLTableRowElement>(onActivate: () => void) {
  return {
    tabIndex: 0,
    onClick: () => onActivate(),
    onKeyDown: (e: KeyboardEvent<E>) => {
      if (!isRowActivation(e)) return;
      e.preventDefault(); // evita que Espacio desplace la página
      onActivate();
    },
  };
}

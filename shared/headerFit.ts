/**
 * ¿Cabe la cabecera de escritorio? Se recuerda el ancho que pidió la última vez que no cupo: mientras la fila sea más
 * estrecha se usa el menú desplegable, sin volver a probar (oculta no se puede medir) y sin parpadeos.
 */
export function neededHeaderWidth(needed: number, row: { left: number; right: number }, endRight: number): number {
  return endRight > row.right + 0.5 ? Math.max(needed, Math.ceil(endRight - row.left)) : needed;
}

export function headerCollapsed(needed: number, available: number): boolean {
  return needed > 0 && available + 0.5 < needed;
}

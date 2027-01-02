/**
 * Migas de pan dentro de los bloques: el bloque «Migas de pan» y el campo «Migas de pan» de «Cabecera con imagen». Si la
 * página las lleva así, la franja superior de la web no se pinta; con varias, solo se pinta la primera. Lógica pura.
 */
type Node = { id?: string; type?: string; data?: unknown };

const wantsCrumbs = (b: Node): boolean => b.type === "breadcrumbs" || (b.type === "hero" && (b.data as { crumbs?: string } | undefined)?.crumbs === "on");

/** Identificador del primer bloque que pinta las migas (en orden de lectura, también dentro de secciones y bloques globales) o `null`. Las ventanas emergentes no cuentan. */
export function crumbsOwnerId(blocks: ReadonlyArray<Node>): string | null {
  for (const b of blocks) {
    if (wantsCrumbs(b)) return b.id ?? "";
    if (b.type === "modal") continue;
    const d = b.data as { columns?: unknown; resolved?: unknown } | undefined;
    if (Array.isArray(d?.resolved)) {
      const found = crumbsOwnerId(d.resolved as Node[]);
      if (found !== null) return found;
    }
    if (Array.isArray(d?.columns)) {
      for (const c of d.columns as Array<{ blocks?: unknown } | null>) {
        const found = Array.isArray(c?.blocks) ? crumbsOwnerId(c.blocks as Node[]) : null;
        if (found !== null) return found;
      }
    }
  }
  return null;
}

export const hasOwnCrumbs = (blocks: ReadonlyArray<Node>): boolean => crumbsOwnerId(blocks) !== null;

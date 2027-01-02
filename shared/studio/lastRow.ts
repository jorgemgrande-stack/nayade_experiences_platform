/**
 * Elephant Studio: colocación de la última fila incompleta de una rejilla de tarjetas o ventajas. Sin elegirla no se emite nada (queda
 * a la izquierda, como siempre). Sigue siendo una rejilla (respeta la separación elegida): al centrar, cada elemento ocupa dos medias
 * columnas y el primero de la última fila se desplaza; al estirar, las columnas son n×r y los r últimos se reparten la fila.
 */
export const LAST_ROW_MODES = ["center", "stretch"] as const;

/** Cortes de las rejillas de tarjetas y ventajas (`sm`, `md` y `lg`). */
const STEPS = ["(max-width:639px)", "(min-width:640px) and (max-width:767px)", "(min-width:768px) and (max-width:1023px)", "(min-width:1024px)"] as const;

/** Columnas en cada tramo: las propias de móvil y tableta, o las de serie (1 en móvil, hasta 2 en medio, las elegidas en ordenador). */
export function gridColumnSteps(columns: string, tablet?: string, mobile?: string): [number, number, number, number] {
  const n = (v: string | undefined) => (v && /^[1-6]$/.test(v) ? Number(v) : 0);
  const desktop = n(columns) || 3;
  const mid = Math.min(2, desktop);
  return [n(mobile) || 1, n(mobile) || mid, n(tablet) || mid, desktop];
}

const SAFE_ID = /^[a-z0-9_-]{1,64}$/i;

export function lastRowCss(id: string, total: number, steps: readonly number[], mode: string | undefined): string {
  if (!(LAST_ROW_MODES as readonly string[]).includes(mode ?? "") || !SAFE_ID.test(id) || total < 1) return "";
  const sel = `[data-last-row="${id}"][data-last-row="${id}"]`;
  return STEPS.map((media, k) => {
    const n = steps[k];
    const r = n ? total % n : 0;
    if (!r) return "";
    const last = `${sel}>:nth-child(n+${total - r + 1})`;
    const css = mode === "center"
      ? `${sel}{grid-template-columns:repeat(${n * 2},minmax(0,1fr))!important}${sel}>*{grid-column:span 2}${sel}>:nth-child(${total - r + 1}){grid-column:${n - r + 1}/span 2}`
      : `${sel}{grid-template-columns:repeat(${n * r},minmax(0,1fr))!important}${sel}>*{grid-column:span ${r}}${last}{grid-column:span ${n}}`;
    return `@media ${media}{${css}}`;
  }).join("");
}

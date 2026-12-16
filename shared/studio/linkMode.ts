/**
 * Selector «A dónde lleva»: decide si el destino se muestra como una página de la web o como una dirección escrita.
 *
 * Regresión que evita: al escribir a mano una ruta interna (`/prueba-gratuita`), el primer carácter `/` coincide con
 * la portada y el selector saltaba a «Inicio», descartando el resto de la escritura. Mientras la persona está
 * escribiendo una dirección (`custom`), el modo no cambia por coincidir con una página; solo cambia al elegir una
 * página en la lista.
 */

export const LINK_OTHER = "__otra__";

export interface LinkTargetLite { url: string; section?: boolean }

export interface LinkModeInput {
  value: string;
  targets: readonly LinkTargetLite[];
  /** La persona eligió «Otra dirección» o está escribiendo una: no se reinterpreta por coincidencia */
  custom: boolean;
  /** Prefijo de los enlaces a secciones de la propia página (`#modulo-…`) */
  blockHash: string;
}

/** Valor del selector: `""` (sin elegir), la dirección de una página conocida o `LINK_OTHER`. */
export function linkMode({ value, targets, custom, blockHash }: LinkModeInput): string {
  const known = targets.some((t) => t.url === value);
  // Apuntaba a una sección que ya no está
  const missing = !known && value.startsWith(blockHash) && targets.some((t) => t.section);
  if (custom) return LINK_OTHER;
  if (!value || missing) return "";
  return known ? value : LINK_OTHER;
}

/** Valor inicial del campo «Otra dirección» al elegir esa opción en el selector. */
export function otherStartValue(value: string, targets: readonly LinkTargetLite[]): string {
  const known = targets.some((t) => t.url === value);
  return (known ? "" : value) || "https://";
}

/** ¿El texto escrito es una ruta interna del sitio (empieza por una sola «/»)? */
export const isInternalPath = (v: string): boolean => /^\/(?!\/)/.test(v);

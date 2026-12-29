/**
 * Elephant Studio: propiedad opcional de bloque `typo` (orden ES-035..049). Reservada en el registro `blockExt`; la implementa la entrega
 * que corresponda. Mientras no exista, no guarda nada y las páginas se ven como siempre.
 */
export interface BlockTypo {}

export function normalizeTypo(_raw: unknown, _h: { isColor: (v: unknown) => boolean; safeUrl: (v: unknown) => string }): BlockTypo | undefined {
  return undefined;
}

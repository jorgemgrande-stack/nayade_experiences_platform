/**
 * Productos que se contratan por TRAMO (Academy por alumnos, Elephant IA por créditos): una ficha madre y varios
 * tramos; la empresa tiene como mucho uno de cada familia, se amplía pagando la diferencia y nunca se baja por esa vía.
 */
import { ACADEMY_PRODUCT_KEY, ACADEMY_TIERS } from "./academyTiers";
import { AI_PRODUCT_KEY, AI_TIERS } from "./aiCredits";

export interface ProductTier {
  key: string;
  name: string;
  parent: string;
  /** Tamaño del cupo dentro de su familia (alumnos o créditos). */
  size: number;
}

export const PRODUCT_TIERS: readonly ProductTier[] = [
  ...ACADEMY_TIERS.map((t) => ({ key: t.key, name: t.name, parent: ACADEMY_PRODUCT_KEY, size: t.students })),
  ...AI_TIERS.map((t) => ({ key: t.key, name: t.name, parent: AI_PRODUCT_KEY, size: t.credits })),
];

export const productTier = (key: string): ProductTier | undefined => PRODUCT_TIERS.find((t) => t.key === key);
export const isTierKey = (key: string) => !!productTier(key);
/** ¿Se han pedido dos tramos de la misma familia? */
export const twoOfOneFamily = (keys: readonly string[]) => {
  const parents = keys.map((k) => productTier(k)?.parent).filter(Boolean);
  return new Set(parents).size < parents.length;
};
/** Ficha madre y tramos inferiores: lo que un tramo sustituye al ampliar (`catalog.bundleOf`). */
export function tierReplacesOf(key: string): string[] {
  const t = productTier(key);
  const lower = t ? PRODUCT_TIERS.filter((x) => x.parent === t.parent && x.size < t.size).map((x) => x.key) : [];
  return lower.length ? [t!.parent, ...lower] : [];
}

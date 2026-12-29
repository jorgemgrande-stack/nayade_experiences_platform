/**
 * Favoritos del menú del administrador (Admin 3.x). Lógica pura, sin React ni servidor.
 *
 * Un favorito es solo un acceso directo a una pantalla que la persona YA tiene en su menú: se guarda la ruta y se muestra
 * únicamente si está en el menú resuelto (licencia, rol, módulo, interruptor). Nunca concede acceso. Lo que deja de estar
 * autorizado se oculta sin borrarse, para que reaparezca si el derecho vuelve.
 */
import type { ResolvedSection } from "./adminNav";
import { flattenNav } from "./adminNavSearch";

/** Favoritos visibles a la vez. */
export const MAX_VISIBLE_FAVORITES = 12;
/** Rutas guardadas, contando las que hoy no se ven. */
export const MAX_STORED_FAVORITES = 40;

export const isFavoriteHref = (v: unknown): v is string => typeof v === "string" && v.length <= 200 && /^\/admin(?:[/?][^\s]*)?$/.test(v);

export function normalizeFavorites(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(value.filter(isFavoriteHref))).slice(0, MAX_STORED_FAVORITES);
}

export interface FavoriteEntry {
  href: string;
  label: string;
  /** Producto, carpeta o entrada padre, para distinguir rótulos iguales. */
  context: string | null;
  pendingSetup: boolean;
}

/** Favoritos que se pueden mostrar, en el orden elegido. */
export function visibleFavorites(stored: readonly string[], sections: readonly ResolvedSection[]): FavoriteEntry[] {
  const screens = new Map(flattenNav(sections).map((e) => [e.href, e]));
  const pending = new Set(sections.flatMap((s) => s.items.filter((i) => i.pendingSetup).map((i) => i.href)));
  return stored.flatMap((href) => {
    const e = screens.get(href);
    return e ? [{ href, label: e.label, context: e.parent ?? e.section, pendingSetup: pending.has(href) }] : [];
  });
}

/** Añade al final o quita. Devuelve null si ya no caben más. */
export function toggleFavorite(stored: readonly string[], href: string, visibleCount: number): string[] | null {
  if (stored.includes(href)) return stored.filter((h) => h !== href);
  if (visibleCount >= MAX_VISIBLE_FAVORITES || stored.length >= MAX_STORED_FAVORITES) return null;
  return [...stored, href];
}

/** Sube (-1) o baja (1) un favorito entre los visibles; los ocultos conservan su sitio. */
export function moveFavorite(stored: readonly string[], href: string, delta: -1 | 1, visible: readonly string[]): string[] {
  const other = visible[visible.indexOf(href) + delta];
  const a = stored.indexOf(href);
  const b = other ? stored.indexOf(other) : -1;
  const out = [...stored];
  if (visible.includes(href) && a >= 0 && b >= 0) [out[a], out[b]] = [out[b], out[a]];
  return out;
}

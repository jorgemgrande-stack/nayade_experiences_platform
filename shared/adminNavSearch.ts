/**
 * Búsqueda y migas de pan sobre el menú del administrador (lógica pura, sin React).
 *
 * Parte siempre del menú YA resuelto (shared/adminNav.ts → resolveNav): lo que no se ve en el menú por licencia, rol,
 * módulo o interruptor no existe aquí. Es la garantía de que la paleta de comandos (Admin 2.0) no concede ningún acceso
 * nuevo: solo acorta el camino a pantallas que la persona ya tiene.
 */
import type { ResolvedSection } from "./adminNav";

export interface NavSearchEntry {
  /** Destino exacto del menú (puede llevar ?tab=…). */
  href: string;
  label: string;
  /** Rótulo de la sección del menú (puede ser null en menús sin rótulos). */
  section: string | null;
  /** Entrada padre cuando es una subentrada. */
  parent: string | null;
}

/** Todas las pantallas del menú resuelto, sin duplicados por destino y en el orden del menú. */
export function flattenNav(sections: readonly ResolvedSection[]): NavSearchEntry[] {
  const seen = new Set<string>();
  const out: NavSearchEntry[] = [];
  const add = (e: NavSearchEntry) => {
    if (!e.href || seen.has(e.href)) return;
    seen.add(e.href);
    out.push(e);
  };
  for (const s of sections) {
    for (const item of s.items) {
      add({ href: item.href, label: item.label, section: s.label, parent: null });
      for (const child of item.children ?? []) add({ href: child.href, label: child.label, section: s.label, parent: item.label });
    }
  }
  return out;
}

export interface Crumb {
  label: string;
  href: string | null;
}

const path = (href: string) => href.split("?")[0];

/**
 * Migas de la ubicación actual: sección › entrada [› subentrada]. Elige la coincidencia más específica (la subentrada
 * cuyo destino es exactamente la ruta; si no, la entrada cuya ruta es la más larga que la contiene). Sin coincidencia, [].
 */
export function breadcrumbFor(sections: readonly ResolvedSection[], location: string, search = ""): Crumb[] {
  const here = path(location);
  const current = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  let best: { len: number; crumbs: Crumb[] } | null = null;
  const consider = (len: number, crumbs: Crumb[]) => {
    if (!best || len > best.len) best = { len, crumbs };
  };
  const covers = (href: string) => {
    const p = path(href);
    const q = href.includes("?") ? new URLSearchParams(href.slice(href.indexOf("?") + 1)) : null;
    // Una subentrada con ?tab=… solo es la pantalla actual si la dirección lleva esos mismos parámetros
    if (q) return p === here && Array.from(q.entries()).every(([k, v]) => current.get(k) === v);
    return p === here || (p !== "/admin" && here.startsWith(p + "/"));
  };
  for (const s of sections) {
    const head: Crumb[] = s.label ? [{ label: s.label, href: null }] : [];
    for (const item of s.items) {
      if (covers(item.href)) consider(path(item.href).length, [...head, { label: item.label, href: item.href }]);
      for (const child of item.children ?? []) {
        if (covers(child.href)) consider(path(child.href).length + 1, [...head, { label: item.label, href: item.href }, { label: child.label, href: child.href }]);
      }
    }
  }
  return (best as { crumbs: Crumb[] } | null)?.crumbs ?? [];
}

/**
 * Familias comerciales del escaparate de Elephant Connect y orden de presentación (CATALOG-01B, 02/01/2027).
 *
 * Es una clasificación EDITORIAL: no cambia claves, familias técnicas, licencias ni precios. La fuente es el catálogo
 * publicado desde el CRM: cada producto puede declarar su familia (`presentation.shelf`) y los ajustes del marketplace,
 * el título y el orden de las familias (`settings.shelves`). Lo que el CRM no declara usa los valores de partida de aquí.
 * Dentro de cada familia manda el «Orden de presentación» publicado. Puro.
 */
export interface ConnectShelf {
  key: string;
  title: string;
}

/** Familias de partida, en su orden. */
export const DEFAULT_SHELVES: readonly ConnectShelf[] = [
  { key: "communications", title: "Comunicaciones y atención al cliente" },
  { key: "marketing", title: "Marketing y crecimiento" },
  { key: "ai", title: "Inteligencia artificial y automatización" },
  { key: "sales", title: "Ventas y operaciones" },
  { key: "finance", title: "Finanzas y administración" },
  { key: "team", title: "Equipo y formación" },
  { key: "web", title: "Web y comercio" },
  { key: "bundles", title: "Paquetes" },
  { key: "extras", title: "Extras" },
  { key: "capacity", title: "Ampliaciones de capacidad" },
];

/** Familia de partida de los productos que no la declaran en el catálogo. */
const DEFAULT_SHELF_OF: Readonly<Record<string, string>> = {
  "connect-whatsapp-ai": "communications",
  "connect-voice": "communications",
  "connect-reception-ai": "communications",
  "connect-ads-manager": "marketing",
  "connect-campaigns": "marketing",
  "connect-seo-control": "marketing",
  "connect-geo-control": "marketing",
  "connect-automations": "ai",
  "connect-ai": "ai",
  "connect-ai-own": "ai",
  "connect-copilot": "ai",
  "connect-deals": "sales",
  "connect-pos": "sales",
  "connect-finance-sync": "finance",
  "connect-partners": "finance",
  "connect-tax": "finance",
  "connect-people": "team",
  "connect-academy": "team",
  "internal-studio": "web",
  "internal-commerce": "web",
};

/** Paquetes, extras y ampliaciones se agrupan por lo que son cuando el catálogo no dice otra cosa. */
const SHELF_OF_CATEGORY: Readonly<Record<string, string>> = { bundles: "bundles", extras: "extras", capacity: "capacity" };

export const OTHER_SHELF = "other";

export function shelfOf(key: string, category: string, declared?: string | null): string {
  return declared?.trim() || DEFAULT_SHELF_OF[key] || SHELF_OF_CATEGORY[category] || OTHER_SHELF;
}

/** Familias vigentes: las publicadas en su orden y, detrás, las de partida que no se mencionen. */
export function resolveShelves(published?: ReadonlyArray<{ key: string; title: string }> | null): ConnectShelf[] {
  const out: ConnectShelf[] = [];
  const seen = new Set<string>();
  for (const s of [...(published ?? []), ...DEFAULT_SHELVES]) {
    if (!s.key || !s.title?.trim() || seen.has(s.key)) continue;
    seen.add(s.key);
    out.push({ key: s.key, title: s.title.trim() });
  }
  return out;
}

/** Orden estable: el publicado; sin orden, al final; a igualdad, por nombre y clave. */
export function compareShowcase(a: { sortOrder?: number | null; name: string; key: string }, b: { sortOrder?: number | null; name: string; key: string }): number {
  const oa = a.sortOrder ?? Number.MAX_SAFE_INTEGER;
  const ob = b.sortOrder ?? Number.MAX_SAFE_INTEGER;
  return oa - ob || a.name.localeCompare(b.name, "es") || a.key.localeCompare(b.key);
}

/**
 * Búsqueda y migas de pan sobre el menú del administrador (lógica pura, sin React).
 *
 * Parte siempre del menú YA resuelto (shared/adminNav.ts → resolveNav): lo que no se ve en el menú por licencia, rol,
 * módulo o interruptor no existe aquí. Es la garantía de que la paleta de comandos (Admin 2.0) no concede ningún acceso
 * nuevo: solo acorta el camino a pantallas que la persona ya tiene.
 */
import type { ResolvedItem, ResolvedSection } from "./adminNav";
import { PENDING_HREF, type RefEntry, type RefNav } from "./adminNavGroups";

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

/**
 * El menú agrupado de Admin 3.0 como secciones, para que el buscador y las migas digan exactamente lo mismo que el menú:
 * un producto es «Elephant Academy › Cursos», una carpeta de gestión «Facturación › Facturas». Mismas entradas, mismas rutas.
 */
export function refSections(nav: RefNav, text: (key: string) => string, pendingLabel: string): ResolvedSection[] {
  const nameOf = (e: RefEntry) => e.label ?? (e.labelKey ? text(e.labelKey) : e.item?.label ?? "");
  const out: ResolvedSection[] = [];
  const itemOf = (e: RefEntry): ResolvedItem | null => {
    if (e.item) return { ...e.item, label: nameOf(e) };
    if (e.href) return { label: pendingLabel, href: e.href, icon: "dashboard", roles: [], readOnly: false };
    return null;
  };
  const walk = (e: RefEntry, section: string | null, id: string) => {
    if (e.entries) {
      for (const c of e.entries) walk(c, nameOf(e), e.id);
      return;
    }
    const item = itemOf(e);
    if (!item) return;
    // Un producto de una sola entrada ya dice su nombre: sin rótulo de grupo delante
    const label = e.product ? null : section;
    const last = out[out.length - 1];
    if (last && last.id === id && last.label === label) last.items.push(item);
    else out.push({ id, label, items: [item] });
  };
  for (const g of nav.groups) for (const e of g.entries) walk(e, g.labelKey ? text(g.labelKey) : null, g.id);
  for (const e of nav.bottom) walk(e, null, "bottom");
  return out;
}

/**
 * Cómo se busca cada zona además de por su rótulo: nombre comercial, nombres anteriores, sinónimos y alemán. Solo añade
 * palabras a entradas que la persona ya tiene; nunca crea entradas.
 */
const KEYWORDS: ReadonlyArray<[RegExp, string]> = [
  [/^\/admin\/formacion/, "Elephant Academy Academia Akademie Formación Formación digital Weiterbildung Learning Aula Cursos Kurse Alumnos Teilnehmer Matrículas Einschreibungen Lecciones Materiales"],
  [/^\/admin\/(studio|cms|configuracion\/marca|configuracion\/dominios)/, "Elephant Studio Web Website Sitio Editor Páginas Seiten CMS Contenidos Inhalte Diseño"],
  [/^\/admin\/atencion-comercial\/(centralita|sms|telefonia|mis-numeros)/, "Elephant Voice Phone Centralita Telefonía Telefonanlage Llamadas Anrufe Números Nummern"],
  [/^\/admin\/atencion-comercial\/(recepcionista|agente-ia)/, "Elephant Reception AI Recepcionista IA Voice AI Vapi Empfang Llamadas IA Anrufe"],
  [/^\/admin\/atencion-comercial\/whatsapp/, "Elephant WhatsApp AI Mensajes Nachrichten Chat"],
  [/^\/admin\/conocimiento/, "Elephant Knowledge Conocimiento Wissen Base de conocimiento Documentos"],
  [/^\/admin\/copilot/, "Elephant Copilot Elephant IA Asistente Assistent"],
  [/^\/admin\/personal/, "Elephant People Personal Empleados Mitarbeiter RRHH Nóminas Fichajes"],
  [/^\/admin\/marketing\/(cupones|plataformas)/, "Elephant Deals Cupones Gutscheine"],
  [/^\/admin\/marketing\/(campanas|brevo)/, "Elephant Campaigns Campañas de correo Email marketing Newsletter Kampagnen"],
  [/^\/admin\/marketing\/ads/, "Elephant Ads Manager Publicidad Werbung Anuncios"],
  [/^\/admin\/marketing\/seo/, "Elephant SEO Control Reseñas Posicionamiento"],
  [/^\/admin\/marketing\/geo/, "Elephant GEO Control Visibilidad en IA"],
  [/^\/admin\/gestoria/, "Elephant Tax Impuestos Gestoría Steuern"],
  [/^\/admin\/(suppliers|settlements)/, "Elephant Partners Proveedores Liquidaciones Lieferanten"],
  [/^\/admin\/contabilidad\/(finance-sync|movimientos-bancarios|operaciones-tpv|remesas-tpv|conciliacion-tpv)/, "Elephant Finance Sync Bancos Conciliación Banken"],
  [/^\/admin\/ampliar/, "Elephant Connect Ampliar Marketplace Módulos Productos Erweitern"],
  [/^\/admin\/suscripcion/, "Mi Big Elephant Suscripción Plan Productos contratados Abonnement"],
];
export function searchKeywords(href: string): string {
  const p = href.split("?")[0];
  return KEYWORDS.filter(([re]) => re.test(p)).map(([, words]) => words).join(" ");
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
      // Una entrada con ?… (acceso de canal) es más específica que la general de la misma ruta
      if (covers(item.href)) consider(path(item.href).length + (item.href.includes("?") ? 1 : 0), [...head, { label: item.label, href: item.href }]);
      for (const child of item.children ?? []) {
        if (covers(child.href)) consider(path(child.href).length + 1, [...head, { label: item.label, href: item.href }, { label: child.label, href: child.href }]);
      }
    }
  }
  return (best as { crumbs: Crumb[] } | null)?.crumbs ?? [];
}

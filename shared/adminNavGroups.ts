/**
 * Agrupación SOLO DE PRESENTACIÓN del menú del administrador para la referencia visual definitiva (Admin 2.0).
 *
 * Parte del menú ya resuelto (`resolveNav`: roles, licencias, módulos, flags, pendientes de configurar) y lo reordena en los
 * grupos de la referencia: Inicio y Pendientes · Negocio · Comunicaciones · Inteligencia artificial · Módulos, más la zona
 * inferior (Elephant Connect, Ayuda y soporte, Configuración). No cambia rutas, permisos ni capacidades: cada entrada
 * resuelta aparece exactamente una vez (lo no reconocido cae en «Módulos»), y solo se crea una entrada nueva, «Pendientes»,
 * que apunta a la pantalla nueva `/admin/pendientes`.
 *
 * Lógica pura, sin React: la usan el cliente y las pruebas.
 */
import type { NavIcon, ResolvedItem, ResolvedLeaf, ResolvedSection } from "./adminNav";

/** Iconos propios de la referencia (lucide); el cliente los traduce a componentes. */
export type RefIcon =
  | "home" | "pending" | "clients" | "quotes" | "billing" | "voice" | "whatsapp" | "reception" | "web"
  | "knowledge" | "copilot" | "connect" | "settings" | "help" | "catalog" | "sales" | "marketing" | "management" | "module";

export type RefEntryIcon = RefIcon | NavIcon;

/** Claves de texto de la capa nueva (`be.nav.*`): el cliente las traduce. */
export type RefLabelKey =
  | "pending" | "billing" | "web" | "voice" | "whatsapp" | "reception" | "knowledge" | "copilot" | "connect" | "settings"
  | "helpSupport" | "salesOps" | "catalog" | "marketing" | "management";

export interface RefEntry {
  /** Identificador estable (clave de la entrada del menú o del grupo). */
  id: string;
  /** Texto propio de la capa nueva; sin él se usa `item.label` / `label`. */
  labelKey?: RefLabelKey;
  /** Texto literal (carpetas de extensiones: el rótulo de su sección, ya localizado). */
  label?: string;
  icon: RefEntryIcon;
  /** Entrada real del menú (con su ruta, insignias y subentradas propias). */
  item?: ResolvedItem;
  /** Carpeta plegable: sus entradas. Una carpeta no tiene ruta propia. */
  entries?: RefEntry[];
  /** Entrada nueva sin equivalente en el menú anterior (solo «Pendientes»). */
  href?: string;
}

export interface RefGroup {
  id: "inicio" | "negocio" | "comunicaciones" | "ia" | "modulos";
  /** Clave del rótulo (`be.nav.group*`); sin rótulo para «Inicio y Pendientes», como en la referencia. */
  labelKey: "groupBusiness" | "groupComms" | "groupAi" | "groupModules" | null;
  entries: RefEntry[];
}

export interface RefNav {
  groups: RefGroup[];
  /** Zona inferior (`.asidebottom`). */
  bottom: RefEntry[];
}

export const PENDING_HREF = "/admin/pendientes";

const leaf = (item: ResolvedItem, icon?: RefEntryIcon, labelKey?: RefLabelKey): RefEntry => ({ id: item.key ?? item.href, item, icon: icon ?? item.icon, labelKey });
const folder = (id: string, labelKey: RefLabelKey, icon: RefEntryIcon, entries: RefEntry[]): RefEntry | null =>
  entries.length ? { id, labelKey, icon, entries } : null;

/** Pasa a la carpeta las entradas con estas claves, en este orden, y las retira del conjunto pendiente. */
function take(pool: Map<string, ResolvedItem>, keys: string[]): ResolvedItem[] {
  const out: ResolvedItem[] = [];
  for (const k of keys) {
    const it = pool.get(k);
    if (it) {
      out.push(it);
      pool.delete(k);
    }
  }
  return out;
}

const compact = <T,>(list: (T | null | undefined)[]): T[] => list.filter((x): x is T => !!x);

/** Una hoja suelta del menú (sin hijos propios) como entrada de carpeta. */
export function asLeafEntry(child: ResolvedLeaf, parent: ResolvedItem): ResolvedLeaf & { parentKey: string } {
  return { ...child, parentKey: parent.key ?? parent.href };
}

export function groupNavForReference(sections: readonly ResolvedSection[], opts: { pending: boolean } = { pending: true }): RefNav {
  // Todas las entradas por clave; las que no tienen clave (menú de siempre y extensiones) se tratan aparte
  const pool = new Map<string, ResolvedItem>();
  const unkeyed: { section: ResolvedSection; item: ResolvedItem }[] = [];
  let homeItem: ResolvedItem | null = null;
  const extensionSections: ResolvedSection[] = [];
  for (const s of sections) {
    if (s.extension) {
      extensionSections.push(s);
      continue;
    }
    for (const it of s.items) {
      if (it.href === "/admin" && !homeItem) homeItem = it;
      else if (it.key) pool.set(it.key, it);
      else unkeyed.push({ section: s, item: it });
    }
  }

  const inicio: RefEntry[] = [];
  if (homeItem) inicio.push(leaf(homeItem, "home"));
  // «Pendientes» acompaña a Inicio: lo ve quien ve Inicio (la propia pantalla filtra por permisos cada fuente)
  if (homeItem && opts.pending) inicio.push({ id: "pendientes", labelKey: "pending", icon: "pending", href: PENDING_HREF });

  // ── Negocio ──
  const clients = pool.get("t-clientes");
  pool.delete("t-clientes");
  const quotes = pool.get("t-presupuestos");
  pool.delete("t-presupuestos");
  const billingItems = take(pool, ["t-facturas", "t-abonos", "t-cobros", "t-incidencias-cobro", "t-caja", "t-informes", "t-series", "b-gastos", "b-resultados"]);
  const webItems = take(pool, ["t-studio", "t-paginas", "t-colecciones", "t-studio-catalogo", "t-bloques-globales", "t-blog", "t-contenido", "t-marca", "t-dominios"]);
  const salesOps = take(pool, ["t-oportunidades", "t-embudo", "t-pedidos", "b-agenda", "t-tareas", "t-etiquetas", "t-newsletter"]);
  const catalog = take(pool, ["t-productos", "t-categorias", "t-variantes", "t-lugares", "t-descuentos", "t-reglas-precios", "t-sesiones-recurrentes", "t-inventario", "t-formacion"]);
  const marketing = take(pool, ["x-cupones", "x-marketing-resumen", "x-multicanal", "x-campanas", "x-brevo", "x-geo", "x-seo", "x-ads"]);
  const management = take(pool, ["x-tpv-avanzado", "x-automatizaciones", "x-gestoria", "x-contabilidad", "x-bancos", "x-proveedores", "x-reav", "x-contratos"]);
  const negocio: RefEntry[] = compact([
    clients ? leaf(clients, "clients") : null,
    quotes ? leaf(quotes, "quotes") : null,
    folder("g-facturacion", "billing", "billing", billingItems.map((i) => leaf(i))),
    folder("g-web", "web", "web", webItems.map((i) => leaf(i))),
    folder("g-ventas", "salesOps", "sales", salesOps.map((i) => leaf(i))),
    folder("g-catalogo", "catalog", "catalog", catalog.map((i) => leaf(i))),
    folder("g-marketing", "marketing", "marketing", marketing.map((i) => leaf(i))),
    folder("g-gestion", "management", "management", management.map((i) => leaf(i))),
  ]);

  // ── Comunicaciones ──
  const voiceItems = take(pool, ["x-telefonia", "x-mis-numeros", "x-asistente-telefonia", "x-voz"]);
  const whatsapp = pool.get("x-whatsapp");
  pool.delete("x-whatsapp");
  const reception = pool.get("x-recepcion");
  pool.delete("x-recepcion");
  const comunicaciones: RefEntry[] = compact([
    folder("g-voice", "voice", "voice", voiceItems.map((i) => leaf(i))),
    whatsapp ? leaf(whatsapp, "whatsapp", "whatsapp") : null,
    reception ? leaf(reception, "reception", "reception") : null,
  ]);

  // ── Inteligencia artificial ──
  const knowledge = pool.get("t-conocimiento");
  pool.delete("t-conocimiento");
  const copilot = pool.get("x-copilot");
  pool.delete("x-copilot");
  const ia: RefEntry[] = compact([
    knowledge ? leaf(knowledge, "knowledge", "knowledge") : null,
    copilot ? leaf(copilot, "copilot", "copilot") : null,
  ]);

  // ── Zona inferior ──
  const connect = pool.get("t-ampliar");
  pool.delete("t-ampliar");
  const configItems = take(pool, ["t-usuarios", "t-empresa", "t-sedes", "t-ajustes", "t-suscripcion"]);
  const helpItems = take(pool, ["t-ayuda", "t-soporte"]);
  const bottom: RefEntry[] = compact([
    connect ? leaf(connect, "connect", "connect") : null,
    folder("g-ayuda", "helpSupport", "help", helpItems.map((i) => leaf(i))),
    folder("g-config", "settings", "settings", configItems.map((i) => leaf(i))),
  ]);

  // ── Módulos: todo lo demás, sin perder nada (menú de siempre, extensiones y claves nuevas) ──
  const modulos: RefEntry[] = [];
  for (const it of Array.from(pool.values())) modulos.push(leaf(it, "module"));
  for (const { item } of unkeyed) modulos.push(leaf(item));
  for (const s of extensionSections) {
    const entries = s.items.map((i) => leaf(i));
    if (entries.length) modulos.push({ id: `ext-${s.id}`, label: s.label ?? s.id, icon: "module", entries });
  }

  const groups: RefGroup[] = [
    { id: "inicio" as const, labelKey: null, entries: inicio },
    { id: "negocio" as const, labelKey: "groupBusiness" as const, entries: negocio },
    { id: "comunicaciones" as const, labelKey: "groupComms" as const, entries: comunicaciones },
    { id: "ia" as const, labelKey: "groupAi" as const, entries: ia },
    { id: "modulos" as const, labelKey: "groupModules" as const, entries: modulos },
  ].filter((g) => g.entries.length > 0);
  return { groups, bottom };
}

/** Todas las rutas de entradas reales de la agrupación (para comprobar que no se pierde ninguna). */
export function refNavHrefs(nav: RefNav): string[] {
  const out: string[] = [];
  const walk = (e: RefEntry) => {
    if (e.item) {
      out.push(e.item.href);
      for (const c of e.item.children ?? []) out.push(c.href);
    }
    for (const c of e.entries ?? []) walk(c);
  };
  for (const g of nav.groups) g.entries.forEach(walk);
  nav.bottom.forEach(walk);
  return out;
}

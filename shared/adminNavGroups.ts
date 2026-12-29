/**
 * Agrupación SOLO DE PRESENTACIÓN del menú del administrador para la referencia visual definitiva (Admin 2.0).
 *
 * Parte del menú ya resuelto (`resolveNav`: roles, licencias, módulos, flags, pendientes de configurar) y lo reordena en los
 * grupos (Admin 3.0): Inicio y Pendientes · Gestión empresarial · Tus productos (Elephant Studio, Elephant Academy) ·
 * Comunicaciones · Inteligencia artificial · Personas · Módulos, más la zona inferior (Amplía tu empresa, Ayuda y soporte,
 * Configuración). Cada producto contratado se muestra con su nombre comercial y su icono; qué productos hay sale solo de las
 * entradas que ya han pasado el filtro de licencias (no hay otra fuente de verdad). No cambia rutas, permisos ni capacidades: cada entrada
 * resuelta aparece exactamente una vez (lo no reconocido cae en «Módulos»), y solo se crea una entrada nueva, «Pendientes»,
 * que apunta a la pantalla nueva `/admin/pendientes`.
 *
 * Lógica pura, sin React: la usan el cliente y las pruebas.
 */
import type { NavIcon, ResolvedItem, ResolvedLeaf, ResolvedSection } from "./adminNav";

/** Iconos propios de la referencia (lucide); el cliente los traduce a componentes. */
export type RefIcon =
  | "home" | "pending" | "clients" | "quotes" | "billing" | "voice" | "whatsapp" | "reception" | "web"
  | "knowledge" | "copilot" | "connect" | "settings" | "help" | "catalog" | "sales" | "marketing" | "management" | "module"
  | "academy" | "people";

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
  /** Texto literal: nombre comercial de un producto (no se traduce) o rótulo de la sección de una extensión, ya localizado. */
  label?: string;
  /** Identidad de producto (Admin 3.0): la carpeta o entrada representa este producto contratado. */
  product?: ProductId;
  icon: RefEntryIcon;
  /** Entrada real del menú (con su ruta, insignias y subentradas propias). */
  item?: ResolvedItem;
  /** Carpeta plegable: sus entradas. Una carpeta no tiene ruta propia. */
  entries?: RefEntry[];
  /** Entrada nueva sin equivalente en el menú anterior (solo «Pendientes»). */
  href?: string;
}

export interface RefGroup {
  id: "inicio" | "negocio" | "productos" | "comunicaciones" | "ia" | "personas" | "modulos";
  /** Clave del rótulo (`be.nav.group*`); sin rótulo para «Inicio y Pendientes», como en la referencia. */
  labelKey: "groupBusiness" | "groupProducts" | "groupComms" | "groupAi" | "groupPeople" | "groupModules" | null;
  entries: RefEntry[];
}

export interface RefNav {
  groups: RefGroup[];
  /** Zona inferior (`.asidebottom`). */
  bottom: RefEntry[];
}

export const PENDING_HREF = "/admin/pendientes";

/** Productos con identidad propia en el menú. Las soluciones sectoriales ya llegan como sección propia de su extensión. */
export type ProductId = "studio" | "academy" | "voice" | "reception" | "whatsapp" | "copilot" | "people";

export const PRODUCTS: Record<ProductId, { name: string; icon: RefIcon }> = {
  studio: { name: "Elephant Studio", icon: "web" },
  academy: { name: "Elephant Academy", icon: "academy" },
  voice: { name: "Elephant Voice", icon: "voice" },
  reception: { name: "Elephant Reception AI", icon: "reception" },
  whatsapp: { name: "Elephant WhatsApp AI", icon: "whatsapp" },
  copilot: { name: "Elephant Copilot", icon: "copilot" },
  people: { name: "Elephant People", icon: "people" },
};

/** Ampliaciones que se venden con nombre propio y viven dentro de Marketing o Gestión (sin carpeta aparte). */
export const ADDON_NAMES: Readonly<Record<string, string>> = {
  "x-cupones": "Elephant Deals",
  "x-campanas": "Elephant Campaigns",
  "x-ads": "Elephant Ads Manager",
  "x-seo": "Elephant SEO Control",
  "x-geo": "Elephant GEO Control",
  "x-gestoria": "Elephant Tax",
  "x-bancos": "Elephant Finance Sync",
  "x-proveedores": "Elephant Partners",
};

const leaf = (item: ResolvedItem, icon?: RefEntryIcon, labelKey?: RefLabelKey): RefEntry => {
  const addon = item.key ? ADDON_NAMES[item.key] : undefined;
  return { id: item.key ?? item.href, item, icon: icon ?? item.icon, labelKey, ...(addon ? { label: addon } : {}) };
};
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

/** Entradas que se llaman como su producto: dentro de su carpeta se muestran sus pantallas, no «Elephant Voice › Elephant Voice». */
const FLATTEN = new Set(["x-telefonia", "x-whatsapp"]);
const flat = (item: ResolvedItem): ResolvedItem[] =>
  item.children?.length && FLATTEN.has(item.key ?? "")
    ? item.children.map((c) => ({ ...item, ...c, key: c.key ?? c.href, icon: item.icon, readOnly: c.readOnly, pendingSetup: undefined, children: undefined }))
    : [item];

/**
 * Entrada de un producto contratado: con una sola entrada de menú es esa entrada con el nombre del producto; con varias, una
 * carpeta con el nombre del producto y todas sus pantallas. Sin entradas (no contratado o sin permiso) no existe.
 */
function productEntry(product: ProductId, items: ResolvedItem[]): RefEntry | null {
  if (!items.length) return null;
  const { name, icon } = PRODUCTS[product];
  const id = `p-${product}`;
  if (items.length === 1) return { id, product, label: name, icon, item: items[0] };
  return { id, product, label: name, icon, entries: items.flatMap(flat).map((i) => leaf(i)) };
}

const compact = <T,>(list: (T | null | undefined)[]): T[] => list.filter((x): x is T => !!x);

/** Una hoja suelta del menú (sin hijos propios) como entrada de carpeta. */
export function asLeafEntry(child: ResolvedLeaf, parent: ResolvedItem): ResolvedLeaf & { parentKey: string } {
  return { ...child, parentKey: parent.key ?? parent.href };
}

export function groupNavForReference(sections: readonly ResolvedSection[], opts: { pending: boolean; studioHomeLabel?: string; knowledgeLabel?: string } = { pending: true }): RefNav {
  const studioHomeLabel = opts.studioHomeLabel ?? "Editor visual";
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
  const catalog = take(pool, ["t-productos", "t-categorias", "t-variantes", "t-lugares", "t-descuentos", "t-reglas-precios", "t-sesiones-recurrentes", "t-inventario"]);
  const marketing = take(pool, ["x-cupones", "x-marketing-resumen", "x-multicanal", "x-campanas", "x-brevo", "x-geo", "x-seo", "x-ads"]);
  const management = take(pool, ["x-tpv-avanzado", "x-automatizaciones", "x-gestoria", "x-contabilidad", "x-bancos", "x-proveedores", "x-reav", "x-contratos"]);
  const negocio: RefEntry[] = compact([
    clients ? leaf(clients, "clients") : null,
    quotes ? leaf(quotes, "quotes") : null,
    folder("g-facturacion", "billing", "billing", billingItems.map((i) => leaf(i))),
    // Sin Elephant Studio (p. ej. solo el dominio propio) la carpeta sigue siendo «Web», dentro de la gestión
    webItems.some((i) => i.key === "t-studio") ? null : folder("g-web", "web", "web", webItems.map((i) => leaf(i))),
    folder("g-ventas", "salesOps", "sales", salesOps.map((i) => leaf(i))),
    folder("g-catalogo", "catalog", "catalog", catalog.map((i) => leaf(i))),
    folder("g-marketing", "marketing", "marketing", marketing.map((i) => leaf(i))),
    folder("g-gestion", "management", "management", management.map((i) => leaf(i))),
  ]);

  // ── Tus productos ──
  const studioItems = webItems.some((i) => i.key === "t-studio")
    ? webItems.map((i) => (i.key === "t-studio" ? { ...i, label: studioHomeLabel } : i))
    : [];
  const productos: RefEntry[] = compact([
    productEntry("studio", studioItems),
    productEntry("academy", take(pool, ["t-formacion"])),
  ]);

  // ── Comunicaciones ──
  // La entrada de llamadas con IA (x-voz) pertenece a Reception AI si la empresa la tiene; si no, a Voice (derecho histórico
  // voice-ai). «Mis números» y el asistente de telefonía van con Voice; sin Voice solo los abre WhatsApp AI (número propio).
  const reception = take(pool, ["x-recepcion"]);
  const aiCalls = take(pool, ["x-voz"]);
  const phone = take(pool, ["x-telefonia"]);
  const numbers = take(pool, ["x-mis-numeros", "x-asistente-telefonia"]);
  const whatsapp = take(pool, ["x-whatsapp"]);
  const voiceItems = [...phone, ...(phone.length ? numbers : []), ...(reception.length ? [] : aiCalls)];
  // Elephant Knowledge no es un producto: entrada general en IA y acceso contextual desde cada producto con IA, siempre al
  // MISMO repositorio. Solo existe si el menú ya filtrado tiene la entrada general (derecho y rol).
  const knowledge = take(pool, ["t-conocimiento"]);
  const withKnowledge = (items: ResolvedItem[], canal: string): ResolvedItem[] =>
    items.length && knowledge[0]
      ? [...items, { ...knowledge[0], label: opts.knowledgeLabel ?? "Conocimiento", href: `/admin/conocimiento?canal=${canal}`, key: `k-${canal}`, children: undefined }]
      : items;
  const voiceHasAi = !reception.length && aiCalls.length > 0;
  const comunicaciones: RefEntry[] = compact([
    productEntry("voice", voiceHasAi ? withKnowledge(voiceItems, "voice") : voiceItems),
    productEntry("reception", withKnowledge([...reception, ...(reception.length ? aiCalls : [])], "web_chat")),
    productEntry("whatsapp", withKnowledge([...whatsapp, ...(phone.length ? [] : numbers)], "whatsapp")),
  ]);

  // ── Inteligencia artificial ──
  const ia: RefEntry[] = compact([
    ...knowledge.map((i) => leaf(i, "knowledge")),
    productEntry("copilot", withKnowledge(take(pool, ["x-copilot"]), "copilot")),
  ]);

  // ── Zona inferior ──
  const connect = pool.get("t-ampliar");
  pool.delete("t-ampliar");
  const configItems = take(pool, ["t-usuarios", "t-empresa", "t-sedes", "t-ajustes", "t-suscripcion"]);
  const helpItems = take(pool, ["t-ayuda", "t-soporte"]);
  const bottom: RefEntry[] = compact([
    connect ? leaf(connect, "connect") : null,
    folder("g-ayuda", "helpSupport", "help", helpItems.map((i) => leaf(i))),
    folder("g-config", "settings", "settings", configItems.map((i) => leaf(i))),
  ]);

  // ── Módulos: todo lo demás, sin perder nada (menú de siempre, extensiones y claves nuevas) ──
  const modulos: RefEntry[] = [];
  for (const it of Array.from(pool.values())) modulos.push(leaf(it, "module"));
  for (const { item } of unkeyed) modulos.push(leaf(item));
  const personas: RefEntry[] = [];
  for (const s of extensionSections) {
    if (s.extension?.moduleId === "people") {
      const people = productEntry("people", s.items);
      if (people) personas.push(people);
      continue;
    }
    const entries = s.items.map((i) => leaf(i));
    if (entries.length) modulos.push({ id: `ext-${s.id}`, label: s.label ?? s.id, icon: "module", entries });
  }

  const groups: RefGroup[] = [
    { id: "inicio" as const, labelKey: null, entries: inicio },
    { id: "negocio" as const, labelKey: "groupBusiness" as const, entries: negocio },
    { id: "productos" as const, labelKey: "groupProducts" as const, entries: productos },
    { id: "comunicaciones" as const, labelKey: "groupComms" as const, entries: comunicaciones },
    { id: "ia" as const, labelKey: "groupAi" as const, entries: ia },
    { id: "personas" as const, labelKey: "groupPeople" as const, entries: personas },
    { id: "modulos" as const, labelKey: "groupModules" as const, entries: modulos },
  ].filter((g) => g.entries.length > 0);
  return { groups, bottom };
}

export interface ProductDoor {
  product: ProductId;
  name: string;
  icon: RefIcon;
  href: string;
  /** Contratado pero sin terminar de configurar, o solo de consulta; sin él, operativo para esta persona. */
  state?: "pending_setup" | "read_only" | "incident";
}

/**
 * Los productos contratados presentes en el menú, con su primera pantalla (para «Tus productos» del Inicio). Elephant Knowledge
 * no entra: no es algo que la empresa contrate (va incluido con sus funciones de IA).
 */
export function productDoors(nav: RefNav, suspended: readonly string[] = []): ProductDoor[] {
  return withIncidents(menuDoors(nav), suspended);
}

/** Licencias que sostienen cada producto: si alguna consta suspendida, el producto está con incidencia. */
const PRODUCT_CAPABILITIES: Partial<Record<ProductId, readonly string[]>> = {
  studio: ["cms-editor"], voice: ["voice-ai", "phone"], reception: ["reception-ai"], whatsapp: ["whatsapp-ai"],
};

/** Donde la empresa ve el estado de sus módulos. */
const INCIDENT_HREF = "/admin/suscripcion/modulos";

/** Una suspensión retira el producto del menú: en el Inicio se sigue viendo, marcado, para que no parezca no contratado. */
function withIncidents(doors: ProductDoor[], suspended: readonly string[]): ProductDoor[] {
  const hit = (Object.keys(PRODUCT_CAPABILITIES) as ProductId[]).filter((p) => PRODUCT_CAPABILITIES[p]!.some((c) => suspended.includes(c)));
  if (!hit.length) return doors;
  const marked = doors.map((d) => (hit.includes(d.product) ? { ...d, state: "incident" as const, href: INCIDENT_HREF } : d));
  const missing = hit.filter((p) => !doors.some((d) => d.product === p));
  return [...marked, ...missing.map((product) => ({ product, ...PRODUCTS[product], href: INCIDENT_HREF, state: "incident" as const }))];
}

function menuDoors(nav: RefNav): ProductDoor[] {
  const itemsOf = (e: RefEntry): ResolvedItem[] => (e.item ? [e.item] : (e.entries ?? []).flatMap(itemsOf));
  return nav.groups.flatMap((g) =>
    g.entries.flatMap((e) => {
      if (!e.product) return [];
      // Los accesos contextuales (p. ej. al conocimiento) no dicen nada del estado del producto
      const items = itemsOf(e).filter((i) => !i.key?.startsWith("k-"));
      const ready = items.filter((i) => !i.pendingSetup);
      // Lo que no depende de ninguna licencia (p. ej. «Dominio propio») no dice si el producto está en solo lectura
      const licensed = ready.filter((i) => i.capabilities?.length);
      const href = (ready[0] ?? items[0])?.href;
      if (!href) return [];
      const state = !ready.length ? "pending_setup" as const : ready.length && (licensed.length ? licensed : ready).every((i) => i.readOnly) ? "read_only" as const : undefined;
      return [{ product: e.product, ...PRODUCTS[e.product], href, ...(state ? { state } : {}) }];
    }),
  );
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

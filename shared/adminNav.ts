/**
 * Navegación del panel de administración (lógica pura, sin React: la usan el cliente y las pruebas).
 *
 * Dos modelos:
 *  - LEGACY_NAV: el menú de siempre de la instalación de una sola empresa (Náyade). Se conserva
 *    tal cual en modo `single` y en empresas sin licencias por capacidad.
 *  - TASK_NAV: menú por tareas para empresas con licencias por capacidad (Elephant Source). Cada
 *    entrada declara las capacidades que la habilitan (basta una) y solo aparece si alguna está
 *    activa o en solo lectura. Lo no contratado no aparece como activo.
 *
 * Las extensiones (módulos Net, extras Connect…) no están aquí: declaran sus entradas en su manifiesto
 * (shared/panelExtensions.ts) y el servidor devuelve solo las contratadas (`panel.navigation`), que
 * `resolveNav` fusiona con TASK_NAV.
 *
 * Esto es solo presentación: la autorización real se hace en el servidor en cada operación.
 */

import { KNOWLEDGE_GRANTING_CAPABILITIES } from "./knowledgeAccess";
import {
  CORE_EXTENSION_ROUTES,
  DEFAULT_EXTENSION_SECTION,
  type NavIcon,
  type PanelNavEntry,
  type PanelNavItem,
  type PanelNavLeaf,
  type PanelRoute,
  type PanelTargets,
} from "./panelExtensions";

export type { NavIcon };

export interface NavLeaf {
  label: string;
  href: string;
  /** Clave única cuando dos entradas comparten ruta base (pestañas ?tab=). */
  key?: string;
  /** Se oculta si este feature flag está desactivado. */
  flagKey?: string;
  /** Capacidades que habilitan la entrada (basta una). Sin capacidades: siempre visible. */
  capabilities?: string[];
  /** Roles que la ven (si se omite, los del grupo). */
  roles?: string[];
  icon?: NavIcon;
  /** Enlace externo (se abre en otra pestaña). */
  external?: boolean;
}

export interface NavItem extends NavLeaf {
  icon: NavIcon;
  roles: string[];
  /** Módulo del registro de módulos (licencia de módulo + dependencias + flag). */
  moduleKey?: string;
  children?: NavLeaf[];
  /** A dónde lleva la entrada mientras el módulo está pendiente de configurar (por defecto, `href`). */
  setupHref?: string;
  /** Pantalla secundaria: no aparece en el menú mientras el módulo está pendiente. */
  hideWhenPending?: boolean;
  /** Aportada por una extensión contratada (no por el Core). */
  extension?: NavExtension;
}

/** Extensión que aporta una sección o entrada del menú y cuándo se activó (para «Nuevo»). */
export interface NavExtension {
  moduleId: string;
  since: number | null;
}

export interface NavSection {
  id: string;
  /** Título visible del grupo; null = sin título. */
  label: string | null;
  /** Sección propia de una extensión contratada (se pinta como bloque diferenciado). */
  extension?: NavExtension;
  items: NavItem[];
}

export interface NavContext {
  role: string;
  isFlagVisible: (flagKey?: string) => boolean;
  isModuleVisible: (moduleKey?: string) => boolean;
  /** Estado de una capacidad para el menú: activa, solo lectura o no visible. */
  capabilityState: (capabilityId: string) => "active" | "read_only" | null;
  /** Módulo Connect contratado y pendiente de configurar: la administración lo ve en el menú, marcado como tal. */
  setupPending?: (capabilityId: string) => boolean;
}

export interface ResolvedLeaf extends NavLeaf {
  readOnly: boolean;
}
export interface ResolvedItem extends Omit<NavItem, "children"> {
  readOnly: boolean;
  /** Contratado y pendiente de configurar. */
  pendingSetup?: boolean;
  children?: ResolvedLeaf[];
}
export interface ResolvedSection {
  id: string;
  label: string | null;
  items: ResolvedItem[];
  extension?: NavExtension;
}

// ── Menú de siempre (Náyade, modo single) ──────────────────────────────────────
// flagKey: si está, la entrada se oculta cuando ese feature flag está desactivado.
// Flags sin cargar → se muestran (por defecto seguro).
export const LEGACY_NAV: NavItem[] = [
  { label: "Dashboard", href: "/admin", icon: "dashboard", roles: ["admin", "agente", "monitor"] },
  {
    label: "CMS", href: "/admin/cms", icon: "image", roles: ["admin"],
    children: [
      { label: "Slideshow", href: "/admin/cms/slideshow" },
      { label: "Módulos Home", href: "/admin/cms/modulos-home" },
      { label: "Menús", href: "/admin/cms/menus" },
      { label: "Páginas", href: "/admin/cms/paginas" },
      { label: "Colecciones", href: "/admin/cms/colecciones" },
      { label: "Multimedia", href: "/admin/cms/multimedia" },
      { label: "Galería", href: "/admin/cms/galeria" },
    ],
  },
  {
    label: "Productos", href: "/admin/productos", icon: "package", roles: ["admin"],
    children: [
      { label: "Experiencias", href: "/admin/productos/experiencias" },
      { label: "Categorías", href: "/admin/productos/categorias" },
      { label: "Ubicaciones", href: "/admin/productos/ubicaciones" },
      { label: "Variantes", href: "/admin/productos/variantes" },
      { label: "Lego Packs", href: "/admin/productos/lego-packs" },
    ],
  },
  {
    label: "CRM", href: "/admin/crm", icon: "file", roles: ["admin", "agente"],
    children: [
      { label: "Leads", href: "/admin/crm?tab=leads", key: "crm-leads" },
      { label: "Propuestas", href: "/admin/crm/propuestas", key: "crm-propuestas" },
      { label: "Presupuestos", href: "/admin/crm?tab=quotes", key: "crm-presupuestos" },
      { label: "Reservas", href: "/admin/crm?tab=reservations", key: "crm-reservas" },
      { label: "Facturas", href: "/admin/crm?tab=invoices", key: "crm-facturas" },
      { label: "Clientes", href: "/admin/crm/clientes", key: "crm-clientes" },
      { label: "Anulaciones", href: "/admin/crm?tab=anulaciones", key: "crm-anulaciones" },
    ],
  },
  {
    label: "Partners", href: "/admin/partners", icon: "building", roles: ["admin"], flagKey: "partners_module_enabled",
    children: [
      { label: "Colaboradores", href: "/admin/partners", key: "partners-list" },
      { label: "Facturación", href: "/admin/partners/facturacion", key: "partners-billing" },
    ],
  },
  {
    label: "Atención Comercial", href: "/admin/atencion-comercial", icon: "target", roles: ["admin", "agente"],
    children: [
      { label: "Panel de seguimiento", href: "/admin/atencion-comercial?tab=dashboard", key: "ac-dashboard" },
      { label: "Presupuestos abiertos", href: "/admin/atencion-comercial?tab=open", key: "ac-open" },
      { label: "Reglas de recordatorio", href: "/admin/atencion-comercial?tab=rules", key: "ac-rules" },
      { label: "Historial", href: "/admin/atencion-comercial?tab=history", key: "ac-history" },
      { label: "Configuración", href: "/admin/atencion-comercial?tab=settings", key: "ac-settings" },
      { label: "WhatsApp GHL", href: "/admin/atencion-comercial/whatsapp", key: "ac-whatsapp", icon: "message", flagKey: "ghl_inbox_legacy" },
      { label: "Agente IA Vapi", href: "/admin/atencion-comercial/agente-ia", key: "ac-vapi", icon: "bot" },
      { label: "Email Comercial", href: "/admin/atencion-comercial/email", key: "ac-email", icon: "mail", flagKey: "commercial_email_enabled" },
    ],
  },
  {
    label: "Operaciones", href: "/admin/operaciones", icon: "calendar", roles: ["admin", "agente", "monitor"],
    children: [
      { label: "Calendario", href: "/admin/operaciones/calendario" },
      { label: "Actividades del Día", href: "/admin/operaciones/actividades" },
      // La gestión de personal se trasladó a la sección "Personal" (módulo RRHH).
      // Reseñas se movió al módulo "Marketing".
    ],
  },
  {
    label: "Personal", href: "/admin/personal", icon: "briefcase", roles: ["admin"],
    children: [
      { label: "Dashboard", href: "/admin/personal" },
      { label: "Empleados", href: "/admin/personal/empleados" },
      { label: "Fichajes", href: "/admin/personal/fichajes" },
      { label: "Nóminas", href: "/admin/personal/nominas" },
      { label: "Remesas", href: "/admin/personal/remesas" },
      { label: "Bonus", href: "/admin/personal/bonus" },
      { label: "Vacaciones", href: "/admin/personal/vacaciones" },
      { label: "Fiscal", href: "/admin/personal/fiscal" },
      { label: "Configuración", href: "/admin/personal/configuracion" },
    ],
  },
  { label: "Control diario", href: "/admin/contabilidad/control-diario", icon: "chart", roles: ["controler"] },
  {
    label: "Contabilidad", href: "/admin/contabilidad", icon: "chart", roles: ["admin"],
    children: [
      { label: "Control diario", href: "/admin/contabilidad/control-diario" },
      { label: "Resumen económico", href: "/admin/contabilidad/dashboard" },
      { label: "Transacciones", href: "/admin/contabilidad/transacciones" },
      { label: "Informes de ventas", href: "/admin/contabilidad/informes" },
      { label: "Gastos", href: "/admin/contabilidad/gastos" },
      { label: "Gastos recurrentes", href: "/admin/contabilidad/gastos/recurrentes" },
      { label: "Categorías de gasto", href: "/admin/contabilidad/gastos/categorias" },
      { label: "Proveedores de gasto", href: "/admin/contabilidad/gastos/proveedores" },
      { label: "Centros de coste", href: "/admin/contabilidad/gastos/centros-coste" },
      { label: "Cuenta de resultados", href: "/admin/contabilidad/cuenta-resultados" },
      { label: "Caja", href: "/admin/contabilidad/caja" },
      { label: "Movimientos bancarios", href: "/admin/contabilidad/movimientos-bancarios" },
      { label: "Operaciones TPV", href: "/admin/contabilidad/operaciones-tpv" },
      { label: "Remesas TPV", href: "/admin/contabilidad/remesas-tpv" },
      { label: "Conciliación TPV", href: "/admin/contabilidad/conciliacion-tpv" },
      { label: "Cobros con incidencia", href: "/admin/pagos/incidencias" },
    ],
  },
  {
    label: "Gestoría e Impuestos", href: "/admin/gestoria", icon: "receipt", roles: ["admin"],
    children: [
      { label: "Dashboard Fiscal", href: "/admin/gestoria" },
      { label: "Tributación IVA", href: "/admin/gestoria/iva" },
      { label: "Obligaciones Laborales", href: "/admin/gestoria/laboral" },
      { label: "Impuesto Sociedades", href: "/admin/gestoria/sociedades" },
      { label: "Aplazamientos", href: "/admin/gestoria/aplazamientos" },
      { label: "Expedientes", href: "/admin/gestoria/expedientes" },
      { label: "Calendario Fiscal", href: "/admin/gestoria/calendario" },
      { label: "Configuración", href: "/admin/gestoria/configuracion" },
    ],
  },
  {
    label: "TPV", href: "/admin/tpv", icon: "monitor", roles: ["admin"], flagKey: "tpv_enabled",
    children: [
      { label: "Terminal de venta", href: "/admin/tpv" },
      { label: "Historial de cajas", href: "/admin/tpv/cajas" },
      { label: "Informes de caja", href: "/admin/tpv/informes" },
      { label: "TPV Advanced", href: "/admin/tpv/avanzado" },
    ],
  },
  {
    label: "Proveedores", href: "/admin/suppliers", icon: "truck", roles: ["admin"], flagKey: "suppliers_module_enabled",
    children: [
      { label: "Gestión de proveedores", href: "/admin/suppliers" },
      { label: "Liquidaciones", href: "/admin/settlements" },
    ],
  },
  {
    label: "Fiscal REAV", href: "/admin/fiscal/reav", icon: "receipt", roles: ["admin"], flagKey: "reav_module_enabled",
    children: [{ label: "Expedientes", href: "/admin/fiscal/reav" }],
  },
  { label: "Hotel", href: "/admin/hotel", icon: "bed", roles: ["admin"], flagKey: "hotel_module_enabled", moduleKey: "hotel" },
  { label: "SPA", href: "/admin/spa", icon: "sparkles", roles: ["admin"], flagKey: "spa_module_enabled", moduleKey: "spa" },
  // Elephant Learning: solo con la licencia de módulo `learning` (la concede el operador, sin cargo)
  { label: "Formación", href: "/admin/formacion", icon: "briefcase", roles: ["admin"], moduleKey: "learning" },
  {
    label: "Restaurantes", href: "/admin/restaurantes", icon: "utensils", roles: ["admin", "adminrest"], flagKey: "restaurants_module_enabled", moduleKey: "restaurants",
    children: [
      { label: "Reservas", href: "/admin/restaurantes/reservas" },
      { label: "Calendario Global", href: "/admin/restaurantes/calendario" },
      { label: "Configuración", href: "/admin/restaurantes/configuracion" },
    ],
  },
  {
    label: "Marketing", href: "/admin/marketing", icon: "tag", roles: ["admin"],
    children: [
      { label: "Cupones & Ticketing", href: "/admin/marketing/cupones" },
      { label: "Plataformas de cupones", href: "/admin/marketing/plataformas" },
      { label: "Códigos de descuento", href: "/admin/marketing/descuentos" },
      { label: "Reseñas", href: "/admin/operaciones/resenas" },
    ],
  },
  { label: "Usuarios", href: "/admin/usuarios", icon: "users", roles: ["admin"] },
  {
    label: "Configuración", href: "/admin/configuracion", icon: "settings", roles: ["admin"],
    children: [
      { label: "Ajustes del sistema", href: "/admin/configuracion" },
      { label: "Datos del negocio", href: "/admin/configuracion/sitio" },
      { label: "Marca y tema", href: "/admin/configuracion/marca" },
      { label: "Integraciones", href: "/admin/configuracion/integraciones" },
      { label: "Comprobar cookies", href: "/admin/configuracion/cookies" },
      { label: "Consentimientos", href: "/admin/configuracion/consentimientos" },
      { label: "Cobros con Stripe", href: "/admin/configuracion/cobros" },
      { label: "Estado del sistema", href: "/admin/configuracion/estado" },
      { label: "Onboarding", href: "/admin/onboarding" },
      { label: "Plantillas de Email", href: "/admin/plantillas-email" },
      { label: "Cuentas de Email", href: "/admin/configuracion/email", flagKey: "commercial_email_enabled" },
      { label: "Conocimiento de mi empresa", href: "/admin/conocimiento" },
    ],
  },
];

export const LEGACY_SECTIONS: NavSection[] = [{ id: "legacy", label: null, items: LEGACY_NAV }];

// ── Menú por tareas (empresas con licencias por capacidad) ─────────────────────
const SALES = ["admin", "agente"];
const ADMIN = ["admin"];

export const TASK_NAV: NavSection[] = [
  {
    id: "inicio",
    label: null,
    items: [{ label: "Inicio", href: "/admin", icon: "dashboard", roles: ["admin", "agente", "monitor"] }],
  },
  {
    id: "ventas",
    label: "Clientes y ventas",
    items: [
      { label: "Clientes", href: "/admin/crm/clientes", key: "t-clientes", icon: "users", roles: SALES, capabilities: ["crm-contacts", "crm-accounts"] },
      { label: "Newsletter · Suscriptores", href: "/admin/newsletter/suscriptores", key: "t-newsletter", icon: "mail", roles: ADMIN, capabilities: ["crm-contacts", "crm-leads"], flagKey: "newsletter_enabled" },
      { label: "Oportunidades", href: "/admin/crm?tab=leads", key: "t-oportunidades", icon: "target", roles: SALES, capabilities: ["crm-leads"] },
      { label: "Embudo de ventas", href: "/admin/crm/embudo", key: "t-embudo", icon: "target", roles: SALES, capabilities: ["crm-funnel-advanced"] },
      {
        label: "Presupuestos", href: "/admin/crm?tab=quotes", key: "t-presupuestos", icon: "file", roles: SALES, capabilities: ["crm-quotes"],
        children: [
          { label: "Presupuestos", href: "/admin/crm?tab=quotes", key: "t-presupuestos-lista", capabilities: ["crm-quotes"] },
          { label: "Propuestas", href: "/admin/crm/propuestas", key: "t-propuestas", capabilities: ["crm-quotes"] },
          { label: "Seguimiento comercial", href: "/admin/atencion-comercial", key: "t-seguimiento", capabilities: ["crm-tasks"] },
        ],
      },
      {
        label: "Pedidos", href: "/admin/tienda/pedidos", key: "t-pedidos", icon: "shoppingCart", roles: SALES, capabilities: ["shop-orders"],
        children: [
          { label: "Pedidos de la tienda", href: "/admin/tienda/pedidos", key: "t-pedidos-tienda", capabilities: ["shop-orders"] },
          { label: "Todos los pedidos", href: "/admin/crm?tab=reservations", key: "t-pedidos-todos", capabilities: ["shop-orders"] },
          { label: "Aportaciones voluntarias", href: "/admin/tienda/aportaciones", key: "t-aportaciones", capabilities: ["shop-orders"] },
        ],
      },
      // Business: agenda de reservas y citas (las reservas de la empresa por fecha, con su estado operativo)
      {
        label: "Agenda y reservas", href: "/admin/operaciones/calendario", key: "b-agenda", icon: "calendar", roles: SALES, capabilities: ["bookings-generic"],
        children: [
          { label: "Agenda", href: "/admin/operaciones/calendario", key: "b-agenda-calendario", capabilities: ["bookings-generic"] },
          { label: "Reservas", href: "/admin/operaciones/reservas", key: "b-agenda-reservas", capabilities: ["bookings-generic"] },
        ],
      },
      { label: "Tareas", href: "/admin/crm/tareas", key: "t-tareas", icon: "calendar", roles: SALES, capabilities: ["crm-tasks"] },
      { label: "Etiquetas", href: "/admin/crm/etiquetas", key: "t-etiquetas", icon: "tag", roles: SALES, capabilities: ["crm-tags"] },
    ],
  },
  {
    id: "catalogo",
    label: "Catálogo y comercio",
    items: [
      { label: "Productos y servicios", href: "/admin/productos/experiencias", key: "t-productos", icon: "package", roles: ADMIN, capabilities: ["shop-catalog"] },
      { label: "Categorías", href: "/admin/productos/categorias", key: "t-categorias", icon: "tag", roles: ADMIN, capabilities: ["shop-variants", "shop-catalog"] },
      { label: "Variantes y precios", href: "/admin/productos/variantes", key: "t-variantes", icon: "tag", roles: ADMIN, capabilities: ["shop-variants"] },
      { label: "Lugares de servicio", href: "/admin/productos/ubicaciones", key: "t-lugares", icon: "building", roles: ADMIN, capabilities: ["shop-catalog"] },
      { label: "Descuentos y cupones", href: "/admin/marketing/descuentos", key: "t-descuentos", icon: "tag", roles: ADMIN, capabilities: ["shop-coupons"] },
      { label: "Reglas de precios", href: "/admin/productos/reglas-precios", key: "t-reglas-precios", icon: "tag", roles: ADMIN, capabilities: ["pricing-rules"] },
      // Business: existencias por sede y movimientos (la consulta del equipo va por la API; el menú de catálogo es de administración)
      // Sesiones recurrentes (MORNING IMPULSE): opt-in, solo sale cuando la empresa ya tiene alguna oferta configurada
      { label: "Sesiones recurrentes", href: "/admin/productos/sesiones-recurrentes", key: "t-sesiones-recurrentes", icon: "calendar", roles: ADMIN, capabilities: ["shop-catalog"], flagKey: "recurring_sessions_enabled" },
      { label: "Inventario", href: "/admin/productos/inventario", key: "t-inventario", icon: "package", roles: ADMIN, capabilities: ["inventory-basic"] },
      // Elephant Academy: licencia de módulo `learning` (no es una capacidad comercial); sin ella la entrada no sale. Las
      // subentradas son pestañas de la misma pantalla (?tab=): mismo permiso, sin rutas nuevas
      {
        label: "Elephant Academy", href: "/admin/formacion", key: "t-formacion", icon: "briefcase", roles: ADMIN, capabilities: ["admin-panel"], moduleKey: "learning",
        children: ([
          ["resumen", "Resumen de la academia"], ["cursos", "Cursos"], ["editor", "Editor de cursos"], ["materiales", "Materiales"],
          ["matriculas", "Alumnos y matrículas"], ["progreso", "Progreso de alumnos"], ["reglas", "Reglas de acceso"], ["demo", "Demostraciones"], ["tecnica", "Herramientas técnicas"],
        ] as const).map(([tab, label]) => ({ label, href: `/admin/formacion?tab=${tab}`, key: `t-formacion-${tab}`, capabilities: ["admin-panel"] })),
      },
    ],
  },
  {
    id: "web",
    label: "Web",
    items: [
      { label: "Elephant Studio", href: "/admin/studio", key: "t-studio", icon: "sparkles", roles: ADMIN, capabilities: ["cms-pages-forms", "cms-editor"] },
      { label: "Páginas", href: "/admin/cms/paginas", key: "t-paginas", icon: "globe", roles: ADMIN, capabilities: ["cms-pages-forms", "cms-editor"] },
      { label: "Colecciones", href: "/admin/cms/colecciones", key: "t-colecciones", icon: "file", roles: ADMIN, capabilities: ["cms-pages-forms", "cms-editor"] },
      { label: "Catálogo de Studio", href: "/admin/studio?catalogo=1", key: "t-studio-catalogo", icon: "package", roles: ADMIN, capabilities: ["cms-pages-forms", "cms-editor"] },
      { label: "Bloques globales", href: "/admin/studio-globales", key: "t-bloques-globales", icon: "file", roles: ADMIN, capabilities: ["cms-pages-forms", "cms-editor"] },
      { label: "Blog", href: "/admin/cms/blog", key: "t-blog", icon: "file", roles: ADMIN, capabilities: ["cms-blog"] },
      {
        label: "Contenido", href: "/admin/cms", key: "t-contenido", icon: "image", roles: ADMIN, capabilities: ["cms-editor"],
        children: [
          { label: "Portada (carrusel)", href: "/admin/cms/slideshow", capabilities: ["cms-editor"] },
          { label: "Módulos de portada", href: "/admin/cms/modulos-home", capabilities: ["cms-editor"] },
          { label: "Menús", href: "/admin/cms/menus", capabilities: ["cms-editor"] },
          { label: "Multimedia", href: "/admin/cms/multimedia", capabilities: ["cms-editor"] },
          { label: "Galería", href: "/admin/cms/galeria", capabilities: ["cms-editor"] },
        ],
      },
      { label: "Marca y tema", href: "/admin/configuracion/marca", key: "t-marca", icon: "sparkles", roles: ADMIN, capabilities: ["cms-editor"] },
      { label: "Dominio propio", href: "/admin/configuracion/dominios", key: "t-dominios", icon: "globe", roles: ADMIN },
      { label: "Conocimiento de mi empresa", href: "/admin/conocimiento", key: "t-conocimiento", icon: "sparkles", roles: ADMIN, capabilities: [...KNOWLEDGE_GRANTING_CAPABILITIES] },
    ],
  },
  {
    id: "facturacion",
    label: "Facturación",
    items: [
      { label: "Facturas", href: "/admin/crm?tab=invoices", key: "t-facturas", icon: "receipt", roles: SALES, capabilities: ["bill-invoices"] },
      { label: "Anulaciones y abonos", href: "/admin/crm?tab=anulaciones", key: "t-abonos", icon: "receipt", roles: SALES, capabilities: ["bill-invoices"] },
      { label: "Cobros pendientes", href: "/admin/crm?tab=pagos_pendientes", key: "t-cobros", icon: "creditCard", roles: SALES, capabilities: ["bill-payments"] },
      // Cobrado sin servicio, doble cargo, cobro sobre anulado… Cualquier empresa que cobre en línea, solo su administración
      { label: "Cobros con incidencia", href: "/admin/pagos/incidencias", key: "t-incidencias-cobro", icon: "creditCard", roles: ADMIN, capabilities: ["bill-payments", "shop-orders", "bill-invoices", "crm-quotes", "bookings-generic"] },
      {
        label: "Caja", href: "/admin/tpv", key: "t-caja", icon: "monitor", roles: ADMIN, capabilities: ["bill-cash"], flagKey: "tpv_enabled",
        children: [
          { label: "Terminal de venta", href: "/admin/tpv", capabilities: ["bill-cash"] },
          { label: "Historial de cajas", href: "/admin/tpv/cajas", capabilities: ["bill-cash"] },
          { label: "Informes de caja", href: "/admin/tpv/informes", capabilities: ["bill-cash"] },
        ],
      },
      {
        label: "Informes", href: "/admin/contabilidad/informes", key: "t-informes", icon: "chart", roles: ADMIN, capabilities: ["bill-reports"],
        children: [
          { label: "Resumen económico", href: "/admin/contabilidad/dashboard", capabilities: ["bill-reports"] },
          { label: "Transacciones", href: "/admin/contabilidad/transacciones", capabilities: ["bill-reports"] },
          { label: "Informes de ventas", href: "/admin/contabilidad/informes", capabilities: ["bill-reports"] },
        ],
      },
      { label: "Series y numeración", href: "/admin/numeracion", key: "t-series", icon: "settings", roles: ADMIN, capabilities: ["bill-series"] },
      // Business: compras y gastos con sus proveedores, y la cuenta de resultados por centro de coste
      {
        label: "Gastos y compras", href: "/admin/contabilidad/gastos", key: "b-gastos", icon: "truck", roles: ADMIN, capabilities: ["purchasing-basic"],
        children: [
          { label: "Gastos", href: "/admin/contabilidad/gastos", key: "b-gastos-lista", capabilities: ["purchasing-basic"] },
          { label: "Proveedores de gasto", href: "/admin/contabilidad/gastos/proveedores", key: "b-gastos-proveedores", capabilities: ["purchasing-basic"] },
          { label: "Gastos recurrentes", href: "/admin/contabilidad/gastos/recurrentes", key: "b-gastos-recurrentes", capabilities: ["purchasing-basic"] },
          { label: "Categorías de gasto", href: "/admin/contabilidad/gastos/categorias", key: "b-gastos-categorias", capabilities: ["purchasing-basic"] },
        ],
      },
      {
        label: "Cuenta de resultados", href: "/admin/contabilidad/cuenta-resultados", key: "b-resultados", icon: "chart", roles: ADMIN, capabilities: ["reports-advanced"],
        children: [
          { label: "Cuenta de resultados", href: "/admin/contabilidad/cuenta-resultados", key: "b-resultados-informe", capabilities: ["reports-advanced"] },
          { label: "Centros de coste", href: "/admin/contabilidad/gastos/centros-coste", key: "b-centros-coste", capabilities: ["reports-advanced"] },
        ],
      },
    ],
  },
  {
    id: "contratados",
    label: "Módulos contratados",
    items: [
      // Elephant Copilot avanzado: preguntas sobre los datos de la empresa y redacción asistida (cada herramienta exige además su permiso)
      { label: "Copilot", href: "/admin/copilot", key: "x-copilot", icon: "sparkles", roles: SALES, capabilities: ["copilot-advanced"] },
      // TPV Advanced: turnos, entregas, arqueos, autorizaciones y auditoría (el equipo de caja también lo usa)
      { label: "TPV Advanced", href: "/admin/tpv/avanzado", key: "x-tpv-avanzado", icon: "monitor", roles: SALES, capabilities: ["pos-advanced"], flagKey: "tpv_enabled" },
      // Automatizaciones avanzadas: reglas, secuencias, plantillas, historial y prueba (solo administración)
      { label: "Automatizaciones", href: "/admin/automatizaciones", key: "x-automatizaciones", icon: "target", roles: ADMIN, capabilities: ["automations-advanced"] },
      { label: "Impuestos y gestoría", href: "/admin/gestoria", key: "x-gestoria", icon: "receipt", roles: ADMIN, capabilities: ["tax-filings"] },
      { label: "Contabilidad general", href: "/admin/contabilidad/general", key: "x-contabilidad", icon: "chart", roles: ADMIN, capabilities: ["accounting-general"] },
      {
        label: "Bancos y TPV", href: "/admin/contabilidad/movimientos-bancarios", key: "x-bancos", icon: "creditCard", roles: ADMIN, capabilities: ["bank-import-pos"],
        children: [
          { label: "Finance Sync", href: "/admin/contabilidad/finance-sync", capabilities: ["bank-import-pos"] },
          { label: "Movimientos bancarios", href: "/admin/contabilidad/movimientos-bancarios", capabilities: ["bank-import-pos"] },
          { label: "Operaciones TPV", href: "/admin/contabilidad/operaciones-tpv", capabilities: ["bank-import-pos"] },
          { label: "Remesas TPV", href: "/admin/contabilidad/remesas-tpv", capabilities: ["bank-import-pos"] },
          { label: "Conciliación TPV", href: "/admin/contabilidad/conciliacion-tpv", capabilities: ["bank-import-pos"] },
        ],
      },
      {
        label: "WhatsApp", href: "/admin/atencion-comercial/whatsapp-business", key: "x-whatsapp", icon: "message", roles: SALES, capabilities: ["whatsapp-ai"],
        children: [
          // WhatsApp Cloud API con el número propio de la empresa (Elephant WhatsApp AI)
          { label: "WhatsApp Business", href: "/admin/atencion-comercial/whatsapp-business", capabilities: ["whatsapp-ai"] },
          // Bandeja heredada a través de GoHighLevel: solo para quien ya trabaja con GHL (no la concede una contratación nueva de WhatsApp AI)
          { label: "Bandeja GoHighLevel", href: "/admin/atencion-comercial/whatsapp", capabilities: ["whatsapp-ai"], flagKey: "ghl_inbox_legacy" },
        ],
      },
      {
        label: "Llamadas IA", href: "/admin/atencion-comercial/agente-ia", setupHref: "/admin/atencion-comercial/agente-ia/puesta-en-marcha", key: "x-voz", icon: "bot", roles: SALES, capabilities: ["voice-ai", "reception-ai"],
        children: [
          { label: "Llamadas", href: "/admin/atencion-comercial/agente-ia", capabilities: ["voice-ai", "reception-ai"] },
          // Asistente de alta de Vapi (solo administración): clave, asistente, número, webhook y llamada de prueba
          { label: "Puesta en marcha", href: "/admin/atencion-comercial/agente-ia/puesta-en-marcha", capabilities: ["voice-ai", "reception-ai"], roles: ADMIN },
        ],
      },
      // Elephant Voice (Zadarma): la entrada diaria es la centralita; la configuración técnica queda agrupada debajo. Oculta salvo que la plataforma la encienda (ZADARMA_MODE); cada módulo exige su licencia
      {
        label: "Elephant Voice", href: "/admin/atencion-comercial/centralita", key: "x-telefonia", icon: "users", roles: SALES, capabilities: ["phone", "voice-ai"], flagKey: "zadarma_enabled",
        children: [
          { label: "Centralita", href: "/admin/atencion-comercial/centralita", capabilities: ["phone", "voice-ai"], roles: SALES },
          { label: "SMS", href: "/admin/atencion-comercial/sms", capabilities: ["phone", "voice-ai"], roles: SALES },
          { label: "Consumo de llamadas", href: "/admin/atencion-comercial/telefonia/consumo", capabilities: ["phone", "voice-ai"], roles: ADMIN },
          { label: "Configuración", href: "/admin/atencion-comercial/telefonia", capabilities: ["phone", "voice-ai"], roles: ADMIN },
        ],
      },
      { label: "Mis números", href: "/admin/atencion-comercial/mis-numeros", key: "x-mis-numeros", icon: "tag", roles: ADMIN, capabilities: ["phone", "voice-ai", "whatsapp-ai"], flagKey: "zadarma_enabled" },
      { label: "Asistente de telefonía", href: "/admin/atencion-comercial/telefonia/configurar", key: "x-asistente-telefonia", icon: "settings", roles: ADMIN, capabilities: ["phone", "voice-ai", "whatsapp-ai"], flagKey: "zadarma_enabled" },
      { label: "Recepcionista IA", href: "/admin/atencion-comercial/recepcionista", key: "x-recepcion", icon: "bot", roles: SALES, capabilities: ["reception-ai"] },
      { label: "Cupones y plataformas", href: "/admin/marketing/cupones", key: "x-cupones", icon: "tag", roles: ADMIN, capabilities: ["deals-coupons"] },
      // Paquete Marketing: puesta en marcha y resumen de sus cuatro módulos (basta uno; lo no incluido sale como tal)
      { label: "Marketing · Puesta en marcha", href: "/admin/marketing/resumen", key: "x-marketing-resumen", icon: "rocket", roles: ADMIN, capabilities: ["ads-manager", "email-campaigns", "seo-control", "geo-control"] },
      { label: "Venta multicanal", href: "/admin/multicanal", key: "x-multicanal", icon: "globe", roles: ADMIN, capabilities: ["multichannel"] },
      { label: "Campañas de correo", href: "/admin/marketing/campanas", key: "x-campanas", icon: "mail", roles: ADMIN, capabilities: ["email-campaigns"] },
      { label: "Email marketing (Brevo)", href: "/admin/marketing/brevo", key: "x-brevo", icon: "mail", roles: ADMIN, capabilities: ["email-campaigns"], hideWhenPending: true },
      // Newsletter (opt-in por empresa: solo aparece si el módulo está activado; ver AdminLayout)
      { label: "Visibilidad en IA (GEO)", href: "/admin/marketing/geo", key: "x-geo", icon: "sparkles", roles: ADMIN, capabilities: ["geo-control"] },
      { label: "SEO y reseñas", href: "/admin/marketing/seo", key: "x-seo", icon: "chart", roles: ADMIN, capabilities: ["seo-control"] },
      { label: "Publicidad (Ads Manager)", href: "/admin/marketing/ads", key: "x-ads", icon: "chart", roles: ADMIN, capabilities: ["ads-manager"] },
      {
        label: "Proveedores", href: "/admin/suppliers", key: "x-proveedores", icon: "truck", roles: ADMIN, capabilities: ["supplier-settlements"],
        children: [
          { label: "Proveedores", href: "/admin/suppliers", capabilities: ["supplier-settlements"] },
          { label: "Liquidaciones", href: "/admin/settlements", capabilities: ["supplier-settlements"] },
        ],
      },
      { label: "Viajes (REAV)", href: "/admin/fiscal/reav", key: "x-reav", icon: "receipt", roles: ADMIN, capabilities: ["travel-net"] },
      {
        label: "Contratos y firma", href: "/admin/contratos", key: "x-contratos", icon: "file", roles: SALES, capabilities: ["contracts-esign"],
        children: [
          { label: "Contratos", href: "/admin/contratos", key: "x-contratos-lista", capabilities: ["contracts-esign"] },
          { label: "Plantillas", href: "/admin/contratos/plantillas", key: "x-contratos-plantillas", capabilities: ["contracts-esign"] },
        ],
      },
    ],
  },
  {
    id: "organizacion",
    label: "Organización",
    items: [
      { label: "Usuarios y permisos", href: "/admin/usuarios", key: "t-usuarios", icon: "users", roles: ADMIN, capabilities: ["admin-users"] },
      { label: "Datos de la empresa", href: "/admin/configuracion/sitio", key: "t-empresa", icon: "building", roles: ADMIN, capabilities: ["admin-panel"] },
      // Sedes: la principal la ve cualquier plan; añadir sedes, filtrar y asignar exigen multi-site (Business)
      { label: "Sedes", href: "/admin/configuracion/sedes", key: "t-sedes", icon: "building", roles: ADMIN, capabilities: ["admin-panel"] },
      {
        label: "Ajustes", href: "/admin/configuracion", key: "t-ajustes", icon: "settings", roles: ADMIN, capabilities: ["admin-panel"],
        children: [
          { label: "Ajustes generales", href: "/admin/configuracion", capabilities: ["admin-panel"] },
          { label: "Integraciones y pagos", href: "/admin/configuracion/integraciones", capabilities: ["admin-panel", "shop-checkout"] },
          { label: "Cobros con Stripe", href: "/admin/configuracion/cobros", capabilities: ["admin-panel", "shop-checkout"] },
          { label: "Correo transaccional (Postmark)", href: "/admin/configuracion/postmark", capabilities: ["comms-email"] },
          { label: "Plantillas de email", href: "/admin/plantillas-email", capabilities: ["comms-email"] },
          { label: "Comprobar cookies", href: "/admin/configuracion/cookies", capabilities: ["admin-panel"] },
          { label: "Consentimientos", href: "/admin/configuracion/consentimientos", capabilities: ["admin-panel"] },
          { label: "Estado del sistema", href: "/admin/configuracion/estado", capabilities: ["admin-panel"] },
        ],
      },
    ],
  },
  {
    id: "suscripcion",
    label: "Suscripción",
    items: [
      { label: "Plan y uso", href: "/admin/suscripcion", key: "t-suscripcion", icon: "rocket", roles: ADMIN },
      { label: "Amplía tu empresa", href: "/admin/ampliar", key: "t-ampliar", icon: "sparkles", roles: ["admin", "agente", "monitor", "adminrest", "controler"] },
    ],
  },
  {
    id: "ayuda",
    label: null,
    items: [
      { label: "Ayuda", href: "/admin/ayuda", key: "t-ayuda", icon: "help", roles: ["admin", "agente", "monitor", "adminrest", "controler"] },
      { label: "Soporte", href: "/admin/soporte", key: "t-soporte", icon: "message", roles: ["admin", "agente", "monitor", "adminrest", "controler"] },
    ],
  },
];

// ── Filtrado ───────────────────────────────────────────────────────────────────

function capsState(caps: string[] | undefined, ctx: NavContext): "active" | "read_only" | null {
  if (!caps || caps.length === 0) return "active";
  let best: "active" | "read_only" | null = null;
  for (const c of caps) {
    const s = ctx.capabilityState(c);
    if (s === "active") return "active";
    if (s === "read_only") best = "read_only";
  }
  return best;
}

/**
 * Rol «solo lectura»: ve las mismas entradas que un empleado (agente), todas marcadas como solo
 * lectura. El servidor rechaza cualquier modificación suya.
 */
export const READONLY_ROLE = "readonly";
const navRoleOf = (role: string) => (role === READONLY_ROLE ? "agente" : role);

// ── Aportaciones de extensiones ───────────────────────────────────────────────

const pathOf = (href: string) => href.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
const itemKey = (i: NavLeaf) => i.key ?? i.href;
const leafFromPanel = (l: PanelNavLeaf): NavLeaf => ({ label: l.label, href: l.href, key: l.key, capabilities: l.capabilities, roles: l.roles, ...(l.icon ? { icon: l.icon } : {}) });
const itemFromPanel = (i: PanelNavItem): NavItem => ({
  label: i.label,
  href: i.href,
  key: i.key,
  icon: i.icon,
  roles: i.roles,
  capabilities: i.capabilities,
  ...(i.children?.length ? { children: i.children.map(leafFromPanel) } : {}),
});

/** Sección delante de la que se colocan las secciones propias de las extensiones. */
const EXTENSION_SECTIONS_BEFORE = "organizacion";

/**
 * Fusiona las aportaciones de extensiones (respuesta de `panel.navigation`) con un menú:
 *  - `item`: en su sección (o «Módulos contratados» si no existe), por `order` (las del Core cuentan 10, 20, 30…);
 *  - `tab`: subentrada de la entrada `parent` (si no tenía submenú, la propia entrada pasa a ser la primera);
 *  - `section`: sección propia, delante de «Organización», por `order`.
 * Una clave repetida o un destino desconocido se descartan. No modifica `sections`.
 */
export function mergeExtensions(sections: readonly NavSection[], entries: readonly PanelNavEntry[] = []): NavSection[] {
  const out: NavSection[] = sections.map((s) => ({ ...s, items: s.items.map((i) => ({ ...i, ...(i.children ? { children: i.children.slice() } : {}) })) }));
  if (!entries.length) return out;
  const keys = new Set<string>();
  for (const s of out) {
    for (const i of s.items) {
      keys.add(itemKey(i));
      for (const ch of i.children ?? []) keys.add(itemKey(ch));
    }
  }
  const fresh = (k: string) => {
    if (keys.has(k)) return false;
    keys.add(k);
    return true;
  };
  const byOrder = <T extends { order: number }>(xs: T[]) => xs.slice().sort((a, b) => a.order - b.order);

  // Entradas en secciones existentes
  const extra = new Map<string, Array<{ order: number; item: NavItem }>>();
  for (const e of byOrder(entries.filter((x): x is Extract<PanelNavEntry, { kind: "item" }> => x.kind === "item"))) {
    const target = out.find((s) => s.id === e.sectionId) ?? out.find((s) => s.id === DEFAULT_EXTENSION_SECTION);
    if (!target || !fresh(e.item.key)) continue;
    const list = extra.get(target.id) ?? [];
    list.push({ order: e.order, item: { ...itemFromPanel(e.item), extension: { moduleId: e.moduleId, since: e.since ?? null } } });
    extra.set(target.id, list);
  }
  for (const s of out) {
    const add = extra.get(s.id);
    if (!add) continue;
    const merged = [...s.items.map((item, i) => ({ order: (i + 1) * 10, item, core: 0 })), ...add.map((x) => ({ ...x, core: 1 }))];
    // A igual orden, primero la del Core
    s.items = merged.sort((a, b) => a.order - b.order || a.core - b.core).map((x) => x.item);
  }

  // Pestañas y apartados de ajustes
  for (const e of byOrder(entries.filter((x): x is Extract<PanelNavEntry, { kind: "tab" }> => x.kind === "tab"))) {
    const parent = out.flatMap((s) => s.items).find((i) => itemKey(i) === e.parent);
    if (!parent || !fresh(e.leaf.key)) continue;
    if (!parent.children) parent.children = [{ label: parent.label, href: parent.href, key: `${itemKey(parent)}-inicio`, capabilities: parent.capabilities }];
    parent.children.push(leafFromPanel(e.leaf));
  }

  // Secciones propias
  const own: NavSection[] = [];
  const sectionEntries = entries.filter((x): x is Extract<PanelNavEntry, { kind: "section" }> => x.kind === "section");
  for (const e of sectionEntries.slice().sort((a, b) => a.section.order - b.section.order)) {
    if (out.some((s) => s.id === e.section.id) || own.some((s) => s.id === e.section.id)) continue;
    const items = e.items.filter((i) => fresh(i.key)).map(itemFromPanel);
    if (items.length) own.push({ id: e.section.id, label: e.section.label, items, extension: { moduleId: e.moduleId, since: e.since ?? null } });
  }
  if (own.length) {
    const at = out.findIndex((s) => s.id === EXTENSION_SECTIONS_BEFORE);
    out.splice(at < 0 ? out.length : at, 0, ...own);
  }
  return out;
}

/** Destinos válidos del menú por tareas para las aportaciones de extensiones (validación de manifiestos). */
export function panelTargets(): PanelTargets {
  const sections = new Set(TASK_NAV.map((s) => s.id));
  const itemKeys = new Set<string>();
  const corePaths = new Set<string>();
  for (const s of TASK_NAV) {
    for (const i of s.items) {
      itemKeys.add(itemKey(i));
      corePaths.add(pathOf(i.href));
      for (const ch of i.children ?? []) corePaths.add(pathOf(ch.href));
    }
  }
  return { sections, itemKeys, corePaths };
}

/**
 * Aplica rol, flags, módulos y licencias. Un grupo sin entradas visibles desaparece. `extensions`: aportaciones
 * contratadas de las extensiones (`panel.navigation`), que se fusionan con `sections` antes de filtrar.
 */
export function resolveNav(sections: NavSection[], ctx: NavContext, extensions?: readonly PanelNavEntry[]): ResolvedSection[] {
  if (extensions?.length) sections = mergeExtensions(sections, extensions);
  const out: ResolvedSection[] = [];
  const role = navRoleOf(ctx.role);
  const forceReadOnly = ctx.role === READONLY_ROLE;
  for (const section of sections) {
    const items: ResolvedItem[] = [];
    for (const item of section.items) {
      if (!item.roles.includes(role)) continue;
      if (!ctx.isFlagVisible(item.flagKey)) continue;
      if (!ctx.isModuleVisible(item.moduleKey)) continue;
      const state = capsState(item.capabilities, ctx);
      if (!state) {
        // Contratado y sin configurar: una sola entrada que lleva a su configuración (sin las pantallas de operación)
        // Varias capacidades solo si la entrada declara su propia pantalla de puesta en marcha (un resumen de varios módulos no cuenta)
        const cap = item.capabilities?.length === 1 || item.setupHref ? (item.capabilities?.find((c) => ctx.setupPending?.(c)) ?? null) : null;
        if (role === "admin" && !forceReadOnly && cap && ctx.setupPending?.(cap) && !item.hideWhenPending) {
          items.push({ ...item, href: item.setupHref ?? item.href, readOnly: false, pendingSetup: true, children: undefined });
        }
        continue;
      }
      let children: ResolvedLeaf[] | undefined;
      if (item.children) {
        children = [];
        for (const ch of item.children) {
          if (ch.roles && !ch.roles.includes(role)) continue;
          if (!ctx.isFlagVisible(ch.flagKey)) continue;
          const cs = capsState(ch.capabilities, ctx);
          if (!cs) continue;
          children.push({ ...ch, readOnly: forceReadOnly || cs === "read_only" });
        }
        if (children.length === 0) continue;
      }
      items.push({ ...item, readOnly: forceReadOnly || state === "read_only", children });
    }
    if (items.length) out.push({ id: section.id, label: section.label, items, ...(section.extension ? { extension: section.extension } : {}) });
  }
  return out;
}

/** Datos mínimos de la suscripción que necesita el menú (subscription.overview). */
export interface NavLicensing {
  licensing: "legacy" | "capabilities";
  visible: string[];
  readOnly: string[];
  /** Módulos Connect contratados y pendientes de configurar: su pantalla se abre para configurarlos. */
  setupPending?: string[];
}

/** Modo de instalación: una sola empresa (Náyade) o multiempresa. */
export type InstallMode = "single" | "multi";

/** Clave sintética que `config.getPublicSettings` añade con el modo de instalación (no es un ajuste guardado). */
export const INSTALL_MODE_SETTING = "panel_install_mode";

/** Modo de instalación a partir de los ajustes públicos; null si aún no se sabe o no viene. */
export function installModeFrom(settings: Record<string, string> | null | undefined): InstallMode | null {
  const v = settings?.[INSTALL_MODE_SETTING];
  return v === "single" || v === "multi" ? v : null;
}

export type PanelMode = "loading" | "legacy" | "tasks" | "error";

/**
 * Qué menú usar:
 *  - "loading": aún no se sabe (se muestra un esqueleto, nunca el menú de otra empresa).
 *  - "legacy": el menú de siempre. SOLO en la instalación de una sola empresa o en una empresa
 *    sin licencias por capacidad (lo dice el servidor); nunca por un fallo.
 *  - "tasks": menú por tareas filtrado por licencias.
 *  - "error": no se ha podido consultar la suscripción fuera del modo single: se muestra un
 *    estado de error con «Reintentar», nunca el menú, el logo ni el inicio de otra empresa.
 */
export function navMode(o: { data?: NavLicensing | null; isLoading: boolean; isError: boolean; install?: InstallMode | null }): PanelMode {
  if (o.data) return o.data.licensing === "capabilities" ? "tasks" : "legacy";
  // En la instalación de una sola empresa la suscripción siempre es «legacy»: no hace falta esperarla
  if (o.install === "single") return "legacy";
  if (o.isError) return "error";
  return "loading";
}

/** ¿La capacidad es de un módulo Connect contratado y pendiente de configurar? (la misma lista que aplica el servidor) */
export function setupPendingFrom(lic: NavLicensing | null | undefined): (id: string) => boolean {
  const pending = new Set(lic?.setupPending ?? []);
  return (id) => pending.has(id);
}

export function capabilityStateFrom(lic: NavLicensing | null | undefined): (id: string) => "active" | "read_only" | null {
  const visible = new Set(lic?.visible ?? []);
  const ro = new Set(lic?.readOnly ?? []);
  return (id) => (!visible.has(id) ? null : ro.has(id) ? "read_only" : "active");
}

// ── Rutas no contratadas ───────────────────────────────────────────────────────

/**
 * Rutas del panel que no están en el menú por tareas (pantallas del menú de siempre, subpáginas)
 * con la capacidad que las licencia, según la misma tabla que aplica el servidor
 * (server/_core/capabilities/routeGuard.ts). Basta una capacidad visible.
 */
export const EXTRA_ROUTE_CAPABILITIES: ReadonlyArray<{ path: string; capabilities: string[] }> = [
  { path: "/admin/productos", capabilities: ["shop-catalog"] },
  { path: "/admin/operaciones", capabilities: ["shop-orders"] },
  { path: "/admin/crm/leads", capabilities: ["crm-leads"] },
  { path: "/admin/crm/presupuestos", capabilities: ["crm-quotes"] },
  { path: "/admin/crm/reservas", capabilities: ["shop-orders"] },
  { path: "/admin/tienda", capabilities: ["shop-orders"] },
  { path: "/admin/contabilidad", capabilities: ["bill-reports"] },
  { path: "/admin/contabilidad/caja", capabilities: ["bill-cash"] },
  // La misma pantalla que /admin/marketing/cupones (Pipeline de Cupones): el servidor (router ticketing) solo la
  // sirve con «Cupones y plataformas»; con solo códigos de descuento se abría vacía y con las consultas denegadas
  { path: "/admin/marketing", capabilities: ["deals-coupons"] },
  { path: "/admin/marketing/plataformas", capabilities: ["deals-coupons"] },
  { path: "/admin/marketing/codigos-descuento", capabilities: ["shop-coupons"] },
  { path: "/admin/fiscal", capabilities: ["travel-net"] },
  { path: "/admin/partners", capabilities: ["supplier-settlements"] },
  { path: "/admin/onboarding", capabilities: ["admin-panel"] },
  // Contratos y firma electrónica: lista, ficha (/admin/contratos/<id>) y plantillas
  { path: "/admin/contratos", capabilities: ["contracts-esign"] },
  // Pantallas que enlaza el menú Business y que ya se abrían por su ruta con estas capacidades: la entrada del menú
  // solo aparece con la capacidad Business, pero la ruta sigue abierta como hasta ahora
  { path: "/admin/operaciones/calendario", capabilities: ["shop-orders"] },
  { path: "/admin/operaciones/reservas", capabilities: ["shop-orders"] },
  { path: "/admin/contabilidad/gastos", capabilities: ["bill-reports"] },
  { path: "/admin/contabilidad/gastos/proveedores", capabilities: ["bill-reports"] },
  { path: "/admin/contabilidad/gastos/recurrentes", capabilities: ["bill-reports"] },
  { path: "/admin/contabilidad/gastos/categorias", capabilities: ["bill-reports"] },
  { path: "/admin/contabilidad/gastos/centros-coste", capabilities: ["bill-reports"] },
  { path: "/admin/contabilidad/cuenta-resultados", capabilities: ["bill-reports"] },
  // «Abrir Integraciones» del asistente de WhatsApp Business: la empresa con ese módulo (aunque esté pendiente de configurar)
  // y sin plan de pasarela de pago llegaba a «No incluido en tu plan». La pantalla solo enseña lo que su licencia sirve
  // (el servidor filtra la lista) y, sin plan general, la página la acota al servicio pedido (focusIntegration)
  { path: "/admin/configuracion/integraciones", capabilities: ["whatsapp-ai"] },
];

/** Ruta del panel → capacidades que la licencian (unión si varias entradas comparten ruta). */
function buildRouteCapabilities(): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  const add = (href: string, caps?: string[]) => {
    if (!caps || caps.length === 0) return;
    const p = pathOf(href);
    const set = map.get(p) ?? new Set<string>();
    for (const c of caps) set.add(c);
    map.set(p, set);
  };
  for (const section of TASK_NAV) {
    for (const item of section.items) {
      add(item.href, item.capabilities);
      for (const ch of item.children ?? []) add(ch.href, ch.capabilities ?? item.capabilities);
    }
  }
  for (const r of EXTRA_ROUTE_CAPABILITIES) add(r.path, r.capabilities);
  // Extensiones del Core: se bloquean aunque el servidor aún no haya respondido
  for (const r of CORE_EXTENSION_ROUTES) add(r.path, r.capabilities);
  return map;
}
const ROUTE_CAPABILITIES = buildRouteCapabilities();

/** Dominio propio: la administración de cualquier empresa puede buscar y contratar un dominio, tenga el plan que tenga. */
const OPEN_ROUTES: ReadonlySet<string> = new Set(["/admin/configuracion/dominios"]);

/** Tabla de rutas con las de extensiones que da el servidor (`panel.navigation.routes`). */
function routeTable(extra?: readonly PanelRoute[]): Map<string, Set<string>> {
  if (!extra?.length) return ROUTE_CAPABILITIES;
  const map = new Map(Array.from(ROUTE_CAPABILITIES, ([k, v]) => [k, new Set(v)] as [string, Set<string>]));
  for (const r of extra) {
    if (!r.capabilities?.length) continue;
    const p = pathOf(r.path);
    const set = map.get(p) ?? new Set<string>();
    for (const c of r.capabilities) set.add(c);
    map.set(p, set);
  }
  return map;
}

/**
 * Capacidades que licencian una ruta del panel: la entrada más específica que la contiene
 * (`/admin/personal/empleados/7` → la de `/admin/personal`). null = la ruta no depende de
 * ninguna capacidad (inicio, suscripción, ayuda, mi cuenta, dominio propio…). `extensionRoutes`: rutas de
 * extensiones que da el servidor (las del Core ya están en la tabla).
 */
export function routeCapabilities(pathname: string, extensionRoutes?: readonly PanelRoute[]): string[] | null {
  const table = routeTable(extensionRoutes);
  let p = pathOf(pathname);
  // Abiertas a cualquier plan: sin esto heredarían la capacidad de la pantalla que las contiene
  if (OPEN_ROUTES.has(p)) return null;
  while (p.startsWith("/admin/")) {
    const caps = table.get(p);
    if (caps) return Array.from(caps);
    p = p.slice(0, p.lastIndexOf("/"));
  }
  return null;
}

/**
 * Acceso a una ruta del panel con el menú por tareas: "allowed" (contratada o sin capacidad),
 * "read_only" (se ve sin poder modificar), "pending_setup" (contratada y pendiente de configurar: se abre para
 * configurarla) o "not_included" (no contratada: se muestra «No incluido en tu plan»). Solo presentación: el servidor
 * sigue autorizando cada operación.
 */
export function routeAccess(
  pathname: string,
  capabilityState: (id: string) => "active" | "read_only" | null,
  extensionRoutes?: readonly PanelRoute[],
  setupPending?: (id: string) => boolean,
): "allowed" | "read_only" | "pending_setup" | "not_included" {
  const caps = routeCapabilities(pathname, extensionRoutes);
  if (!caps) return "allowed";
  let readOnly = false;
  let pending = false;
  for (const c of caps) {
    const s = capabilityState(c);
    if (s === "active") return "allowed";
    if (s === "read_only") readOnly = true;
    else if (setupPending?.(c)) pending = true;
  }
  return readOnly ? "read_only" : pending ? "pending_setup" : "not_included";
}

/**
 * Módulos Connect con pantalla propia de configuración (tienen consultas en SETUP_QUERIES del servidor). El resto,
 * pendientes, muestran «Pendiente de activación» en lugar de abrir una pantalla que solo recibiría rechazos.
 */
export const CONNECT_SETUP_SCREENS: ReadonlySet<string> = new Set(["whatsapp-ai", "email-campaigns", "voice-ai", "phone", "reception-ai", "ads-manager", "seo-control", "copilot-advanced"]);

/** Pantallas que ya enseñan su estado de configuración en la cabecera del módulo (sin banda del panel). */
export const MODULE_HEADER_ROUTES: ReadonlySet<string> = new Set(["/admin/atencion-comercial/whatsapp-business", "/admin/marketing/campanas", "/admin/marketing/brevo", "/admin/atencion-comercial/recepcionista"]);

/** Página para ampliar la empresa con módulos y extras. */
export const UPGRADE_PATH = "/admin/ampliar";

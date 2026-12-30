/**
 * Aplicación de licencias por capacidad a las rutas tRPC existentes del Core.
 *
 * Cada ruta se asocia a la capacidad del catálogo que la licencia. La clave puede ser el procedimiento
 * completo (`reservations.createAndPay`), un sub-router (`crm.invoices`) o el namespace (`crm`):
 * gana la más específica. Las consultas (GET) se permiten en `read_only`; las mutaciones (POST)
 * exigen la capacidad activa. Lo no listado no se comprueba aquí (auth, públicos, sistema). En modo
 * `single` no se aplica.
 */
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { procedureNames } from "../modules/routeGuard";
import type { CapabilityAccess } from "./access";
import { opsLog } from "../ops/log";
import { recordFailure } from "../ops/failureAlerts";
import { extensionCapabilityRoutes } from "../modules/panelNavigation";
import { setupAllowed } from "./setupAccess";

/** procedimiento, sub-router o namespace tRPC → capacidad (ids de server/catalog/capabilities.ts). */
export const TRPC_ROUTER_CAPABILITIES: Record<string, string> = {
  // Essential (todos los planes): CRM, ecommerce, CMS, facturación, administración
  crm: "crm-leads",
  "crm.clients": "crm-contacts",
  "crm.leads": "crm-leads",
  "crm.leadSources": "crm-leads",
  "crm.pipeline": "crm-leads",
  "crm.quotes": "crm-quotes",
  "crm.paymentPlans": "crm-quotes",
  "crm.timeline": "crm-quotes",
  "crm.products": "shop-catalog",
  "crm.catalog": "shop-catalog",
  "crm.reservations": "shop-orders",
  "crm.invoices": "bill-invoices",
  "crm.pendingPayments": "bill-payments",
  proposals: "crm-quotes",
  commercialFollowup: "crm-tasks",
  crmTags: "crm-tags",
  crmTasks: "crm-tasks",
  // Business: embudo configurable (etapas, tablero y previsión); Essential sigue con crm.pipeline y crm.leads
  crmFunnel: "crm-funnel-advanced",
  // Business: reglas de precios (gestión y simulación); su aplicación al cobrar la comprueba pricingRulesDb
  pricingRules: "pricing-rules",
  // Business: roles personalizados (los procedimientos lo comprueban además en el servidor)
  customRoles: "roles-custom",
  // Sedes: la principal la ve cualquier plan (admin-panel); añadir, filtrar y asignar exigen multi-site en cada procedimiento
  sites: "admin-panel",
  // Business: inventario y existencias (los procedimientos lo comprueban además); el descuento al vender lo decide inventoryDb
  inventory: "inventory-basic",
  // Social Token Net · Comunidades: panel y área de miembros (los procedimientos lo comprueban además)
  communities: "social-token-net",
  // Social Token Net · Tokens internos: programa de puntos (los procedimientos lo comprueban además); la emisión al vender la decide loyaltyDb
  loyalty: "social-token-net-tokens",
  // Social Token Net Complete: integración de comunidades y puntos (los procedimientos exigen además las dos capacidades)
  socialNet: "social-token-net-tokens",
  products: "shop-catalog",
  packs: "shop-catalog",
  timeSlots: "shop-catalog",
  reservations: "shop-orders",
  "reservations.createAndPay": "shop-checkout",
  "reservations.cartCheckout": "shop-checkout",
  bookings: "shop-orders",
  cancellations: "shop-orders",
  discounts: "shop-coupons",
  cms: "cms-editor",
  // ES-049: herramientas de Studio para agentes de IA (misma licencia que el editor; `studioAgent.read` es consulta, `studioAgent.write` es mutación)
  studioAgent: "cms-editor",
  // ES-049: pantalla «Conexiones de IA» (interruptores, conexiones y auditoría): misma licencia que el editor
  mcpConnections: "cms-editor",
  // Redirecciones 301 de la web pública (mismo editor de contenidos)
  redirects: "cms-editor",
  // Blog, también su parte pública: sin contratar no se sirve; en solo lectura se sigue leyendo
  blog: "cms-blog",
  homeModules: "cms-editor",
  gallery: "cms-editor",
  accounting: "bill-reports",
  documentNumbers: "bill-series",
  tpv: "bill-cash",
  cashRegister: "bill-cash",
  // Elephant Connect · TPV Advanced: arqueos, turnos, entregas, autorizaciones, auditoría e informes (los procedimientos la comprueban también)
  tpvAdvanced: "pos-advanced",
  emailTemplates: "comms-email",
  emailCommunications: "auto-basic",
  admin: "admin-users",
  config: "admin-panel",
  onboarding: "admin-panel",
  notifications: "admin-panel",
  // Asistente inicial: en solo lectura (prueba vencida) no se reconfigura
  setupWizard: "admin-panel",
  // Portada del panel: cada fuente comprueba además su propia capacidad (coreHomeDb.ts)
  coreHome: "admin-panel",
  // Elephant Connect y extras
  hr: "people-hr",
  // Lecturas heredadas de la ficha de empleado (datos personales, documentos y nóminas): misma licencia que Personal
  "operations.monitors": "people-hr",
  gestoria: "tax-filings",
  fiscalAudit: "tax-filings",
  bankMovements: "bank-import-pos",
  // Puesta en marcha de Finance Sync: extracto, datáfono, buzón de tickets y primera conciliación
  financeSync: "bank-import-pos",
  cardTerminalOperations: "bank-import-pos",
  cardTerminalBatches: "bank-import-pos",
  vapiCalls: "voice-ai",
  // Elephant Voice · puesta en marcha del asistente de Vapi (los procedimientos la comprueban también)
  voiceSetup: "voice-ai",
  ghlInbox: "whatsapp-ai",
  ticketing: "deals-coupons",
  suppliers: "supplier-settlements",
  supplierPortal: "supplier-settlements",
  settlements: "supplier-settlements",
  partners: "supplier-settlements",
  // Elephant Connect · Campaigns: conector de Brevo con la cuenta propia de la empresa
  brevoMarketing: "email-campaigns",
  // Elephant Connect · GEO Control: visibilidad de la marca en los motores de IA generativa (los procedimientos la comprueban también)
  geoControl: "geo-control",
  // Venta multicanal: canales externos, cupos, ventas de canal y conciliación (los procedimientos la comprueban también)
  multichannel: "multichannel",
  // Elephant Connect · SEO Control: palabras clave, posiciones, auditoría on-page y reseñas (los procedimientos la comprueban también)
  seoControl: "seo-control",
  // Elephant Connect · Ads Manager: inversión y resultados de Meta Ads y Google Ads con las ventas (los procedimientos la comprueban también)
  adsManager: "ads-manager",
  // Extra · Contabilidad general: libro diario, mayor, balances y asientos automáticos de la empresa (los procedimientos la comprueban también)
  accountingGeneral: "accounting-general",
  // `marketingPack` (resumen del Paquete Marketing) no está aquí a propósito: basta CUALQUIERA de sus cuatro capacidades y
  // esta tabla solo admite una; lo comprueba server/marketingPack.ts bloque a bloque (sin ninguna, 403)
  // Elephant Connect · Reception AI: recepcionista virtual con IA (voz con el Vapi de la empresa y chat web; los procedimientos la comprueban también)
  receptionAi: "reception-ai",
  // Elephant Knowledge: exige el derecho derivado de cualquier función de IA (shared/knowledgeAccess.ts)
  knowledge: "knowledge",
  // Elephant Connect · WhatsApp AI: WhatsApp Cloud API con el número de la empresa y respuestas con IA (los procedimientos la comprueban también)
  whatsappCloud: "whatsapp-ai",
  // Elephant Connect · Copilot avanzado: asistente de IA con herramientas de solo lectura del Core (los procedimientos la comprueban también)
  copilot: "copilot-advanced",
  // Elephant Connect · Automatizaciones avanzadas: reglas, secuencias y su historial (los procedimientos la comprueban también)
  automations: "automations-advanced",
  // Correo transaccional con el Postmark propio de la empresa (notificaciones por email, incluidas en Essential)
  postmarkTenant: "comms-email",
  // Elephant Net
  reav: "travel-net",
  // Travel Net: expedientes, servicios, márgenes, proveedores y operaciones
  travel: "travel-net",
  // Informes comerciales de Travel Net (los de Restaurant y Care Net los declara su manifiesto; los de Ski Net, por sede)
  travelReports: "travel-net",
  // Restaurant Net · sala, carta y comandas (también lo declara el manifiesto del módulo de restaurantes)
  restaurantNet: "restaurant-net",
  // Care Net · bonos y reservas de SPA (también lo declara el manifiesto del módulo de SPA)
  careNet: "care-net",
  // Life Net · hogar, miembros, agenda, tareas y seguimiento (los procedimientos exigen además ser miembro con acceso)
  lifeNet: "life-net",
  // Contratos y firma electrónica: plantillas, contratos, envío a firma y PDF firmado (los procedimientos lo comprueban además)
  contractsEsign: "contracts-esign",
};

/**
 * Procedimientos públicos dentro de un namespace licenciado: los lee la web de cada empresa (aviso de cookies,
 * contacto…) y no exigen capacidad, como el resto de lo público.
 */
export const PUBLIC_PROCEDURES: ReadonlySet<string> = new Set(["config.getPublicSettings", "whatsappCloud.permissions"]);

/** Capacidad que licencia un procedimiento: procedimiento completo, después sub-router, después namespace. */
export function capabilityForProcedure(proc: string, map: Record<string, string> = TRPC_ROUTER_CAPABILITIES): string | undefined {
  if (PUBLIC_PROCEDURES.has(proc)) return undefined;
  const parts = proc.split(".");
  return map[proc] ?? (parts.length > 2 ? map[`${parts[0]}.${parts[1]}`] : undefined) ?? map[parts[0]];
}

/**
 * Sin mapa explícito se usa TRPC_ROUTER_CAPABILITIES completado con los namespaces que declaran las extensiones en
 * su manifiesto (`panel.api`, contrato 1.2); la tabla fija gana si ambas definen el mismo.
 */
export function capabilityRouteGuard(getAccess: () => CapabilityAccess, map?: Record<string, string>): RequestHandler {
  let routes: Record<string, string> | null = map ?? null;
  return async (req: Request, res: Response, next: NextFunction) => {
    routes ??= { ...extensionCapabilityRoutes(), ...TRPC_ROUTER_CAPABILITIES };
    // capacidad → ¿todos los procedimientos de la llamada que la necesitan se abren con la licencia pendiente de configurar?
    const needed = new Map<string, boolean>();
    // tRPC por HTTP: las consultas van por GET y las mutaciones por POST
    const write = req.method !== "GET" && req.method !== "HEAD";
    for (const proc of procedureNames(req.path ?? req.url ?? "")) {
      const cap = capabilityForProcedure(proc, routes);
      if (cap) needed.set(cap, (needed.get(cap) ?? true) && setupAllowed(cap, proc, write ? "mutation" : "query"));
    }
    if (needed.size === 0) return next();
    try {
      const access = getAccess();
      for (const [cap, setup] of Array.from(needed)) {
        const d = await access.check(cap, { write, setup });
        if (!d.allowed) {
          opsLog("warn", "Licensing", "capability_denied", { capability: cap, status: d.status ?? null, write });
          res.status(403).json({ error: { json: { message: d.reason, code: -32003, data: { code: "FORBIDDEN", httpStatus: 403, capability: cap, status: d.status } } } });
          return;
        }
      }
      next();
    } catch {
      opsLog("error", "Licensing", "capability_check_failed", { write });
      recordFailure("licensing.check_failed");
      res.status(503).json({ error: { json: { message: "No se pudo verificar la licencia", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 503 } } } });
    }
  };
}

/**
 * connect.* — Elephant Connect («Amplía tu empresa») en el panel: el catálogo con el estado de cada módulo para la
 * empresa de la SESIÓN (licencias reales del registro) y si esta persona puede contratar en línea.
 *
 * La compra reutiliza `subscription.purchasePreview` → `purchase` → `purchaseStatus` (idempotente por clave, importes
 * del plano de control y activación solo con el cobro verificado). No está en TRPC_ROUTER_CAPABILITIES: ver qué se
 * puede ampliar tiene que funcionar sin el módulo contratado.
 *
 * `connect.request`: «Solicitar información» y «Me interesa». Si el plano de control acepta solicitudes, crea una
 * oportunidad en su CRM con la identidad del usuario de la sesión; si aún no las acepta (404), «Solicitar
 * información» abre una incidencia de soporte como hasta ahora y «Me interesa» no está disponible. La respuesta dice
 * lo que ha pasado DE VERDAD (`via`), para que el panel no prometa otra cosa.
 */
import { resolveShelves, type ConnectShelf } from "../../shared/connectShelves";
import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { getTenantId, getTenantMode } from "../_core/tenant";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { opsLog } from "../_core/ops/log";
import { CommerceError, commerceClientFromEnv } from "../commerceClient";
import { PANEL_ROLES } from "../subscriptionDb";
import { buildSubscriptionOverview, safeUpgradeUrl } from "../subscriptionOverview";
import { isCorporateInternal } from "../_core/licenseClass/access";
import { resolveSupportContact } from "../supportContact";
import { isTrialTenant } from "../trialPayments";
import { MODULE_PURCHASE_PLANS, SELF_SERVICE_PLANS } from "../stripe/catalog";
import { buildConnectCatalog, type ChannelCatalogItem, type ConnectItem } from "../connectMarketplace";
import { corporateChannelItems } from "../connectCorporateCatalog";
import { corporateStateOf } from "../../shared/connectCorporate";
import { readinessOf, serviceReady } from "../../shared/connectReadiness";
import { integrationHealth } from "../_core/credentials/health";
import { isInternalPilot } from "../internalTenants/pilots";
import { advertisesRequests, parseMarketplaceHeaders, parseMarketplaceInternal, parseMarketplaceShelves, parseMarketplaceRoot } from "../connectCard";
import { brandHeaders, checkoutViaFor, conversionPlanFor, type ConnectBrandHeaders, type ConnectConversionView, type PurchaseBlock } from "../../shared/connectMarketplace";
import { CONNECT_EVENT_TYPES, autoplayDelay, resolveSlides, type ActivationRetryOutcome, type ResolvedSlide } from "../../shared/connectShowcase";
import { acceptEvents, forwardEvents, navOpenPathResolver, openPathResolver } from "../connectShowcase";
import { TASK_NAV } from "../../shared/adminNav";
import { panelExtensionSources } from "../_core/modules/panelNavigation";
import { getModuleAccess } from "../_core/modules/runtime";

export interface ConnectCatalogView {
  /**
   * Solo la empresa corporativa interna: el MISMO marketplace sin compra (la acción de cada producto es corporativa y la
   * activación vive en el CRM). Ausente en una empresa comercial: nada cambia para ella.
   */
  corporate?: { canManage: boolean };
  /** false: fuera de multiempresa (la página lo explica y ofrece contacto). En multiempresa, sin canal es un error. */
  available: boolean;
  purchasesEnabled: boolean;
  /** Esta persona puede contratar en línea ahora mismo. */
  canPurchase: boolean;
  /** Por qué no (null si puede). */
  purchaseBlock: PurchaseBlock;
  /** Esta persona puede «Reintentar» una activación fallida (solo la administración, como la compra). */
  canRetryActivation: boolean;
  plan: { key: string; name: string } | null;
  items: ConnectItem[];
  upgradeUrl: string | null;
  supportEmail: string | null;
  /** Se pueden enviar solicitudes al equipo desde el panel (oportunidad en el CRM o, si no, soporte). */
  requestsEnabled: boolean;
  /** El plano de control acepta solicitudes como oportunidad del CRM: hay «Me interesa» para lo que está por llegar. */
  interestEnabled: boolean;
  /** Cabeceras de Elephant Connect y Elephant Net (del catálogo central o, si no vienen, las de siempre). */
  brands: ConnectBrandHeaders;
  /** Familias comerciales del escaparate, en su orden (las publicadas en el CRM y, detrás, las de partida). */
  shelves: ConnectShelf[];
  /** Diapositivas del carrusel publicadas por el canal (ya comprobadas contra el catálogo de la empresa). */
  slides: ResolvedSlide[];
  /** Pausa entre diapositivas (ms); 0 = sin rotación automática. */
  autoplayMs: number;
  /** Alta desde la prueba (solo administración en prueba; null si no aplica): los módulos se contratan con el plan. */
  conversion: ConnectConversionView | null;
}

/** Ruta real de cada módulo instalado (portada de su entrada de menú). Si algo falla, sin «Abrir módulo». */
export function moduleOpenPath(role: string): (capabilities: string[]) => string | null {
  try {
    const byManifest = openPathResolver(panelExtensionSources().map((s) => ({ capability: s.capability, panel: s.manifest.panel ?? null })));
    const byNav = navOpenPathResolver(TASK_NAV, role);
    return (caps) => byManifest(caps) ?? byNav(caps);
  } catch {
    return () => null;
  }
}

/**
 * Lo que ha pasado de verdad: `lead` (oportunidad en el CRM: creada, la misma repetida o ya había una abierta, con su
 * referencia) o `ticket` (incidencia de soporte, cuando el plano de control aún no acepta solicitudes o es un aviso
 * sobre algo ya contratado).
 */
export type ConnectRequestResult =
  | { via: "lead"; outcome: "created" | "replayed" | "duplicate"; reference: string | null; email: string; progress?: string; assisted?: true }
  | { via: "ticket"; email: string };

/** Errores del canal de solicitudes en palabras de la persona (nunca el texto técnico del servicio). */
const REQUEST_ERRORS: Record<number, { code: TRPCError["code"]; message: string }> = {
  400: { code: "BAD_REQUEST", message: "No hemos podido enviar la solicitud: revisa el mensaje e inténtalo de nuevo." },
  403: { code: "FORBIDDEN", message: "Ahora mismo no se pueden enviar solicitudes desde el panel. Escríbenos y te ayudamos." },
  404: { code: "NOT_FOUND", message: "Este producto ya no está disponible en tu catálogo." },
  409: { code: "CONFLICT", message: "Esta solicitud no encaja con el estado actual del producto. Recarga la página e inténtalo de nuevo." },
};

/** Errores propios de la solicitud asistida: se muestra el texto del plano de control, que dice qué hacer. */
const ASSISTED_ERRORS: Record<string, TRPCError["code"]> = { no_contact: "CONFLICT", assisted_forbidden: "FORBIDDEN", assisted_unavailable: "PRECONDITION_FAILED" };

const OUTCOMES = ["created", "replayed", "duplicate"] as const;
function leadResult(raw: unknown, email: string, assisted = false): ConnectRequestResult {
  const r = (raw && typeof raw === "object" ? raw : {}) as { outcome?: unknown; reference?: unknown; progress?: unknown; contactEmail?: unknown };
  // Solicitud asistida: el contacto es el de la ficha de la empresa en el CRM (lo resuelve el plano de control)
  if (assisted) email = typeof r.contactEmail === "string" && z.string().email().safeParse(r.contactEmail).success ? r.contactEmail : "";
  const outcome = (OUTCOMES as readonly unknown[]).includes(r.outcome) ? (r.outcome as (typeof OUTCOMES)[number]) : "created";
  const reference = typeof r.reference === "string" && /^[A-Za-z0-9-]{1,40}$/.test(r.reference) ? r.reference : null;
  // Estado de la contratación que ya estaba en curso (expediente o solicitud), en texto del plano de control
  const progress = typeof r.progress === "string" && r.progress.trim() ? r.progress.trim().slice(0, 160) : null;
  return { via: "lead", outcome, reference, email, ...(progress ? { progress } : {}), ...(assisted ? { assisted: true as const } : {}) };
}

/**
 * Sesión de soporte delegado (usuario sintético, sin correo propio): la solicitud comercial es ASISTIDA, en nombre de
 * la empresa. El plano de control comprueba la concesión (vigente, de esta empresa y con modificación), toma el
 * contacto de la ficha de la empresa y deja constancia del operador. No es aceptación contractual ni autoriza cargos.
 */
function supportAssist(u: unknown): { grantId: string; readOnly: boolean } | null {
  const x = (u ?? {}) as { loginMethod?: unknown; supportGrantId?: unknown; supportReadOnly?: unknown };
  return x.loginMethod === "support" && typeof x.supportGrantId === "string" ? { grantId: x.supportGrantId, readOnly: x.supportReadOnly !== false } : null;
}

/**
 * ¿Acepta el plano de control solicitudes? Lo anuncia el catálogo o lo sabemos por la última llamada (correcta → sí;
 * 404 → no, durante unos minutos, para volver a probar cuando se publique).
 */
const NO_REQUESTS_TTL_MS = 10 * 60_000;
let requestsProbe: { supported: boolean; at: number } | null = null;
export function _resetConnectRequestsProbeForTests() {
  requestsProbe = null;
}
const knownUnsupported = () => !!requestsProbe && !requestsProbe.supported && Date.now() - requestsProbe.at < NO_REQUESTS_TTL_MS;
const knownSupported = () => !!requestsProbe?.supported;

const TRPC_CODE: Record<number, TRPCError["code"]> = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 503: "PRECONDITION_FAILED" };

/** «Reintentar» la activación: lo que ha pasado, en palabras de la persona. */
export const RETRY_MESSAGES: Record<ActivationRetryOutcome, string> = {
  active: "Listo: el módulo ya está activo.",
  resumed: "Hemos reanudado la activación. Te avisamos aquí en cuanto termine.",
  in_progress: "La activación ya está en marcha. Te avisamos aquí en cuanto termine.",
};
export const RETRY_ERRORS: Record<number, { code: TRPCError["code"]; message: string }> = {
  404: { code: "NOT_FOUND", message: "No encontramos ninguna activación de este módulo para tu empresa. Recarga la página." },
  409: { code: "CONFLICT", message: "No hay nada que reintentar: la activación ya terminó o no tiene pasos pendientes. Recarga la página y, si sigue igual, escríbenos." },
  429: { code: "TOO_MANY_REQUESTS", message: "Ya lo has intentado hace muy poco. Espera unos minutos antes de volver a reintentar." },
};

/** La empresa corporativa interna no hace solicitudes comerciales a su propio CRM ni reintenta activaciones comerciales: lo veta el servidor. */
async function denyInCorporate(): Promise<void> {
  if (getTenantMode() === "multi" && (await isCorporateInternal())) throw new TRPCError({ code: "FORBIDDEN", message: "La empresa corporativa interna no hace solicitudes comerciales: activa y gestiona los productos desde Mi Big Elephant." });
}

export const connectRouter = router({
  catalog: protectedProcedure.query(async ({ ctx }): Promise<ConnectCatalogView> => {
    const role = String(ctx.user.role);
    if (!(PANEL_ROLES as readonly string[]).includes(role)) throw new TRPCError({ code: "FORBIDDEN" });
    const upgradeUrl = process.env.ELEPHANT_PRICING_URL ?? process.env.CP_TRIAL_PRICING_URL ?? null;
    const supportEmail = (await resolveSupportContact().catch(() => ({ email: null }))).email;
    const client = commerceClientFromEnv();
    const base = { upgradeUrl: safeUpgradeUrl(upgradeUrl), supportEmail };
    // La empresa corporativa interna usa el mismo marketplace: sin compra, con acciones corporativas (shared/connectCorporate.ts)
    const corporate = getTenantMode() === "multi" && (await isCorporateInternal());
    // Gestionar módulos: el permiso corporativo de la sesión (si entró por Mi Big Elephant) o, sin él, ser administración
    const canManage = corporate && (ctx.corporate ? ctx.corporate.caps.has("modules.manage") : role === "admin");
    if (getTenantMode() !== "multi") {
      return { available: false, purchasesEnabled: false, canPurchase: false, purchaseBlock: "unavailable", canRetryActivation: false, plan: null, items: [], requestsEnabled: false, interestEnabled: false, brands: brandHeaders(null), shelves: resolveShelves(), slides: [], autoplayMs: autoplayDelay(null), conversion: null, ...base };
    }
    // En multiempresa el catálogo existe siempre: sin canal con el plano de control es una avería (configuración del
    // Core), no un catálogo vacío. Se devuelve un error recuperable para que la página ofrezca reintentar.
    if (!client) {
      opsLog("error", "Connect", "catalog_channel_missing", { tenantId: getTenantId() });
      throw new TRPCError({ code: "SERVICE_UNAVAILABLE", message: "El catálogo no está disponible en este momento. Inténtalo de nuevo en unos minutos." });
    }
    const access = getCapabilityAccess();
    try {
      const tenantId = getTenantId();
      const [rawCatalog, grants] = await Promise.all([client.catalog(tenantId) as Promise<{ purchasesEnabled: boolean; customTerms?: boolean; authorized?: boolean; items: ChannelCatalogItem[]; marketplace?: unknown }>, access.list(tenantId)]);
      // Empresa interna: la oferta corporativa del mismo catálogo (sin planes base ni ampliaciones; con Elephant Studio)
      const catalog = corporate ? { ...rawCatalog, items: corporateChannelItems(rawCatalog.items, parseMarketplaceInternal(rawCatalog.marketplace)) } : rawCatalog;
      const now = access.currentTime();
      const overview = buildSubscriptionOverview({ mode: "multi", enforcing: access.enforcing(), grants, now });
      const currentPlan = overview.plan?.key ?? null;
      // Los módulos se compran en línea con Essential, Business y Enterprise (el plano de control rechaza el resto); el plan Enterprise, con su gestor
      // Con condiciones personalizadas la compra no depende del plan
      const selfService = (MODULE_PURCHASE_PLANS as readonly string[]).includes(currentPlan ?? "") || catalog.authorized === true;
      // Soporte: el servidor veta la compra (server/_core/support/policy.ts), así que tampoco se ofrece
      const purchaseBlock: PurchaseBlock = corporate ? "unavailable" : supportAssist(ctx.user) ? "support" : role !== "admin" ? "role" : (await isTrialTenant()) ? "trial" : !selfService ? "plan" : catalog.customTerms === true ? "custom_terms" : !catalog.purchasesEnabled ? "closed" : null;
      // En la prueba (ya implica administración) los módulos se contratan en el alta, con el plan, si el plano de
      // control la ofrece (la misma consulta que `subscription.conversionStatus`; si falla, no se promete)
      const conversion: ConnectConversionView | null =
        purchaseBlock === "trial" ? { enabled: (await Promise.resolve().then(() => client.conversionStatus()).catch(() => null))?.enabled === true, plan: currentPlan } : null;
      // Módulos con licencia vigente (fila de módulo o capacidad que lo concede): evita ofrecer lo que ya se tiene
      const licensedModules = (await getModuleAccess().isModuleAvailable("learning", tenantId).catch(() => false)) ? ["learning"] : [];
      const items0 = buildConnectCatalog(catalog, grants, now, currentPlan, moduleOpenPath(role), { enforcing: access.enforcing(), licensedModules }).map((i) => {
        const conversionPlan = conversion?.enabled ? conversionPlanFor(i, { currentPlan, selfServicePlans: SELF_SERVICE_PLANS }) : null;
        const checkoutVia = checkoutViaFor(i, { purchaseBlock, conversionEnabled: !!conversion?.enabled, conversionPlan });
        return { ...i, checkoutVia, conversionPlan: checkoutVia === "conversion" ? conversionPlan : null };
      });
      // Empresa interna: el estado refleja su licencia (piloto interno, dependencias...), no el estado comercial de los clientes
      // Estado real de los conectores (solo lectura): una licencia concedida no basta para decir «Activo»
      const health = corporate ? await integrationHealth().then((h) => (h.available ? h.providers : null)).catch(() => null) : null;
      const activeKeys = new Set(items0.filter((i) => i.state === "active" || i.state === "pending_setup").map((i) => i.key));
      const items = corporate
        ? items0.map((i) => {
            const r = corporateStateOf({ key: i.key, state: i.state, dependencies: i.dependencies.map((d) => d.key), technical: (catalog.items.find((c) => c.key === i.key) as { technicalStatus?: string } | undefined)?.technicalStatus ?? null, serviceReady: serviceReady(readinessOf(catalog.items.find((c) => c.key === i.key)?.capabilities ?? [], health, { display: true })), commercialStatus: i.commercialStatus }, isInternalPilot(i.key), (k) => activeKeys.has(k));
            return { ...i, state: r.state, corporateLabel: r.label, corporateKind: r.kind };
          })
        : items0;
      const interestEnabled = !knownUnsupported() && (advertisesRequests(catalog) || knownSupported());
      const showcase = parseMarketplaceRoot(catalog.marketplace);
      return {
        available: true,
        ...(corporate ? { corporate: { canManage } } : {}),
        purchasesEnabled: corporate ? false : catalog.purchasesEnabled,
        canPurchase: purchaseBlock === null,
        purchaseBlock,
        canRetryActivation: role === "admin" && !corporate,
        plan: overview.plan,
        items,
        // La empresa interna no manda solicitudes comerciales a su propio CRM
        requestsEnabled: !corporate,
        interestEnabled: corporate ? false : interestEnabled,
        brands: brandHeaders(parseMarketplaceHeaders(catalog.marketplace)),
        shelves: resolveShelves(parseMarketplaceShelves(catalog.marketplace)),
        slides: resolveSlides(showcase.slides, { items, canPurchase: purchaseBlock === null, now: Date.now() }),
        autoplayMs: autoplayDelay(showcase.autoplayMs),
        conversion,
        ...base,
      };
    } catch (e) {
      opsLog("error", "Connect", "catalog_failed", { tenantId: getTenantId(), error: e instanceof Error ? e.message.slice(0, 200) : "desconocido" });
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "No se pudo consultar el catálogo. Inténtalo de nuevo en unos minutos." });
    }
  }),

  /**
   * Medición del marketplace (vistas de tarjetas, fichas y diapositivas, clics y contrataciones). Sin datos
   * personales; deduplicada por sesión; nunca falla para la persona (si el canal no la recibe, se ignora).
   */
  track: protectedProcedure
    .input(
      z
        .object({
          events: z
            .array(
              z
                .object({
                  id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
                  type: z.enum(CONNECT_EVENT_TYPES),
                  productKey: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/).optional(),
                  slideId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
                  at: z.string().datetime(),
                })
                .strict(),
            )
            .max(50),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }): Promise<{ accepted: number }> => {
      if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
      if (getTenantMode() !== "multi") return { accepted: 0 };
      const client = commerceClientFromEnv();
      const tenantId = getTenantId();
      const now = Date.now();
      // La sesión se identifica en memoria (empresa + persona) y nunca se envía al canal
      const scope = crypto.createHash("sha256").update(`${tenantId}|${ctx.user.id}`).digest("hex").slice(0, 24);
      const events = acceptEvents(scope, input.events, now);
      await forwardEvents(client, tenantId, events, now);
      return { accepted: events.length };
    }),

  /**
   * «Solicitar información» (`info`), «Me interesa» (`waitlist`) o aviso sobre algo ya contratado (`contact`, siempre
   * por soporte) de un producto del catálogo. Sin cargos.
   */
  request: protectedProcedure
    .input(z.object({ key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/), type: z.enum(["info", "waitlist", "contact", "implementation"]), message: z.string().trim().max(2000).optional() }).strict())
    .mutation(async ({ ctx, input }): Promise<ConnectRequestResult> => {
      if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
      await denyInCorporate();
      const client = commerceClientFromEnv();
      if (getTenantMode() !== "multi" || !client) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Las solicitudes desde el panel no están disponibles: escríbenos por correo." });
      const assist = supportAssist(ctx.user);
      // Defensa en profundidad (el borde HTTP ya rechaza cualquier modificación de un acceso de solo lectura)
      if (assist?.readOnly) throw new TRPCError({ code: "FORBIDDEN", message: "Un acceso de soporte de solo lectura no puede registrar solicitudes comerciales." });
      // Una consulta sobre lo ya contratado abre una incidencia a nombre de una persona de la empresa: no la abre el soporte
      if (assist && input.type === "contact") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "En modo soporte las consultas sobre lo contratado se registran desde el CRM de Big Elephant." });
      const email = assist ? "" : typeof ctx.user.email === "string" ? ctx.user.email.trim() : "";
      if (!assist && !z.string().email().safeParse(email).success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu usuario no tiene un correo válido para que podamos responderte." });
      const name = (typeof ctx.user.name === "string" && ctx.user.name.trim()) || email;
      const tenantId = getTenantId();
      const message = input.message || undefined;
      try {
        // Solo productos del catálogo publicado para esta empresa
        const catalog = (await client.catalog(tenantId)) as { items?: Array<{ key: string; name: string }> };
        const product = catalog.items?.find((i) => i.key === input.key);
        if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Este producto ya no está en el catálogo." });

        if (input.type !== "contact" && !knownUnsupported()) {
          // La misma solicitud (persona, producto, tipo y mensaje) el mismo día no crea dos oportunidades
          const day = new Date().toISOString().slice(0, 10);
          const idempotencyKey = "cx-" + crypto.createHash("sha256").update([tenantId, assist ? `support:${assist.grantId}` : ctx.user.id, input.type, input.key, message ?? "", day].join("|")).digest("hex").slice(0, 40);
          try {
            const who = assist ? { assisted: { grantId: assist.grantId } } : { requester: { name: name.slice(0, 160), email } };
            const r = await client.request(tenantId, { type: input.type, interest: input.key, ...(message ? { message } : {}), ...who, idempotencyKey });
            requestsProbe = { supported: true, at: Date.now() };
            return leadResult(r, email, !!assist);
          } catch (e) {
            if (!(e instanceof CommerceError)) throw e;
            if (e.code !== "route_missing") {
              // Solicitud asistida: el motivo exacto del plano de control (completar la ficha de la empresa, acceso no válido)
              const assistedError = ASSISTED_ERRORS[e.code];
              if (assist && assistedError) throw new TRPCError({ code: assistedError, message: e.message });
              const known = REQUEST_ERRORS[e.status];
              if (known) throw new TRPCError(known);
              throw e;
            }
            requestsProbe = { supported: false, at: Date.now() };
            opsLog("warn", "Connect", "requests_endpoint_missing", { tenantId });
          }
        }
        // La incidencia de soporte va a nombre de una persona de la empresa: sin canal de solicitudes, el soporte no la abre
        if (assist) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ahora mismo no se pueden registrar solicitudes asistidas desde el panel. Regístrala desde el CRM de Big Elephant." });
        // Sin solicitudes en el plano de control: «Me interesa» no existe; la información, por soporte como hasta ahora
        if (input.type === "waitlist") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Ahora mismo no podemos registrar tu interés desde el panel. Escríbenos y te avisamos." });
        const description =
          input.type === "contact"
            ? `Necesito ayuda con «${product.name}» en mi empresa.${message ? `\n\n${message}` : ""}`
            : input.type === "implementation"
              ? `Quiero contratar «${product.name}» e iniciar la implantación. Preparad el contrato, por favor.${message ? `\n\n${message}` : ""}`
              : `Me interesa «${product.name}» para mi empresa. Quiero recibir información.${message ? `\n\n${message}` : ""}`;
        const title = input.type === "contact" ? `Consulta sobre ${product.name}` : input.type === "implementation" ? `Contratar e iniciar implantación: ${product.name}` : `Solicitud de información: ${product.name}`;
        await client.openTicket(tenantId, { title: title.slice(0, 200), description, category: input.type === "contact" ? "account" : "billing", requestedBy: email });
        return { via: "ticket", email };
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
        throw e;
      }
    }),

  /**
   * «Reintentar» la activación de un producto ya cobrado: el plano de control repite solo los pasos idempotentes
   * pendientes (suscripción y licencias), nunca el cobro. Solo la administración, como la compra; el tenant es el
   * de la sesión.
   */
  retryActivation: protectedProcedure
    .input(z.object({ key: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/) }).strict())
    .mutation(async ({ ctx, input }): Promise<{ outcome: ActivationRetryOutcome; message: string }> => {
      if (String(ctx.user.role) !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Solo la administración de la empresa puede reintentar la activación" });
      await denyInCorporate();
      const client = commerceClientFromEnv();
      if (getTenantMode() !== "multi" || !client?.retryActivation) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El reintento de la activación no está disponible en este momento. Escríbenos y lo revisamos." });
      const tenantId = getTenantId();
      try {
        const { outcome } = await client.retryActivation(tenantId, input.key);
        // Activado ya: las licencias nuevas se ven sin esperar a que caduque la caché
        if (outcome === "active") getCapabilityAccess().invalidate(tenantId);
        return { outcome, message: RETRY_MESSAGES[outcome] };
      } catch (e) {
        if (e instanceof CommerceError) {
          const known = RETRY_ERRORS[e.status];
          if (known) throw new TRPCError(known);
          opsLog("warn", "Connect", "activation_retry_failed", { tenantId, status: e.status });
          throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.status === 503 ? e.message : "No se pudo reintentar la activación. Inténtalo de nuevo en unos minutos." });
        }
        throw e;
      }
    }),
});

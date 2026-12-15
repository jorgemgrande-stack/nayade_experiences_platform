/**
 * subscription.* — plan, prueba, capacidades y límites de la empresa en curso, para su panel.
 *
 * Solo lectura y solo presentación (menú por licencias y página «Suscripción»). No está en
 * TRPC_ROUTER_CAPABILITIES a propósito: una empresa en solo lectura o con la prueba vencida
 * tiene que poder ver su estado y cómo contratar.
 */
import { currentCourtesy } from "../_core/courtesy/access";
import { TRPCError } from "@trpc/server";
import crypto from "node:crypto";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { getTenantMode } from "../_core/tenant";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { currentLicenseClass, isCorporateInternal } from "../_core/licenseClass/access";
import { buildSubscriptionOverview } from "../subscriptionOverview";
import { countPanelUsers, PANEL_ROLES } from "../subscriptionDb";
import { resolveSupportContact } from "../supportContact";
import { getTenantId } from "../_core/tenant";
import { CommerceError, commerceClientFromEnv, type CommerceClient } from "../commerceClient";
import { SUBSCRIPTION_EXTRAS, type ExtraRequestView } from "../../shared/subscriptionExtras";
import { isCompanyOwnerUser } from "../_core/companyOwner";
import { getTrustedBaseUrl } from "../_core/publicUrl";
import { panelModules, type PanelCatalogItemView } from "../panelModules";
import { buildConnectCatalog, type ChannelCatalogItem } from "../connectMarketplace";
import { getModuleAccess } from "../_core/modules/runtime";
import { moduleOpenPath } from "./connectRouter";
import { getLimitAccess } from "../_core/limits/access";
import { LIMIT_METRICS } from "../_core/limits/store";
import type { PanelUsage } from "../commerce/panelUsage";
import { currentOrdersMonthUsage, withOrdersMonth } from "../ordersMonthQuota";
import type { TenantPlanSummary } from "../commerce/tenantPlan";
import { isTrialTenant, TRIAL_PURCHASES_MESSAGE } from "../trialPayments";
import { parsePanelPlans } from "../../shared/subscriptionPlans";
import type { PlanRequestView } from "../../shared/subscriptionPlans";
import type { ManagementRequestView } from "../../shared/subscriptionManagement";
import type { CancellationView as SelfServiceCancellation, PlanChangeView as SelfServicePlanChange } from "../stripe/subscriptionSelfService";

const CORPORATE_NO_COMMERCE = "La empresa corporativa no está bajo ningún plan comercial: los módulos se activan desde Mi Big Elephant.";

/** Qué se quiere comprar: solo claves y totales. Importes y derechos los calcula el plano de control. */
const purchaseInput = z
  .object({
    add: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/)).max(20).optional(),
    users: z.number().int().min(0).max(100_000).optional(),
    sites: z.number().int().min(0).max(10_000).optional(),
    storageGb: z.number().int().min(0).max(1_000_000).optional(),
    // Primera compra suelta de módulos: los valida el plano de control (mismas reglas que el Checkout ordinario)
    billing: z.record(z.string(), z.unknown()).optional(),
    consents: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
const reductionInput = z
  .object({
    remove: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/)).max(20).optional(),
    users: z.number().int().min(0).max(100_000).optional(),
    sites: z.number().int().min(0).max(10_000).optional(),
    storageGb: z.number().int().min(0).max(1_000_000).optional(),
  })
  .strict();
/** Contratación desde el panel durante la prueba: solo QUÉ se elige; precio, impuestos y elegibilidad, del plano de control. */
const conversionSelection = z
  .object({
    plan: z.enum(["essential", "business"]),
    interval: z.enum(["month", "year"]),
    add: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/)).max(20).optional(),
  })
  .strict();
const conversionStart = conversionSelection
  .extend({
    idempotencyKey: z.string().uuid(),
    // El perfil fiscal y los consentimientos los valida el plano de control (mismas reglas que el autoservicio)
    buyer: z.record(z.string(), z.unknown()),
    consents: z.record(z.string(), z.unknown()),
  })
  .strict();
/** Cambio de plan: solo el destino; importes y prorrateo, del plano de control (Stripe). */
const planTarget = z.object({ plan: z.enum(["essential", "business"]), interval: z.enum(["month", "year"]) }).strict();
const TRPC_CODE: Record<number, TRPCError["code"]> = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 503: "PRECONDITION_FAILED" };

/**
 * Compra de módulos: solo el administrador de la empresa en curso, con el tenant de la SESIÓN (nunca del
 * navegador) y en modo multiempresa. Sin CP_COMMERCE_URL/TOKEN no está disponible.
 */
async function commerce<T>(role: string, fn: (c: CommerceClient, tenantId: string) => Promise<T>, denied = "Solo la administración de la empresa puede comprar"): Promise<T> {
  if (role !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: denied });
  return reach(fn);
}

/** Canal con el plano de control para el tenant de la sesión (sin comprobar el rol: quien llama lo ha hecho). */
async function reach<T>(fn: (c: CommerceClient, tenantId: string) => Promise<T>): Promise<T> {
  // La empresa corporativa interna no contrata, no compra ni cambia de plan: ninguna operación comercial desde su panel
  if (await isCorporateInternal()) throw new TRPCError({ code: "FORBIDDEN", message: CORPORATE_NO_COMMERCE });
  if (getTenantMode() !== "multi") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La compra en línea no está disponible" });
  const client = commerceClientFromEnv();
  if (!client) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La compra en línea no está disponible" });
  try {
    return await fn(client, getTenantId());
  } catch (e) {
    if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
    throw e;
  }
}

/** Compras y bajas de módulos: no durante la prueba (en el servidor, también por llamada directa). */
async function notInTrial() {
  if (await isTrialTenant()) throw new TRPCError({ code: "FORBIDDEN", message: TRIAL_PURCHASES_MESSAGE });
}

/**
 * Compra aplicada (licencias ya concedidas en el registro por el plano de control): se descarta la caché de licencias
 * de la empresa para que el panel (menú y catálogo) las vea en la siguiente consulta, sin esperar a que caduque.
 */
function appliedRefresh<T>(tenantId: string, r: T): T {
  if ((r as { status?: unknown } | null)?.status === "applied") getCapabilityAccess().invalidate(tenantId);
  return r;
}

export const subscriptionRouter = router({
  /**
   * «Mi plan»: contrato vigente (plan, periodicidad, importe), periodo y renovación, estado del cobro y facturas.
   * Solo la administración. `null` sin canal con el plano de control o fuera de multiempresa (la página muestra
   * entonces solo la licencia). Sin contrato (prueba), `contract` es null.
   */
  plan: protectedProcedure.query(async ({ ctx }) => {
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || !commerceClientFromEnv() || (await isCorporateInternal())) return null;
    return (await reach((c, t) => c.plan(t))) as TenantPlanSummary;
  }),
  /**
   * Centro de suscripción, pagos y facturas de ESTA empresa (solo lectura). Solo la administración. El tenant sale de la
   * sesión: el panel nunca elige qué empresa o qué cliente de Stripe se consulta. `null` sin canal con el plano de control.
   */
  billingCenter: protectedProcedure.query(async ({ ctx }) => {
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || !commerceClientFromEnv() || (await isCorporateInternal())) return null;
    const center = await reach(async (c, t) => (c.billingCenter ? c.billingCenter(t) : null));
    // Plan con el que prueba la plataforma (el de la licencia vigente), distinto del plan contratado: solo mientras dura la prueba
    if (center?.trial) {
      try {
        const access = getCapabilityAccess();
        const ov = buildSubscriptionOverview({ mode: "multi", enforcing: access.enforcing(), grants: await access.list(), now: access.currentTime() });
        if (ov.state === "trial" && ov.plan?.name) return { ...center, trial: { ...center.trial, planName: ov.plan.name } };
      } catch {
        /* sin licencia legible: el centro se muestra sin el plan de prueba */
      }
    }
    return center;
  }),
  /** Enlaces oficiales (PDF de Stripe o documento del sistema) de UNA factura de la propia empresa. */
  billingInvoiceLinks: protectedProcedure.input(z.object({ id: z.string().regex(/^(stripe|crm):[A-Za-z0-9_-]{1,80}$/) }).strict()).mutation(({ ctx, input }) =>
    commerce(String(ctx.user.role), async (c, t) => {
      if (!c.billingInvoiceLinks) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "No disponible" });
      return c.billingInvoiceLinks(t, input.id);
    }, "Solo la administración de la empresa puede ver las facturas"),
  ),
  invoiceDocument: protectedProcedure.input(z.object({ id: z.number().int().positive() })).query(({ ctx, input }) =>
    commerce(String(ctx.user.role), (c, t) => c.invoiceDocument(t, input.id), "Solo la administración de la empresa puede ver las facturas"),
  ),
  overview: protectedProcedure.query(async ({ ctx }) => {
    if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
    const mode = getTenantMode();
    const upgradeUrl = process.env.ELEPHANT_PRICING_URL ?? process.env.CP_TRIAL_PRICING_URL ?? null;
    const licenseClass = await currentLicenseClass();
    if (mode !== "multi") return { ...buildSubscriptionOverview({ mode, enforcing: false, grants: [], now: Date.now(), upgradeUrl }), courtesy: [] };
    const access = getCapabilityAccess();
    let grants;
    try {
      grants = await access.list();
    } catch {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "No se pudo consultar la suscripción. Inténtalo de nuevo en unos minutos." });
    }
    const usedUsers = await countPanelUsers();
    const overview = buildSubscriptionOverview({ mode, enforcing: access.enforcing(), grants, now: access.currentTime(), usedUsers, upgradeUrl, licenseClass });
    return { ...overview, courtesy: await currentCourtesy(access.currentTime()) };
  }),
  /**
   * Módulos y ampliaciones de la plataforma con su estado para ESTA empresa (incluido, solo lectura, a la venta, bajo
   * petición, próximamente). Solo lectura. `null` si no hay canal con el plano de control o fuera de multiempresa:
   * la pantalla muestra entonces solo el enlace de contratación.
   */
  catalog: protectedProcedure.query(async ({ ctx }) => {
    if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
    const client = commerceClientFromEnv();
    if (getTenantMode() !== "multi" || !client || (await isCorporateInternal())) return null;
    const access = getCapabilityAccess();
    try {
      const [catalog, grants] = await Promise.all([client.catalog(getTenantId()) as Promise<{ purchasesEnabled: boolean; items: PanelCatalogItemView[]; plans?: unknown }>, access.list()]);
      // Solo la administración compra: al resto se le muestra el catálogo sin el botón
      const now = access.currentTime();
      // Mismo estado de licencia que Elephant Connect (mismo cálculo y mismos datos)
      const plan = buildSubscriptionOverview({ mode: "multi", enforcing: access.enforcing(), grants, now }).plan?.key ?? null;
      const licensedModules = (await getModuleAccess().isModuleAvailable("learning", getTenantId()).catch(() => false)) ? ["learning"] : [];
      const connect = buildConnectCatalog(catalog as unknown as { items: ChannelCatalogItem[] }, grants, now, plan, moduleOpenPath(String(ctx.user.role)), { enforcing: access.enforcing(), licensedModules });
      const out = panelModules(catalog, grants, now, new Map(connect.map((i) => [i.key, i])));
      // Totales contratados hoy (plan + ampliaciones): la compra de unidades pide el NUEVO total. null = sin tope.
      const limitAccess = getLimitAccess();
      const totals: Record<string, number | null> = {};
      for (const m of LIMIT_METRICS) {
        const v = limitAccess ? await limitAccess.limit(m).catch(() => undefined) : undefined;
        if (v !== undefined) totals[m] = v;
      }
      // Planes publicados (comparador de «Suscripción»): solo lectura; un plano de control anterior no los envía → []
      return { ...out, plans: parsePanelPlans(catalog.plans), totals, usedUsers: await countPanelUsers().catch(() => null),
        // El soporte no compra en nombre de la empresa (vetado en el servidor): tampoco se le ofrece
        canPurchase: String(ctx.user.role) === "admin" && (ctx.user as { loginMethod?: string }).loginMethod !== "support" && out.purchasesEnabled && !(await isTrialTenant()) };
    } catch {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "No se pudo consultar el catálogo de módulos. Inténtalo de nuevo en unos minutos." });
    }
  }),
  /**
   * Consumo de la empresa frente a los límites de su plan (correo, IA, ficheros, exportaciones), medido por Elephant
   * Resource Manager. Solo lectura. `null` fuera de multiempresa o sin canal con el plano de control.
   * Añade los pedidos del mes frente al cupo del plan (se avisa, nunca se bloquea: server/ordersMonthQuota.ts).
   */
  usage: protectedProcedure.query(async ({ ctx }) => {
    if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
    const client = commerceClientFromEnv();
    if (getTenantMode() !== "multi" || !client || (await isCorporateInternal())) return null;
    try {
      const [usage, orders] = await Promise.all([client.usage(getTenantId()) as Promise<PanelUsage>, currentOrdersMonthUsage()]);
      return withOrdersMonth(usage, orders);
    } catch {
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "No se pudo consultar el consumo. Inténtalo de nuevo en unos minutos." });
    }
  }),
  /** Vista previa de una compra: partidas y prorrateo calculados por el plano de control (no cambia nada). */
  purchasePreview: protectedProcedure.input(purchaseInput).mutation(async ({ ctx, input }) => {
    await notInTrial();
    return commerce(String(ctx.user.role), (c, t) => c.preview(t, input));
  }),
  /** Compra (idempotente por la clave que genera el navegador para cada intento). */
  purchase: protectedProcedure
    .input(purchaseInput.extend({ idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }))
    .mutation(async ({ ctx, input }) => {
      await notInTrial();
      const { idempotencyKey, ...what } = input;
      return commerce(String(ctx.user.role), async (c, t) => appliedRefresh(t, await c.purchase(t, what, { idempotencyKey, buyer: `user:${ctx.user.id}` })));
    }),
  /**
   * Vuelta del pago: descarta las licencias en memoria de la empresa. La licencia la concede el plano de control (a
   * menudo antes de que el navegador vuelva) y sin esto el catálogo puede seguir ofreciendo «Contratar» hasta que caduquen.
   */
  refreshAccess: protectedProcedure.mutation(({ ctx }) =>
    commerce(String(ctx.user.role), async (_c, t) => {
      getCapabilityAccess().invalidate(t);
      return { ok: true as const };
    }),
  ),
  purchaseStatus: protectedProcedure.input(z.object({ orderId: z.number().int().positive() })).query(({ ctx, input }) => commerce(String(ctx.user.role), async (c, t) => appliedRefresh(t, await c.status(t, input.orderId)))),
  /** Bajas y reducciones a fin de periodo: qué cambiaría (sin abonos; nunca por debajo del uso real). */
  reductionPreview: protectedProcedure.input(reductionInput).mutation(async ({ ctx, input }) => {
    await notInTrial();
    return commerce(String(ctx.user.role), (c, t) => c.previewReduction(t, input));
  }),
  reduce: protectedProcedure
    .input(reductionInput.extend({ idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }))
    .mutation(async ({ ctx, input }) => {
      await notInTrial();
      const { idempotencyKey, ...what } = input;
      return commerce(String(ctx.user.role), (c, t) => c.reduce(t, what, { idempotencyKey, buyer: `user:${ctx.user.id}` }));
    }),
  /**
   * Desistimiento del contrato (particulares, 14 días): estado para la cuenta. Sin canal con el plano de control,
   * fuera de multiempresa o sin permiso, null (la sección no se muestra). La cancelación ordinaria es otra cosa.
   */
  withdrawalStatus: protectedProcedure.query(async ({ ctx }) => {
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || !commerceClientFromEnv()) return null;
    return commerce(String(ctx.user.role), (c, t) => c.withdrawalStatus(t)).catch(() => null);
  }),
  /** Solicitud de desistimiento (idempotente por la clave del navegador): devuelve el justificante. */
  withdraw: protectedProcedure
    .input(z.object({ idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/), contactEmail: z.string().trim().email().max(200).optional(), statement: z.string().trim().max(1000).optional() }).strict())
    .mutation(({ ctx, input }) =>
      commerce(
        String(ctx.user.role),
        (c, t) => c.withdraw(t, { idempotencyKey: input.idempotencyKey, requestedBy: `user:${ctx.user.id}`, contactEmail: input.contactEmail ?? String(ctx.user.email ?? ""), ...(input.statement ? { statement: input.statement } : {}) }),
        "Solo la administración de la cuenta puede desistir del contrato",
      ),
    ),
  /** Canal de ayuda (correo configurable): disponible también en solo lectura o con la prueba vencida. */
  /**
   * Portal de facturación de Stripe (facturas y método de pago), solo para la persona propietaria. `null` si no está
   * disponible (apagado en el plano de control, sin canal o fuera de multiempresa): el botón no se muestra.
   */
  billingPortalStatus: protectedProcedure.query(async ({ ctx }) => {
    if (getTenantMode() !== "multi" || !commerceClientFromEnv() || !(await isCompanyOwnerUser(ctx.user).catch(() => false))) return null;
    return commerce(String(ctx.user.role), (c) => c.billingPortalStatus()).catch(() => null);
  }),
  billingPortal: protectedProcedure.mutation(async ({ ctx }) => {
    if (!(await isCompanyOwnerUser(ctx.user))) throw new TRPCError({ code: "FORBIDDEN", message: "Solo la persona propietaria de la empresa puede ver las facturas de la suscripción" });
    return commerce(String(ctx.user.role), (c, t) => c.billingPortal(t, `${getTrustedBaseUrl()}/admin/suscripcion`));
  }),
  /**
   * Contratación desde el panel durante la prueba (conversión a pago con Stripe Checkout). Solo la administración y
   * solo en prueba. `null` si no aplica (sin canal, fuera de multiempresa, sin prueba o sin permiso): el bloque no se
   * muestra. `enabled:false` con motivos si el plano de control aún no la ofrece (decisión comercial pendiente).
   */
  conversionStatus: protectedProcedure.query(async ({ ctx }) => {
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || !commerceClientFromEnv() || (await isCorporateInternal()) || !(await isTrialTenant())) return null;
    return reach((c) => c.conversionStatus()).catch(() => null);
  }),
  conversionPreview: protectedProcedure.input(conversionSelection).mutation(async ({ ctx, input }) => {
    if (!(await isTrialTenant())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu empresa no está en periodo de prueba" });
    return commerce(String(ctx.user.role), (c, t) => c.conversionPreview(t, input), "Solo la administración de la empresa puede contratar");
  }),
  /** Abre el pago en Stripe. La activación llega SOLO con el pago verificado (webhook), nunca con la vuelta del navegador. */
  conversionStart: protectedProcedure.input(conversionStart).mutation(async ({ ctx, input }) => {
    if (!(await isTrialTenant())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu empresa no está en periodo de prueba" });
    const r = await commerce(String(ctx.user.role), (c, t) => c.conversionStart(t, { ...input, user: `user:${ctx.user.id}` }), "Solo la administración de la empresa puede contratar");
    // Solo se redirige a Stripe Checkout (nunca a otra dirección que devolviera el canal)
    if (!/^https:\/\/checkout\.stripe\.com\//.test(r.url)) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "No se ha podido iniciar el pago" });
    return { url: r.url, expiresAt: r.expiresAt };
  }),
  /**
   * Baja programada y su reactivación: la administración de la empresa, fuera de la prueba. La baja no se programa desde
   * el panel (se solicita con `manageRequest` y la autoriza Big Elephant). `null` si no aplica:
   * la sección no se muestra. El cambio en Elephant llega por el webhook de Stripe; nunca se borran datos.
   */
  cancellationStatus: protectedProcedure.query(async ({ ctx }) => {
    if (getTenantMode() !== "multi" || !commerceClientFromEnv() || (await isTrialTenant().catch(() => true)) || String(ctx.user.role) !== "admin") return null;
    return reach((c, t) => c.cancellationStatus(t)).catch(() => null) as Promise<SelfServiceCancellation | null>;
  }),
  undoCancel: protectedProcedure.input(z.object({ idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }).strict()).mutation(async ({ ctx, input }) => {
    await notInTrial();
    if (String(ctx.user.role) !== "admin") throw new TRPCError({ code: "FORBIDDEN", message: "Solo la administración de la empresa puede mantener la suscripción" });
    return reach((c, t) => c.undoCancel(t, { idempotencyKey: input.idempotencyKey, user: `user:${ctx.user.id}` }));
  }),
  /**
   * Cambio de plan o periodicidad, inmediato (la subida cobra la diferencia; la bajada deja un abono):
   * solo la administración, fuera de la prueba. `null` si no aplica: la sección no se muestra.
   */
  planChangeStatus: protectedProcedure.query(async ({ ctx }) => {
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || !commerceClientFromEnv() || (await isTrialTenant().catch(() => true))) return null;
    return reach((c, t) => c.planChangeStatus(t)).catch(() => null) as Promise<SelfServicePlanChange | null>;
  }),
  planChangePreview: protectedProcedure.input(planTarget).mutation(async ({ ctx, input }) => {
    await notInTrial();
    const preview = (await commerce(String(ctx.user.role), (c, t) => c.planChangePreview(t, input), "Solo la administración de la empresa puede cambiar de plan")) as { userLimit?: number | null };
    return { ...preview, usedUsers: await countPanelUsers() };
  }),
  changePlan: protectedProcedure
    .input(planTarget.extend({ idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/) }).strict())
    .mutation(async ({ ctx, input }) => {
      await notInTrial();
      // Una bajada no puede dejar a la empresa con más usuarios de los que permite el plan nuevo (nunca se borra nada)
      const preview = (await reach((c, t) => c.planChangePreview(t, { plan: input.plan, interval: input.interval })).catch(() => null)) as { direction?: string; userLimit?: number | null } | null;
      if (preview?.direction === "downgrade" && typeof preview.userLimit === "number") {
        const used = await countPanelUsers();
        if (used !== null && used > preview.userLimit) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Tienes ${used} usuarios y el plan nuevo permite ${preview.userLimit}. Da de baja ${used - preview.userLimit} antes de cambiar.` });
      }
      const r = (await commerce(String(ctx.user.role), (c, t) => c.changePlan(t, { ...input, user: `user:${ctx.user.id}` }), "Solo la administración de la empresa puede cambiar de plan")) as { paymentUrl?: string | null };
      // Solo se devuelve una página de pago de Stripe (nunca otra dirección que devolviera el canal)
      if (r.paymentUrl && !/^https:\/\/(invoice\.stripe\.com|pay\.stripe\.com)\//.test(r.paymentUrl)) return { ...r, paymentUrl: null };
      return r;
    }),
  /**
   * Solicitud comercial de un plan que no se completa en línea (contratación asistida, ampliación o cambio sin
   * autoservicio): el plano de control abre una oportunidad en el CRM central con origen «Suscripción — Elephant Core».
   * Solo la administración; la empresa es SIEMPRE la de la sesión. No toca Stripe, precios ni la suscripción.
   */
  planRequest: protectedProcedure
    .input(z.object({ plan: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), kind: z.enum(["contract", "upgrade", "change"]), message: z.string().trim().max(2000).optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      const email = typeof ctx.user.email === "string" ? ctx.user.email.trim() : "";
      if (!z.string().email().safeParse(email).success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu usuario no tiene un correo válido para que podamos responderte." });
      const name = ((typeof ctx.user.name === "string" && ctx.user.name.trim()) || email).slice(0, 160);
      const access = getCapabilityAccess();
      const overview = buildSubscriptionOverview({ mode: "multi", enforcing: access.enforcing(), grants: await access.list(), now: access.currentTime() });
      const trial = overview.state === "trial";
      const day = new Date().toISOString().slice(0, 10);
      return commerce(
        String(ctx.user.role),
        async (c, t) => {
          if (!c.planRequest) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Las solicitudes de plan no están disponibles todavía: escríbenos y te contactamos." });
          // Misma persona, mismo plan y mismo día = la misma solicitud (doble clic o reintento)
          const idempotencyKey = "pl-" + crypto.createHash("sha256").update([t, ctx.user.id, input.plan, input.kind, input.message ?? "", day].join("|")).digest("hex").slice(0, 40);
          return c.planRequest(t, { plan: input.plan, kind: input.kind, currentPlan: overview.plan?.key ?? null, trial, ...(input.message ? { message: input.message } : {}), requester: { name, email, userId: String(ctx.user.id).slice(0, 64) }, idempotencyKey }) as Promise<{ outcome: "created" | "duplicate" | "replayed"; request: PlanRequestView }>;
        },
        "Solo la administración de la empresa puede solicitar un plan",
      );
    }),
  /** Extras sin precio de catálogo (idioma adicional, servicio de traducción): solicitud comercial, sin cargos. */
  extraRequest: protectedProcedure
    .input(z.object({ extra: z.enum(SUBSCRIPTION_EXTRAS), message: z.string().trim().max(2000).optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      const email = typeof ctx.user.email === "string" ? ctx.user.email.trim() : "";
      if (!z.string().email().safeParse(email).success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu usuario no tiene un correo válido para que podamos responderte." });
      const name = ((typeof ctx.user.name === "string" && ctx.user.name.trim()) || email).slice(0, 160);
      const day = new Date().toISOString().slice(0, 10);
      return commerce(
        String(ctx.user.role),
        async (c, t) => {
          if (!c.extraRequest) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Las solicitudes no están disponibles todavía: escríbenos y te contactamos." });
          const idempotencyKey = "ex-" + crypto.createHash("sha256").update([t, ctx.user.id, input.extra, input.message ?? "", day].join("|")).digest("hex").slice(0, 40);
          return c.extraRequest(t, { extra: input.extra, ...(input.message ? { message: input.message } : {}), requester: { name, email, userId: String(ctx.user.id).slice(0, 64) }, idempotencyKey }) as Promise<{ outcome: "created" | "duplicate" | "replayed"; request: ExtraRequestView }>;
        },
        "Solo la administración de la empresa puede pedir extras",
      );
    }),
  /** Extras ya pedidos por la empresa; lista vacía si no hay canal o no es administración. */
  extraRequests: protectedProcedure.query(async ({ ctx }): Promise<ExtraRequestView[]> => {
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || (await isCorporateInternal())) return [];
    const client = commerceClientFromEnv();
    if (!client?.extraRequests) return [];
    try {
      return (await client.extraRequests(getTenantId())) as ExtraRequestView[];
    } catch {
      return [];
    }
  }),
  /**
   * Solicitud de GESTIÓN de la suscripción (baja o cambio de plan) cuando no se completa en línea (contrato personalizado,
   * gestión manual, cambio ya programado o interruptor apagado). La baja la pide SOLO la persona propietaria; el cambio de
   * plan, la administración. Registra una oportunidad en el CRM con acuse y estado visible: NO programa nada ni toca el
   * sistema de cobros. La empresa es SIEMPRE la de la sesión; el plan y los módulos actuales los añade el plano de control.
   */
  manageRequest: protectedProcedure
    .input(z.object({ kind: z.enum(["cancel", "plan_change"]), message: z.string().trim().max(2000).optional() }).strict())
    .mutation(async ({ ctx, input }) => {
      await notInTrial();
      const email = typeof ctx.user.email === "string" ? ctx.user.email.trim() : "";
      if (!z.string().email().safeParse(email).success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu usuario no tiene un correo válido para que podamos responderte." });
      const name = ((typeof ctx.user.name === "string" && ctx.user.name.trim()) || email).slice(0, 160);
      return commerce(
        String(ctx.user.role),
        async (c, t) => {
          if (!c.managementRequest) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Las solicitudes de gestión no están disponibles todavía: escríbenos y te contactamos." });
          return c.managementRequest(t, { kind: input.kind, ...(input.message ? { message: input.message } : {}), requester: { name, email, userId: String(ctx.user.id).slice(0, 64) } }) as Promise<{ outcome: "created" | "duplicate"; request: ManagementRequestView; related: ManagementRequestView | null }>;
        },
        "Solo la administración de la empresa puede solicitar cambios en la suscripción",
      );
    }),
  /**
   * Qué puede hacer esta persona en la gestión de la suscripción (solo PRESENTACIÓN: cada operación lo vuelve a comprobar en
   * el servidor). La baja es de la persona propietaria; el cambio de plan, de la administración.
   */
  manageAccess: protectedProcedure.query(async ({ ctx }) => ({ owner: await isCompanyOwnerUser(ctx.user).catch(() => false), admin: String(ctx.user.role) === "admin" })),
  /** Solicitudes de baja y de cambio de plan de la empresa y su estado (recibida, en curso, completada o cerrada). */
  manageRequests: protectedProcedure.query(async ({ ctx }) => {
    const none = { enabled: false, requests: [] as ManagementRequestView[] };
    if (String(ctx.user.role) !== "admin" || getTenantMode() !== "multi" || (await isCorporateInternal())) return none;
    const client = commerceClientFromEnv();
    if (!client?.managementRequests) return none;
    try {
      // `enabled`: el plano de control admite hoy solicitudes asistidas para ESTA empresa (control propio + piloto)
      const r = (await client.managementRequests(getTenantId())) as { requests?: unknown; enabled?: unknown };
      return { enabled: r.enabled === true, requests: (Array.isArray(r.requests) ? r.requests : []) as ManagementRequestView[] };
    } catch {
      return none;
    }
  }),
  /** Solicitudes de plan de la empresa y su estado (recibida, en curso, completada o cerrada). */
  planRequests: protectedProcedure.query(async ({ ctx }) => {
    if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
    if (getTenantMode() !== "multi" || (await isCorporateInternal())) return [] as PlanRequestView[];
    const client = commerceClientFromEnv();
    if (!client?.planRequests) return [] as PlanRequestView[];
    try {
      const r = await client.planRequests(getTenantId());
      return (Array.isArray(r) ? r : []) as PlanRequestView[];
    } catch {
      return [] as PlanRequestView[];
    }
  }),
  supportContact: protectedProcedure.query(async ({ ctx }) => {
    if (!(PANEL_ROLES as readonly string[]).includes(String(ctx.user.role))) throw new TRPCError({ code: "FORBIDDEN" });
    return resolveSupportContact();
  }),
});

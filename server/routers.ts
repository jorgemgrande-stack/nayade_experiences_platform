import { COOKIE_NAME } from "@shared/const";
import { assertAllSites } from "./sitesDb";
import { assertBookingSite, assertSalesSiteInput } from "./salesSiteGuard";
import { tpvSiteFilters } from "./tpvSiteAccess";
import { CONTENT_ENTITY_TYPES } from "./i18nService";
import { clearSessionCookies } from "./_core/sessionCookie";
import { readStoredFile } from "./storage";
import { storageReconciler } from "./_core/files/reconcile";
import { companyName } from "./tenantBrand";
import { publicBaseUrl } from "./_core/productIdentity";

import JSZip from "jszip";
import {
  getActiveGalleryItems,
  getGalleryCategories,
  getAllGalleryItems,
  createGalleryItem,
  updateGalleryItem,
  deleteGalleryItem,
  reorderGalleryItems,
} from "./galleryDb";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { shopOrderProcedures } from "./routers/shopOrders";
import { contributionPublicProcedures, contributionStaffProcedures } from "./routers/contributions";
import { editionsRouter } from "./routers/editions";
import { saleReadinessRouter } from "./routers/saleReadiness";
import { parseIsoDay } from "../shared/requestDates";
import { assertCanSwitchToFixed } from "./saleReadinessDb";
import { OFFER_MODES, MAX_REQUEST_CTA_LENGTH, offerModeOf, showsPrice, notForSaleMessage } from "../shared/offerMode";
import { SERVICE_DATE_MODES, serviceDateForOrder } from "../shared/storefront";
import { publicProcedure, protectedProcedure, staffProcedure, router, permissionProcedure } from "./_core/trpc";
import { authUnavailableTrpcError } from "./_core/authAvailability";
import { studioPermissionsFor } from "./internalTenants/studioPermissions";
import { catalogPermissionsFor } from "./internalTenants/catalogPermissions";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  getPublicExperiences,
  getFeaturedExperiences,
  getPublicCategories,
  getPublicLocations,
  getExperienceBySlug,
  createLead,
  getSlideshowItems,
  // Admin queries
  getAllExperiences,
  getAllCategories,
  getAllLocations,
  createExperience,
  updateExperience,
  deleteExperience,
  createCategory,
  updateCategory,
  deleteCategory,
  createLocation,
  updateLocation,
  deleteLocation,
  getAllBookings,
  createBooking,
  updateBookingStatus,
  getAllTransactions,
  getTransactionsCount,
  getTransactionsSummary,
  getTransactionById,
  deleteTransaction,
  getAccountingReports,
  getTpvReservationsToday,
  getDashboardMetrics,
  getDashboardOverview,
  getAllSlideshowItems,
  createSlideshowItem,
  updateSlideshowItem,
  deleteSlideshowItem,
  getAllMediaFiles,
  createMediaFile,
  deleteMediaFile,
  getAllUsers,
  changeUserRole,
  toggleUserActive,
  getUserByInviteToken,
  setUserPassword,
  redeemInviteToken,
  resendUserInvite,
  deleteUser,
  getHomeModuleItems,
  setHomeModuleItems,
  createReservation,
  getReservationByMerchantOrder,
  getAllReservationsByMerchantOrder,
  getAllReservations,
  getReservationById,
  getVariantsByExperience,
  getAllVariantsGrouped,
  createVariant,
  updateVariant,
  deleteVariant,
  hardDeleteExperience,
  toggleExperienceActive,
  cloneExperience,
  hardDeleteCategory,
  toggleCategoryActive,
  cloneCategory,
  hardDeleteLocation,
  toggleLocationActive,
  cloneLocation,
  getAllPacksAdmin,
  createPack,
  updatePack,
  togglePackActive,
  hardDeletePack,
  clonePack,
  getAllMenuItems,
  getUnpublishedPageSlugs,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
  reorderMenuItems,
  reorderExperiences,
  reorderPacks,
  reorderCategories,
  reorderLocations,
  reorderSlideshowItems,
  getAllPages,
  getPageBySlug,
  upsertPage,
  savePageContent,
  getPageBlocks,
  savePageBlocks,
  createReavExpedient,
  attachReavDocument,
  listReavExpedients,
  getReavExpedientById,
  updateReavExpedient,
  recalculateReavMargins,
  addReavDocument,
  deleteReavDocument,
  addReavCost,
  updateReavCost,
  deleteReavCost,
  deleteReavExpedient,
} from "./db";
import {
  buildRedsysForm,
  isRedsysConfigured,
  validateRedsysNotification,
  generateMerchantOrder,
} from "./redsys";
import { sendInviteEmail } from "./inviteEmail";
import { getTrustedBaseUrl } from "./_core/publicUrl";
import { toPublicUser } from "./_core/publicUser";
import { testGHLConnection } from "./ghl";
import { sendCapiEvent } from "./metaCapiRoute";
import { sendEmail } from "./mailer";
import { sendManagedEmail } from "./emailManager";
import {
  buildBudgetRequestUserHtml, buildBudgetRequestAdminHtml,
  buildReservationConfirmHtml, buildReservationFailedHtml,
  buildRestaurantConfirmHtml, buildRestaurantPaymentLinkHtml,
  buildPasswordResetHtml, buildQuoteHtml, buildConfirmationHtml,
  buildTransferConfirmationHtml,
} from "./emailTemplates";
import { getDb } from "./db";
import { resolveSupplements, supplementsTotalCents, supplementOffers, SupplementError, type SupplementLine } from "./supplements";
import { recordOrderSupplements, supplementScopes, setSupplementScope, SupplementScopeError } from "./orderSupplements";
import { assertChargeable, checkoutFingerprint, discountCents as computeDiscountCents, discountLogEntry, discountProblem, eurosToCents, fingerprintLogEntry, lineTotalCents, acquireCheckoutLock, variantUnitCents, variantQuantityProblem, productPeopleProblem, type OrderDiscount } from "./shopCheckoutRules";
import { getTenantIdOrDefault } from "./_core/tenant";
import { assertUserAdminAllowed, OWNER_SETTING_KEY } from "./_core/companyOwner";
import { siteSettings, systemSettings, packs, legoPacks as legoPacksTable, legoPackSnapshots, reservations as reservationsSchema, reservationOperational as reservationOperationalSchema, discountCodes, users as usersTable, reavExpedients as reavExpedientsSchema } from "../drizzle/schema";

// ─── Pricing helper (per_person | per_unit) ───────────────────────────────────
/**
 * Calcula el importe en EUROS dado el precio base, el tipo de tarificación y el
 * número de personas. Devuelve también el nº de unidades realmente reservadas.
 */
function calcPricing(
  priceUnit: number,          // precio base por persona o por unidad
  people: number,
  pricingType: "per_person" | "per_unit",
  unitCapacity: number | null | undefined,
  maxUnits: number | null | undefined,
): { totalEuros: number; unitsBooked: number } {
  if (pricingType === "per_unit" && unitCapacity && unitCapacity > 0) {
    let units = Math.ceil(people / unitCapacity);
    if (maxUnits && units > maxUnits) units = maxUnits;
    return { totalEuros: units * priceUnit, unitsBooked: units };
  }
  // per_person (default, retrocompatible)
  return { totalEuros: priceUnit * people, unitsBooked: 0 };
}

/** Precio por persona o unidad de la tienda online con las reglas de precios (canal web). */
function webRulePrice(rules: PricingRule[], line: Parameters<typeof priceLine>[1]) {
  return priceLine(rules, line, { channel: "web", today: madridToday() });
}
import { eq, and, desc, inArray, isNull, or, sql as sqlDrizzle } from "drizzle-orm";
import { hotelRouter } from "./routers/hotel";
import { spaRouter } from "./routers/spa";
import { careNetRouter } from "./routers/careNet";
import { lifeNetRouter } from "./routers/lifeNet";
import { contractsEsignRouter } from "./routers/contractsEsign";
import { reviewsRouter } from "./routers/reviews";
import { restaurantsRouter } from "./routers/restaurants";
import { restaurantNetRouter } from "./routers/restaurantNet";
import { skiRentalRouter } from "./skiRental/router";
import { skiSchoolRouter } from "./skiSchool/router";
import { careReportsRouter, restaurantReportsRouter, skiReportsRouter, travelReportsRouter } from "./netReports/router";
import { travelRouter } from "./travelNet/router";
import { brevoMarketingRouter } from "./brevoMarketing/router";
import { newsletterRouter } from "./newsletter/router";
import { recurringSessionsRouter } from "./recurringSessionsRouter";
import { geoControlRouter } from "./routers/geoControl";
import { multichannelRouter } from "./routers/multichannel";
import { seoControlRouter } from "./routers/seoControl";
import { marketingPackRouter } from "./routers/marketingPack";
import { adsManagerRouter } from "./adsManager/router";
import { accountingGeneralRouter } from "./accountingGeneral/router";
import { receptionAiRouter } from "./receptionAi/router";
import { knowledgeRouter } from "./knowledge/router";
import { studioCollectionsRouter } from "./studioCollectionsRouter";
import { whatsappCloudRouter } from "./whatsappCloud/router";
import { zadarmaRouter } from "./zadarma/router";
import { aiCreditsRouter } from "./ai/router";
import { whatsappButtonRouter } from "./routers/whatsappButton";
import { studioChromeDraftRouter } from "./routers/studioChromeDraft";
import { studioGlobalBlocksRouter } from "./routers/studioGlobalBlocks";
import { copilotRouter } from "./copilot/router";
import { automationsRouter } from "./automations/router";
import { postmarkTenantRouter } from "./routers/postmarkTenant";
import { cobrosRouter } from "./routers/cobros";
import { stripeAvailableForPublic, stripeCheckoutForShopOrder } from "./paymentsConnect/publicApi";
import { installSectorLoyalty } from "./loyaltySectors";
import { getSdkRuntime } from "./sdk";
import { crmRouter } from "./routers/crm";
import { suppliersRouter, settlementsRouter } from "./routers/suppliers";
import { supplierPortalRouter } from "./routers/supplierPortal";
import { timeSlotsRouter } from "./routers/timeSlots";
import { tpvRouter } from "./routers/tpv";
import { tpvAdvancedRouter } from "./routers/tpvAdvanced";
import { discountsRouter } from "./routers/discounts";
import { legoPacksRouter, calculateLegoPackPrice } from "./routers/legoPacks";
import { studioCatalogRouter } from "./routers/studioCatalog";
import { studioAgentRouter } from "./routers/studioAgent";
import { mcpConnectionsRouter } from "./routers/mcpConnections";
import { studioQuoteRouter } from "./routers/studioQuote";
import { expensesModuleRouter } from "./routers/expenses";
import { gestoriaRouter } from "./routers/gestoria";
import { ticketingRouter } from "./routers/ticketing";
import { cancellationsRouter } from "./routers/cancellations";
import { emailTemplatesRouter } from "./routers/emailTemplatesRouter";
import { pdfTemplatesRouter } from "./routers/pdfTemplatesRouter";
import { cookieAuditRouter } from "./routers/cookieAudit";
import { integrationsRouter } from "./routers/integrations";
import { modulesRouter } from "./routers/modulesRouter";
import { panelRouter } from "./routers/panelRouter";
import { subscriptionRouter } from "./routers/subscriptionRouter";
import { domainsRouter } from "./routers/domainsRouter";
import { connectRouter } from "./routers/connectRouter";
import { supportRouter } from "./routers/supportRouter";
import { dataExportRouter } from "./routers/dataExportRouter";
import { accountSecurityRouter } from "./routers/accountSecurityRouter";
import { operationsRouter } from "./routers/operations";
import { hrRouter } from "./routers/hr";
import { bankMovementsRouter } from "./routers/bankMovements";
import { financeSyncRouter } from "./routers/financeSync";
import { cashRegisterRouter } from "./routers/cashRegister";
import { getBusinessEmail, internalNoticeEmail } from "./config";
import { cardTerminalOperationsRouter } from "./routers/cardTerminalOperations";
import { cardTerminalBatchesRouter } from "./routers/cardTerminalBatches";
import { notificationsRouter } from "./routers/notifications";
import { uiLocaleRouter } from "./routers/uiLocale";
import { navFavoritesRouter } from "./routers/navFavorites";
import { emailIngestionRouter } from "./routers/emailIngestion";
import { configRouter } from "./routers/configRouter";
import { onboardingRouter } from "./routers/onboardingRouter";
import { setupWizardRouter } from "./routers/setupWizard";
import { coreHomeRouter } from "./routers/coreHome";
import { assertSeatAvailable } from "./setupWizardDb";
import { dailyControlRouter } from "./routers/dailyControl";
import { proposalsRouter } from "./routers/proposals";
import { commercialFollowupRouter } from "./routers/commercialFollowup";
import { crmTagsRouter } from "./routers/crmTags";
import { crmTasksRouter } from "./routers/crmTasks";
import { crmFunnelRouter } from "./routers/crmFunnel";
import { pricingRulesRouter } from "./routers/pricingRules";
import { customRolesRouter } from "./routers/customRoles";
import { sitesRouter } from "./routers/sites";
import { inventoryRouter } from "./routers/inventory";
import { communitiesRouter } from "./routers/communities";
import { academy } from "./academy";
import { storageUsageRouter } from "./routers/storageUsage";
import { loyaltyRouter } from "./routers/loyalty";
import { socialNetRouter } from "./routers/socialNet";
import { ghlInboxRouter } from "./routers/ghlInbox";
import { vapiCallsRouter } from "./routers/vapiCalls";
import { voiceSetupRouter } from "./routers/voiceSetup";
import { emailAccountsRouter } from "./routers/emailAccounts";
import { emailInboxRouter } from "./routers/emailInbox";
import { emailCommunicationsRouter } from "./routers/emailCommunications";
import { redirectsRouter } from "./routers/redirects";
import { partnersRouter } from "./routers/partners";
import { publicExpensesRouter } from "./routers/publicExpenses";
import { fiscalAuditRouter } from "./routers/fiscalAuditRouter";
import { blogRouter } from "./routers/blog";
import { getAllCounters, updateCounterPrefix, resetCounter, getDocumentNumberLogs, CounterResetError } from "./documentNumbers";
import type { DocumentType } from "./documentNumbers";
import { runNumberingAudit } from "./numberingAudit";
import { integrationEnv } from "./_core/tenantConfig";
import { protectLegacySecret, revealLegacySecret } from "./_core/credentials/legacyFields";
import { sampleUrl } from "./_core/productIdentity";
import { assertCheckoutLinePriced } from "./checkoutLinePricing";
import { activeRules as activePricingRules, webRulesForProduct } from "./pricingRulesDb";
import { madridToday, priceLine, type PricingRule } from "../shared/pricingRules";
import { assertFiscalSettingValue } from "./fiscalSettingsValidation";
import { PAGE_INPUT_RE } from "../shared/studio/pagePaths";
import { chromeGlobalKeys } from "../shared/studio/chromeAdvanced";
import type { PageBlock } from "../shared/pageBlocks";
import { PAGE_LIMITS } from "../shared/pageBlocks";
const adminProcedure = permissionProcedure("settings.manage", ["admin"]);
/** La contabilidad es de toda la empresa: con varias sedes, solo quien trabaja en todas. */
const companyAccountingProcedure = adminProcedure.use(async ({ ctx, next }) => {
  await assertAllSites({ id: ctx.user.id, role: String(ctx.user.role) });
  return next();
});

/** Expedientes REAV: lo que nació de una venta de caja de otra sede no se abre ni se cambia. */
const reavProcedure = adminProcedure.use(async ({ ctx, path, getRawInput, next }) => {
  await assertSalesSiteInput(ctx.user, path, await getRawInput());
  return next();
});

/** Constructor de la web: los avisos para la persona (dirección repetida, portada…) llegan como petición incorrecta. */
/** Quién guarda en Studio: el id de la persona (dueña de sus puntos de restauración); sin sesión de persona, ninguno. */
const ownerOf = (user: { id?: number | string } | null | undefined): string | null => (user?.id != null ? String(user.id) : null);

async function pageBuilderCall<T>(fn: () => Promise<T>): Promise<T> {
  const { PageBlocksError } = await import("./_core/pageBlocks");
  try {
    return await fn();
  } catch (e) {
    if (e instanceof PageBlocksError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    // Otra sesión guardó antes: el editor conserva el trabajo local y deja decidir (código estable CONFLICT)
    if (e instanceof Error && e.name === "PageConflictError") throw new TRPCError({ code: "CONFLICT", message: e.message });
    throw e;
  }
}

/** ST-28: el archivo debe llevar el sello de ESTA empresa y no estar alterado; si no, se rechaza (falla cerrado). */
async function assertOwnPageSeal(file: string): Promise<void> {
  const [{ verifyPageSeal, SEAL_REJECTED }, { sessionSecret }] = await Promise.all([import("./studioPageSeal"), import("./_core/sessionSecret")]);
  let doc: unknown = null;
  try { doc = JSON.parse(file); } catch { /* validateImport informará del formato; sin JSON no hay sello */ }
  if (!verifyPageSeal(doc, getTenantIdOrDefault(), sessionSecret())) throw new TRPCError({ code: "BAD_REQUEST", message: SEAL_REJECTED });
}

/** Multidioma (E-1): ejecuta contra la base de datos de la empresa en curso; el error de validación es un BAD_REQUEST. */
async function i18nCall<T>(fn: (repo: import("./i18nService").I18nRepo) => Promise<T>): Promise<T> {
  const [{ I18nError }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
  try {
    return await fn(sqlI18nRepo());
  } catch (e) {
    if (e instanceof I18nError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    // Versiones de idioma: mismo código estable que la principal cuando otra sesión ha guardado antes (o tiene el cerrojo)
    if (e instanceof Error && e.name === "PageConflictError") throw new TRPCError({ code: "CONFLICT", message: e.message });
    if (e instanceof Error && e.name === "PageBlocksError") throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
    throw e;
  }
}

/** Las versiones de idioma se escriben bajo el cerrojo de su página, como la principal: se lee y se escribe sin que otra sesión se cuele. */
async function underPageLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
  const { withPageLock } = await import("./pageBuilderDb");
  return withPageLock(slug, fn);
}

/** Bloques de referencia del principal: lo publicado o, si aún no hay, lo que abre su editor. */
async function principalBlocksFor(slug: string) {
  const { getPublishedBlocks, getPageEditor } = await import("./pageBuilderDb");
  return (await getPublishedBlocks(slug)) ?? (await getPageEditor(slug))?.blocks ?? [];
}

/**
 * Extras de una reserva online.
 * No existe un catálogo de extras en servidor, así que el precio de un extra NO puede
 * proceder del cliente (hasta ahora se sumaba tal cual, admitiendo importes negativos).
 * Ningún cliente actual envía extras (siempre []); se rechaza cualquier extra hasta que
 * exista un catálogo y se recalcule por id en servidor.
 */
const noClientPricedExtras = z
  .array(z.object({ name: z.string(), price: z.number(), quantity: z.number() }))
  .max(0, "Los extras no están disponibles en la reserva online.")
  .default([]);

// Social Token Net por sector: puntos por alquiler entregado y clase impartida de Ski Net (eventos del SDK)
installSectorLoyalty(getSdkRuntime().events);

/** Suplementos marcados de un producto en el pago online: ids → líneas con importe del servidor; un id ajeno o caducado se rechaza. */
async function resolveSuppForCheckout(productId: number, ids: number[] | undefined, people: number, programmeVariantId?: number | null): Promise<SupplementLine[]> {
  if (!ids || ids.length === 0) return [];
  const rows = await getVariantsByExperience(productId, { includeSupplements: true });
  try {
    // Un suplemento puede estar acotado a ciertas opciones del programa (p. ej. Lifetime Access solo con ONLINE COMPLETO / INTENSIV)
    const scopes = await supplementScopes(rows.filter((v) => !!v.supplementGroup).map((v) => v.id));
    return resolveSupplements(ids, rows as any, people, { programmeVariantId: programmeVariantId ?? null, scopes });
  } catch (e) {
    if (e instanceof SupplementError) throw new TRPCError({ code: "BAD_REQUEST", message: `${e.message} No se ha realizado ningún cobro.` });
    throw e;
  }
}
const suppNameSuffix = (lines: SupplementLine[]): string => (lines.length ? ` + ${lines.map((l) => l.name).join(" + ")} (suplemento opcional)` : "");

export const appRouter = router({
  system: systemRouter,
  publicExpenses: publicExpensesRouter,
  financial: expensesModuleRouter,
  bankMovements: bankMovementsRouter,
  financeSync: financeSyncRouter,
  cashRegister: cashRegisterRouter,
  cardTerminalOperations: cardTerminalOperationsRouter,
  cardTerminalBatches: cardTerminalBatchesRouter,
  notifications: notificationsRouter,
  uiLocale: uiLocaleRouter,
  navFavorites: navFavoritesRouter,
  dailyControl: dailyControlRouter,
  emailIngestion: emailIngestionRouter,
  config: configRouter,
  onboarding: onboardingRouter,
  setupWizard: setupWizardRouter,
  coreHome: coreHomeRouter,
  cancellations: cancellationsRouter,
  proposals: proposalsRouter,
  emailTemplates: emailTemplatesRouter,
  partners: partnersRouter,
  operations: operationsRouter,
  hr: hrRouter,
  gestoria: gestoriaRouter,
  fiscalAudit: fiscalAuditRouter,
  pdfTemplates: pdfTemplatesRouter,
  integrations: integrationsRouter,
  cookieAudit: cookieAuditRouter,
  modules: modulesRouter,
  panel: panelRouter,
  subscription: subscriptionRouter,
  domains: domainsRouter,
  connect: connectRouter,
  support: supportRouter,
  dataExport: dataExportRouter,
  accountSecurity: accountSecurityRouter,
  auth: router({
    me: publicProcedure.query((opts) => {
      // Sin poder comprobar la sesión no se responde «no hay usuario» (el cliente cerraría la sesión): 503
      if (!opts.ctx.user && opts.ctx.authUnavailable) throw authUnavailableTrpcError(opts.ctx.authUnavailable);
      return toPublicUser(opts.ctx.user);
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      clearSessionCookies(ctx.res);
      return { success: true } as const;
    }),
    myPermissions: protectedProcedure.query(async ({ ctx }) => {
      try {
        const { getUserPermissions } = await import("./_core/rbac");
        return await getUserPermissions(ctx.user.id, ctx.user.role as string);
      } catch {
        return [] as string[];
      }
    }),
  }),

  // ─── PUBLIC ROUTES ────────────────────────────────────────────────────────
  public: router({
    // Aportaciones voluntarias (server/routers/contributions.ts)
    ...contributionPublicProcedures,
    getFeaturedExperiences: publicProcedure.input(z.object({ locale: z.string().max(35).optional() }).optional()).query(async ({ input }) => {
      const rows = await getFeaturedExperiences();
      if (!input?.locale) return rows;
      const [{ localizeProducts }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
      return localizeProducts(sqlI18nRepo(), rows, input.locale);
    }),

    getExperiences: publicProcedure
      .input(z.object({
        categorySlug: z.string().optional(),
        locationSlug: z.string().optional(),
        /** Estos productos por su dirección, de cualquier categoría (el bloque «Productos» los pone delante). */
        slugs: z.array(z.string().regex(/^[a-z0-9-]{1,128}$/)).max(12).optional(),
        limit: z.number().min(1).max(50).default(12),
        offset: z.number().min(0).default(0),
        /** Tienda de una pyme: también los publicados que no están a la venta, para mostrarlos como agotados. */
        includeSoldOut: z.boolean().optional(),
        /** Catálogo público: precio «desde» (la opción más barata) de los productos que lo enseñan */
        withFromPrice: z.boolean().optional(),
        /** Multidioma: nombre, resumen y slug de cada producto en ese idioma (solo traducciones validadas) */
        locale: z.string().max(35).optional(),
        /**
         * E-4: con esto devuelve las próximas convocatorias visibles (de un producto, de una categoría o de toda la
         * tienda) en lugar de los productos. Va por esta consulta, ya pública, para no ampliar la lista de rutas sin sesión.
         */
        editions: z.object({
          experienceId: z.number().int().positive().optional(),
          productSlug: z.string().regex(/^[a-z0-9-]{1,128}$/).optional(),
          categorySlug: z.string().regex(/^[a-z0-9-]{1,128}$/).optional(),
          /** Multidioma: textos de las convocatorias en ese idioma (solo traducciones validadas) */
          locale: z.string().max(35).optional(),
        }).optional(),
      }))
      .query(async ({ input }) => {
        if (input.editions) {
          const { listPublicEditions } = await import("./editionsDb");
          const { locale, ...filter } = input.editions;
          const list = await listPublicEditions({ ...filter, limit: input.limit });
          if (locale) {
            const [{ localizeEditions }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
            return (await localizeEditions(sqlI18nRepo(), list, locale)) as unknown as ReturnType<typeof getPublicExperiences>;
          }
          return list as unknown as ReturnType<typeof getPublicExperiences>;
        }
        const rows = await getPublicExperiences(input);
        if (!input.withFromPrice && !input.locale) return rows;
        const { publicProductListing } = await import("./publicCatalog");
        const out = (await publicProductListing(input, rows)) as typeof rows;
        // Productos con convocatorias pero ninguna visible: la tarjeta avisa «Fecha pendiente de confirmación»
        const { datePendingProducts } = await import("./editionsDb");
        const pending = await datePendingProducts(out.map((p) => p.id));
        // Próxima convocatoria de cada producto para la tarjeta; si no se puede leer, la tarjeta sale sin ella
        const { shopNextEditions } = await import("./shopCardEditions");
        const next = await shopNextEditions(out.map((p) => p.id), input.locale).catch(() => new Map());
        return out.map((p) => ({ ...p, ...(pending.has(p.id) ? { datePending: true } : {}), ...(next.has(p.id) ? { nextEdition: next.get(p.id) } : {}) })) as typeof rows;
      }),

    getExperienceBySlug: publicProcedure
      .input(z.object({ slug: z.string(), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        // Multidioma: ficha del idioma de la URL (`/<idioma>/tienda/<slug>`); sin `locale`, exactamente la de siempre
        let exp: Awaited<ReturnType<typeof getExperienceBySlug>> = null;
        let i18n: import("./i18nProducts").ProductI18nInfo | undefined;
        if (input.locale) {
          const [{ localizeProductBySlug }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
          const r = await localizeProductBySlug(sqlI18nRepo(), input.slug, input.locale, getExperienceBySlug);
          if (r.kind === "ok") {
            exp = r.product;
            i18n = r.i18n;
          }
        } else {
          exp = await getExperienceBySlug(input.slug);
        }
        if (!exp) throw new TRPCError({ code: "NOT_FOUND" });
        // Promociones de la tienda (reglas de precios Business, canal web) para enseñar el precio final y el ahorro;
        // el importe lo recalcula siempre el servidor al pagar. Sin reglas, lista vacía.
        const { datePendingProducts } = await import("./editionsDb");
        const datePending = (await datePendingProducts([exp.id])).has(exp.id);
        return { ...exp, pricingRules: showsPrice(exp) ? await webRulesForProduct({ id: exp.id, categoryId: exp.categoryId ?? null }) : [], datePending, ...(i18n ? { i18n } : {}) };
      }),

    /**
     * Suplementos opcionales del producto (alimentación ayurvédica…), AGRUPADOS por tramos y aparte de las opciones del
     * programa. Nunca vienen marcados: los importes que ve la persona son orientativos; el servidor los recalcula.
     */
    getSupplementsByExperience: publicProcedure
      .input(z.object({ experienceId: z.number(), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        const { getExperienceById: byId } = await import("./db");
        const prod = await byId(input.experienceId);
        if (!prod || !showsPrice(prod)) return [];
        if (input.locale) {
          const [{ priceHiddenInLocale }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
          if (await priceHiddenInLocale(sqlI18nRepo(), prod, input.locale)) return [];
        }
        const rows = (await getVariantsByExperience(input.experienceId, { includeSupplements: true })).filter((v) => !!v.supplementGroup);
        if (!rows.length) return [];
        let shown = rows;
        if (input.locale) {
          const [{ localizeVariants }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
          shown = (await localizeVariants(sqlI18nRepo(), rows, input.locale)) as typeof rows;
        }
        return supplementOffers(shown, await supplementScopes(rows.map((v) => v.id)));
      }),

    getVariantsByExperience: publicProcedure
      .input(z.object({ experienceId: z.number(), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        // E-6: sin precio fijo no se enseñan opciones de precio
        const { getExperienceById: byId } = await import("./db");
        const prod = await byId(input.experienceId);
        if (prod && !showsPrice(prod)) return [];
        if (prod && input.locale) {
          const [{ priceHiddenInLocale }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
          if (await priceHiddenInLocale(sqlI18nRepo(), prod, input.locale)) return [];
        }
        const rows = await getVariantsByExperience(input.experienceId);
        if (!input.locale) return rows;
        const [{ localizeVariants }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
        return localizeVariants(sqlI18nRepo(), rows, input.locale);
      }),


    setPassword: publicProcedure.input(z.object({
      token: z.string().min(16).max(256),
      password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(256),
    })).mutation(async ({ input }) => {
      const bcrypt = await import("bcryptjs");
      const user = await getUserByInviteToken(input.token);
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "Token inválido o expirado" });
      // Sin caducidad o caducada: no se acepta (el administrador puede reenviar la invitación)
      if (!user.inviteTokenExpiry || new Date() > user.inviteTokenExpiry) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "El enlace ha expirado. Solicita un nuevo enlace al administrador." });
      }
      const passwordHash = await bcrypt.hash(input.password, 12);
      // Canje atómico: un solo uso aunque lleguen dos peticiones con el mismo enlace
      if (!(await redeemInviteToken(user.id, input.token, passwordHash))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Token inválido o expirado" });
      }
      // El correo de la propia cuenta (quien tiene el enlace ya lo conoce): la pantalla inicia sesión con él por el
      // inicio de sesión normal, así no hay un paso intermedio de «Acceso restringido»
      return { success: true, name: user.name, email: user.email ?? null };
    }),

    getCategories: publicProcedure.input(z.object({ locale: z.string().max(35).optional() }).optional()).query(async ({ input }) => {
      const rows = await getPublicCategories();
      if (!input?.locale) return rows;
      const [{ localizeCategories }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
      return localizeCategories(sqlI18nRepo(), rows, input.locale);
    }),

    // Identidad corporativa pública del tenant (marca, logotipo, colores, contacto) y tipo de ficha de producto
    // (sectorial o genérica de tienda; solo presentación, ver server/storefront.ts)
    getTheme: publicProcedure.query(async () => {
      const { getSystemSetting } = await import("./config");
      const { buildTheme, PUBLIC_THEME_KEYS } = await import("./_core/theme");
      const { isMultiTenant } = await import("./_core/tenant");
      const vals: Record<string, string> = {};
      await Promise.all(PUBLIC_THEME_KEYS.map(async (k) => { vals[k] = await getSystemSetting(k, ""); }));
      const { getStorefront } = await import("./storefront");
      const theme = buildTheme((k) => vals[k] || undefined, { multi: isMultiTenant() });
      if (theme.whatsappButton) theme.whatsappButton = await (await import("./whatsappButtonDb")).withWhatsappPaths(theme.whatsappButton);
      // Secciones de la web según lo contratado (tienda, presupuesto, cupones) para su menú, sus textos y sus rutas
      const { readPublicSiteFeatures } = await import("./publicSite");
      // Con los correos a compradores bloqueados (prueba gratuita) la tienda no promete la confirmación por correo
      const { buyerEmailsEnabled } = await import("./shopOrdersDb");
      const testSaleIds = await (await import("./testSaleDb")).testSaleProductIds().catch(() => [] as number[]);
      // ES-044: contenido PUBLICADO de los bloques globales que usan la cabecera y el pie (composición y megamenús); null = ninguno
      let chromeBlocks: Record<string, PageBlock[]> | null = null;
      const chromeKeys = theme.neutralSite ? chromeGlobalKeys(theme.siteUi?.chrome) : [];
      if (chromeKeys.length) {
        const { resolvePublicGlobals } = await import("./studioGlobalBlocksSqlRepo");
        chromeBlocks = {};
        for (const key of chromeKeys.slice(0, 20)) {
          const flat = await resolvePublicGlobals([{ id: `chrome-${key}`.slice(0, 64), type: "global_ref", data: { globalKey: key, accent: "auto" } } as PageBlock]);
          if (flat?.length) chromeBlocks[key] = flat;
        }
      }
      return { ...theme, chromeBlocks, storefront: { ...(await getStorefront()), buyerEmails: await buyerEmailsEnabled(), payments: { redsys: isRedsysConfigured(), stripe: await stripeAvailableForPublic() }, testSaleProductIds: testSaleIds }, siteFeatures: theme.neutralSite ? await readPublicSiteFeatures() : null };
    }),

    // Página estática del tenant, con HTML saneado (lista blanca)
    getTenantPage: publicProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        // Portada y textos legales iniciales de la empresa (se crean una vez si faltan; solo multiempresa)
        const { ensureStarterPages, readSiteTokenData } = await import("./starterSiteDb");
        await ensureStarterPages();
        const db = await getDb();
        if (!db) return null;
        const { staticPages } = await import("../drizzle/schema");
        const { sanitizeRichHtml } = await import("./_core/htmlSanitize");
        // Multidioma (E-1): solo con `locale`; sin él, todo lo de abajo es exactamente lo de siempre
        const { resolveTenantPageLocale } = await import("./i18nPublic");
        const i18n = input.locale ? await resolveTenantPageLocale(input.slug, input.locale) : null;
        if (i18n?.kind === "notFound") return null;
        if (i18n?.kind === "redirect") return { slug: "", title: "", html: "", metaTitle: null, metaDescription: null, blocks: null, redirectTo: i18n.to };
        // «inicio» es la portada: la página que la empresa haya elegido como tal (Web › Páginas)
        const { resolvePublicSlug, getPublishedBlocks } = await import("./pageBuilderDb");
        const slug = await resolvePublicSlug(i18n?.principalSlug ?? input.slug);
        const [row] = await db.select().from(staticPages).where(eq(staticPages.slug, slug)).limit(1);
        if (!row || !row.isPublished) return null;
        // La plantilla de ficha de una colección es solo un molde: no se sirve por su propia dirección
        if ((await import("../shared/studio/collections")).isCollectionTemplateSlug(row.slug)) return null;
        // Texto legal de relleno de la plantilla, sin completar: nunca se publica en nombre de la empresa
        const { isLegalPlaceholder } = await import("../shared/tenantNav");
        if (isLegalPlaceholder(row.slug, row.content)) return null;
        // Texto sin formato → párrafos; saneado con lista blanca; después, los datos de la empresa (ya escapados)
        const { plainTextToHtml, renderSiteTokens } = await import("./_core/templates/starterSite");
        const tokens = await readSiteTokenData();
        // Página hecha con el constructor: sus bloques publicados (saneados), con los datos de la empresa
        const { renderBlockTokens } = await import("./_core/pageBlocks");
        // Bloques globales vinculados (CAP-20): la web ve el contenido PUBLICADO de cada global; sin referencias no se consulta nada
        const { resolvePublicGlobals } = await import("./studioGlobalBlocksSqlRepo");
        const blocks = await resolvePublicGlobals(await getPublishedBlocks(row.slug));
        // Página traducida y validada: su propio contenido, nunca mezclado con el del principal
        if (i18n?.kind === "translated") {
          const { renderBlockTokens: renderTranslated } = await import("./_core/pageBlocks");
          const { filterScheduledBlocks } = await import("../shared/pageBlocks");
          const { attachPageBlockStates } = await import("./dataSources/attachPageBlockStates");
          return await attachPageBlockStates({
            ...(await (await import("./studioPageSeo")).crumbsForServedPage(input, row.slug)),
            slug: row.slug,
            title: renderSiteTokens(i18n.page.title, tokens),
            html: "",
            metaTitle: i18n.page.metaTitle ? renderSiteTokens(i18n.page.metaTitle, tokens) : null,
            metaDescription: i18n.page.metaDescription ? renderSiteTokens(i18n.page.metaDescription, tokens) : null,
            blocks: filterScheduledBlocks(renderTranslated((await resolvePublicGlobals(i18n.page.blocks ?? [])) ?? [], tokens) as any[], Date.now()),
            i18n: { locale: i18n.locale, htmlLang: i18n.htmlLang, fallback: false },
          }, input.locale);
        }
        const { attachPageBlockStates } = await import("./dataSources/attachPageBlockStates");
        return await attachPageBlockStates({
          ...(i18n?.kind === "fallback" ? { i18n: { locale: i18n.locale, htmlLang: i18n.htmlLang, fallback: true } } : {}),
          ...(await (await import("./studioPageSeo")).crumbsForServedPage(input, row.slug)),
          slug: row.slug,
          title: renderSiteTokens(row.title, tokens),
          html: renderSiteTokens(sanitizeRichHtml(plainTextToHtml(row.content ?? "")), tokens),
          metaTitle: row.metaTitle ? renderSiteTokens(row.metaTitle, tokens) : null,
          metaDescription: row.metaDescription ? renderSiteTokens(row.metaDescription, tokens) : null,
          blocks: blocks ? (await import("../shared/pageBlocks")).filterScheduledBlocks(renderBlockTokens(blocks, tokens) as any[], Date.now()) : null,
        }, i18n?.kind === "principal" ? undefined : input.locale);
      }),

    /** Migas de la página que se ve (Elephant Studio › Ajustes de la página); sin migas activas, `crumbs: null`. */
    getPageCrumbs: publicProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => (await import("./studioPageSeo")).crumbsForPublicPage(input)),

    /** E-7: clave pública de Turnstile de ESTA empresa (null si no la ha configurado: el formulario funciona sin ella). */
    studioFormCaptcha: publicProcedure.query(async () => {
      const { readCaptchaConfig } = await import("./_core/studioFormsCaptcha");
      const { getVault } = await import("./_core/credentials/runtime");
      const cfg = await readCaptchaConfig(getVault()).catch(() => null);
      return { siteKey: cfg?.siteKey ?? null };
    }),

    /** Bloque «Prueba gratuita»: dirección pública del plano de control si ESTA empresa puede ofrecer el alta (server/_core/studioTrial.ts); si no, null. */
    studioTrialConfig: publicProcedure.query(async () => {
      const { resolveTrialEndpoint } = await import("./_core/studioTrial");
      const { peekTenantContext } = await import("./_core/tenant");
      return resolveTrialEndpoint(process.env, peekTenantContext()?.tenantId ?? "single");
    }),

    getLocations: publicProcedure.input(z.object({ locale: z.string().max(35).optional() }).optional()).query(async ({ input }) => {
      const rows = await getPublicLocations();
      if (!input?.locale) return rows;
      const [{ localizeLocations }, { sqlI18nRepo }] = await Promise.all([import("./i18nProducts"), import("./i18nSqlRepo")]);
      return localizeLocations(sqlI18nRepo(), rows, input.locale);
    }),

    getSlideshowItems: publicProcedure.input(z.object({ locale: z.string().max(35).optional() }).optional()).query(async ({ input }) => {
      const items = await getSlideshowItems();
      if (!input?.locale) return items;
      const [{ localizeSlides }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
      return localizeSlides(sqlI18nRepo(), items, input.locale);
    }),

    getMenuItems: publicProcedure
      .input(z.object({ zone: z.enum(["header", "footer"]).default("header"), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        const items = await getAllMenuItems(input.zone);
        // Web de cada empresa: sin enlaces a sus páginas en borrador (p. ej. textos legales aún sin revisar)
        const { isMultiTenant } = await import("./_core/tenant");
        if (!isMultiTenant()) return items;
        const { hideUnpublishedPageLinks } = await import("../shared/tenantNav");
        const visible = hideUnpublishedPageLinks(items, new Set(await getUnpublishedPageSlugs()));
        // Multidioma (E-1): menú del idioma pedido; sin idioma o sin idiomas adicionales, el de siempre
        if (!input.locale) return visible;
        const [{ localizeMenu }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
        return localizeMenu(sqlI18nRepo(), visible, input.locale);
      }),

    /**
     * Texto del pie (ajuste «Texto del pie») en el idioma pedido: el del principal para el idioma principal; en otro
     * idioma, solo su traducción VALIDADA (si no la hay, nada: nunca el texto de otro idioma bajo la página).
     */
    getFooterText: publicProcedure
      .input(z.object({ locale: z.string().max(35).optional() }).optional())
      .query(async ({ input }) => {
        const { isMultiTenant } = await import("./_core/tenant");
        const { getSystemSetting } = await import("./config");
        const principal = ((await getSystemSetting("site_footer_text", "")) ?? "").trim().slice(0, 240);
        if (!isMultiTenant() || !input?.locale) return { text: principal || null };
        const [{ getI18nConfig }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
        const repo = sqlI18nRepo();
        const cfg = await getI18nConfig(repo);
        const loc = input.locale.toLowerCase();
        if (loc === cfg.defaultLocale || !cfg.locales.some((l) => l.locale === loc && l.status === "validated")) return { text: principal || null };
        const row = (await repo.listContentTranslations("setting", loc, true)).find((t) => t.entityKey === "site_footer_text");
        const v = (row?.fields.value ?? "").replace(/[<>]/g, "").trim().slice(0, 240);
        return { text: v || null };
      }),

    /** Idiomas públicos de la web (E-1). Sin idiomas adicionales: `multilingual = false` y nada que mostrar. */
    getSiteLocales: publicProcedure.query(async () => {
      const { isMultiTenant } = await import("./_core/tenant");
      if (!isMultiTenant()) return { multilingual: false, defaultLocale: "es", locales: ["es"] };
      const [{ getI18nConfig }, { sqlI18nRepo }, { isMultilingual, publicLocales }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo"), import("../shared/i18n")]);
      const cfg = await getI18nConfig(sqlI18nRepo());
      const locales = publicLocales(cfg);
      return { multilingual: isMultilingual(cfg) && locales.length > 1, defaultLocale: cfg.defaultLocale, locales };
    }),

    /** Versiones de la página en la ruta dada, para el selector de idioma (enlaces reales, sin origen). */
    getPageAlternates: publicProcedure
      // `policyLocale`: además, la dirección y versión de ese texto legal para un comprador en ese idioma (pago)
      .input(z.object({ path: z.string().max(300), policyLocale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        const { isMultiTenant } = await import("./_core/tenant");
        if (!isMultiTenant()) return { htmlLang: "es", alternates: [] };
        if (input.policyLocale) {
          const policy = await (await import("./checkoutPoliciesDb")).resolvePolicy(input.path, input.path, input.policyLocale);
          return { htmlLang: policy?.locale ?? "es", alternates: [], policy };
        }
        const [{ resolveRequest }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
        const r = await resolveRequest(sqlI18nRepo(), input.path, "");
        if (r.kind === "page") {
          const alternates = r.seo.alternates.filter((a) => a.hreflang !== "x-default");
          if (r.decision.kind === "fallback") return { htmlLang: r.seo.htmlLang, alternates };
          const { getI18nConfig } = await import("./i18nService");
          const { publicLocales } = await import("../shared/i18n");
          const all = publicLocales(await getI18nConfig(sqlI18nRepo()));
          // Sin otra versión publicada no hay alternativas hreflang, pero el selector sí debe nombrar el idioma que falta
          const shown = alternates.length ? alternates : [{ hreflang: r.locale, href: input.path }];
          const unavailable = all.filter((l) => !shown.some((a) => a.hreflang === l));
          return { htmlLang: r.seo.htmlLang, alternates: unavailable.length ? shown : alternates, unavailable };
        }
        // Ficha de producto: la misma ficha en cada idioma público (también los aún sin traducir, que lo avisan)
        if (r.kind === "product") return { htmlLang: r.seo.htmlLang, alternates: r.switcher };
        // Catálogo: el mismo catálogo en cada idioma público
        if (r.kind === "catalog") return { htmlLang: r.seo.htmlLang, alternates: r.switcher };
        // Blog: el listado y la entrada, en los idiomas en que existen
        if (r.kind === "blog" || r.kind === "blogPost") return { htmlLang: r.seo.htmlLang, alternates: r.switcher };
        return { htmlLang: "es", alternates: [] };
      }),

    submitLead: publicProcedure
      .input(z.object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().optional(),
        company: z.string().optional(),
        message: z.string().optional(),
        experienceId: z.number().optional(),
        locationId: z.number().optional(),
        preferredDate: z.string().optional(),
        numberOfPersons: z.number().optional(),
        budget: z.string().optional(),
        selectedCategory: z.string().optional(),
        selectedProduct: z.string().optional(),
        source: z.string().optional(),
        /**
         * Formulario a medida de Elephant Studio (server/_core/studioForms.ts): se valida contra el formulario
         * PUBLICADO y la oportunidad sale de sus respuestas (nombre, correo y mensaje de arriba se ignoran).
         */
        /**
         * E-6 / E-4: solicitud de información o de plaza de un producto (server/productRequests.ts). Los datos de la
         * persona van en los campos de arriba; esto añade el producto, la edición, las plazas y el consentimiento.
         */
        productRequest: z.object({
          experienceId: z.number().int().positive(),
          editionId: z.number().int().positive().optional(),
          seats: z.number().int().min(1).max(50).optional(),
          consent: z.boolean(),
          website: z.string().max(500).optional(),
          elapsedMs: z.number().int().min(0).optional(),
          page: z.string().max(200).optional(),
          variantId: z.number().int().positive().optional(),
          /** Suplementos opcionales marcados (ids); solo se anotan en la solicitud, sin cobro */
          supplementIds: z.array(z.number().int().positive()).max(5).optional(),
          lang: z.string().max(5).optional(),
          /** Fecha de inicio deseada (YYYY-MM-DD) de un producto sin convocatoria; el servidor la valida contra el periodo del producto */
          startDate: z.string().max(10).optional(),
        }).optional(),
        studioForm: z.object({
          slug: z.string().regex(PAGE_INPUT_RE),
          blockId: z.string().regex(/^[a-z0-9-]{1,40}$/i),
          values: z.record(z.string().regex(/^f\d{1,2}$/), z.union([z.string().max(4000), z.array(z.string().max(200)).max(50), z.boolean()])).refine((v) => Object.keys(v).length <= 25),
          consent: z.boolean().optional(),
          marketingConsent: z.boolean().optional(),
          website: z.string().max(500).optional(),
          elapsedMs: z.number().int().min(0).optional(),
          /** E-7: página de origen y UTM (el servidor los sanea); respuesta del widget Turnstile si la empresa lo activó */
          meta: z.object({
            page: z.string().max(200).optional(),
            referrer: z.string().max(300).optional(),
            utm: z.object({ source: z.string().max(100), medium: z.string().max(100), campaign: z.string().max(100), term: z.string().max(100), content: z.string().max(100) }).partial().optional(),
          }).optional(),
          captchaToken: z.string().max(2048).optional(),
          /** CAP-07: clave de idempotencia del intento (una por formulario abierto) */
          idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
          /** Archivos de los campos «file», en base64 (se validan contra el formulario publicado) */
          files: z.array(z.object({ key: z.string().regex(/^f\d{1,2}$/), name: z.string().min(1).max(200), data: z.string().max(14_000_000) })).max(5).optional(),
        }).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        if (input.productRequest) {
          const { sameSiteRequest } = await import("./_core/studioFormsSubmit");
          const { processProductRequest, defaultRequestContext, ProductRequestError } = await import("./productRequests");
          // Mensajes a la persona en el idioma de la web que veía
          const { siteUiText } = await import("../shared/siteUiText");
          const ui = siteUiText(input.productRequest.lang);
          const hdr = (n: string) => { const v = ctx.req.headers[n]; return Array.isArray(v) ? v[0] : v; };
          if (!sameSiteRequest({ origin: hdr("origin"), referer: hdr("referer"), hosts: [hdr("x-forwarded-host"), hdr("host")] })) {
            throw new TRPCError({ code: "FORBIDDEN", message: ui.requestWrongOrigin });
          }
          const ip = ctx.req.ip || ctx.req.socket.remoteAddress || "desconocida";
          try {
            const pr = input.productRequest;
            return { ...(await processProductRequest({ ...pr, name: input.name, email: input.email, phone: input.phone, message: input.message }, await defaultRequestContext(ip))), success: true as const };
          } catch (e) {
            if (e instanceof ProductRequestError) throw new TRPCError({ code: e.code, message: e.message });
            const { isMissingEditionsSchema } = await import("./editionsDb");
            if (isMissingEditionsSchema(e)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: ui.seatRequestsInactive });
            throw e;
          }
        }
        if (input.studioForm) {
          const sf = input.studioForm;
          const { processStudioSubmission, StudioSubmitError, sameSiteRequest } = await import("./_core/studioFormsSubmit");
          const { defaultSubmitDeps } = await import("./_core/studioFormsRuntime");
          const { turnstileRemoteIp } = await import("./_core/studioFormsCaptcha");
          // CSRF: el envío tiene que salir de esta misma web (el navegador manda siempre Origin en un POST entre sitios)
          const hdr = (n: string) => { const v = ctx.req.headers[n]; return Array.isArray(v) ? v[0] : v; };
          if (!sameSiteRequest({ origin: hdr("origin"), referer: hdr("referer"), hosts: [hdr("x-forwarded-host"), hdr("host")] })) {
            throw new TRPCError({ code: "FORBIDDEN", message: "No se ha podido enviar el formulario desde esta dirección." });
          }
          const ip = ctx.req.ip || ctx.req.socket.remoteAddress || "desconocida";
          try {
            const r = await processStudioSubmission({ slug: sf.slug, blockId: sf.blockId, values: sf.values, consent: sf.consent, marketingConsent: sf.marketingConsent, website: sf.website, elapsedMs: sf.elapsedMs, meta: sf.meta, captchaToken: sf.captchaToken, idempotencyKey: sf.idempotencyKey, captchaIp: turnstileRemoteIp({ reqIp: ctx.req.ip || ctx.req.socket.remoteAddress, cfConnectingIp: hdr("cf-connecting-ip"), trustCloudflare: process.env.STUDIO_TRUST_CF_IP === "1" }), files: sf.files }, ip, await defaultSubmitDeps());
            if (!r.ok) return { success: false, studio: { ok: false as const, errors: r.errors } };
            return { id: r.id, success: true, studio: { ok: true as const, message: r.message, redirectUrl: r.redirectUrl, reference: r.reference, duplicate: r.duplicate } };
          } catch (e) {
            if (e instanceof StudioSubmitError) throw new TRPCError({ code: e.code, message: e.message });
            throw e;
          }
        }
        return createLead({
          ...input,
          source: input.source ?? "web_experiencia",
          leadSourceCode: "HOME_FORM",
        });
      }),

    submitBudget: publicProcedure
      .input(z.object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(6),
        arrivalDate: z.string(),
        adults: z.number().int().min(1).default(1),
        children: z.number().int().min(0).default(0),
        selectedCategory: z.string().min(1),
        selectedProduct: z.string().min(1),
        activitiesJson: z.array(z.object({
          experienceId: z.number(),
          experienceTitle: z.string(),
          family: z.string(),
          participants: z.number(),
          details: z.record(z.string(), z.union([z.string(), z.number()])),
        })).optional(),
        comments: z.string().optional(),
        honeypot: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        // Anti-spam: honeypot
        if (input.honeypot) return { success: true };

        const lead = await createLead({
          name: input.name,
          email: input.email,
          phone: input.phone,
          message: input.comments,
          preferredDate: input.arrivalDate,
          numberOfAdults: input.adults,
          numberOfChildren: input.children,
          numberOfPersons: input.adults + input.children,
          selectedCategory: input.selectedCategory,
          selectedProduct: input.selectedProduct,
          activitiesJson: input.activitiesJson ?? null,
          source: "landing_presupuesto",
          leadSourceCode: "LANDING_FORM",
        });

        // Enviar emails (fire-and-forget: no bloquea la respuesta al cliente)
        const emailData = {
          name: input.name,
          email: input.email,
          phone: input.phone,
          arrivalDate: new Date(input.arrivalDate).toLocaleDateString("es-ES", { weekday: "long", year: "numeric", month: "long", day: "numeric" }),
          adults: input.adults,
          children: input.children,
          selectedCategory: input.selectedCategory,
          selectedProduct: input.selectedProduct,
          comments: input.comments ?? "",
          submittedAt: new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" }),
          activitiesJson: input.activitiesJson ?? undefined,
        };

        // Email al usuario
        sendManagedEmail({
          templateKey: "budget_request_user",
          triggerEvent: "lead_submitted",
          recipientEmail: input.email,
          subject: `Solicitud de presupuesto recibida — ${companyName()}`,
          html: buildBudgetRequestUserHtml(emailData),
          relatedEntityType: "lead",
          relatedEntityId: lead.id,
          leadId: lead.id,
        }).catch(err => console.error("[submitBudget] Email al usuario fallido:", err));

        // Email al administrador
        const adminEmail = await internalNoticeEmail();
        sendManagedEmail({
          templateKey: "budget_request_admin",
          triggerEvent: "lead_submitted",
          recipientEmail: adminEmail,
          subject: `⚠️ Nueva solicitud — ${input.name} (${input.selectedCategory})`,
          html: buildBudgetRequestAdminHtml(emailData),
          relatedEntityType: "lead",
          relatedEntityId: lead.id,
          leadId: lead.id,
        }).catch(err => console.error("[submitBudget] Email al admin fallido:", err));

        return { success: true, leadId: lead.id };
      }),

    submitColegiosLead: publicProcedure
      .input(z.object({
        name: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(6),
        organizationName: z.string().min(2),
        preferredDate: z.string().optional(),
        monitorsCount: z.number().int().min(0).default(0),
        childrenCount: z.number().int().min(1).default(1),
        ageRange: z.string().optional(),
        groupType: z.string().optional(),
        experienceType: z.string().optional(),
        comments: z.string().optional(),
        honeypot: z.string().optional(),
        // Meta Pixel deduplication
        eventId: z.string().optional(),
        eventSourceUrl: z.string().optional(),
        fbp: z.string().optional(),
        fbc: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        if (input.honeypot) return { success: true };
        const { isMultiTenant } = await import("./_core/tenant");
        const groupCategory = isMultiTenant() ? "Grupos" : "Colegios y Campamentos";

        const lead = await createLead({
          name: input.name,
          email: input.email,
          phone: input.phone,
          company: input.organizationName,
          message: input.comments,
          preferredDate: input.preferredDate,
          numberOfAdults: input.monitorsCount,
          numberOfChildren: input.childrenCount,
          numberOfPersons: input.monitorsCount + input.childrenCount,
          selectedCategory: groupCategory,
          selectedProduct: input.experienceType ?? "Sin especificar",
          source: "landing_colegios",
          leadSourceCode: "LANDING_COLEGIOS",
        });

        const adminEmail = await internalNoticeEmail();
        const msgLines = [
          `Organización: ${input.organizationName}`,
          `Tipo de grupo: ${input.groupType ?? "—"}`,
          `Rango de edad: ${input.ageRange ?? "—"}`,
          `Niños/jóvenes: ${input.childrenCount}`,
          `Monitores/adultos: ${input.monitorsCount}`,
          `Tipo de experiencia: ${input.experienceType ?? "—"}`,
          input.preferredDate ? `Fecha preferida: ${input.preferredDate}` : null,
          input.comments ? `Comentarios: ${input.comments}` : null,
        ].filter(Boolean).join("\n");

        sendManagedEmail({
          templateKey: "budget_request_admin",
          triggerEvent: "lead_submitted",
          recipientEmail: adminEmail,
          subject: isMultiTenant()
            ? `Nueva solicitud de grupo — ${input.name} (${input.organizationName})`
            : `⚠️ Lead Colegios — ${input.name} (${input.organizationName})`,
          html: buildBudgetRequestAdminHtml({
            name: input.name,
            email: input.email,
            phone: input.phone,
            arrivalDate: input.preferredDate ?? "Sin especificar",
            adults: input.monitorsCount,
            children: input.childrenCount,
            selectedCategory: groupCategory,
            selectedProduct: input.experienceType ?? "Sin especificar",
            comments: msgLines,
            submittedAt: new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" }),
          }),
          relatedEntityType: "lead",
          relatedEntityId: lead.id,
          leadId: lead.id,
        }).catch(err => console.error("[submitColegiosLead] Email al admin fallido:", err));

        sendManagedEmail({
          templateKey: "budget_request_user",
          triggerEvent: "lead_submitted",
          recipientEmail: input.email,
          subject: `Solicitud recibida — ${companyName()}`,
          html: buildBudgetRequestUserHtml({
            name: input.name,
            email: input.email,
            phone: input.phone,
            arrivalDate: input.preferredDate ?? "Sin especificar",
            adults: input.monitorsCount,
            children: input.childrenCount,
            selectedCategory: groupCategory,
            selectedProduct: input.experienceType ?? "Sin especificar",
            comments: input.comments ?? "",
            submittedAt: new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" }),
          }),
          relatedEntityType: "lead",
          relatedEntityId: lead.id,
          leadId: lead.id,
        }).catch(err => console.error("[submitColegiosLead] Email al usuario fallido:", err));

        // Meta CAPI server-side — deduplicación garantizada por eventId compartido con el pixel cliente
        const clientIp =
          (ctx.req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0].trim() ||
          (ctx.req.headers["x-real-ip"] as string | undefined) ||
          ctx.req.socket.remoteAddress ||
          undefined;
        const userAgent = ctx.req.headers["user-agent"] as string | undefined;
        const capiEventId = input.eventId ?? `colegios_${lead.id}_${Date.now()}`;

        sendCapiEvent({
          event_name: "Lead",
          event_id: capiEventId,
          event_source_url: input.eventSourceUrl,
          custom_data: {
            content_name: groupCategory,
            content_category: "B2B Escolar",
            content_ids: ["landing_colegios"],
            value: 26.00,
            currency: "EUR",
          },
          user_data: {
            email: input.email,
            phone: input.phone,
            fbp: input.fbp,
            fbc: input.fbc,
          },
          client_ip: clientIp,
          client_user_agent: userAgent,
        }).catch(err => console.error("[submitColegiosLead] CAPI event failed:", err));

        return { success: true, leadId: lead.id };
      }),

    getPublicPage: publicProcedure
      .input(z.object({ slug: z.string() }))
      .query(async ({ input }) => {
        const page = await getPageBySlug(input.slug);
        // Un borrador no es público
        return page && page.isPublished ? page : null;
      }),

    getSiteBreakpoints: publicProcedure.query(async () => {
      const { getSiteBreakpoints } = await import("./pageBuilderDb");
      return getSiteBreakpoints();
    }),

    getPublicPageBlocks: publicProcedure
      .input(z.object({ slug: z.string() }))
      .query(async ({ input }) => {
        // Solo bloques de una página real (el borrador del constructor se guarda con otra clave y nunca es público)
        const { isPageSlug } = await import("./pageBuilderDb");
        if (!isPageSlug(input.slug)) return [];
        const page = await getPageBySlug(input.slug);
        if (page && !page.isPublished) return [];
        const { followRenamedLinks } = await import("./renamedLinks");
        return followRenamedLinks(await getPageBlocks(input.slug));
      }),
  }),

  // ─── ADMIN: CMS ───────────────────────────────────────────────────────────
  cms: router({
    getSlideshowItems: adminProcedure.query(async () => {
      return getAllSlideshowItems();
    }),

    createSlideshowItem: adminProcedure
      .input(z.object({
        imageUrl: z.string().min(1),
        badge: z.string().optional(),
        title: z.string().optional(),
        subtitle: z.string().optional(),
        description: z.string().optional(),
        ctaText: z.string().optional(),
        ctaUrl: z.string().optional(),
        reserveUrl: z.string().optional(),
        sortOrder: z.number().default(0),
        isActive: z.boolean().default(true),
      }))
      .mutation(async ({ input }) => {
        return createSlideshowItem(input);
      }),
    updateSlideshowItem: adminProcedure
      .input(z.object({
        id: z.number(),
        imageUrl: z.string().min(1).optional(),
        badge: z.string().optional(),
        title: z.string().optional(),
        subtitle: z.string().optional(),
        description: z.string().optional(),
        ctaText: z.string().optional(),
        ctaUrl: z.string().optional(),
        reserveUrl: z.string().optional(),
        sortOrder: z.number().optional(),
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return updateSlideshowItem(id, data);
      }),

    deleteSlideshowItem: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return deleteSlideshowItem(input.id);
      }),

    reorderSlideshowItems: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
      .mutation(async ({ input }) => {
        return reorderSlideshowItems(input.items);
      }),

    getMediaFiles: adminProcedure.query(async () => {
      return getAllMediaFiles();
    }),

    deleteMediaFile: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ ctx, input }) => {
        const removed = await deleteMediaFile(input.id);
        // El objeto almacenado se libera solo si ninguna otra cosa lo usa; un fallo del almacén no impide borrar la fila
        let storage: { released: boolean; reason: string } = { released: false, reason: "not_attempted" };
        try {
          storage = await storageReconciler().releaseIfUnreferenced({ url: removed.url, fileKey: removed.fileKey }, `admin:${ctx.user?.id ?? "?"}`);
        } catch (err) {
          console.warn(JSON.stringify({ ctx: "Storage", event: "media_release_failed", error: err instanceof Error ? err.name : "error" }));
          storage = { released: false, reason: "error" };
        }
        return { success: true, storage };
      }),

    // ── Menu Items ────────────────────────────────────────────────────────────
    getMenuItems: adminProcedure
      .input(z.object({ zone: z.enum(["header", "footer"]).default("header") }))
      .query(async ({ input }) => {
        return getAllMenuItems(input.zone);
      }),

    /** Vista previa del equipo: menú de un idioma con sus textos en borrador (la web pública no cambia). */
    menuPreview: adminProcedure
      .input(z.object({ zone: z.enum(["header", "footer"]).default("header"), locale: z.string().max(35) }))
      .query(async ({ input }) => {
        const items = await getAllMenuItems(input.zone);
        const [{ localizeMenu }, { sqlI18nRepo }] = await Promise.all([import("./i18nService"), import("./i18nSqlRepo")]);
        return localizeMenu(sqlI18nRepo(), items, input.locale, { includeDrafts: true });
      }),

    createMenuItem: adminProcedure
      .input(z.object({
        label: z.string().min(1),
        url: z.string().nullable().optional(),
        parentId: z.number().nullable().optional(),
        target: z.enum(["_self", "_blank"]).default("_self"),
        sortOrder: z.number().default(0),
        isActive: z.boolean().default(true),
        menuZone: z.enum(["header", "footer"]).default("header"),
      }))
      .mutation(async ({ input }) => {
        return createMenuItem(input);
      }),

    updateMenuItem: adminProcedure
      .input(z.object({
        id: z.number(),
        label: z.string().min(1).optional(),
        url: z.string().nullable().optional(),
        parentId: z.number().nullable().optional(),
        target: z.enum(["_self", "_blank"]).optional(),
        sortOrder: z.number().optional(),
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return updateMenuItem(id, data);
      }),

    deleteMenuItem: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return deleteMenuItem(input.id);
      }),

    reorderMenuItems: adminProcedure
      .input(z.object({
        items: z.array(z.object({ id: z.number(), sortOrder: z.number() })),
      }))
      .mutation(async ({ input }) => {
        return reorderMenuItems(input.items);
      }),

    // ── Pages ──────────────────────────────────────────────────────────────────────────────
    getPages: adminProcedure.query(async () => {
      // En su lista, la portada y los textos legales iniciales (se crean una vez si faltan)
      const { ensureStarterPages } = await import("./starterSiteDb");
      await ensureStarterPages();
      return getAllPages();
    }),

    getPageBlocks: adminProcedure
      .input(z.object({ pageSlug: z.string() }))
      .query(async ({ input }) => {
        return getPageBlocks(input.pageSlug);
      }),

    savePageBlocks: adminProcedure
      .input(z.object({
        pageSlug: z.string(),
        blocks: z.array(z.object({
          id: z.number().optional(),
          blockType: z.string(),
          sortOrder: z.number(),
          data: z.record(z.string(), z.unknown()),
          isVisible: z.boolean().default(true),
        })),
      }))
      .mutation(async ({ input }) => {
        return savePageBlocks(input.pageSlug, input.blocks as any[]);
      }),

    /** Contenido de una página de la web (crea la página si no existe). El HTML se sanea al guardar y al servir. */
    savePageContent: adminProcedure
      .input(z.object({
        slug: z.string().regex(/^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/, "La dirección solo puede llevar minúsculas, números y guiones"),
        title: z.string().trim().min(1, "Indica el título").max(200),
        content: z.string().max(200_000),
        isPublished: z.boolean(),
        metaTitle: z.string().trim().max(200).optional(),
        metaDescription: z.string().trim().max(300).optional(),
      }))
      .mutation(async ({ input }) => {
        return savePageContent(input);
      }),

    // ── Constructor de la web (Web › Páginas): bloques, borrador y publicado, portada y menú (server/pageBuilderDb.ts)
    /**
     * Qué puede hacer la persona en Studio, para ocultar o explicar botones. `restricted`: entró desde Mi Big Elephant y sus capacidades
     * limitan Studio; si no, no hay restricción corporativa (rige el permiso de siempre del panel). El servidor decide siempre.
     */
    studioPermissions: protectedProcedure.query(({ ctx }) => {
      if (!ctx.corporate) return { restricted: false as const, edit: true, publish: true, admin: true };
      return { restricted: true as const, ...studioPermissionsFor(ctx.corporate.caps) };
    }),

    /** ES-024: páginas publicadas a las que no lleva ningún enlace (menú ni otras páginas). */
    orphanPages: adminProcedure.query(async () => (await import("./studioOrphansDb")).listOrphanPages()),
    /** ES-027: contraste de la paleta guardada y uso del estilo global en las páginas publicadas (solo lectura). */
    styleImpact: adminProcedure.query(async () => (await import("./studioStyleImpactDb")).readStyleImpact()),

    sitePages: adminProcedure.query(async () => {
      const { ensureStarterPages } = await import("./starterSiteDb");
      await ensureStarterPages();
      const { listSitePages } = await import("./pageBuilderDb");
      return listSitePages();
    }),

    // ── Multidioma nativo (E-1, docs/architecture/studio-multidioma.md): idiomas, traducción de páginas y de contenido.
    // Nada se traduce ni se publica solo: validar es una acción humana explícita.
    i18nConfig: adminProcedure.query(async () => {
      const { getI18nConfig } = await import("./i18nService");
      const { sqlI18nRepo } = await import("./i18nSqlRepo");
      return getI18nConfig(sqlI18nRepo());
    }),

    /** Plan (solo lectura) del cambio de idioma principal: qué se intercambiaría y qué lo impide. No cambia nada. */
    i18nPlanDefaultLocale: adminProcedure.input(z.object({ locale: z.string().max(35) })).query(async ({ input }) => {
      const { planDefaultLocale } = await import("./i18nDefaultPlanServer");
      return i18nCall((repo) => planDefaultLocale(repo, input.locale));
    }),

    /** Cambia el idioma principal de la empresa (intercambio transaccional con copia previa). Antes: `i18nPlanDefaultLocale`. */
    i18nSetDefaultLocale: adminProcedure.input(z.object({ locale: z.string().max(35), confirm: z.literal(true) })).mutation(async ({ input, ctx }) => {
      const { applyDefaultLocaleChange } = await import("./i18nSwapDb");
      return i18nCall((repo) => applyDefaultLocaleChange(repo, input.locale, { id: ctx.user?.id ?? null, name: ctx.user?.name ?? ctx.user?.email ?? null }));
    }),
    i18nRollbackDefaultLocale: adminProcedure.input(z.object({ changeId: z.number().int().positive(), confirm: z.literal(true) })).mutation(async ({ input, ctx }) => {
      const { rollbackDefaultLocaleChange } = await import("./i18nSwapDb");
      return i18nCall(() => rollbackDefaultLocaleChange(input.changeId, { id: ctx.user?.id ?? null, name: ctx.user?.name ?? ctx.user?.email ?? null }));
    }),
    i18nDefaultChanges: adminProcedure.query(async () => {
      const { listDefaultLocaleChanges } = await import("./i18nSwapDb");
      return listDefaultLocaleChanges();
    }),

    /** Idiomas incluidos en el plan (el principal cuenta); null = sin límite aplicado. */
    i18nPlan: adminProcedure.query(async () => ({ maxLocales: await (await import("./languagePlan")).languageLimit() })),

    /** Qué falta traducir en el recorrido de compra de un idioma (server/purchaseReadiness.ts). Solo lectura. */
    i18nPurchaseReadiness: adminProcedure.input(z.object({ locale: z.string().max(35) })).query(async ({ input }) => {
      const { purchaseReadiness, loadReadinessData } = await import("./purchaseReadiness");
      const data = await loadReadinessData();
      return i18nCall((repo) => purchaseReadiness(repo, input.locale, data));
    }),

    /** Módulo «Idiomas de la web» (incluido en el plan): estado y límites. Activarlo no cambia ni publica nada. */
    i18nModule: adminProcedure.query(async () => (await import("./languageModuleDb")).getLanguageModule()),
    i18nModuleActivate: adminProcedure.mutation(async () => (await import("./languageModuleDb")).activateLanguageModule()),

    i18nAddLocale: adminProcedure.input(z.object({ locale: z.string().max(35) })).mutation(async ({ input, ctx }) => {
      const { addLocale } = await import("./i18nService");
      const maxLocales = await (await import("./languagePlan")).languageLimit();
      return i18nCall((repo) => addLocale(repo, input.locale, ctx.user?.name ?? ctx.user?.email ?? null, { maxLocales }));
    }),

    i18nSetLocaleValidated: adminProcedure.input(z.object({ locale: z.string().max(35), validated: z.boolean() })).mutation(async ({ input, ctx }) => {
      const { validateLocale, unvalidateLocale } = await import("./i18nService");
      const maxLocales = input.validated ? await (await import("./languagePlan")).languageLimit() : null;
      return i18nCall((repo) => (input.validated ? validateLocale(repo, input.locale, ctx.user?.name ?? ctx.user?.email ?? null, { maxLocales }) : unvalidateLocale(repo, input.locale)));
    }),

    i18nRemoveLocale: adminProcedure.input(z.object({ locale: z.string().max(35) })).mutation(async ({ input }) => {
      const { removeLocale } = await import("./i18nService");
      return i18nCall((repo) => removeLocale(repo, input.locale));
    }),

    i18nSettings: adminProcedure.input(z.object({ fallback: z.enum(["hide", "default"]).optional(), negotiate: z.boolean().optional() }).strict()).mutation(async ({ input }) => {
      const { updateI18nSettings } = await import("./i18nService");
      return i18nCall((repo) => updateI18nSettings(repo, input));
    }),

    /** «Idiomas» de un producto: textos principales y traducción de cada idioma adicional (server/productTranslationsDb.ts). */
    productTranslationEditor: adminProcedure.input(z.object({ experienceId: z.number().int().positive() })).query(async ({ input }) => {
      const { getProductTranslationEditor } = await import("./productTranslationsDb");
      return i18nCall((repo) => getProductTranslationEditor(repo, input.experienceId));
    }),

    /** Vista previa de la ficha en un idioma con los borradores (la tienda sigue sirviendo solo lo publicado). */
    productPreview: adminProcedure.input(z.object({ experienceId: z.number().int().positive(), locale: z.string().max(35) }).strict()).query(async ({ input }) => {
      const { getProductPreview } = await import("./productTranslationsDb");
      return i18nCall((repo) => getProductPreview(repo, input.experienceId, input.locale));
    }),

    /**
     * Estado de traducción del catálogo en UN idioma (productos, categorías, lugares y packs): nombre en ese idioma y si
     * cada ficha está sin traducir, en borrador o publicada. Alimenta los listados y el filtro de pendientes.
     */
    catalogTranslationOverview: adminProcedure.input(z.object({ kind: z.enum(["product", "category", "location", "pack"]), locale: z.string().max(35) }).strict()).query(async ({ input }) => {
      const { getCatalogTranslationOverview } = await import("./catalogTranslationsDb");
      return i18nCall((repo) => getCatalogTranslationOverview(repo, input.kind, input.locale));
    }),

    /** «Idiomas» de un lugar de servicio o de un pack: textos principales y traducción de cada idioma adicional. */
    simpleTranslationEditor: adminProcedure.input(z.object({ kind: z.enum(["location", "pack"]), id: z.number().int().positive() }).strict()).query(async ({ input }) => {
      const { getSimpleTranslationEditor } = await import("./catalogTranslationsDb");
      return i18nCall((repo) => getSimpleTranslationEditor(repo, input.kind, input.id));
    }),

    /** Texto y enlaces del pie en cada idioma adicional (editor «Idiomas» del pie). */
    footerTranslationEditor: adminProcedure.query(async () => {
      const { getFooterTranslationEditor } = await import("./footerTranslationsDb");
      return i18nCall((repo) => getFooterTranslationEditor(repo));
    }),

    /** Nombres de las categorías de la tienda en cada idioma adicional (editor «Idiomas» de Categorías). */
    categoryTranslationEditor: adminProcedure.query(async () => {
      const { getCategoryTranslationEditor } = await import("./categoryTranslationsDb");
      return i18nCall((repo) => getCategoryTranslationEditor(repo));
    }),

    /** Retira de la web una traducción de contenido validada (vuelve a borrador). El tipo se comprueba en el servidor. */
    unvalidateContentTranslation: adminProcedure
      .input(z.object({ entityType: z.string().max(40), entityKey: z.string().max(190), locale: z.string().max(35) }).strict())
      .mutation(async ({ input }) => {
        const { unvalidateContentTranslation, CONTENT_ENTITY_TYPES } = await import("./i18nService");
        const type = CONTENT_ENTITY_TYPES.find((t) => t === input.entityType);
        if (!type) throw new TRPCError({ code: "BAD_REQUEST", message: "Tipo de contenido no válido." });
        return i18nCall((repo) => unvalidateContentTranslation(repo, type, input.entityKey, input.locale));
      }),

    /** Estado de una página en cada idioma adicional (conmutador de idioma del editor). */
    pageTranslations: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) })).query(async ({ input }) => {
      const { pageTranslationStatuses } = await import("./i18nService");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) return [];
        return pageTranslationStatuses(repo, page.id, await principalBlocksFor(input.slug));
      });
    }),

    /** Lo que abre el editor de una traducción: su borrador, el principal de referencia y los campos sin traducir. */
    pageTranslationEditor: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35) })).query(async ({ input }) => {
      const { untranslatedForPage } = await import("./i18nService");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
        const principalBlocks = await principalBlocksFor(input.slug);
        const row = await repo.pageTranslation(page.id, input.locale);
        return {
          principal: { slug: page.slug, title: page.title, blocks: principalBlocks },
          translation: row ? { slug: row.slug, title: row.title, metaTitle: row.metaTitle, metaDescription: row.metaDescription, ogImageUrl: row.ogImageUrl, blocks: row.draftBlocks, status: row.status, validatedAt: row.validatedAt, validatedBy: row.validatedBy } : null,
          untranslated: row?.draftBlocks ? await untranslatedForPage(repo, page.id, input.locale, principalBlocks) : [],
        };
      });
    }),

    savePageTranslation: adminProcedure
      .input(z.object({
        slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35),
        translatedSlug: z.string().max(64).nullable().optional(), title: z.string().max(256),
        metaTitle: z.string().max(256).nullable().optional(), metaDescription: z.string().max(1000).nullable().optional(), ogImageUrl: z.string().max(1000).nullable().optional(),
        blocks: z.array(z.unknown()).max(PAGE_LIMITS.blocks).optional(),
      }).strict())
      .mutation(async ({ input }) => {
        const { savePageTranslationDraft } = await import("./i18nService");
        return i18nCall(async (repo) => {
          const page = await repo.principalPageBySlug(input.slug);
          if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
          return underPageLock(input.slug, async () => savePageTranslationDraft(repo, page.id, input.locale, { slug: input.translatedSlug, title: input.title, metaTitle: input.metaTitle, metaDescription: input.metaDescription, ogImageUrl: input.ogImageUrl, blocks: input.blocks }, await principalBlocksFor(input.slug)));
        });
      }),

    /** Copia los bloques del principal como borrador del idioma (sin traducir ni validar nada). */
    copyPageFromPrincipal: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35) })).mutation(async ({ input }) => {
      const { copyFromPrincipal } = await import("./i18nService");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
        return underPageLock(input.slug, async () => copyFromPrincipal(repo, page.id, input.locale, await principalBlocksFor(input.slug)));
      });
    }),

    /** Validar = publicar esa traducción. Acción humana, con autor y fecha. */
    validatePageTranslation: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35), validated: z.boolean() })).mutation(async ({ input, ctx }) => {
      const { validatePageTranslation, unpublishPageTranslation } = await import("./i18nService");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
        if (!input.validated) return underPageLock(input.slug, () => unpublishPageTranslation(repo, page.id, input.locale));
        // Misma vía que Studio: historial y redirección de la dirección anterior
        const { publishTranslation } = await import("./pageVersionsDb");
        return publishTranslation(input.slug, input.locale, { id: ctx.user?.id ?? null, name: ctx.user?.name ?? ctx.user?.email ?? null });
      });
    }),

    // ── Versiones por idioma en Web › Páginas y Elephant Studio (server/pageVersionsDb.ts) ──
    pagesOverview: adminProcedure.query(async () => {
      const { ensureStarterPages } = await import("./starterSiteDb");
      await ensureStarterPages();
      const { pagesOverview } = await import("./pageVersionsDb");
      return pagesOverview();
    }),

    translationStudio: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35) })).query(async ({ input }) => {
      const { translationStudio } = await import("./pageVersionsDb");
      return i18nCall(() => translationStudio(input.slug, input.locale));
    }),

    createPageVersion: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35), mode: z.enum(["copy", "blank"]).default("copy") })).mutation(async ({ input }) => {
      const { createPageVersion } = await import("./i18nService");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
        return underPageLock(input.slug, async () => createPageVersion(repo, page.id, input.locale, input.mode, await principalBlocksFor(input.slug)));
      });
    }),

    saveTranslationBlocks: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35), blocks: z.array(z.unknown()).max(PAGE_LIMITS.blocks), baseToken: z.string().max(128).nullish(), force: z.boolean().optional() })).mutation(async ({ input }) => {
      const { saveTranslationDraft } = await import("./pageVersionsDb");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
        return saveTranslationDraft(input.slug, input.locale, input.blocks, { baseToken: input.baseToken, force: input.force });
      });
    }),

    publishPageTranslation: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35), blocks: z.array(z.unknown()).max(PAGE_LIMITS.blocks).optional(), baseToken: z.string().max(128).nullish(), force: z.boolean().optional() })).mutation(async ({ input, ctx }) => {
      const { publishTranslation } = await import("./pageVersionsDb");
      return i18nCall(() => publishTranslation(input.slug, input.locale, { id: ctx.user?.id ?? null, name: ctx.user?.name ?? ctx.user?.email ?? null }, input.blocks, { baseToken: input.baseToken, force: input.force }));
    }),

    discardPageTranslation: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35) })).mutation(async ({ input }) => {
      const { discardTranslation } = await import("./pageVersionsDb");
      return i18nCall(() => discardTranslation(input.slug, input.locale));
    }),

    markTranslationReviewed: adminProcedure.input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35) })).mutation(async ({ input }) => {
      const { markTranslationReviewed } = await import("./i18nService");
      return i18nCall(async (repo) => {
        const page = await repo.principalPageBySlug(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "La página no existe." });
        return underPageLock(input.slug, async () => markTranslationReviewed(repo, page.id, input.locale, await principalBlocksFor(input.slug)));
      });
    }),

    /** Traducciones de menús, ajustes globales, formularios o productos de un idioma. */
    contentTranslations: adminProcedure.input(z.object({ entityType: z.enum(CONTENT_ENTITY_TYPES), locale: z.string().max(35) })).query(async ({ input }) => {
      return i18nCall((repo) => repo.listContentTranslations(input.entityType, input.locale, false));
    }),

    saveContentTranslation: adminProcedure
      .input(z.object({ entityType: z.enum(CONTENT_ENTITY_TYPES), entityKey: z.string().max(190), locale: z.string().max(35), fields: z.record(z.string(), z.string().max(200000)), slug: z.string().max(64).nullable().optional() }).strict())
      .mutation(async ({ input }) => {
        const { saveContentTranslationDraft } = await import("./i18nService");
        return i18nCall((repo) => saveContentTranslationDraft(repo, input));
      }),

    validateContentTranslation: adminProcedure
      .input(z.object({ entityType: z.enum(CONTENT_ENTITY_TYPES), entityKey: z.string().max(190), locale: z.string().max(35) }).strict())
      .mutation(async ({ input, ctx }) => {
        const { validateContentTranslation } = await import("./i18nService");
        return i18nCall((repo) => validateContentTranslation(repo, input.entityType, input.entityKey, input.locale, ctx.user?.name ?? ctx.user?.email ?? null));
      }),

    pageEditor: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .query(async ({ input }) => {
        const { getPageEditor } = await import("./pageBuilderDb");
        return getPageEditor(input.slug);
      }),

    pagePreview: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        const { getPagePreview } = await import("./pageBuilderDb");
        const { readSiteTokenData } = await import("./starterSiteDb");
        const tokens = await readSiteTokenData();
        if (input.locale) {
          // Vista previa del BORRADOR de una traducción (solo administradores; no se publica ni valida nada)
          const { renderBlockTokens } = await import("./_core/pageBlocks");
          return i18nCall(async (repo) => {
            const page = await repo.principalPageBySlug(input.slug);
            const row = page ? await repo.pageTranslation(page.id, input.locale!.trim().toLowerCase()) : null;
            const blocks = row?.draftBlocks ?? row?.publishedBlocks ?? null;
            if (!row || !blocks) return null;
            const { crumbsForDraftPage } = await import("./studioPageSeo");
            return { slug: input.slug, title: row.title, blocks: renderBlockTokens(blocks, tokens), pageCrumbs: await crumbsForDraftPage({ slug: input.slug, title: row.title, locale: input.locale }) };
          });
        }
        const preview = await getPagePreview(input.slug, tokens);
        if (!preview) return preview;
        const { crumbsForDraftPage } = await import("./studioPageSeo");
        return { ...preview, pageCrumbs: await crumbsForDraftPage({ slug: preview.slug, title: preview.title }) };
      }),

    /** Solo el título y la descripción para buscadores de una página (no toca contenido, bloques ni publicación). */
    setPageMeta: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), metaTitle: z.string().max(200).nullable().optional(), metaDescription: z.string().max(300).nullable().optional() }).strict())
      .mutation(async ({ input }) => {
        const { setPageMeta } = await import("./pageBuilderDb");
        return pageBuilderCall(() => setPageMeta(input.slug, { metaTitle: input.metaTitle, metaDescription: input.metaDescription }));
      }),

    /** Importar HTML: analiza y valida sin guardar nada; el cliente confirma y guarda por el flujo habitual del borrador. */
    importHtmlPreview: adminProcedure
      .input(z.object({ html: z.string().min(1, "Pega o sube algún HTML").max(500_000, "El HTML es demasiado largo (máximo 500 000 caracteres)"), baseUrl: z.string().trim().max(500).optional(), mode: z.enum(["page", "section"]).default("section") }))
      .mutation(async ({ input }) => {
        const { previewHtmlImport } = await import("./studioHtmlImport");
        return previewHtmlImport(input.html, { baseUrl: input.baseUrl, mode: input.mode });
      }),

    /** Intercambio de páginas (ST-28 v1): exportar a un JSON versionado. Solo lee; sin credenciales ni datos de la empresa. */
    pageExport: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .query(async ({ input }) => {
        const { getPageEditor } = await import("./pageBuilderDb");
        const { buildExport } = await import("../shared/studio/pageExchange");
        const page = await getPageEditor(input.slug);
        if (!page) throw new TRPCError({ code: "NOT_FOUND", message: "No existe esa página." });
        const { sealPage } = await import("./studioPageSeal");
        const { sessionSecret } = await import("./_core/sessionSecret");
        const secret = sessionSecret();
        if (!secret) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "No se puede firmar el archivo: falta la clave del servidor." });
        // CAP-20: un bloque global es de ESTA empresa; el archivo lleva su contenido publicado como copia, nunca la referencia
        const { resolvePublicGlobals } = await import("./studioGlobalBlocksSqlRepo");
        const doc = buildExport({ title: page.page?.title ?? input.slug, blocks: (await resolvePublicGlobals(page.blocks)) ?? page.blocks });
        // Sello opaco ligado a esta empresa: sin él (o con otro) la importación se rechaza
        return { ...doc, seal: sealPage(doc, getTenantIdOrDefault(), secret) };
      }),

    /** Valida un archivo de página y avisa de lo que habrá que revisar; no guarda nada. */
    pageImportPreview: adminProcedure
      .input(z.object({ file: z.string().min(2).max(2_000_000) }))
      .mutation(async ({ input }) => {
        const { validateImport } = await import("../shared/studio/pageExchange");
        const { normalizeBlocks } = await import("./_core/pageBlocks");
        await assertOwnPageSeal(input.file);
        const r = validateImport(input.file);
        if (!r.ok) throw new TRPCError({ code: "BAD_REQUEST", message: r.error });
        const blocks = await pageBuilderCall(async () => normalizeBlocks(r.blocks));
        return { title: r.document.page.title, blockCount: blocks.length, warnings: r.warnings };
      }),

    /** Crea una página NUEVA en borrador (fuera del menú, sin publicar) con el contenido del archivo. */
    pageImportDraft: adminProcedure
      .input(z.object({ file: z.string().min(2).max(2_000_000), title: z.string().trim().min(1).max(200), slug: z.string().trim().max(64) }))
      .mutation(async ({ input }) => {
        const { validateImport } = await import("../shared/studio/pageExchange");
        const { normalizeBlocks } = await import("./_core/pageBlocks");
        const { createSitePage, savePageDraft, deleteSitePage } = await import("./pageBuilderDb");
        const { PageBlocksError } = await import("./_core/pageBlocks");
        await assertOwnPageSeal(input.file);
        const r = validateImport(input.file);
        if (!r.ok) throw new TRPCError({ code: "BAD_REQUEST", message: r.error });
        return pageBuilderCall(async () => {
          const blocks = normalizeBlocks(r.blocks);
          await createSitePage({ title: input.title, slug: input.slug, template: "blank", addToMenu: false });
          try {
            await savePageDraft(input.slug, blocks);
          } catch (e) {
            // Nunca queda una página a medias: se retira la recién creada y se explica qué hacer (la causa real va al registro)
            console.error("[studio] importación de página: no se pudo guardar el contenido:", e instanceof Error ? e.message : e);
            await deleteSitePage(input.slug).catch(() => undefined);
            throw new PageBlocksError("No se ha podido guardar el contenido importado. No se ha creado ninguna página; puedes volver a intentarlo.");
          }
          return { success: true, slug: input.slug, warnings: r.warnings };
        });
      }),

    /**
     * «Probar formulario» (ST-18): recorre el envío contra el formulario BORRADOR sin efectos: no crea oportunidades,
     * no avisa a nadie, no guarda archivos. Devuelve lo que ocurriría y lo que el CRM recibiría.
     */
    simulateForm: adminProcedure
      .input(z.object({
        /** El bloque tal como está en el editor (con lo que aún no se ha guardado); se valida igual que al guardar */
        block: z.unknown(),
        values: z.record(z.string().regex(/^f\d{1,2}$/), z.union([z.string().max(4000), z.array(z.string().max(200)).max(50), z.boolean()])).refine((v) => Object.keys(v).length <= 25),
        consent: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { normalizeBlocks } = await import("./_core/pageBlocks");
        const { hiddenEverywhere } = await import("../shared/pageBlocks");
        const { simulateStudioSubmission } = await import("./_core/studioFormsSimulate");
        const [block] = await pageBuilderCall(async () => normalizeBlocks([input.block]));
        if (!block || block.type !== "form") throw new TRPCError({ code: "BAD_REQUEST", message: "Solo se pueden probar bloques de formulario." });
        return simulateStudioSubmission({ slug: "simulacion", blockId: block.id, values: input.values, consent: input.consent }, block.data, hiddenEverywhere(block.style));
      }),

    savePageDraft: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), blocks: z.array(z.unknown()).max(PAGE_LIMITS.blocks), baseToken: z.string().max(64).nullish(), force: z.boolean().optional() }))
      .mutation(async ({ input, ctx }) => {
        const { savePageDraft } = await import("./pageBuilderDb");
        return pageBuilderCall(() => savePageDraft(input.slug, input.blocks, { baseToken: input.baseToken, force: input.force, owner: ownerOf(ctx.user), dropUnchanged: true }));
      }),

    // ── Puntos de restauración: propios de cada persona y de cada página (ST-03)
    pagePoints: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .query(async ({ input, ctx }) => {
        const { listRestorePoints } = await import("./pageBuilderDb");
        const owner = ownerOf(ctx.user);
        return owner ? pageBuilderCall(() => listRestorePoints(input.slug, owner)) : [];
      }),
    pagePoint: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), id: z.number().int().positive() }))
      .query(async ({ input, ctx }) => {
        const { getRestorePoint } = await import("./pageBuilderDb");
        const owner = ownerOf(ctx.user);
        if (!owner) throw new TRPCError({ code: "FORBIDDEN" });
        return pageBuilderCall(() => getRestorePoint(input.slug, owner, input.id));
      }),
    // Recuperar un punto: guarda SIEMPRE antes el borrador vigente como punto propio y devuelve el elegido (ST-03)
    recoverPoint: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        const { recoverRestorePoint } = await import("./pageBuilderDb");
        const owner = ownerOf(ctx.user);
        if (!owner) throw new TRPCError({ code: "FORBIDDEN" });
        return pageBuilderCall(() => recoverRestorePoint(input.slug, owner, input.id));
      }),

    /** Aviso previo a publicar: bytes del resumen HTML de lo que hay en el editor (solo calcula) */
    pageSummarySize: adminProcedure
      .input(z.object({ blocks: z.array(z.unknown()).max(PAGE_LIMITS.blocks) }))
      .mutation(async ({ input }) => {
        const { pageSummaryBytes } = await import("./pageBuilderDb");
        return pageBuilderCall(() => pageSummaryBytes(input.blocks));
      }),

    publishPage: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), blocks: z.array(z.unknown()).max(PAGE_LIMITS.blocks).optional(), baseToken: z.string().max(64).nullish(), force: z.boolean().optional() }))
      .mutation(async ({ input, ctx }) => {
        const { publishPage } = await import("./pageBuilderDb");
        return pageBuilderCall(() => publishPage(input.slug, input.blocks, ctx.user?.name ?? ctx.user?.email ?? null, { baseToken: input.baseToken, force: input.force, owner: ownerOf(ctx.user) }));
      }),

    // ── Elephant Studio: historial de versiones publicadas y datos de la empresa para el lienzo
    pageVersions: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        const { versionList } = await import("./pageVersionsDb");
        return pageBuilderCall(() => i18nCall(() => versionList(input.slug, input.locale)));
      }),

    pageVersionPreview: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), id: z.number().int().positive(), locale: z.string().max(35).optional() }))
      .query(async ({ input }) => {
        const { getPageVersionPreview } = await import("./pageBuilderDb");
        const { readSiteTokenData } = await import("./starterSiteDb");
        const tokens = await readSiteTokenData();
        if (input.locale) {
          const { translationVersionPreview } = await import("./pageVersionsDb");
          return i18nCall(() => translationVersionPreview(input.slug, input.locale!, input.id, tokens));
        }
        return pageBuilderCall(() => getPageVersionPreview(input.slug, input.id, tokens));
      }),

    restorePageVersion: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), id: z.number().int().positive(), locale: z.string().max(35).optional(), baseToken: z.string().max(64).nullish(), force: z.boolean().optional() }))
      .mutation(async ({ input, ctx }) => {
        if (input.locale) {
          const { restoreTranslationVersion } = await import("./pageVersionsDb");
          return i18nCall(() => restoreTranslationVersion(input.slug, input.locale!, input.id, { baseToken: input.baseToken, force: input.force }));
        }
        const { restorePageVersion } = await import("./pageBuilderDb");
        return pageBuilderCall(() => restorePageVersion(input.slug, input.id, { baseToken: input.baseToken, force: input.force, owner: ownerOf(ctx.user) }));
      }),

    studioTokens: adminProcedure.query(async () => {
      const { readSiteTokenData } = await import("./starterSiteDb");
      return readSiteTokenData();
    }),

    // Mis bloques de Elephant Studio: bloques guardados para reutilizar (copias independientes)
    savedBlocks: adminProcedure.query(async () => {
      const { listSavedBlocks } = await import("./pageBuilderDb");
      return listSavedBlocks();
    }),

    saveReusableBlock: adminProcedure
      // `block` lo sigue enviando una pestaña abierta antes de actualizar
      .input(z.object({ name: z.string().max(200), block: z.unknown().optional(), blocks: z.array(z.unknown()).max(20).optional() }))
      .mutation(async ({ input }) => {
        const { saveReusableBlock } = await import("./pageBuilderDb");
        return pageBuilderCall(() => saveReusableBlock(input.name, input.blocks ?? [input.block]));
      }),

    renameSavedBlock: adminProcedure
      .input(z.object({ id: z.string().regex(/^[a-z0-9_-]{1,64}$/i), name: z.string().max(200) }))
      .mutation(async ({ input }) => {
        const { renameSavedBlock } = await import("./pageBuilderDb");
        return pageBuilderCall(() => renameSavedBlock(input.id, input.name));
      }),

    deleteSavedBlock: adminProcedure
      .input(z.object({ id: z.string().regex(/^[a-z0-9_-]{1,64}$/i) }))
      .mutation(async ({ input }) => {
        const { deleteSavedBlock } = await import("./pageBuilderDb");
        return deleteSavedBlock(input.id);
      }),

    discardPageDraft: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .mutation(async ({ input }) => {
        const { discardPageDraft } = await import("./pageBuilderDb");
        return discardPageDraft(input.slug);
      }),

    setPagePublished: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), isPublished: z.boolean() }))
      .mutation(async ({ input }) => {
        const { setPagePublished } = await import("./pageBuilderDb");
        return pageBuilderCall(() => setPagePublished(input.slug, input.isPublished));
      }),

    createSitePage: adminProcedure
      .input(z.object({
        title: z.string().trim().min(1, "Indica el título").max(200),
        slug: z.string().trim().max(64),
        template: z.enum(["blank", "services", "about", "contact", "home", "landing", "pricing", "faq", "modal-cards"]).default("blank"),
        metaDescription: z.string().trim().max(300).optional(),
        addToMenu: z.boolean().default(true),
      }))
      .mutation(async ({ input }) => {
        const { createSitePage } = await import("./pageBuilderDb");
        return pageBuilderCall(() => createSitePage(input));
      }),

    updatePageSettings: adminProcedure
      .input(z.object({
        slug: z.string().regex(PAGE_INPUT_RE),
        newSlug: z.string().trim().max(64).optional(),
        title: z.string().trim().min(1, "Indica el título").max(200),
        metaTitle: z.string().trim().max(200).optional(),
        metaDescription: z.string().trim().max(300).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const { updatePageSettings } = await import("./pageBuilderDb");
        const u = (ctx.user ?? {}) as { id?: number; name?: string | null; email?: string | null };
        return pageBuilderCall(() => updatePageSettings(input, { id: u.id ?? null, name: u.name ?? u.email ?? "Admin" }));
      }),

    /** SEO de una página (no indexar, imagen social, migas, datos estructurados) y del sitio (nombre de «Inicio», robots.txt). */
    getPageSeo: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .query(async ({ input }) => {
        const m = await import("./studioPageSeo");
        const [map, site] = await Promise.all([m.readPageSeoMap(), m.readSiteSeo()]);
        return { entry: map[input.slug] ?? {}, site };
      }),

    setPageSeo: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), entry: z.record(z.string(), z.unknown()) }))
      .mutation(async ({ input, ctx }) => {
        const u = (ctx.user ?? {}) as { id?: number; name?: string | null; email?: string | null };
        const { savePageSeo } = await import("./studioPageSeo");
        return savePageSeo(input.slug, input.entry, { id: u.id ?? null, name: u.name ?? u.email ?? "Admin" });
      }),

    setSiteSeo: adminProcedure
      .input(z.object({ site: z.record(z.string(), z.unknown()) }))
      .mutation(async ({ input, ctx }) => {
        const u = (ctx.user ?? {}) as { id?: number; name?: string | null; email?: string | null };
        const { saveSiteSeo } = await import("./studioPageSeo");
        return saveSiteSeo(input.site, { id: u.id ?? null, name: u.name ?? u.email ?? "Admin" });
      }),

    duplicateSitePage: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .mutation(async ({ input }) => {
        const { duplicateSitePage } = await import("./pageBuilderDb");
        return pageBuilderCall(() => duplicateSitePage(input.slug));
      }),

    deleteSitePage: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), confirmLegal: z.boolean().optional() }))
      .mutation(async ({ input }) => {
        const { deleteSitePage } = await import("./pageBuilderDb");
        return pageBuilderCall(() => deleteSitePage(input.slug, { confirmLegal: input.confirmLegal }));
      }),

    /** ES-048: captura de una URL pública autorizada (Chromium aislado, ver server/studioRefCapture.ts). La imagen no se guarda. */
    captureReferenceUrl: adminProcedure
      .input(z.object({ url: z.string().max(2000), width: z.number().int().min(320).max(2560) }))
      .mutation(async ({ input }) => {
        const { captureReference, readAllowedHosts, CaptureError } = await import("./studioRefCapture");
        const { launchIsolatedBrowser } = await import("./pdfGenerator");
        const { currentTenantOrNull } = await import("./_core/tenantScope");
        const tenant = currentTenantOrNull();
        if (!tenant) throw new TRPCError({ code: "FORBIDDEN", message: "No se ha identificado la empresa." });
        try {
          const r = await captureReference(input.url, input.width, { allowed: await readAllowedHosts(), launch: launchIsolatedBrowser, tenant });
          return { png: r.png.toString("base64"), width: r.width, height: r.height, truncated: r.truncated, host: r.host, elements: r.elements };
        } catch (e) {
          if (e instanceof CaptureError) throw new TRPCError({ code: e.code === "forbidden" ? "FORBIDDEN" : e.code === "busy" || e.code === "quota" ? "TOO_MANY_REQUESTS" : e.code === "failed" ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST", message: e.message });
          throw e;
        }
      }),

    getRefCaptureHosts: adminProcedure.query(async () => {
      const { getCaptureStatus } = await import("./studioRefCapture");
      return getCaptureStatus();
    }),

    setRefCaptureHosts: adminProcedure
      .input(z.object({ hosts: z.string().max(2000) }))
      .mutation(async ({ input }) => {
        const { writeAllowedHosts } = await import("./studioRefCapture");
        const { CaptureError } = await import("./studioRefCapture");
        try {
          return { hosts: await writeAllowedHosts(input.hosts) };
        } catch (e) {
          if (e instanceof CaptureError) throw new TRPCError({ code: e.code === "forbidden" ? "FORBIDDEN" : "BAD_REQUEST", message: e.message });
          throw e;
        }
      }),

    getSiteBreakpoints: adminProcedure.query(async () => {
      const { getSiteBreakpoints } = await import("./pageBuilderDb");
      return getSiteBreakpoints();
    }),

    setSiteBreakpoints: adminProcedure
      .input(z.object({ tablet: z.number().int(), desktop: z.number().int() }))
      .mutation(async ({ input }) => {
        const { setSiteBreakpoints } = await import("./pageBuilderDb");
        return pageBuilderCall(() => setSiteBreakpoints(input));
      }),

    setHomePage: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE) }))
      .mutation(async ({ input }) => {
        const { setHomePage } = await import("./pageBuilderDb");
        return pageBuilderCall(() => setHomePage(input.slug));
      }),

    setPageInMenu: adminProcedure
      .input(z.object({ slug: z.string().regex(PAGE_INPUT_RE), zone: z.enum(["header", "footer"]), inMenu: z.boolean(), expectedDraft: z.string().max(40).nullable().optional() }))
      .mutation(async ({ input }) => {
        const { setPageInMenu } = await import("./pageBuilderDb");
        return pageBuilderCall(() => setPageInMenu(input.slug, input.zone, input.inMenu, input.expectedDraft));
      }),

    upsertPage: adminProcedure
      .input(z.object({
        slug: z.string(),
        title: z.string(),
        isPublished: z.boolean(),
        metaTitle: z.string().optional(),
        metaDescription: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        return upsertPage(input);
      }),

    // ── Site Settings — lee y escribe en system_settings (fuente de verdad única) ──
    getSiteSettings: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return {};
      // Reverse map: clave de system_settings → clave camelCase que espera Settings.tsx
      const REV: Record<string, string> = {
        brand_name:                      "businessName",
        brand_phone:                     "businessPhone",
        site_business_email:             "businessEmail",
        brand_location:                  "businessAddress",
        brand_website_url:               "businessWebsite",
        site_business_description:       "businessDescription",
        site_schedule_high_open:         "scheduleHighOpen",
        site_schedule_high_close:        "scheduleHighClose",
        site_schedule_low_open:          "scheduleLowOpen",
        site_schedule_low_close:         "scheduleLowClose",
        site_schedule_days:              "scheduleDays",
        tax_rate_general:                "paymentVat",
        site_payment_currency:           "paymentCurrency",
        quote_validity_days:             "paymentQuoteValidity",
        site_payment_deposit_restaurant: "paymentDepositRestaurant",
        site_legal_name:                 "legalCompanyName",
        brand_nif:                       "legalCompanyCif",
        site_legal_phone:                "legalCompanyPhone",
        brand_address:                   "legalCompanyAddress",
        site_legal_zip:                  "legalCompanyZip",
        site_legal_city:                 "legalCompanyCity",
        site_legal_province:             "legalCompanyProvince",
        site_legal_email:                "legalCompanyEmail",
        site_legal_iban:                 "legalCompanyIban",
        email_reservations:              "notifEmailBooking",
        site_notif_email_restaurant:     "notifEmailRestaurant",
        site_ghl_api_key:                "ghlApiKey",
        site_ghl_location_id:            "ghlLocationId",
      };
      const rows = await db
        .select({ key: systemSettings.key, value: systemSettings.value, isSensitive: systemSettings.isSensitive })
        .from(systemSettings);
      const out: Record<string, string | null> = {};
      for (const row of rows) {
        const camelKey = REV[row.key];
        if (camelKey) out[camelKey] = row.isSensitive ? null : (row.value ?? "");
      }
      return out;
    }),
    updateSiteSettings: adminProcedure
      .input(z.object({ settings: z.record(z.string(), z.string().nullable()) }))
      .mutation(async ({ input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB not available" });
        const KEY_MAP: Record<string, string> = {
          businessName:             "brand_name",
          businessPhone:            "brand_phone",
          businessEmail:            "site_business_email",
          businessAddress:          "brand_location",
          businessWebsite:          "brand_website_url",
          businessDescription:      "site_business_description",
          scheduleHighOpen:         "site_schedule_high_open",
          scheduleHighClose:        "site_schedule_high_close",
          scheduleLowOpen:          "site_schedule_low_open",
          scheduleLowClose:         "site_schedule_low_close",
          scheduleDays:             "site_schedule_days",
          paymentVat:               "tax_rate_general",
          paymentCurrency:          "site_payment_currency",
          paymentQuoteValidity:     "quote_validity_days",
          paymentDepositRestaurant: "site_payment_deposit_restaurant",
          legalCompanyName:         "site_legal_name",
          legalCompanyCif:          "brand_nif",
          legalCompanyPhone:        "site_legal_phone",
          legalCompanyAddress:      "brand_address",
          legalCompanyZip:          "site_legal_zip",
          legalCompanyCity:         "site_legal_city",
          legalCompanyProvince:     "site_legal_province",
          legalCompanyEmail:        "site_legal_email",
          legalCompanyIban:         "site_legal_iban",
          notifEmailBooking:        "email_reservations",
          notifEmailRestaurant:     "site_notif_email_restaurant",
          ghlApiKey:                "site_ghl_api_key",
          ghlLocationId:            "site_ghl_location_id",
        };
        // Datos fiscales (NIF/CIF, código postal, correo, teléfono e IBAN): se comprueban antes de guardar nada
        for (const [camelKey, value] of Object.entries(input.settings)) {
          await assertFiscalSettingValue(KEY_MAP[camelKey] ?? camelKey, value ?? "");
        }
        for (const [camelKey, value] of Object.entries(input.settings)) {
          const sysKey = KEY_MAP[camelKey] ?? camelKey;
          // El propietario de la empresa no se cambia desde el panel
          if (sysKey === OWNER_SETTING_KEY) continue;
          const stored = sysKey === "site_ghl_api_key" ? protectLegacySecret("system_settings", sysKey, value ?? "") : (value ?? "");
          await db.update(systemSettings)
            .set({ value: stored })
            .where(eq(systemSettings.key, sysKey));
        }
        return { ok: true };
      }),

    testGHLConnection: adminProcedure
      .input(z.object({ apiKey: z.string(), locationId: z.string() }))
      .mutation(async ({ input }) => {
        return testGHLConnection(input.apiKey, input.locationId);
      }),

    getGHLStatus: adminProcedure.query(async () => {
      const db = await getDb();
      const envKey = integrationEnv("GHL_API_KEY");
      const envLoc = integrationEnv("GHL_LOCATION_ID");
      let dbKey = "";
      let dbLoc = "";
      if (db) {
        const rows = await db
          .select({ key: systemSettings.key, value: systemSettings.value })
          .from(systemSettings)
          .where(sqlDrizzle`${systemSettings.key} IN ('site_ghl_api_key','site_ghl_location_id')`);
        const map = Object.fromEntries(rows.map((r: any) => [r.key, r.value]));
        dbKey = revealLegacySecret("system_settings", "site_ghl_api_key", map.site_ghl_api_key);
        dbLoc = map.site_ghl_location_id ?? "";
      }
      return {
        configured: !!(envKey || dbKey) && !!(envLoc || dbLoc),
        fromEnv: !!(envKey && envLoc),
        apiKeySet: !!(envKey || dbKey),
        locationIdSet: !!(envLoc || dbLoc),
        // Return masked values for display (never return plain key)
        apiKeyMasked: (envKey || dbKey) ? "••••••••" + (envKey || dbKey).slice(-4) : "",
        locationId: envLoc || dbLoc || "",
      };
    }),
  }),

  // ─── PUBLIC: Page Blocks ──────────────────────────────────────────────────────────────────────────────

  // ─── ADMIN: PRODUCTS ──────────────────────────────────────────────────────
  products: router({
    getAll: adminProcedure.query(async () => {
      return getAllExperiences();
    }),

    create: adminProcedure
      .input(z.object({
        slug: z.string(),
        title: z.string(),
        shortDescription: z.string().optional(),
        description: z.string().optional(),
        categoryId: z.number(),
        locationId: z.number(),
        image1: z.string().optional(),
        image2: z.string().optional(),
        image3: z.string().optional(),
        image4: z.string().optional(),
        /** En «bajo petición» y «próximamente» no hace falta precio (se guarda 0) */
        basePrice: z.string().default(""),
        offerMode: z.enum(OFFER_MODES).default("fixed"),
        requestCtaLabel: z.string().max(MAX_REQUEST_CTA_LENGTH).optional(),
        /** Migración 0098: fecha de servicio (automática, sin fecha = oferta permanente, u obligatoria) */
        serviceDateMode: z.enum(SERVICE_DATE_MODES).optional(),
        duration: z.string().optional(),
        minPersons: z.number().optional(),
        maxPersons: z.number().optional(),
        difficulty: z.enum(["facil", "moderado", "dificil", "experto"]).optional(),
        isFeatured: z.boolean().default(false),
        isActive: z.boolean().default(true),
        isPublished: z.boolean().default(true),
        isPresentialSale: z.boolean().default(false),
        supplierId: z.number().optional(),
        supplierCommissionPercent: z.string().optional(),
        supplierCostType: z.string().optional(),
        settlementFrequency: z.string().optional(),
        isSettlable: z.boolean().optional(),
        hasTimeSlots: z.boolean().optional(),
        fiscalRegime: z.enum(["general", "reav", "general_21", "mixed"]).default("general"),
        taxRate: z.string().optional(),
        productType: z.string().optional(),
        providerPercent: z.string().optional(),
        agencyMarginPercent: z.string().optional(),
        includes: z.array(z.string()).optional(),
        excludes: z.array(z.string()).optional(),
        discountPercent: z.string().optional(),
        discountExpiresAt: z.string().optional(),
        pricingType: z.enum(["per_person", "per_unit"]).default("per_person"),
        unitCapacity: z.number().optional(),
        maxUnits: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        // Coerce legacy "general_21" → "general" (DB enum migration)
        const fiscalRegime = (input.fiscalRegime === "general_21" ? "general" : input.fiscalRegime) as "reav" | "general" | "mixed";
        const processedData: Record<string, unknown> = {
          ...input,
          fiscalRegime,
          coverImageUrl: input.image1 ?? undefined,
        };
        if (processedData.discountExpiresAt && typeof processedData.discountExpiresAt === "string") {
          processedData.discountExpiresAt = new Date(processedData.discountExpiresAt as string);
        }
        if (processedData.discountPercent === "") processedData.discountPercent = null;
        // E-6: sin precio fijo no hay precio ni descuento; con precio fijo, el precio sigue siendo obligatorio
        if (input.offerMode === "fixed" || input.offerMode === "priced_request") {
          if (!input.basePrice.trim() || !Number.isFinite(Number(input.basePrice.replace(",", ".")))) throw new TRPCError({ code: "BAD_REQUEST", message: "Indica el precio." });
        } else {
          processedData.basePrice = "0";
          processedData.discountPercent = null;
          processedData.discountExpiresAt = null;
        }
        processedData.requestCtaLabel = input.requestCtaLabel?.replace(/\s+/g, " ").trim() || null;
        if (processedData.providerPercent && processedData.providerPercent !== "") {
          processedData.providerPercent = parseFloat(processedData.providerPercent as string);
        }
        if (processedData.agencyMarginPercent && processedData.agencyMarginPercent !== "") {
          processedData.agencyMarginPercent = parseFloat(processedData.agencyMarginPercent as string);
        }
        return createExperience(processedData as any);
      }),

    /** Venta de prueba: el producto se puede añadir al carrito, pero no pagar (datos provisionales). */
    testSaleIds: adminProcedure.query(async () => (await import("./testSaleDb")).testSaleProductIds()),
    setTestSale: adminProcedure
      .input(z.object({ ids: z.array(z.number().int().positive()).min(1).max(200), enabled: z.boolean() }))
      .mutation(async ({ input }) => (await import("./testSaleDb")).setTestSale(input.ids, input.enabled)),

    update: adminProcedure
      .input(z.object({
        id: z.number(),
        slug: z.string().optional(),
        title: z.string().optional(),
        shortDescription: z.string().optional(),
        description: z.string().optional(),
        basePrice: z.string().optional(),
        offerMode: z.enum(OFFER_MODES).optional(),
        /** El administrador ha revisado los avisos de preparación y autoriza pasar a precio fijo. */
        confirmReadiness: z.boolean().optional(),
        requestCtaLabel: z.string().max(MAX_REQUEST_CTA_LENGTH).optional(),
        /** Migración 0098: fecha de servicio (automática, sin fecha = oferta permanente, u obligatoria) */
        serviceDateMode: z.enum(SERVICE_DATE_MODES).optional(),
        /** Migración 0088: duración como dato y periodo de peticiones de fecha de inicio (YYYY-MM-DD; null = sin calendario) */
        durationDays: z.number().int().min(1).max(366).nullable().optional(),
        requestDatesFrom: z.string().refine((v) => parseIsoDay(v) !== null, "Fecha no válida (AAAA-MM-DD)").nullable().optional(),
        requestDatesUntil: z.string().refine((v) => parseIsoDay(v) !== null, "Fecha no válida (AAAA-MM-DD)").nullable().optional(),
        isFeatured: z.boolean().optional(),
        isActive: z.boolean().optional(),
        image1: z.string().optional(),
        image2: z.string().optional(),
        image3: z.string().optional(),
        image4: z.string().optional(),
        duration: z.string().optional(),
        difficulty: z.enum(["facil", "moderado", "dificil", "experto"]).optional(),
        categoryId: z.number().optional(),
        locationId: z.number().optional(),
        minPersons: z.number().optional(),
        maxPersons: z.number().optional(),
        includes: z.array(z.string()).optional(),
        excludes: z.array(z.string()).optional(),
        discountPercent: z.string().optional(),
        discountExpiresAt: z.string().optional(),
        fiscalRegime: z.enum(["general", "reav", "general_21", "mixed"]).optional(),
        taxRate: z.string().optional(),
        productType: z.string().optional(),
        providerPercent: z.string().optional(),
        agencyMarginPercent: z.string().optional(),
        supplierId: z.number().optional(),
        supplierCommissionPercent: z.string().optional(),
        supplierCostType: z.string().optional(),
        settlementFrequency: z.string().optional(),
        isSettlable: z.boolean().optional(),
        isPresentialSale: z.boolean().optional(),
        isPublished: z.boolean().optional(),
        hasTimeSlots: z.boolean().optional(),
        pricingType: z.enum(["per_person", "per_unit"]).optional(),
        unitCapacity: z.number().optional(),
        maxUnits: z.number().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, confirmReadiness, ...data } = input;
        // Sync coverImageUrl with image1
        if (data.image1 !== undefined) (data as Record<string, unknown>).coverImageUrl = data.image1;
        // Coerce legacy "general_21" → "general" (DB enum migration)
        if ((data as Record<string, unknown>).fiscalRegime === "general_21") {
          (data as Record<string, unknown>).fiscalRegime = "general";
        }
        // Convert discountExpiresAt string to Date for Drizzle timestamp column
        const processedData: Record<string, unknown> = { ...data };
        if (processedData.discountExpiresAt && typeof processedData.discountExpiresAt === "string") {
          processedData.discountExpiresAt = processedData.discountExpiresAt
            ? new Date(processedData.discountExpiresAt as string)
            : null;
        }
        // Convert discountPercent string to number for Drizzle decimal column
        if (processedData.discountPercent !== undefined && processedData.discountPercent !== null && processedData.discountPercent !== "") {
          processedData.discountPercent = parseFloat(processedData.discountPercent as string);
        } else if (processedData.discountPercent === "") {
          processedData.discountPercent = null;
        }
        // Convert providerPercent and agencyMarginPercent to numbers
        if (processedData.providerPercent !== undefined && processedData.providerPercent !== "") {
          processedData.providerPercent = parseFloat(processedData.providerPercent as string);
        } else if (processedData.providerPercent === "") {
          processedData.providerPercent = null;
        }
        if (processedData.agencyMarginPercent !== undefined && processedData.agencyMarginPercent !== "") {
          processedData.agencyMarginPercent = parseFloat(processedData.agencyMarginPercent as string);
        } else if (processedData.agencyMarginPercent === "") {
          processedData.agencyMarginPercent = null;
        }
        // E-6: el modo efectivo es el pedido o, si no se toca, el que ya tiene. Sin precio fijo se guarda 0 y sin descuento;
        // volver a precio fijo exige un precio válido (un producto no puede quedar a la venta con 0 €)
        if (input.offerMode !== undefined || processedData.basePrice !== undefined || processedData.requestCtaLabel !== undefined) {
          const { getExperienceById: currentById } = await import("./db");
          const cur = await currentById(id);
          if (!cur) throw new TRPCError({ code: "NOT_FOUND", message: "Producto no encontrado" });
          const mode = input.offerMode ?? offerModeOf(cur);
          if (mode === "priced_request") {
            processedData.discountPercent = null;
            processedData.discountExpiresAt = null;
            if (input.offerMode === "priced_request" && !showsPrice(cur)) {
              const typed = Number(String(processedData.basePrice ?? "").replace(",", "."));
              if (!(typed > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "Indica el precio que se mostrará." });
            }
          } else if (mode !== "fixed") {
            processedData.basePrice = "0";
            processedData.discountPercent = null;
            processedData.discountExpiresAt = null;
          } else if (input.offerMode === "fixed" && offerModeOf(cur) !== "fixed") {
            const typed = Number(String(processedData.basePrice ?? "").replace(",", "."));
            if (!(typed > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "Para volver a venderlo con precio fijo, indica el precio." });
            // Preparación para venta online: solo al pasar a precio fijo desde otra modalidad
            await assertCanSwitchToFixed(id, processedData, confirmReadiness === true);
          }
          if (processedData.requestCtaLabel !== undefined) processedData.requestCtaLabel = String(processedData.requestCtaLabel).replace(/\s+/g, " ").trim() || null;
        }
        return updateExperience(id, processedData);
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return deleteExperience(input.id);
      }),

    hardDelete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return hardDeleteExperience(input.id);
      }),

    /** E-4: convocatorias del producto (fechas, plazas e inscripciones) */
    editions: editionsRouter,
    saleReadiness: saleReadinessRouter,

    toggleActive: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => {
        return toggleExperienceActive(input.id, input.isActive);
      }),

    clone: adminProcedure
      .input(z.object({ id: z.number(), newName: z.string().optional() }))
      .mutation(async ({ input }) => {
        return cloneExperience(input.id, input.newName);
      }),

    reorder: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
      .mutation(async ({ input }) => {
        return reorderExperiences(input.items);
      }),

    /** Qué puede hacer la persona en el catálogo, para ocultar o explicar botones. El servidor decide siempre. */
    catalogPermissions: protectedProcedure.query(({ ctx }) => {
      if (!ctx.corporate) return { restricted: false as const, edit: true, publish: true, admin: true };
      return { restricted: true as const, ...catalogPermissionsFor(ctx.corporate.caps) };
    }),

    getCategories: adminProcedure.query(async () => {
      return getAllCategories();
    }),

    createCategory: adminProcedure
      .input(z.object({
        slug: z.string(),
        name: z.string(),
        description: z.string().optional(),
        image1: z.string().optional(),
        iconName: z.string().optional(),
        sortOrder: z.number().default(0),
      }))
      .mutation(async ({ input }) => {
        return createCategory(input);
      }),

    updateCategory: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().optional(),
        description: z.string().optional(),
        image1: z.string().optional(),
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        // Sync imageUrl with image1
        if (data.image1 !== undefined) (data as Record<string, unknown>).imageUrl = data.image1;
        return updateCategory(id, data);
      }),

    deleteCategory: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return deleteCategory(input.id);
      }),

    hardDeleteCategory: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return hardDeleteCategory(input.id);
      }),

    toggleCategoryActive: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => {
        return toggleCategoryActive(input.id, input.isActive);
      }),

    cloneCategory: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return cloneCategory(input.id);
      }),

    reorderCategories: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
      .mutation(async ({ input }) => {
        return reorderCategories(input.items);
      }),

    getLocations: adminProcedure.query(async () => {
      return getAllLocations();
    }),

    createLocation: adminProcedure
      .input(z.object({
        slug: z.string(),
        name: z.string(),
        description: z.string().optional(),
        imageUrl: z.string().optional(),
        address: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        return createLocation(input);
      }),

    updateLocation: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().optional(),
        description: z.string().optional(),
        imageUrl: z.string().optional(),
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return updateLocation(id, data);
      }),

    deleteLocation: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return deleteLocation(input.id);
      }),

    hardDeleteLocation: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return hardDeleteLocation(input.id);
      }),

    toggleLocationActive: adminProcedure
      .input(z.object({ id: z.number(), isActive: z.boolean() }))
      .mutation(async ({ input }) => {
        return toggleLocationActive(input.id, input.isActive);
      }),

    cloneLocation: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return cloneLocation(input.id);
      }),

    reorderLocations: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
      .mutation(async ({ input }) => {
        return reorderLocations(input.items);
      }),

    // ── VARIANTS ──────────────────────────────────────────────────────────────
    /** Opciones del programa con las que se puede contratar un suplemento (p. ej. Lifetime Access solo con ONLINE COMPLETO / INTENSIV). Lista vacía = con cualquiera. */
    setSupplementScope: adminProcedure
      .input(z.object({ supplementVariantId: z.number().int().positive(), programmeVariantIds: z.array(z.number().int().positive()).max(30) }))
      .mutation(async ({ input }) => {
        try {
          return await setSupplementScope(input.supplementVariantId, input.programmeVariantIds);
        } catch (e) {
          if (e instanceof SupplementScopeError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
          throw e;
        }
      }),

    getVariants: adminProcedure
      .input(z.object({ experienceId: z.number().optional() }))
      .query(async ({ input }) => {
        if (input.experienceId) {
          return getVariantsByExperience(input.experienceId, { includeExpired: true, includeInactive: true, includeSupplements: true });
        }
        return getAllVariantsGrouped();
      }),

    createVariant: adminProcedure
      .input(z.object({
        experienceId: z.number(),
        name: z.string().min(1),
        description: z.string().optional(),
        priceModifier: z.string(),
        priceType: z.enum(["fixed", "percentage", "per_person"]),
        isRequired: z.boolean().default(false),
        sortOrder: z.number().default(0),
        validUntil: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).nullable().optional(),
        minQty: z.number().int().min(1).nullable().optional(),
        maxQty: z.number().int().min(1).nullable().optional(),
        /** Suplemento opcional (aparte del programa; tramos con el mismo grupo). Solo «por persona» o «fijo». */
        supplementGroup: z.string().trim().max(64).regex(/^[a-z0-9_-]+$/i).nullable().optional(),
        /** Retirada sin borrar (0098): inactiva no se muestra ni se puede comprar */
        isActive: z.boolean().optional(),
      }).refine((v) => !v.supplementGroup || v.priceType !== "percentage", { message: "Un suplemento no puede ser un porcentaje." }))
      .mutation(async ({ input }) => {
        return createVariant(input);
      }),

    updateVariant: adminProcedure
      .input(z.object({
        id: z.number(),
        name: z.string().min(1).optional(),
        description: z.string().nullable().optional(),
        priceModifier: z.string().optional(),
        priceType: z.enum(["fixed", "percentage", "per_person"]).optional(),
        isRequired: z.boolean().optional(),
        sortOrder: z.number().optional(),
        validUntil: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/).nullable().optional(),
        minQty: z.number().int().min(1).nullable().optional(),
        maxQty: z.number().int().min(1).nullable().optional(),
        supplementGroup: z.string().trim().max(64).regex(/^[a-z0-9_-]+$/i).nullable().optional(),
        /** Retirada sin borrar (0098): inactiva no se muestra ni se puede comprar */
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return updateVariant(id, data as any);
      }),

    deleteVariant: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        return deleteVariant(input.id);
      }),
  }),

  // ─── ADMIN: BOOKINGS & CALENDAR───────────────────────────────────────────
  bookings: router({
    // Migrado: ahora devuelve reservations + reservation_operational en lugar de la tabla bookings legacy
    getAll: staffProcedure
      .input(z.object({
        status: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        limit: z.number().default(20),
        offset: z.number().default(0),
      }))
      .query(async ({ ctx, input }) => {
        const own = await tpvSiteFilters({ id: ctx.user.id, role: String(ctx.user.role) });
        const db = await getDb();
        if (!db) return [];
        // Map legacy status filter to reservations status
        let statusWhere: any = undefined;
        if (input.status && input.status !== "all") {
          const legacyMap: Record<string, string[]> = {
            pendiente: ["pending_payment"],
            confirmado: ["paid"],
            completado: ["paid"],
            cancelado: ["cancelled"],
          };
          const mapped = legacyMap[input.status];
          if (mapped) statusWhere = inArray(reservationsSchema.status, mapped as any[]);
        }
        const rows = await db.select({
          id: reservationsSchema.id,
          bookingNumber: reservationsSchema.merchantOrder,
          clientName: reservationsSchema.customerName,
          clientEmail: reservationsSchema.customerEmail,
          scheduledDate: reservationsSchema.bookingDate,
          numberOfPersons: reservationsSchema.people,
          totalAmount: reservationsSchema.amountTotal,
          status: reservationsSchema.status,
          experienceId: reservationsSchema.productId,
          reservationId: reservationsSchema.id,
          sourceChannel: reservationsSchema.paymentMethod,
          opStatus: reservationOperationalSchema.opStatus,
        })
          .from(reservationsSchema)
          .leftJoin(reservationOperationalSchema, and(
            eq(reservationOperationalSchema.reservationId, reservationsSchema.id),
            eq(reservationOperationalSchema.reservationType, "activity")
          ))
          .where(and(statusWhere, own.reservation?.id(reservationsSchema.id)))
          .orderBy(desc(reservationsSchema.bookingDate))
          .limit(input.limit)
          .offset(input.offset);
        // Map to legacy shape expected by BookingsList.tsx
        return rows.map(r => ({
          id: r.id,
          bookingNumber: r.bookingNumber ?? `RES-${r.id}`,
          clientName: r.clientName,
          clientEmail: r.clientEmail,
          scheduledDate: r.scheduledDate ? new Date(`${r.scheduledDate}T10:00:00Z`) : new Date(),
          numberOfPersons: r.numberOfPersons,
          totalAmount: r.totalAmount ? (r.totalAmount / 100).toFixed(2) : "0.00",
          status: r.opStatus ?? (r.status === "paid" ? "confirmado" : r.status === "pending_payment" ? "pendiente" : "cancelado"),
          experienceId: r.experienceId ?? 0,
          reservationId: r.reservationId,
          sourceChannel: r.sourceChannel ?? "otro",
        }));
      }),

    create: staffProcedure
      .input(z.object({
        experienceId: z.number(),
        quoteId: z.number().optional(),
        clientName: z.string(),
        clientEmail: z.string().email(),
        clientPhone: z.string().optional(),
        scheduledDate: z.string(),
        numberOfPersons: z.number(),
        totalAmount: z.string(),
        notes: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        return createBooking(input);
      }),

    updateStatus: staffProcedure
      .input(z.object({
        id: z.number(),
        status: z.enum(["pendiente", "confirmado", "en_curso", "completado", "cancelado"]),
        internalNotes: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        await assertBookingSite({ id: ctx.user.id, role: String(ctx.user.role) }, input.id);
        return updateBookingStatus(input.id, input.status, input.internalNotes);
      }),
  }),

  // ─── ADMIN: ACCOUNTING ────────────────────────────────────────────────────
  accounting: router({
    getTransactions: companyAccountingProcedure
      .input(z.object({
        type: z.string().optional(),
        status: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        saleChannel: z.string().optional(),
        fiscalRegime: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().default(50),
        offset: z.number().default(0),
      }))
      .query(async ({ input }) => {
        return getAllTransactions(input);
      }),

    getTransactionsCount: companyAccountingProcedure
      .input(z.object({
        type: z.string().optional(),
        status: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        saleChannel: z.string().optional(),
        fiscalRegime: z.string().optional(),
        search: z.string().optional(),
      }))
      .query(async ({ input }) => {
        return getTransactionsCount(input);
      }),

    /** Totales del filtro completo (ingresos, salidas, neto, nº): solo lectura, mismos filtros que el listado. */
    getTransactionsSummary: companyAccountingProcedure
      .input(z.object({
        type: z.string().optional(),
        status: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        saleChannel: z.string().optional(),
        fiscalRegime: z.string().optional(),
        search: z.string().optional(),
      }))
      .query(async ({ input }) => {
        return getTransactionsSummary(input);
      }),

    getReports: companyAccountingProcedure
      .input(z.object({
        from: z.string().optional(),
        to: z.string().optional(),
      }))
      .query(async ({ input }) => {
        return getAccountingReports(input);
      }),

    getTpvReservationsToday: companyAccountingProcedure.query(async () => {
      return getTpvReservationsToday();
    }),

    getDashboardMetrics: companyAccountingProcedure.query(async () => {
      return getDashboardMetrics();
    }),
    // Resumen con los datos reales de la empresa (ventas, cobros, facturas y gastos por mes y por categoría)
    getSummary: companyAccountingProcedure
      .input(z.object({ withQuotes: z.boolean().default(false) }).optional())
      .query(async ({ input }) => {
        const { getAccountingSummary } = await import("./accountingSummaryDb");
        return getAccountingSummary({ withQuotes: input?.withQuotes ?? false });
      }),
    getOverview: companyAccountingProcedure.query(async () => {
      return getDashboardOverview();
    }),

    getTransactionById: companyAccountingProcedure
      .input(z.object({ id: z.number().int() }))
      .query(async ({ input }) => {
        return getTransactionById(input.id);
      }),

    deleteTransaction: companyAccountingProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(async ({ input }) => {
        await deleteTransaction(input.id);
        return { ok: true };
      }),
  }),

  //   // ─── ADMIN: USERS ─────────────────────────────────────────────────────
  admin: router({
    getUsers: adminProcedure.query(async () => {
      return (await getAllUsers()).map((u) => toPublicUser(u));
    }),
    createUser: adminProcedure.input(z.object({
      name: z.string().min(2),
      email: z.string().email(),
      role: z.enum(["user", "admin", "monitor", "agente", "adminrest", "controler", "readonly"]),
      origin: z.string().optional(), // ignorado: el enlace usa una URL de confianza
      rbacRoleKeys: z.array(z.string().min(1).max(64)).optional(),
    })).mutation(async ({ input }) => {
      // Límite de usuarios del plan contratado (multiempresa con licencias), comprobado aquí
      await assertSeatAvailable();
      const { inviteUser } = await import("./userInvite");
      const { sent: _sent, ...created } = await inviteUser({ name: input.name, email: input.email, role: input.role, rbacRoleKeys: input.rbacRoleKeys });
      return created;
    }),
    changeUserRole: adminProcedure.input(z.object({
      userId: z.number(),
      role: z.enum(["user", "admin", "monitor", "agente", "adminrest", "controler", "readonly"]),
    })).mutation(async ({ input, ctx }) => {
      await assertUserAdminAllowed(ctx.user, input.userId, "change_role", { newRole: input.role });
      return changeUserRole(input.userId, input.role);
    }),
    toggleUserActive: adminProcedure.input(z.object({
      userId: z.number(),
    })).mutation(async ({ input, ctx }) => {
      await assertUserAdminAllowed(ctx.user, input.userId, "toggle_active");
      // Reactivar un usuario ocupa una plaza del plan
      const target = (await getAllUsers()).find((u) => u.id === input.userId);
      if (target && !target.isActive) await assertSeatAvailable();
      return toggleUserActive(input.userId);
    }),
    resendInvite: adminProcedure.input(z.object({
      userId: z.number(),
      email: z.string().email(),
      name: z.string(),
      role: z.string().optional(),
      origin: z.string().optional(), // ignorado: el enlace usa una URL de confianza
    })).mutation(async ({ input }) => {
      // El destinatario y el estado se leen de la BASE, nunca del cuerpo: una invitación solo va al correo del propio
      // usuario y no se reabre una cuenta ya aceptada (el enlace sobrescribiría su contraseña)
      const target = (await getAllUsers()).find((u) => u.id === input.userId);
      if (!target?.email) throw new TRPCError({ code: "NOT_FOUND", message: "El usuario no existe o no tiene correo" });
      if (target.inviteAccepted) throw new TRPCError({ code: "CONFLICT", message: "La invitación ya se aceptó: usa la recuperación de contraseña" });
      if (!target.isActive) throw new TRPCError({ code: "CONFLICT", message: "El usuario está desactivado" });
      const { nanoid } = await import("nanoid");
      const token = nanoid(48);
      const expiry = new Date(Date.now() + 72 * 60 * 60 * 1000);
      await resendUserInvite(input.userId, token, expiry);
      const setPasswordUrl = `${getTrustedBaseUrl()}/establecer-contrasena?token=${token}`;
      await sendInviteEmail({ name: target.name ?? input.name, email: target.email, setPasswordUrl, role: String(target.role ?? input.role ?? "user") });
      return { success: true };
    }),
    setUserPassword: adminProcedure.input(z.object({
      userId: z.number(),
      password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres"),
    })).mutation(async ({ input, ctx }) => {
      await assertUserAdminAllowed(ctx.user, input.userId, "set_password");
      const bcrypt = await import("bcryptjs");
      const passwordHash = await bcrypt.hash(input.password, 12);
      await setUserPassword(input.userId, passwordHash);
      // Asegurarse de que la cuenta queda activa tras cambio manual de contraseña
      const db2 = await getDb();
      if (db2) await db2.update(usersTable).set({ isActive: true } as any).where(eq(usersTable.id, input.userId));
      return { success: true };
    }),
    deleteUser: adminProcedure.input(z.object({
      userId: z.number(),
    })).mutation(async ({ input, ctx }) => {
      if (input.userId === ctx.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "No puedes eliminarte a ti mismo" });
      await assertUserAdminAllowed(ctx.user, input.userId, "delete");
      return deleteUser(input.userId);
    }),
    // ─── RBAC Phase 3: user role assignments ─────────────────────────────────
    /** ¿Ofrece el panel la gestión de roles RBAC? Solo si la empresa tiene sus tablas. */
    getRbacStatus: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return { available: false };
      const { rbacTablesAvailable } = await import("./rbacAvailability");
      return { available: await rbacTablesAvailable(db).catch(() => false) };
    }),
    getRbacUsersData: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return {} as Record<number, { roles: Array<{ key: string; name: string; isLegacy: boolean }>; permissions: string[] }>;
      try {
        const { sql } = await import("drizzle-orm");
        const result = await db.execute(sql`
          SELECT
            ur.user_id,
            rr.\`key\`       AS role_key,
            rr.name         AS role_name,
            rr.is_legacy    AS role_is_legacy,
            rr.sort_order   AS role_sort_order,
            p.\`key\`        AS permission_key
          FROM rbac_user_roles ur
          JOIN rbac_roles rr ON rr.id = ur.role_id
          LEFT JOIN rbac_role_permissions rrp ON rrp.role_id = rr.id
          LEFT JOIN rbac_permissions p ON p.id = rrp.permission_id
          WHERE rr.is_active = 1
          ORDER BY ur.user_id, rr.sort_order, p.\`key\`
        `);
        const rows = (result as any[][])[0] as Array<{
          user_id: number;
          role_key: string;
          role_name: string;
          role_is_legacy: number;
          permission_key: string | null;
        }>;
        const map: Record<number, { roles: Array<{ key: string; name: string; isLegacy: boolean }>; permissions: string[] }> = {};
        for (const row of rows) {
          const uid = Number(row.user_id);
          if (!map[uid]) map[uid] = { roles: [], permissions: [] };
          if (!map[uid].roles.find(r => r.key === row.role_key)) {
            map[uid].roles.push({ key: row.role_key, name: row.role_name, isLegacy: Boolean(row.role_is_legacy) });
          }
          if (row.permission_key && !map[uid].permissions.includes(row.permission_key)) {
            map[uid].permissions.push(row.permission_key);
          }
        }
        return map;
      } catch {
        return {};
      }
    }),
    assignRbacRole: adminProcedure.input(z.object({
      userId: z.number(),
      roleKey: z.string().min(1).max(64),
    })).mutation(async ({ input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB no disponible" });
      const { rbacTablesAvailable, RBAC_UNAVAILABLE_MESSAGE } = await import("./rbacAvailability");
      if (!(await rbacTablesAvailable(db))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: RBAC_UNAVAILABLE_MESSAGE });
      const { sql } = await import("drizzle-orm");
      const roleResult = await db.execute(sql`SELECT id FROM rbac_roles WHERE \`key\` = ${input.roleKey} AND is_active = 1`);
      const roleRow = (roleResult as any[][])[0]?.[0] as { id: number } | undefined;
      if (!roleRow) throw new TRPCError({ code: "NOT_FOUND", message: "Rol RBAC no encontrado" });
      await db.execute(sql`INSERT IGNORE INTO rbac_user_roles (user_id, role_id) VALUES (${input.userId}, ${roleRow.id})`);
      return { success: true };
    }),
    removeRbacRole: adminProcedure.input(z.object({
      userId: z.number(),
      roleKey: z.string().min(1).max(64),
    })).mutation(async ({ input, ctx }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "DB no disponible" });
      const { rbacTablesAvailable, RBAC_UNAVAILABLE_MESSAGE } = await import("./rbacAvailability");
      if (!(await rbacTablesAvailable(db))) throw new TRPCError({ code: "PRECONDITION_FAILED", message: RBAC_UNAVAILABLE_MESSAGE });
      const { sql } = await import("drizzle-orm");
      if (input.roleKey === 'admin') {
        // Guard 1: can't remove last RBAC admin globally
        const cntResult = await db.execute(sql`
          SELECT COUNT(*) AS cnt FROM rbac_user_roles ur
          JOIN rbac_roles rr ON rr.id = ur.role_id
          WHERE rr.\`key\` = 'admin'
        `);
        const count = Number((cntResult as any[][])[0]?.[0]?.cnt ?? 0);
        if (count <= 1) {
          throw new TRPCError({ code: "FORBIDDEN", message: "No puedes eliminar el rol admin del único administrador RBAC. Asigna primero otro administrador." });
        }
        // Guard 2: can't self-demote from admin if no other admin would remain
        if (input.userId === ctx.user.id) {
          const otherAdminResult = await db.execute(sql`
            SELECT COUNT(*) AS cnt FROM rbac_user_roles ur
            JOIN rbac_roles rr ON rr.id = ur.role_id
            WHERE rr.\`key\` = 'admin' AND ur.user_id != ${ctx.user.id}
          `);
          const otherAdminCount = Number((otherAdminResult as any[][])[0]?.[0]?.cnt ?? 0);
          if (otherAdminCount === 0) {
            throw new TRPCError({ code: "FORBIDDEN", message: "No puedes quitarte el rol admin si no hay otro administrador RBAC asignado." });
          }
        }
      }
      const roleResult = await db.execute(sql`SELECT id FROM rbac_roles WHERE \`key\` = ${input.roleKey}`);
      const roleRow = (roleResult as any[][])[0]?.[0] as { id: number } | undefined;
      if (!roleRow) throw new TRPCError({ code: "NOT_FOUND", message: "Rol RBAC no encontrado" });
      await db.execute(sql`DELETE FROM rbac_user_roles WHERE user_id = ${input.userId} AND role_id = ${roleRow.id}`);
      return { success: true };
    }),
    getRbacRolePermissions: adminProcedure.query(async () => {
      const db = await getDb();
      if (!db) return {} as Record<string, string[]>;
      try {
        const { sql } = await import("drizzle-orm");
        const result = await db.execute(sql`
          SELECT rr.\`key\` AS role_key, p.\`key\` AS permission_key
          FROM rbac_role_permissions rrp
          JOIN rbac_roles rr ON rr.id = rrp.role_id
          JOIN rbac_permissions p ON p.id = rrp.permission_id
          WHERE rr.is_active = 1
          ORDER BY rr.sort_order, p.\`key\`
        `);
        const rows = (result as any[][])[0] as Array<{ role_key: string; permission_key: string }>;
        const map: Record<string, string[]> = {};
        for (const row of rows) {
          if (!map[row.role_key]) map[row.role_key] = [];
          map[row.role_key].push(row.permission_key);
        }
        return map;
      } catch {
        return {} as Record<string, string[]>;
      }
    }),
    sendEmailPreview: adminProcedure.input(z.object({
      templateId: z.string(),
      to: z.string().email(),
    })).mutation(async ({ input }) => {
      const TEMPLATES: Record<string, { subject: string; html: string }> = {
        "budget-user": {
          subject: "[PREVIEW] Solicitud de presupuesto recibida",
          html: buildBudgetRequestUserHtml({ name: "Carlos Pedraza", email: input.to, phone: "+34 600 000 000", arrivalDate: "23 de marzo de 2026", adults: 5, children: 2, selectedCategory: "Packs de Experiencias", selectedProduct: "Pack Experiencia", comments: "Queremos hacer el pack completo para una despedida de soltero", submittedAt: new Date().toLocaleString("es-ES"), activitiesJson: [] }),
        },
        "budget-admin": {
          subject: "[PREVIEW] Nueva solicitud de presupuesto — Admin",
          html: buildBudgetRequestAdminHtml({ name: "Carlos Pedraza", email: input.to, phone: "+34 600 000 000", arrivalDate: "23 de marzo de 2026", adults: 5, children: 2, selectedCategory: "Packs de Experiencias", selectedProduct: "Pack Experiencia", comments: "Queremos hacer el pack completo para una despedida de soltero", submittedAt: new Date().toLocaleString("es-ES"), activitiesJson: [] }),
        },
        "reservation-confirm": {
          subject: `[PREVIEW] Reserva Confirmada — ${companyName()}`,
          html: buildReservationConfirmHtml({ merchantOrder: "NE20260323001", productName: "Pack Experiencia", customerName: "Carlos Pedraza", date: "23 de marzo de 2026", people: 5, amount: "175,00 €", extras: "Alquiler de neopreno x5" }),
        },
        "reservation-failed": {
          subject: `[PREVIEW] Pago No Completado — ${companyName()}`,
          html: buildReservationFailedHtml({ merchantOrder: "NE20260323001", productName: "Pack Experiencia", customerName: "Carlos Pedraza", responseCode: "0190" }),
        },
        "restaurant-confirm": {
          subject: `[PREVIEW] Reserva en Restaurante — ${companyName()}`,
          html: buildRestaurantConfirmHtml({ guestName: "Carlos Pedraza", restaurantName: "Restaurante Ejemplo", date: "23 de marzo de 2026", time: "14:00", guests: 8, locator: "REST-2026-001", depositAmount: "80", requiresPayment: false }),
        },
        "restaurant-payment": {
          subject: "[PREVIEW] Confirma tu reserva de restaurante",
          html: buildRestaurantPaymentLinkHtml({ guestName: "Carlos Pedraza", guestEmail: input.to, restaurantName: "Restaurante Ejemplo", date: "23 de marzo de 2026", time: "14:00", guests: 8, locator: "REST-2026-001", depositAmount: "80", redsysUrl: "https://sis.redsys.es/sis/realizarPago", merchantParams: "BASE64PARAMS", signatureVersion: "HMAC_SHA256_V1", signature: "SIGNATURE" }),
        },
        "password-reset": {
          subject: `[PREVIEW] Recuperar contraseña — ${companyName()}`,
          html: buildPasswordResetHtml({ name: "Carlos Pedraza", resetUrl: sampleUrl("/reset?token=abc123"), expiryMinutes: 30 }),
        },
        "quote": {
          subject: `[PREVIEW] Presupuesto PRE-2026-001 — ${companyName()}`,
          html: buildQuoteHtml({ quoteNumber: "PRE-2026-001", title: "Pack Experiencia + Restaurante", clientName: "Carlos Pedraza", items: [{ description: "Pack Experiencia (5 pax)", quantity: 5, unitPrice: 35, total: 175 }, { description: "Menú del día (8 pax)", quantity: 8, unitPrice: 28, total: 224 }], subtotal: "399", discount: "0", tax: "83.79", total: "482.79", validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), notes: "Precio especial por grupo. Incluye alquiler de neopreno.", conditions: "Reserva sujeta a disponibilidad. Cancelación gratuita hasta 48h antes.", paymentLinkUrl: sampleUrl("/pago/PRE-2026-001") }),
        },
        "confirmation": {
          subject: `[PREVIEW] Reserva Confirmada FAC-2026-001 — ${companyName()}`,
          html: buildConfirmationHtml({ clientName: "Carlos Pedraza", reservationRef: "FAC-2026-001", quoteNumber: "PRE-2026-001", quoteTitle: "Pack Experiencia + Restaurante", items: [{ description: "Pack Experiencia (5 pax)", quantity: 5, unitPrice: 35, total: 175 }, { description: "Menú del día (8 pax)", quantity: 8, unitPrice: 28, total: 224 }], subtotal: "399", taxAmount: "83.79", total: "482.79", invoiceUrl: sampleUrl("/facturas/FAC-2026-001.pdf"), bookingDate: "23 de marzo de 2026" }),
        },
        "transfer-confirm": {
          subject: `[PREVIEW] Pago por transferencia confirmado — ${companyName()}`,
          html: buildTransferConfirmationHtml({ clientName: "Carlos Pedraza", invoiceNumber: "FAC-2026-001", reservationRef: "RES-2026-001", quoteTitle: "Pack Experiencia + Restaurante", quoteNumber: "PRE-2026-001", items: [{ description: "Pack Experiencia (5 pax)", quantity: 5, unitPrice: 35, total: 175 }, { description: "Menú del día (8 pax)", quantity: 8, unitPrice: 28, total: 224 }], subtotal: "399", taxAmount: "83.79", total: "482.79", invoiceUrl: sampleUrl("/facturas/FAC-2026-001.pdf"), confirmedBy: "Administración", confirmedAt: new Date() }),
        },
      };
      const tpl = TEMPLATES[input.templateId];
      if (!tpl) throw new TRPCError({ code: "BAD_REQUEST", message: `Plantilla desconocida: ${input.templateId}` });
      const sent = await sendEmail({ to: input.to, subject: tpl.subject, html: tpl.html });
      if (!sent) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Error al enviar email" });
      return { success: true, templateId: input.templateId, to: input.to };
    }),
  }),
  // ─── HOME MODULES ─────────────────────────────────────────────────────
  homeModules: router({
    getModule: publicProcedure
      .input(z.object({ moduleKey: z.string() }))
      .query(async ({ input }) => {
        return getHomeModuleItems(input.moduleKey);
      }),
    setModule: adminProcedure
      .input(z.object({
        moduleKey: z.string(),
        experienceIds: z.array(z.number()),
      }))
      .mutation(async ({ input }) => {
        return setHomeModuleItems(input.moduleKey, input.experienceIds);
      }),
  }),

  // ─── RESERVATIONS (Redsys) ─────────────────────────────────────────────────────
  reservations: router({
    // Pedidos de la tienda online en el panel (server/routers/shopOrders.ts)
    ...shopOrderProcedures,
    ...contributionStaffProcedures,
    /**
     * Crea una pre-reserva con estado pending_payment y devuelve los datos
     * necesarios para redirigir al TPV Redsys.
     * El importe se calcula SIEMPRE en backend desde el precio del producto.
     */
    createAndPay: publicProcedure
      .input(z.object({
        productId: z.number(),
        bookingDate: z.string(),
        people: z.number().int().min(1).max(100),
        variantId: z.number().int().positive().optional(),
        /** Suplementos opcionales MARCADOS (ids de variante-suplemento); el servidor fija tramo e importe */
        supplementIds: z.array(z.number().int().positive()).max(5).optional(),
        extras: noClientPricedExtras,
        customerName: z.string().min(2),
        customerEmail: z.string().email(),
        customerPhone: z.string().optional(),
        notes: z.string().optional(),
        /** URL base del frontend para construir las URLs de retorno */
        origin: z.string().url(),
        // Time slots (optional, retrocompatible)
        selectedTimeSlotId: z.number().int().optional().nullable(),
        selectedTime: z.string().max(10).optional().nullable(),
        // Meta CAPI attribution (solo si el cliente aceptó marketing consent)
        fbp: z.string().max(255).optional(),
        fbc: z.string().max(255).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        await (await import("./testSaleDb")).assertNotTestSale([input.productId]);
        // Sin pasarela configurada no se crea una pre-reserva que nunca podrá pagarse
        if (!isRedsysConfigured()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El pago online no está configurado en esta empresa." });
        // 1. Obtener el producto y validar que existe y tiene precio
        // La ampliación de acceso de un módulo solo se compra desde el aula (pedido con la marca y el módulo del alumno)
        if (input.productId === (await (await import("./learningExtensions")).extensionProductId())) throw new TRPCError({ code: "BAD_REQUEST", message: "Este producto solo se compra desde tu aula." });
        const { getExperienceById, getVariantsByExperience } = await import("./db");
        const product = await getExperienceById(input.productId);
        if (!product) throw new TRPCError({ code: "NOT_FOUND", message: "Producto no encontrado" });
        // E-6: «bajo petición» y «próximamente» no se compran online, llegue la petición como llegue
        if (offerModeOf(product) !== "fixed") throw new TRPCError({ code: "BAD_REQUEST", message: notForSaleMessage(product.title, offerModeOf(product)) });
        // Bono en el que se elige la primera sesión: esta vía no tiene selector
        await (await import("./recurringCheckout")).assertNoStartChoiceNeeded(input.productId, input.variantId ?? null);
        // Inactivo o sin publicar: tampoco se vende por esta vía (igual que en el carrito)
        if (product.isActive === false || product.isPublished === false) throw new TRPCError({ code: "BAD_REQUEST", message: `«${product.title}» ya no está disponible.` });
        if (!product.basePrice) throw new TRPCError({ code: "BAD_REQUEST", message: "Este producto no tiene precio fijo" });
        {
          const pp = productPeopleProblem(product as any, input.people);
          if (pp) throw new TRPCError({ code: "BAD_REQUEST", message: pp });
        }
        // Fecha de servicio (0098): una oferta permanente no lleva fecha (se limpia); con fecha obligatoria se rechaza una vacía
        const serviceDate = serviceDateForOrder(product as any, input.bookingDate, { storefront: await (await import("./storefront")).getStorefront() });
        if (!serviceDate.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `Indica la fecha del servicio de «${product.title}».` });
        const bookingDate = serviceDate.bookingDate;

        // 1b. Validar time slot si el producto lo requiere
        if ((product as any).hasTimeSlots && !input.selectedTimeSlotId && !input.selectedTime) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Este producto requiere seleccionar un horario" });
        }

        // 2. Calcular el importe total en backend (nunca confiar en el frontend)
        const basePrice = parseFloat(String(product.basePrice));
        if (!(basePrice > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: "Este producto no tiene un precio válido (debe ser > 0)" });
        let pricePerPerson = basePrice;

        // Si se seleccionó una variante, usar su precio
        if (input.variantId) {
          const variants = await getVariantsByExperience(input.productId);
          const variant = variants.find(v => v.id === input.variantId);
          // Una opción inexistente, caducada o de otro producto se rechaza (antes caía en silencio al precio base)
          if (!variant) throw new TRPCError({ code: "BAD_REQUEST", message: `La opción elegida de «${product.title}» ya no está disponible. Vuelve a elegirla.` });
          const vq = variantQuantityProblem(variant as any, input.people);
          if (vq) throw new TRPCError({ code: "BAD_REQUEST", message: vq });
          if (variant) {
            const mod = parseFloat(String(variant.priceModifier ?? 0));
            if (variant.priceType === "percentage") {
              pricePerPerson = basePrice + (basePrice * mod / 100);
            } else {
              // fixed o per_person: el valor es el precio directo
              pricePerPerson = mod;
            }
          }
        }

        // 2b. Calcular importe con lógica dual per_person / per_unit
        const pricingType = (product as any).pricingType ?? "per_person";
        const unitCapacity = (product as any).unitCapacity ?? null;
        const maxUnits = (product as any).maxUnits ?? null;
        // Nunca se cobra una línea a 0 € (p. ej. una opción con precio sin configurar)
        assertCheckoutLinePriced(product.title, calcPricing(pricePerPerson, input.people, pricingType, unitCapacity, maxUnits).totalEuros, `#${input.productId}, opción ${input.variantId ?? "-"}`);
        // 2c. Reglas de precios de la empresa (Business): sin reglas, el precio de siempre
        pricePerPerson = webRulePrice(await activePricingRules(), { productId: input.productId, categoryId: product.categoryId ?? null, unitPrice: pricePerPerson, quantity: input.people, serviceDate: bookingDate }).unitPrice;
        const { totalEuros: baseTotal, unitsBooked } = calcPricing(
          pricePerPerson, input.people, pricingType, unitCapacity, maxUnits
        );
        // Los extras con precio del cliente se rechazan en el esquema de entrada (noClientPricedExtras).
        const extrasTotal = input.extras.reduce((sum, e) => sum + e.price * e.quantity, 0);
        // Suplementos opcionales: solo los marcados, con tramo e importe calculados aquí (nunca los fija el cliente)
        const suppLines = await resolveSuppForCheckout(input.productId, input.supplementIds, input.people, input.variantId);
        const totalEuros = baseTotal + extrasTotal + supplementsTotalCents(suppLines) / 100;
        const amountCents = Math.round(totalEuros * 100); // Redsys usa céntimos

        // 2d. Inventario (Business): sin existencias con la política «bloquear», no se inicia el pago
        const { assertStockAvailable, markOrderStockLine, orderLineQuantity } = await import("./inventoryDb");
        await assertStockAvailable([{ key: "1", productId: input.productId, variantId: input.variantId ?? null, quantity: orderLineQuantity({ pricing_type: pricingType, units_booked: unitsBooked, people: input.people }), name: product.title }], null);

        // 3. Generar merchantOrder único
        const merchantOrder = generateMerchantOrder();

        // 4. Crear la pre-reserva en BD con estado pending_payment
        const extrasJson = JSON.stringify(input.extras);
        const clientIpAddress = ((ctx.req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim()) ?? ctx.req.socket?.remoteAddress ?? undefined;
        const clientUserAgent = (ctx.req.headers["user-agent"] as string | undefined) ?? undefined;
        const { id: createdReservationId } = await createReservation({
          productId: input.productId,
          productName: product.title + suppNameSuffix(suppLines),
          bookingDate,
          people: input.people,
          extrasJson,
          amountTotal: amountCents,
          customerName: input.customerName,
          customerEmail: input.customerEmail,
          customerPhone: input.customerPhone,
          merchantOrder,
          notes: input.notes,
          // Time slots (optional, retrocompatible)
          selectedTimeSlotId: input.selectedTimeSlotId ?? undefined,
          selectedTime: input.selectedTime ?? undefined,
          // Pricing snapshot
          pricingType,
          unitCapacity: unitCapacity ?? undefined,
          unitsBooked: unitsBooked || undefined,
          // Meta CAPI attribution
          fbp: input.fbp ?? undefined,
          fbc: input.fbc ?? undefined,
          clientIpAddress,
          clientUserAgent,
        });
        // Artículo inventariable (Business): la línea se descuenta al confirmarse el pago
        await markOrderStockLine(createdReservationId, input.productId, input.variantId);
        await (await import("./orderVariant")).markOrderVariant(createdReservationId, input.variantId);
        await recordOrderSupplements(createdReservationId, merchantOrder, input.productId, suppLines);

        // 5. Construir el formulario Redsys
        const pricingDesc = pricingType === "per_unit" && unitsBooked
          ? `${product.title} x${unitsBooked} unidad${unitsBooked !== 1 ? "es" : ""}`
          : `${product.title} x${input.people} persona${input.people !== 1 ? "s" : ""}`;
        const redsysForm = await buildRedsysForm({
          amount: amountCents,
          merchantOrder,
          productDescription: pricingDesc,
          notifyUrl: `${publicBaseUrl()}/api/redsys/notification`,
          okUrl: `${publicBaseUrl()}/reserva/ok?order=${merchantOrder}`,
          koUrl: `${publicBaseUrl()}/reserva/error?order=${merchantOrder}`,
          holderName: input.customerName,
        });

        return {
          merchantOrder,
          amountCents,
          amountEuros: totalEuros,
          productName: product.title,
          redsysForm,
        };
      }),

    /** Consulta el estado de una reserva por merchantOrder (para la página OK/KO) */
    getStatus: publicProcedure
      .input(z.object({ merchantOrder: z.string() }))
      .query(async ({ input }) => {
        const reservation = await getReservationByMerchantOrder(input.merchantOrder);
        if (!reservation) throw new TRPCError({ code: "NOT_FOUND" });
        // Todas las líneas del pedido (un carrito con varios artículos) y si el comprador recibe los correos
        const lines = await getAllReservationsByMerchantOrder(input.merchantOrder);
        const { buyerEmailsEnabled } = await import("./shopOrdersDb");
        return {
          lines: lines.map((l) => ({ productName: l.productName, quantity: l.people ?? 1, amountCents: l.amountTotal ?? 0 })),
          orderTotalCents: lines.reduce((s, l) => s + (l.amountTotal ?? 0), 0),
          orderPaidCents: lines.reduce((s, l) => s + (l.amountPaid ?? 0), 0),
          invoiceNumber: reservation.invoiceNumber ?? null,
          buyerEmails: await buyerEmailsEnabled(),
          status: reservation.status,
          productName: reservation.productName,
          bookingDate: reservation.bookingDate,
          people: reservation.people,
          amountTotal: reservation.amountTotal,
          amountPaid: reservation.amountPaid ?? null,
          customerName: reservation.customerName,
          customerEmail: reservation.customerEmail,
          quoteSource: reservation.quoteSource ?? null,
          notes: reservation.notes ?? null,
        };
      }),

    /** Listado de reservas para el panel de admin */
    getAll: adminProcedure
      .input(z.object({
        status: z.string().optional(),
        channel: z.string().optional(),
        limit: z.number().default(50),
        offset: z.number().default(0),
      }))
      .query(async ({ ctx, input }) => {
        const own = await tpvSiteFilters({ id: ctx.user.id, role: String(ctx.user.role) });
        return getAllReservations(input, own.reservation?.id(reservationsSchema.id));
      }),

    /** Detalle de una reserva para el panel de admin */
    getById: adminProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ ctx, input }) => {
        await assertSalesSiteInput(ctx.user, "crm.reservations.get", input);
        const r = await getReservationById(input.id);
        if (!r) throw new TRPCError({ code: "NOT_FOUND" });
        return r;
      }),
    /**
     * Checkout multi-artículo del carrito.
     * Crea una reserva por cada artículo con el mismo merchantOrder de grupo.
     * Devuelve el formulario Redsys para el pago unificado.
     */
    cartCheckout: publicProcedure
      .input(z.object({
        items: z.array(z.object({
          productId: z.number().int().positive(),
          bookingDate: z.string(),
          people: z.number().int().min(1).max(100),
          variantId: z.number().int().positive().optional(),
          /** Suplementos opcionales MARCADOS (ids de variante-suplemento); el servidor fija tramo e importe */
          supplementIds: z.array(z.number().int().positive()).max(5).optional(),
          /** Convocatoria elegida (obligatoria si el producto tiene fechas abiertas; la valida el servidor) */
          editionId: z.number().int().positive().optional(),
          /** Bono de sesiones con calendario: inicio (ms) de la primera sesión elegida; las demás son las semanas siguientes */
          recurringStart: z.number().int().positive().optional(),
          extras: noClientPricedExtras,
          // Lego Packs configurables: líneas opcionales realmente elegidas por el cliente
          legoPackLineIds: z.array(z.number().int().positive()).optional(),
          legoPackLinePeople: z.record(z.string(), z.number().int().min(0)).optional(),
          /** Nombres de los participantes (opcional; solo se guardan si la empresa lo ha activado). */
          participants: z.array(z.string().max(120)).max(100).optional(),
        })).min(1).max(20),
        /** Idioma de la web en que compra (correos y páginas de retorno). */
        locale: z.string().max(12).optional(),
        /** Aceptación de condiciones: el servidor la exige solo si la empresa lo ha configurado. */
        consentAccepted: z.boolean().optional(),
        /** Versión de cada texto legal que se enlazó junto a la casilla (shared/checkoutPolicies.ts). */
        policiesSeen: z.object({ terms: z.string().max(64).optional(), privacy: z.string().max(64).optional(), cancellation: z.string().max(64).optional() }).optional(),
        /** Bonos de sesiones recurrentes: primera fecha que el cliente VIO por producto/variante; si ya no coincide, se rechaza y se pide confirmar la nueva selección. */
        recurringSeen: z.array(z.object({ productId: z.number().int().positive(), variantId: z.number().int().positive().nullable().optional(), firstStartsAt: z.number() })).max(20).optional(),
        customerName: z.string().min(2),
        customerEmail: z.string().email(),
        customerPhone: z.string().optional(),
        origin: z.string().url(),
        discountCodeId: z.number().int().positive().optional(),
        /** Código tal como lo validó el cliente; debe coincidir con el id (el id es enumerable). */
        discountCode: z.string().max(50).optional(),
        // discountPercent ya no se acepta del cliente — se consulta en BD por discountCodeId
        // Meta CAPI attribution (solo si el cliente aceptó marketing consent)
        fbp: z.string().max(255).optional(),
        fbc: z.string().max(255).optional(),
        // Comentarios del comprador y datos fiscales para la factura (opcionales)
        comments: z.string().max(1000).optional(),
        billing: z.object({ nif: z.string().max(32), name: z.string().max(200).optional(), address: z.string().max(300).optional() }).optional(),
        // «stripe»: pago con la cuenta Stripe de la empresa (devuelve la dirección de pago); por defecto, Redsys como siempre
        provider: z.enum(["redsys", "stripe"]).default("redsys"),
      }))
      .mutation(async ({ input, ctx }) => {
        // Venta de prueba (datos provisionales): se rechaza el pedido entero antes de crear nada
        await (await import("./testSaleDb")).assertNotTestSale(input.items.map((i) => i.productId), input.locale);
        if (input.provider === "stripe") {
          if (!(await stripeAvailableForPublic())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El pago con Stripe no está disponible en esta empresa." });
        } else if (!isRedsysConfigured()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El pago online no está configurado en esta empresa." });
        const { validateBuyer, normalizeSpanishTaxId, soldOutMessage, isPurchasable, orderNotes } = await import("../shared/shopOrders");
        const buyerErrors = validateBuyer({ name: input.customerName, email: input.customerEmail, phone: input.customerPhone, wantsInvoice: !!input.billing, nif: input.billing?.nif, billingName: input.billing?.name, billingAddress: input.billing?.address }, input.locale);
        const firstBuyerError = Object.values(buyerErrors)[0];
        if (firstBuyerError) throw new TRPCError({ code: "BAD_REQUEST", message: firstBuyerError });
        const billing = input.billing ? { nif: normalizeSpanishTaxId(input.billing.nif)!, ...(input.billing.name?.trim() ? { name: input.billing.name.trim() } : {}), ...(input.billing.address?.trim() ? { address: input.billing.address.trim() } : {}) } : null;
        // Condiciones de la empresa: sin configurar no se exige nada (comportamiento de siempre)
        const checkoutExtras = await import("./checkoutExtrasDb");
        const checkoutCfg = await checkoutExtras.getCheckoutConfig();
        checkoutExtras.assertConsentAccepted(checkoutCfg, input.consentAccepted, input.locale);
        // Textos legales en el idioma de quien compra: si cambiaron mientras compraba, se piden revisar ANTES de crear nada
        const policies = checkoutCfg.consentRequired ? await (await import("./checkoutPoliciesDb")).shownPolicies(checkoutCfg, checkoutExtras.uiLocaleOf(input.locale), input.origin) : {};
        if ((await import("../shared/checkoutPolicies")).policiesChanged(input.policiesSeen, policies)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: (await import("../shared/siteUiText")).siteUiText(checkoutExtras.uiLocaleOf(input.locale)).coPolicyChanged });
        }
        const { getExperienceById: getExpById, getVariantsByExperience: getVariants } = await import("./db");
        const storefront = await (await import("./storefront")).getStorefront();
        // 1. Calcular el importe total de todos los artículos en backend
        let totalAmountCents = 0;
        const itemsWithPrices: Array<{
          productId: number;
          productName: string;
          bookingDate: string;
          people: number;
          extrasJson: string;
          amountTotal: number;
          pricingType?: "per_person" | "per_unit";
          unitCapacity?: number;
          unitsBooked?: number;
          stockVariantId?: number;
          /** Suplementos elegidos (importe del servidor): se guardan con la línea pagada */
          supplementLines?: SupplementLine[];
          /** Convocatoria comprada: plazas retenidas al crear la reserva (editionPurchaseDb) */
          editionLine?: import("./editionPurchaseDb").EditionLine;
          /** Lego Pack: no es un producto del catálogo, nunca descuenta inventario. */
          stockExcluded?: boolean;
          legoPackSnapshot?: {
            legoPackId: number;
            legoPackTitle: string;
            lines: unknown;
            totalOriginal: number;
            totalDiscount: number;
            totalFinal: number;
          };
        }> = [];
        const productNames: string[] = [];
        const cartRules = await activePricingRules();
        const extensionProduct = await (await import("./learningExtensions")).extensionProductId();
        if (extensionProduct != null && input.items.some((i) => i.productId === extensionProduct)) throw new TRPCError({ code: "BAD_REQUEST", message: "Este producto solo se compra desde tu aula." });
        for (const item of input.items) {
          const product = await getExpById(item.productId);
          if (!product) {
            // Fallback: try lego pack
            const dbInst = await getDb();
            if (!dbInst) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Base de datos no disponible" });
            const [packRow] = await dbInst.select().from(legoPacksTable).where(eq(legoPacksTable.id, item.productId)).limit(1);
            if (!packRow) throw new TRPCError({ code: "NOT_FOUND", message: `Producto ${item.productId} no encontrado` });
            if (!packRow.isOnlineSale || !packRow.isActive || !packRow.isPublished) throw new TRPCError({ code: "BAD_REQUEST", message: `El pack "${packRow.title}" no está disponible para venta online` });
            const pricing = await calculateLegoPackPrice(item.productId, item.legoPackLineIds);
            const packUnitCents = eurosToCents(pricing.totalFinal);
            if (!(packUnitCents > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: `El pack "${packRow.title}" no tiene precio configurado` });
            const itemAmountCents = packUnitCents * item.people + item.extras.reduce((s, e) => s + eurosToCents(e.price) * e.quantity, 0);
            totalAmountCents += itemAmountCents;
            itemsWithPrices.push({
              productId: item.productId,
              productName: packRow.title,
              bookingDate: item.bookingDate,
              people: item.people,
              extrasJson: JSON.stringify(item.extras),
              amountTotal: itemAmountCents,
              pricingType: "per_person",
              stockExcluded: true,
              legoPackSnapshot: item.legoPackLineIds && item.legoPackLineIds.length > 0 ? {
                legoPackId: item.productId,
                legoPackTitle: packRow.title,
                lines: pricing.lines,
                totalOriginal: pricing.totalOriginal,
                totalDiscount: pricing.totalDiscount,
                totalFinal: pricing.totalFinal,
              } : undefined,
            });
            productNames.push(packRow.title);
            continue;
          }
          // E-6: sin precio fijo no se compra (se pide información), aunque siga en un carrito guardado
          if (offerModeOf(product) !== "fixed") throw new TRPCError({ code: "BAD_REQUEST", message: notForSaleMessage(product.title, offerModeOf(product)) });
          // Agotado, retirado o sin publicar: no se vende aunque siga en un carrito guardado
          if (!isPurchasable(product)) throw new TRPCError({ code: "BAD_REQUEST", message: soldOutMessage(product.title) });
          // Fecha de servicio (0098): una oferta permanente no lleva fecha (se limpia); con fecha obligatoria se rechaza una vacía
          const serviceDate = serviceDateForOrder(product as any, item.bookingDate, { storefront });
          if (!serviceDate.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `Indica la fecha del servicio de «${product.title}».` });
          // Importes en céntimos enteros. El precio base puede ser 0 si el precio vive en las opciones de pago (Basic/Premium…)
          const productBaseCents = eurosToCents(String(product.basePrice ?? "0"));
          if (!Number.isFinite(productBaseCents) || productBaseCents < 0) throw new TRPCError({ code: "BAD_REQUEST", message: `El producto ${product.title} no tiene un precio válido` });
          // Producto con convocatorias: exige edición válida y abierta con plazas; su precio (si lo tiene) sustituye al base
          const editionLine = await (await import("./editionPurchaseDb")).prepareEditionLine({ experienceId: item.productId, editionId: item.editionId, people: item.people, ignoreSeats: true });
          const baseCents = editionLine ? eurosToCents(String((await import("../shared/editionPurchase")).editionBasePrice(editionLine.priceOverride, productBaseCents / 100))) : productBaseCents;
          let lineName = product.title;
          // La opción elegida debe existir y ser de ESTE producto (las caducadas no se listan); nunca cae al precio base
          const variants = await getVariants(item.productId);
          const variant = item.variantId !== undefined ? variants.find(v => v.id === item.variantId) : undefined;
          if (item.variantId !== undefined && !variant) {
            throw new TRPCError({ code: "BAD_REQUEST", message: `La opción elegida de «${product.title}» ya no está disponible. Vuelve a añadirlo al carrito.` });
          }
          // Límites de cantidad de la opción (minQty/maxQty) y del producto (minPersons/maxPersons); nulo = sin límite
          const qtyProblem = variantQuantityProblem(variant as any, item.people) ?? productPeopleProblem(product as any, item.people);
          if (qtyProblem) throw new TRPCError({ code: "BAD_REQUEST", message: qtyProblem });
          if (!variant && variants.some(v => v.isRequired)) {
            throw new TRPCError({ code: "BAD_REQUEST", message: `Elige una opción de «${product.title}» antes de pagar.` });
          }
          if (!variant && !product.basePrice) throw new TRPCError({ code: "BAD_REQUEST", message: `El producto ${product.title} no tiene precio fijo` });
          if (!variant && !(baseCents > 0)) throw new TRPCError({ code: "BAD_REQUEST", message: `El producto ${product.title} no tiene un precio válido (debe ser > 0)` });
          let unitCents = variant ? variantUnitCents(baseCents, variant) : baseCents;
          // Tienda de una pyme: la opción elegida (talla, color…) figura en el pedido y en la factura
          if (variant && storefront.kind === "generic") lineName = `${product.title} · ${variant.name}`;
          const extrasCents = item.extras.reduce((s, e) => s + eurosToCents(e.price) * e.quantity, 0);
          const itemPricingType = (product as any).pricingType ?? "per_person";
          const itemUnitCap = (product as any).unitCapacity ?? null;
          const itemMaxUnits = (product as any).maxUnits ?? null;
          // Nunca se cobra una línea a 0 € dentro del carrito (p. ej. una opción con precio sin configurar)
          assertCheckoutLinePriced(product.title, lineTotalCents(unitCents, item.people, itemPricingType, itemUnitCap, itemMaxUnits).totalCents / 100, `#${item.productId}, opción ${item.variantId ?? "-"}`);
          // Reglas de precios de la empresa (Business), antes del cupón: sin reglas, el precio de siempre
          unitCents = eurosToCents(webRulePrice(cartRules, { productId: item.productId, categoryId: product.categoryId ?? null, unitPrice: unitCents / 100, quantity: item.people, serviceDate: editionLine?.bookingDate ?? serviceDate.bookingDate }).unitPrice);
          const { totalCents: itemBaseCents, unitsBooked: itemUnits } = lineTotalCents(unitCents, item.people, itemPricingType, itemUnitCap, itemMaxUnits);
          // Suplementos opcionales: solo los marcados; importe y tramo (individual / desde 2) los fija el servidor
          const suppLines = await resolveSuppForCheckout(item.productId, item.supplementIds, item.people, item.variantId);
          lineName += suppNameSuffix(suppLines);
          const itemAmountCents = itemBaseCents + extrasCents + supplementsTotalCents(suppLines);
          totalAmountCents += itemAmountCents;
          itemsWithPrices.push({
            productId: item.productId,
            productName: lineName,
            bookingDate: editionLine?.bookingDate ?? serviceDate.bookingDate,
            people: item.people,
            extrasJson: JSON.stringify(item.extras),
            amountTotal: itemAmountCents,
            editionLine: editionLine ?? undefined,
            pricingType: itemPricingType,
            unitCapacity: itemUnitCap ?? undefined,
            unitsBooked: itemUnits || undefined,
            stockVariantId: item.variantId,
            supplementLines: suppLines,
          });
          productNames.push(lineName);
        }
        // 1b. Descuento: se valida SIEMPRE en servidor y ANTES de crear reservas. Un código inexistente, inactivo, caducado
        // o agotado se rechaza con aviso (antes se ignoraba y se cobraba el precio completo sin decirlo). El id exige además
        // conocer el código (el id es enumerable). El uso se consume al CONFIRMAR el pago, no aquí.
        let discountInfo: OrderDiscount | null = null;
        let discountRow: { id: number; maxUses: number | null; currentUses: number } | null = null;
        let finalAmountCents = totalAmountCents;
        if (input.discountCodeId) {
          const dbCheck = await getDb();
          const [codeRow] = dbCheck
            ? await dbCheck
                .select({ id: discountCodes.id, code: discountCodes.code, discountType: discountCodes.discountType, discountPercent: discountCodes.discountPercent, discountAmount: discountCodes.discountAmount, status: discountCodes.status, expiresAt: discountCodes.expiresAt, maxUses: discountCodes.maxUses, currentUses: discountCodes.currentUses })
                .from(discountCodes)
                .where(eq(discountCodes.id, input.discountCodeId))
                .limit(1)
            : [];
          if (codeRow && (!input.discountCode || codeRow.code.toUpperCase() !== input.discountCode.toUpperCase().trim())) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "El código de descuento no es válido. Vuelve a aplicarlo e inténtalo de nuevo.",
            });
          }
          const problem = discountProblem(codeRow);
          if (problem) throw new TRPCError({ code: "BAD_REQUEST", message: `${problem} No se ha realizado ningún cobro.` });
          const dc = computeDiscountCents(totalAmountCents, codeRow);
          finalAmountCents = totalAmountCents - dc;
          discountRow = { id: codeRow.id, maxUses: codeRow.maxUses, currentUses: codeRow.currentUses };
          discountInfo = { id: codeRow.id, code: codeRow.code, percent: Number(codeRow.discountPercent) || 0, discountCents: dc, originalCents: totalAmountCents, finalCents: finalAmountCents };
        }
        // 1b'. Importe cobrable (mín. 0,50 €; 0 € no se cobra): antes de crear reservas, sin pre-reservas huérfanas
        assertChargeable(finalAmountCents);
        // 1b''. Idempotencia: el mismo carrito del mismo comprador (clics repetidos) reutiliza el pedido pendiente en vez de
        // crear otro. Tras un pago fallido, cancelado o caducado el pedido ya no está pendiente y se crea uno nuevo.
        const fingerprint = checkoutFingerprint({ email: input.customerEmail, items: input.items, finalCents: finalAmountCents, discountCodeId: input.discountCodeId ?? null, comments: input.comments, billing });
        const releaseLock = await acquireCheckoutLock(`${getTenantIdOrDefault()}|${fingerprint}`);
        try {
        const shopOrdersDb = await import("./shopOrdersDb");
        let merchantOrder: string;
        const existingOrder = await shopOrdersDb.findPendingOrderByFingerprint(input.customerEmail, fingerprint);
        // Idioma de la operación: validado contra los idiomas publicados de la empresa (ver server/operationLocale.ts)
        const { pickCheckoutLocale, companyPurchaseLocales } = await import("./operationLocale");
        const operationLocale = pickCheckoutLocale(input.locale, await companyPurchaseLocales());
        if (existingOrder) {
          merchantOrder = existingOrder;
          if (input.locale) await checkoutExtras.updateCheckoutLocale(merchantOrder, operationLocale).catch((e) => console.error("[Checkout] No se pudo actualizar el idioma del pedido:", (e as Error).message));
        } else {
          // Pedido nuevo: ahora sí se comprueban las plazas de cada convocatoria (el pedido reutilizado ya las retiene)
          for (const it of itemsWithPrices) {
            if (it.editionLine) await (await import("./editionPurchaseDb")).prepareEditionLine({ experienceId: it.productId, editionId: it.editionLine.editionId, people: it.people });
          }
          // Código de usos limitados: los pagos en curso «sostienen» un uso durante la ventana, para que dos pagos
          // simultáneos no agoten el código a la vez (la confirmación del pago lo vuelve a garantizar de forma atómica)
          if (discountRow && discountRow.maxUses !== null) {
            const holds = await shopOrdersDb.countPendingDiscountHolds(discountRow.id);
            if (discountRow.currentUses + holds >= discountRow.maxUses) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "El código de descuento se está usando en otro pago en curso. Inténtalo de nuevo en unos minutos. No se ha realizado ningún cobro." });
            }
          }
          // Bonos con calendario: la primera sesión elegida y las semanas siguientes tienen que estar disponibles ANTES de crear nada
          await (await import("./recurringCheckout")).assertChosenSessions(input.items, input.locale);
          // 1c. Inventario (Business): sin existencias con la política «bloquear», no se inicia el pago
          const cartStock = await import("./inventoryDb");
          await cartStock.assertStockAvailable(itemsWithPrices.filter((it) => !it.stockExcluded).map((it, i) => ({ key: String(i + 1), productId: it.productId, variantId: it.stockVariantId ?? null, quantity: cartStock.orderLineQuantity({ pricing_type: it.pricingType, units_booked: it.unitsBooked, people: it.people }), name: it.productName })), null);
          // 2. Generar un merchantOrder único para todo el carrito
          merchantOrder = generateMerchantOrder();
          // 3. Crear una reserva por cada artículo, todas con el mismo merchantOrder
          const cartClientIp = ((ctx.req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim()) ?? ctx.req.socket?.remoteAddress ?? undefined;
          const cartClientUa = (ctx.req.headers["user-agent"] as string | undefined) ?? undefined;
          const dbForSnapshots = await getDb();
          for (const { legoPackSnapshot, stockVariantId, stockExcluded, editionLine, supplementLines, ...item } of itemsWithPrices) {
            const reservationData = {
              ...item,
              customerName: input.customerName,
              customerEmail: input.customerEmail,
              customerPhone: input.customerPhone,
              merchantOrder,
              notes: [orderNotes(productNames, input.comments), editionLine?.note].filter(Boolean).join("\n"),
              pricingType: item.pricingType,
              unitCapacity: item.unitCapacity,
              unitsBooked: item.unitsBooked,
              // Meta CAPI attribution
              fbp: input.fbp ?? undefined,
              fbc: input.fbc ?? undefined,
              clientIpAddress: cartClientIp,
              clientUserAgent: cartClientUa,
            };
            const reservationId = editionLine
              ? await (await import("./editionPurchaseDb")).createEditionLine(editionLine, reservationData)
              : (await createReservation(reservationData)).id;
            if (!legoPackSnapshot && !stockExcluded) await cartStock.markOrderStockLine(reservationId, item.productId, stockVariantId);
            // Opción comprada de la línea (la usa el LMS para matricular solo en lo contratado)
            if (!legoPackSnapshot) await (await import("./orderVariant")).markOrderVariant(reservationId, stockVariantId);
            // Suplementos pagados de la línea (dato estructurado: acceso digital y reembolso por separado)
            if (supplementLines?.length) await recordOrderSupplements(reservationId, merchantOrder, item.productId, supplementLines);
            // Guardar snapshot de líneas seleccionadas de Lego Pack: es lo que consume
            // el módulo de Operaciones (`buildPackExpansions`) para mostrar solo lo
            // realmente elegido, en vez de expandir el catálogo completo del pack.
            if (legoPackSnapshot && dbForSnapshots) {
              try {
                await dbForSnapshots.insert(legoPackSnapshots).values({
                  legoPackId: legoPackSnapshot.legoPackId,
                  legoPackTitle: legoPackSnapshot.legoPackTitle,
                  operationType: "reservation",
                  operationId: reservationId,
                  linesSnapshot: legoPackSnapshot.lines as any,
                  totalOriginal: String(legoPackSnapshot.totalOriginal.toFixed(2)),
                  totalDiscount: String(legoPackSnapshot.totalDiscount.toFixed(2)),
                  totalFinal: String(legoPackSnapshot.totalFinal.toFixed(2)),
                });
              } catch (err) {
                console.error(`[Checkout] Error guardando snapshot de Lego Pack: ${err}`);
              }
            }
          }
          // Datos fiscales del comprador: pasan a la factura y a su ficha del CRM cuando se confirma el pago
          const shopOrders = await import("./shopOrdersDb");
          if (billing) await shopOrders.recordCheckoutDetails(merchantOrder, billing);
          // Idioma de quien compra, aceptación de condiciones (fecha, huella del texto, IP) y participantes
          try {
            await checkoutExtras.recordCheckoutExtras(merchantOrder, {
              locale: operationLocale.locale,
              localeSource: operationLocale.source,
              consent: checkoutCfg.consentRequired && input.consentAccepted ? checkoutExtras.buildConsent(checkoutCfg, input.locale, cartClientIp ?? null, Date.now(), policies) : null,
              participantsByLine: checkoutCfg.participantsEnabled ? input.items.map((i) => i.participants) : [],
              quantities: input.items.map((i) => i.people),
            });
          } catch (e) {
            console.error("[Checkout] No se pudieron guardar los datos añadidos del pedido:", (e as Error).message);
          }
          // Huella (idempotencia ante clics repetidos) y código de descuento aplicado (se consume al confirmar el pago)
          await shopOrders.appendOrderLogEntries(merchantOrder, [fingerprintLogEntry(fingerprint, Date.now()), ...(discountInfo ? [discountLogEntry(discountInfo, Date.now())] : [])]);
        }
        // 4. Construir el formulario Redsys con el importe total (en un pedido reutilizado: el mismo, con la misma sesión de Stripe)
        const description = productNames.length === 1
          ? productNames[0]
          : storefront.kind === "generic"
            ? `Pedido de ${productNames.length} artículos — ${companyName()}`
            : `${productNames.length} experiencias — ${companyName()}`;
        // Cuenta Stripe de la empresa: el pedido (reservas pendientes de pago) ya está creado; solo se abre la sesión de pago
        // con el importe calculado aquí. Las reservas pasan a pagadas únicamente con el evento firmado de Stripe.
        // Bonos de sesiones recurrentes: se fijan ahora las fechas que verá quien paga (válidas más allá de la caducidad de la
        // sesión de pago); si las que vio el cliente ya no coinciden, el checkout debe enseñar la nueva selección y confirmarla
        {
          await (await import("./recurringCheckout")).fixSessionsOfOrder({ merchantOrder, items: input.items, seen: input.recurringSeen ?? [], locale: input.locale, isNewOrder: !existingOrder });
        }
        if (input.provider === "stripe") {
          const s = await stripeCheckoutForShopOrder({ merchantOrder, amountCents: finalAmountCents, description: description.slice(0, 125), email: input.customerEmail });
          return { merchantOrder, totalAmountCents, totalAmountEuros: totalAmountCents / 100, itemCount: input.items.length, redsysForm: null as null, stripeUrl: s.url };
        }
        const redsysForm = await buildRedsysForm({
          amount: finalAmountCents,
          merchantOrder,
          productDescription: description.slice(0, 125),
          notifyUrl: `${publicBaseUrl()}/api/redsys/notification`,
          okUrl: `${publicBaseUrl()}/reserva/ok?order=${merchantOrder}`,
          koUrl: `${publicBaseUrl()}/reserva/error?order=${merchantOrder}`,
          holderName: input.customerName,
        });
        return {
          merchantOrder,
          totalAmountCents,
          totalAmountEuros: totalAmountCents / 100,
          itemCount: input.items.length,
          redsysForm,
        };
        } finally {
          releaseLock();
        }
      }),
  }),

  // ─── PACKS ───────────────────────────────────────────────────────────────────
  packs: router({
    // NOTE: Public procedures (getByCategory, getBySlug) removed in v22.8.
    // The packs table and admin procedures are preserved for TPV, supplier liquidations, and LegoPacksManager.
    /** Listado público ligero de títulos por categoría (para formulario hero) */
    getTitlesByCategory: publicProcedure
      .input(z.object({ category: z.enum(["dia", "escolar", "empresa"]) }))
      .query(async ({ input }) => {
        const db = await getDb();
        if (!db) return [];
        const rows = await db.select({ id: packs.id, title: packs.title })
          .from(packs)
          .where(and(eq(packs.category, input.category), eq(packs.isActive, true)))
          .orderBy(packs.sortOrder);
        return rows;
      }),
    /** Listado admin */
    getAll: adminProcedure
      .input(z.object({ category: z.string().optional(), search: z.string().optional(), limit: z.number().default(50), offset: z.number().default(0) }))
      .query(async ({ input }) => getAllPacksAdmin(input)),

    /** Crear pack */
    create: adminProcedure
      .input(z.object({
        slug: z.string(),
        category: z.enum(["dia", "escolar", "empresa"]),
        title: z.string(),
        subtitle: z.string().optional(),
        shortDescription: z.string().optional(),
        description: z.string().optional(),
        includes: z.array(z.string()).default([]),
        excludes: z.array(z.string()).default([]),
        schedule: z.string().optional(),
        note: z.string().optional(),
        image1: z.string().optional(),
        image2: z.string().optional(),
        image3: z.string().optional(),
        image4: z.string().optional(),
        basePrice: z.string().default("0"),
        priceLabel: z.string().optional(),
        duration: z.string().optional(),
        minPersons: z.number().default(1),
        maxPersons: z.number().optional(),
        targetAudience: z.string().optional(),
        badge: z.string().optional(),
        hasStay: z.boolean().default(false),
        isOnlinePurchase: z.boolean().default(false),
        isFeatured: z.boolean().default(false),
        isActive: z.boolean().default(true),
        isPresentialSale: z.boolean().default(false),
        sortOrder: z.number().default(0),
        fiscalRegime: z.enum(["general", "reav"]).default("general"),
        taxRate: z.string().optional(),
        productType: z.string().optional(),
        providerPercent: z.number().optional(),
        agencyMarginPercent: z.number().optional(),
        supplierId: z.number().optional(),
        supplierCommissionPercent: z.string().optional(),
        supplierCostType: z.string().optional(),
        settlementFrequency: z.string().optional(),
        isSettlable: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => createPack(input as any)),

    /** Actualizar pack */
    update: adminProcedure
      .input(z.object({
        id: z.number(),
        slug: z.string().optional(),
        category: z.enum(["dia", "escolar", "empresa"]).optional(),
        title: z.string().optional(),
        subtitle: z.string().optional(),
        shortDescription: z.string().optional(),
        description: z.string().optional(),
        includes: z.array(z.string()).optional(),
        excludes: z.array(z.string()).optional(),
        schedule: z.string().optional(),
        note: z.string().optional(),
        image1: z.string().optional(),
        image2: z.string().optional(),
        image3: z.string().optional(),
        image4: z.string().optional(),
        basePrice: z.string().optional(),
        priceLabel: z.string().optional(),
        duration: z.string().optional(),
        minPersons: z.number().optional(),
        maxPersons: z.number().optional(),
        targetAudience: z.string().optional(),
        badge: z.string().optional(),
        hasStay: z.boolean().optional(),
        isOnlinePurchase: z.boolean().optional(),
        isFeatured: z.boolean().optional(),
        isActive: z.boolean().optional(),
        sortOrder: z.number().optional(),
        discountPercent: z.string().optional(),
        discountExpiresAt: z.string().optional(),
        fiscalRegime: z.enum(["general", "reav"]).optional(),
        taxRate: z.string().optional(),
        productType: z.string().optional(),
        providerPercent: z.number().optional(),
        agencyMarginPercent: z.number().optional(),
        supplierId: z.number().optional(),
        supplierCommissionPercent: z.string().optional(),
        supplierCostType: z.string().optional(),
        settlementFrequency: z.string().optional(),
        isSettlable: z.boolean().optional(),
        isPresentialSale: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        // Convert discountExpiresAt string to Date for Drizzle timestamp column
        const processedData: Record<string, unknown> = { ...data };
        if (processedData.discountExpiresAt && typeof processedData.discountExpiresAt === "string") {
          processedData.discountExpiresAt = new Date(processedData.discountExpiresAt as string);
        } else if (processedData.discountExpiresAt === "") {
          processedData.discountExpiresAt = null;
        }
        // Convert discountPercent string to number for Drizzle decimal column
        if (processedData.discountPercent !== undefined && processedData.discountPercent !== null && processedData.discountPercent !== "") {
          processedData.discountPercent = parseFloat(processedData.discountPercent as string);
        } else if (processedData.discountPercent === "") {
          processedData.discountPercent = null;
        }
        return updatePack(id, processedData as any);
      }),
    // Toggle activo/inactivo
    toggle: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => togglePackActive(input.id)),

    // Borrar definitivamente
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => hardDeletePack(input.id)),

    // Clonar
    clone: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => clonePack(input.id)),
    // Reordenar
    reorder: adminProcedure
      .input(z.object({ items: z.array(z.object({ id: z.number(), sortOrder: z.number() })) }))
      .mutation(async ({ input }) => reorderPacks(input.items)),
  }),
  hotel: hotelRouter,
  spa: spaRouter,
  careNet: careNetRouter,
  lifeNet: lifeNetRouter,
  contractsEsign: contractsEsignRouter,
  reviews: reviewsRouter,
  blog: blogRouter,
  restaurants: restaurantsRouter,
  restaurantNet: restaurantNetRouter,
  skiRental: skiRentalRouter,
  skiSchool: skiSchoolRouter,
  restaurantReports: restaurantReportsRouter,
  careReports: careReportsRouter,
  skiReports: skiReportsRouter,
  travelReports: travelReportsRouter,
  travel: travelRouter,
  brevoMarketing: brevoMarketingRouter,
  newsletter: newsletterRouter,
  recurringSessions: recurringSessionsRouter,
  geoControl: geoControlRouter,
  multichannel: multichannelRouter,
  seoControl: seoControlRouter,
  adsManager: adsManagerRouter,
  accountingGeneral: accountingGeneralRouter,
  // Paquete Marketing: puesta en marcha y resumen de sus cuatro módulos (cada bloque con su licencia; ver el router)
  marketingPack: marketingPackRouter,
  receptionAi: receptionAiRouter,
  knowledge: knowledgeRouter,
  studioCollections: studioCollectionsRouter,
  whatsappCloud: whatsappCloudRouter,
  // Elephant Connect · numeración y telefonía común (Zadarma): apagada salvo ZADARMA_MODE
  zadarma: zadarmaRouter,
  aiCredits: aiCreditsRouter,
  whatsappButton: whatsappButtonRouter,
  studioChromeDraft: studioChromeDraftRouter,
  studioGlobalBlocks: studioGlobalBlocksRouter,
  copilot: copilotRouter,
  automations: automationsRouter,
  postmarkTenant: postmarkTenantRouter,
  cobros: cobrosRouter,
  crm: crmRouter,
  commercialFollowup: commercialFollowupRouter,
  crmTags: crmTagsRouter,
  crmTasks: crmTasksRouter,
  crmFunnel: crmFunnelRouter,
  pricingRules: pricingRulesRouter,
  customRoles: customRolesRouter,
  sites: sitesRouter,
  inventory: inventoryRouter,
  communities: communitiesRouter,
  learning: academy.trpcRouter,
  storage: storageUsageRouter,
  loyalty: loyaltyRouter,
  socialNet: socialNetRouter,
  ghlInbox: ghlInboxRouter,
  vapiCalls: vapiCallsRouter,
  // Elephant Voice: puesta en marcha del asistente de Vapi de la empresa (capacidad voice-ai)
  voiceSetup: voiceSetupRouter,
  emailAccounts: emailAccountsRouter,
  emailInbox: emailInboxRouter,
  emailCommunications: emailCommunicationsRouter,
  redirects: redirectsRouter,
  suppliers: suppliersRouter,
  supplierPortal: supplierPortalRouter,
  timeSlots: timeSlotsRouter,
  tpv: tpvRouter,
  tpvAdvanced: tpvAdvancedRouter,
  discounts: discountsRouter,
  settlements: settlementsRouter,
  legoPacks: legoPacksRouter,
  studioCatalog: studioCatalogRouter,
  studioAgent: studioAgentRouter,
  mcpConnections: mcpConnectionsRouter,
  studioQuote: studioQuoteRouter,
  ticketing: ticketingRouter,
  reav: router({
    // Expedientes
    list: reavProcedure
      .input(z.object({
        fiscalStatus: z.string().optional(),
        operativeStatus: z.string().optional(),
        agentId: z.number().optional(),
      }))
      .query(async ({ ctx, input }) => {
        const own = (await tpvSiteFilters({ id: ctx.user.id, role: String(ctx.user.role) })).reservation;
        return listReavExpedients(input, own && and(
          own.id(reavExpedientsSchema.reservationId),
          own.sale(reavExpedientsSchema.tpvSaleId),
          or(isNull(reavExpedientsSchema.invoiceId), own.invoice(reavExpedientsSchema.invoiceId)),
        ));
      }),

    get: reavProcedure
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => getReavExpedientById(input.id)),

    create: reavProcedure
      .input(z.object({
        invoiceId: z.number().optional(),
        reservationId: z.number().optional(),
        clientId: z.number().optional(),
        agentId: z.number().optional(),
        serviceDescription: z.string().optional(),
        serviceDate: z.string().optional(),
        serviceEndDate: z.string().optional(),
        destination: z.string().optional(),
        numberOfPax: z.number().optional(),
        saleAmountTotal: z.string().optional(),
        providerCostEstimated: z.string().optional(),
        agencyMarginEstimated: z.string().optional(),
        internalNotes: z.string().optional(),
      }))
      .mutation(async ({ input }) => createReavExpedient(input)),

    update: reavProcedure
      .input(z.object({
        id: z.number(),
        serviceDescription: z.string().optional(),
        serviceDate: z.string().optional(),
        serviceEndDate: z.string().optional(),
        destination: z.string().optional(),
        numberOfPax: z.number().optional(),
        saleAmountTotal: z.string().optional(),
        providerCostEstimated: z.string().optional(),
        agencyMarginEstimated: z.string().optional(),
        fiscalStatus: z.enum(["pendiente_documentacion","documentacion_completa","en_revision","cerrado","anulado"]).optional(),
        operativeStatus: z.enum(["abierto","en_proceso","cerrado","anulado"]).optional(),
        internalNotes: z.string().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return updateReavExpedient(id, data);
      }),

    recalculate: reavProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => recalculateReavMargins(input.id)),

    // Documentos
    addDocument: reavProcedure
      .input(z.object({
        expedientId: z.number(),
        side: z.enum(["client","provider"]),
        docType: z.enum(["factura_emitida","factura_recibida","contrato","voucher","confirmacion_proveedor","otro"]),
        title: z.string(),
        fileUrl: z.string().optional(),
        fileKey: z.string().optional(),
        mimeType: z.string().optional(),
        fileSize: z.number().optional(),
        notes: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => addReavDocument({ ...input, uploadedBy: ctx.user.id })),

    deleteDocument: reavProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => { await deleteReavDocument(input.id); return { success: true }; }),

    // Costes
    addCost: reavProcedure
      .input(z.object({
        expedientId: z.number(),
        description: z.string(),
        providerName: z.string().optional(),
        providerNif: z.string().optional(),
        invoiceRef: z.string().optional(),
        invoiceDate: z.string().optional(),
        amount: z.string(),
        currency: z.string().default("EUR"),
        category: z.enum(["transporte","alojamiento","actividad","restauracion","guia","seguro","otros"]).default("otros"),
        isPaid: z.boolean().default(false),
        includesVat: z.boolean().default(true),
        notes: z.string().optional(),
      }))
      .mutation(async ({ ctx, input }) => addReavCost({ ...input, createdBy: ctx.user.id })),

    updateCost: reavProcedure
      .input(z.object({
        id: z.number(),
        description: z.string().optional(),
        providerName: z.string().optional(),
        amount: z.string().optional(),
        isPaid: z.boolean().optional(),
        includesVat: z.boolean().optional(),
        notes: z.string().optional(),
      }))
      .mutation(async ({ input }) => { const { id, ...data } = input; await updateReavCost(id, data); return { success: true }; }),

    deleteCost: reavProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => { await deleteReavCost(input.id); return { success: true }; }),

    exportZip: reavProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const exp = await getReavExpedientById(input.id);
        if (!exp) throw new TRPCError({ code: "NOT_FOUND" });

        const zip = new JSZip();

        // ── Resumen del expediente (texto) ────────────────────────────────────
        const sale = parseFloat(exp.saleAmountTotal ?? "0");
        const costReal = parseFloat(exp.providerCostReal ?? "0");
        const marginReal = parseFloat(exp.agencyMarginReal ?? "0");
        const taxBase = parseFloat(exp.reavTaxBase ?? "0");
        const taxAmount = parseFloat(exp.reavTaxAmount ?? "0");

        const summary = [
          `EXPEDIENTE REAV — ${exp.expedientNumber}`,
          `${"=".repeat(60)}`,
          ``,
          `DATOS DEL SERVICIO`,
          `  Descripción:    ${exp.serviceDescription ?? "—"}`,
          `  Destino:        ${exp.destination ?? "—"}`,
          `  Fecha servicio: ${exp.serviceDate ?? "—"}`,
          `  N.º Pax:        ${exp.numberOfPax ?? "—"}`,
          `  Canal:          ${exp.channel ?? "—"}`,
          `  Referencia:     ${exp.sourceRef ?? "—"}`,
          ``,
          `DATOS DEL CLIENTE`,
          `  Nombre:         ${exp.clientName ?? "—"}`,
          `  Email:          ${exp.clientEmail ?? "—"}`,
          `  Teléfono:       ${exp.clientPhone ?? "—"}`,
          `  DNI/NIF:        ${exp.clientDni ?? "—"}`,
          `  Dirección:      ${exp.clientAddress ?? "—"}`,
          ``,
          `IMPORTES`,
          `  Venta total:    ${sale.toFixed(2)} €`,
          `  Coste real:     ${costReal.toFixed(2)} €`,
          `  Margen real:    ${marginReal.toFixed(2)} €`,
          `  Base imponible: ${taxBase.toFixed(2)} €`,
          `  IVA REAV 21%:   ${taxAmount.toFixed(2)} €`,
          ``,
          `ESTADO`,
          `  Fiscal:         ${exp.fiscalStatus ?? "—"}`,
          `  Operativo:      ${exp.operativeStatus ?? "—"}`,
          ``,
          `COSTES DE PROVEEDOR`,
          ...(exp.costs?.length
            ? exp.costs.map((c: any) =>
                `  [${c.category}] ${c.description} — ${parseFloat(c.amount).toFixed(2)} € (${c.includesVat ? "IVA incl." : "neto s/IVA"}) — ${c.providerName ?? "—"}${c.isPaid ? " ✓ Pagado" : ""}`
              )
            : ["  Sin costes registrados"]),
          ``,
          `DOCUMENTOS ADJUNTOS`,
          ...(exp.documents?.length
            ? exp.documents.map((d: any) =>
                `  [${d.side}/${d.docType}] ${d.title}${d.fileUrl ? ` — ${d.fileUrl}` : ""}`
              )
            : ["  Sin documentos adjuntos"]),
          ``,
          `Generado: ${new Date().toLocaleString("es-ES", { timeZone: "Europe/Madrid" })}`,
        ].join("\n");

        zip.file("resumen.txt", summary);

        // ── Descargar documentos adjuntos ─────────────────────────────────────
        const docFolder = zip.folder("documentos")!;
        let docIndex = 1;
        for (const doc of (exp.documents ?? []) as any[]) {
          if (!doc.fileUrl) continue;
          try {
            // Ficheros del almacenamiento propio: se leen del servicio (privados, sin URL pública)
            const own = await readStoredFile(doc.fileUrl);
            let buf: ArrayBuffer | Buffer;
            if (own) buf = own.data;
            else {
              const res = await fetch(doc.fileUrl);
              if (!res.ok) continue;
              buf = await res.arrayBuffer();
            }
            const ext = doc.mimeType === "application/pdf" ? ".pdf"
              : doc.mimeType?.startsWith("image/") ? "." + doc.mimeType.split("/")[1]
              : "";
            const safeName = `${String(docIndex).padStart(2, "0")}_${doc.title.replace(/[^a-zA-Z0-9_\-áéíóúñÁÉÍÓÚÑ ]/g, "_").substring(0, 60)}${ext}`;
            docFolder.file(safeName, buf);
            docIndex++;
          } catch {
            // Documento no descargable — incluir nota
            docFolder.file(`${String(docIndex).padStart(2, "0")}_${doc.title.substring(0, 40)}_ERROR.txt`,
              `No se pudo descargar: ${doc.fileUrl}`);
            docIndex++;
          }
        }

        const zipBuffer = await zip.generateAsync({ type: "base64", compression: "DEFLATE" });
        return {
          base64: zipBuffer,
          filename: `${exp.expedientNumber}_REAV.zip`,
        };
      }),

    deleteExpedient: reavProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        const expedientNumber = await deleteReavExpedient(input.id);
        return { success: true, expedientNumber };
      }),
  }),

  gallery: router({
    /** Público: obtener fotos activas */
    getItems: publicProcedure
      .input(z.object({ category: z.string().optional() }))
      .query(async ({ input }) => {
        const items = await getActiveGalleryItems();
        if (input.category && input.category !== "Todas") {
          return items.filter((i) => i.category === input.category);
        }
        return items;
      }),
    /** Público: obtener categorías únicas */
    getCategories: publicProcedure.query(async () => getGalleryCategories()),
    /** Admin: obtener todas las fotos */
    adminGetAll: adminProcedure.query(async () => getAllGalleryItems()),
    /** Admin: crear foto */
    adminCreate: adminProcedure
      .input(z.object({
        imageUrl: z.string().url(),
        fileKey: z.string(),
        title: z.string().optional(),
        category: z.string().default("General"),
        isActive: z.boolean().default(true),
      }))
      .mutation(async ({ input }) => createGalleryItem(input)),
    /** Admin: actualizar foto */
    adminUpdate: adminProcedure
      .input(z.object({
        id: z.number(),
        title: z.string().optional(),
        category: z.string().optional(),
        isActive: z.boolean().optional(),
      }))
      .mutation(async ({ input }) => {
        const { id, ...data } = input;
        return updateGalleryItem(id, data);
      }),
    /** Admin: eliminar foto */
    adminDelete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteGalleryItem(input.id);
        return { success: true };
      }),
    /** Admin: reordenar fotos */
    adminReorder: adminProcedure
      .input(z.object({ orderedIds: z.array(z.number()) }))
      .mutation(async ({ input }) => {
        await reorderGalleryItems(input.orderedIds);
        return { success: true };
      }),
  }),

  // ─── SERIES DE NUMERACIÓN ─────────────────────────────────────────────────
  documentNumbers: router({
    /** Obtener todos los contadores actuales */
    getCounters: adminProcedure.query(async () => {
      return getAllCounters();
    }),

    /** Auditoría de numeración de SOLO LECTURA (agregados por serie/año, sin datos personales). Ver docs/elephant-source/AUDITORIA_NUMERACION.md */
    auditSeries: adminProcedure.query(async () => runNumberingAudit()),

    /** Actualizar el prefijo de una serie */
    updatePrefix: adminProcedure
      .input(z.object({
        documentType: z.enum(["presupuesto", "factura", "reserva", "tpv", "cupon", "liquidacion", "anulacion", "propuesta"]),
        year: z.number().int().min(2020).max(2099),
        newPrefix: z.string().min(1).max(16).regex(/^[A-Z0-9-]+$/, "Solo mayúsculas, números y guiones"),
      }))
      .mutation(async ({ input }) => {
        await updateCounterPrefix(input.documentType as DocumentType, input.year, input.newPrefix);
        return { success: true };
      }),

    /** Resetear manualmente un contador (solo para correcciones de inicio de año) */
    resetCounter: adminProcedure
      .input(z.object({
        documentType: z.enum(["presupuesto", "factura", "reserva", "tpv", "cupon", "liquidacion", "anulacion", "propuesta"]),
        year: z.number().int().min(2020).max(2099),
        newValue: z.number().int().min(0),
      }))
      .mutation(async ({ input, ctx }) => {
        try {
          await resetCounter(input.documentType as DocumentType, input.year, input.newValue, String(ctx.user.id));
        } catch (e) {
          if (e instanceof CounterResetError) throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
          throw e;
        }
        return { success: true };
      }),

    /** Historial de generación de números */
    getLogs: adminProcedure
      .input(z.object({
        documentType: z.enum(["presupuesto", "factura", "reserva", "tpv", "cupon", "liquidacion", "anulacion", "propuesta"]).optional(),
        limit: z.number().int().min(1).max(500).default(100),
      }))
      .query(async ({ input }) => {
        return getDocumentNumberLogs(input.documentType as DocumentType | undefined, input.limit);
      }),
  }),
});
export type AppRouter = typeof appRouter;

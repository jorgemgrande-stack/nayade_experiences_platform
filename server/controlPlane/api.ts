/**
 * API del plano de control v1 — superficie para Big Elephant CRM y operadores.
 *
 * Reglas de diseño:
 *  - Servicio SEPARADO del Core (otro proceso, otras credenciales con permiso de escritura en
 *    el registro). El Core nunca monta estas rutas.
 *  - Versionada (`/cp/v1`), autenticada con tokens de servicio con ámbitos, auditada.
 *  - No expone datos empresariales de los tenants ni secretos (DSN, claves, invitaciones
 *    persistentes): solo hechos operativos del registro.
 */
import mysql from "mysql2/promise";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { BUILTIN_MODULES } from "../_core/modules/builtin";
import type { CommercialEventDispatchQueue, CommercialEventReader } from "../commercialEvents/log";
import { TEMPLATE_CATALOG, catalogView } from "../notifications/catalog";
import { hasPreview, previewTemplate } from "../notifications/preview";
import { allTestEmails } from "../mail/testCatalog";
import { MAIL_STATUSES } from "../mail/types";
import type { MailLedgerReader } from "../mail/store";
import { choosePublicDomain } from "../_core/tenantIdentity";
import { NotificationDispatcher } from "../notifications/dispatcher";
import type { CommercialEventSink } from "../commercialEvents/types";
import { TenantStatusSync, desiredTenantStatus } from "../orchestrator/tenantStatus";
import { COMMERCIAL_EVENT_TYPES, type CommercialEventFilter, type CommercialEventType } from "../commercialEvents/types";
import { CORE_VERSION } from "../_core/modules/runtime";
import { assertCanActivate, assertCanDeactivate, buildCatalog, tenantModules, type ModulePriceRef, type PlanRef } from "../_core/modules/catalog";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { DEFAULT_QUOTAS, type DefaultQuota } from "../_core/erm/quota";
import { UNMEASURED, WARNING_RATIO, tenantResources, type ResourceState } from "../_core/erm/overview";
import { ESTIMATED_COST_MODEL, tenantCosts, type CostModel } from "../_core/erm/costs";
import { academyLicensedOf, mysqlTenantDbProbe, tenantMetrics, type TenantDbProbe } from "../_core/erm/tenantMetrics";
import { z } from "zod";
import { RegistryError } from "../_core/tenantRegistry/contract";
import type { TenantRegistryService } from "../_core/tenantRegistry/service";
import type { TenantRegistryReader } from "../_core/tenantRegistry/store";
import { verifyDomainOwnership, type VerificationResult } from "../_core/tenantRegistry/domainVerification";
import type { CommerceCircuits } from "./commerceCircuits";
import { collectJobCircuits } from "./jobCircuits";
import { collectWhatsappSupervision } from "./whatsappSupervision";
import { manualDomainProvider, type DomainProvider } from "./domainProvider";
import { CustomDomainService, type Allowance } from "./customDomains";
import { createPanelDomainsRouter } from "../commerce/panelDomains";
import { createDomainSearch, createPanelDomainSearchRouter, createRegistrarOperatorRouter } from "../commerce/panelDomainSearch";
import { createDomainOrders, type OrderPayments, DomainOrderError } from "../commerce/domainOrders";
import { createDomainOrdersOperatorRouter, createDomainOrdersRouter } from "../commerce/domainOrdersApi";
import { createDomainRenewals, type DomainRenewals } from "../commerce/domainRenewals";
import { billingPayments, simulatedPayments } from "../commerce/domainPayments";
import type { DomainPurchaseConfig } from "../commerce/domainPurchaseConfig";
import { createDomainServices } from "../commerce/domainServices";
import { createDomainServicesOperatorRouter, createDomainServicesRouter } from "../commerce/domainServicesApi";
import type { DomainServicesConfig } from "../commerce/domainServicesConfig";
import { createMailRenewals, type MailRenewals } from "../commerce/mailRenewals";
import { createDomainCenterRouter } from "../domainCenter/api";
import { createCenterNotices } from "../domainCenter/notices";
import { createDomainCenter, type CenterStateStore, type PaymentFacts, type ProviderReader } from "../domainCenter/service";
import { publicDns } from "./dinahostingServices";
import type { ManagedDns } from "./managedDns";
import type { DinahostingClient } from "./dinahostingClient";
import type { ProvisioningService } from "../_core/provisioning/service";
import { ProvisioningError } from "../_core/provisioning/types";
import type { SubscriptionService } from "../_core/billing/service";
import type { BillingStore } from "../_core/billing/ports";
import { BillingError } from "../_core/billing/types";
import type { UsageStore } from "../_core/erm/types";
import type { EntitlementAdmin } from "../_core/modules/mysqlEntitlements";
import type { QuotaAdmin } from "../_core/erm/mysqlQuotas";
import { QuotaExceptionError, withState, type QuotaExceptionStore } from "../_core/erm/quotaExceptions";
import { BUSINESS_METRICS, POLICY_CRITICAL_RATIO, POLICY_WARNING_RATIO, explainLimit } from "../_core/erm/policy";
import { limitWithoutExceptions, tenantPolicy } from "../quotaPolicyCatalog";
import { ModuleError } from "../_core/modules/contract";
import type { DbMonitor } from "./dbMonitor";
import { authenticate, getAuth, hashToken, readSessionCookie, requireScope, type ServiceToken } from "./auth";
import type { OperatorAuthService } from "./operatorAuth";
import { createOperatorRouter, createPublicAuthRouter } from "./operatorApi";
import { SsoError, type SsoService } from "./sso";
import { signSupportToken } from "../_core/support/session";
import { TEMPLATES } from "../_core/templates/catalog";
import { renderMetrics } from "./metrics";
import type { IncidentService } from "../_core/ops/incidents";
import type { AlertRunResult } from "../_core/ops/alerts";
import type { AlertSchedulerStatus } from "../_core/ops/alertScheduler";
import { createCrmRouter } from "../crm/api";
import { CrmOnboarding } from "../crm/onboarding";
import type { CrmService } from "../crm/service";
import { CrmError } from "../crm/types";
import type { CrmStore } from "../crm/store";
import type { TicketService } from "../_core/support/tickets";
import type { SupportDirectory } from "../_core/support/directory";
import { createTicketsRouter } from "./tickets";
import { createTicketRepliesRouter } from "./ticketReplies";
import { TICKET_UPLOAD_PATHS, createTicketAttachmentsRouter } from "./ticketAttachments";
import { createAttachmentAccessRouter } from "./attachmentAccessRouter";
import type { AttachmentAccess } from "../_core/support/attachmentAccess";
import { createAttachmentAntivirusRouter } from "./attachmentAntivirusRouter";
import type { AttachmentAntivirus } from "../_core/support/attachmentAntivirus";
import type { AttachmentService } from "../_core/support/attachments";
import type { CannedReplyStore } from "../_core/support/cannedReplies";
import { createCustomerTicketsRouter } from "../support/customerTickets";
import { createCustomerAttachmentsRouter } from "../support/customerAttachments";
import { grantActive, type SupportAdmin, type SupportGrantListed } from "../_core/support/grants";
import { SUPPORT_AUDIT_PATH, verifySupportAudit } from "../_core/support/audit";
import { PAYMENT_CLAIM_PATH, verifyPaymentClaim, type AccountIndexWriter } from "../paymentsConnect/accountIndex";
import { PROVIDER_CLAIM_PATH, verifyProviderClaim, type ProviderAccountIndex } from "../zadarma/accountIndex";

/** Roles que pueden abrir un acceso de soporte CON modificación (decisión 13/11/2026); soporte, solo lectura. */
const SUPPORT_WRITE_ROLES: ReadonlySet<string> = new Set(["admin", "superadmin"]);
import { createPublicIntakeRouter, type PublicIntakeConfig } from "../crm/publicApi";
import { WebRequestService } from "../crm/webRequests";
import { linkTrialLead, recordTrialRequest } from "../trials/crmRequest";
import type { LeadNoticeService } from "../crm/leadNotices";
import { createLeadNoticesRouter } from "../crm/leadNoticesApi";
import type { AdminAlertService } from "../adminAlerts/service";
import { createAdminAlertsRouter } from "../adminAlerts/api";
import type { DataRequestService } from "../dataRequests/service";
import { ImplementationService, type Assignee as ImplementationAssignee, type SubscriptionBase } from "../implementation/service";
import type { ImplementationStore } from "../implementation/store";
import { createImplementationRouter } from "../implementation/api";
import { solutionFromWebStore, subscriptionStarter } from "../implementation/ports";
import { createDataRequestsRouter } from "../dataRequests/api";
import type { FinanceService } from "../finance/service";
import { createFinanceRouter } from "../finance/api";
import type { BankAutoReconciler } from "../finance/bankAutoReconcile";
import type { FinanceOpsService } from "../finance/opsService";
import { FINANCE_UPLOAD_PATHS } from "../finance/opsApi";
import type { FinanceTaxService } from "../finance/taxService";
import type { FinanceAnalysisService } from "../finance/analysisService";
import type { FinanceStripeService } from "../finance/stripeService";
import type { CommunicationsService } from "../communications/service";
import { createCommunicationsRouter } from "../communications/api";
import { createCommunicationsPublicRouter } from "../communications/publicApi";
import { LEAD_REQUEST_LABEL, type LeadRequest } from "../crm/types";
import { creditNoteNotice, domainConnectedNotice, domainRenewalNotice, mailRenewalNotice, domainPendingNotice, purchasePendingNotice, type CustomerNoticeDeps } from "../notifications/customerTriggers";
import { WebAdminService } from "../web/service";
import type { WebStore } from "../web/store";
import { createWebAdminRouter } from "../web/api";
import { createMediaAdminRouter, createPublicMediaRouter, MediaService, type MediaStore } from "../web/media";
import { createPublicSiteRouter } from "../web/publicSite";
import { createSubscriptionsRouter } from "../subscriptions/api";
import { createCommercialTermsRouter } from "../commercialTerms/api";
import { saleGuard } from "../licensing/heldCapabilities";
import { addedByTerms, paidNetOpener, withPaidNet, type PaidNetOpener } from "../implementation/paidNet";
import { CourtesyService } from "../courtesy/service";
import { createCourtesyRouter } from "../courtesy/api";
import { createDataSourcesRouter } from "../dataSources/api";
import { DataGrantService } from "../dataSources/service";
import { SOURCE_DESCRIPTORS, type SourceDescriptor } from "../dataSources/descriptors";
import type { DataGrantStore } from "../dataSources/store";
import { InternalTenantService } from "../internalTenants/service";
import { createInternalTenantsRouter, type CorporateServices } from "../internalTenants/api";
import { pickEntryDomain } from "../internalTenants/entryDomain";
import { resourcesProvider } from "../internalTenants/resources";
import { InternalActivationService } from "../internalTenants/activation";
import { withoutInternalCompanies } from "../internalTenants/exclusion";
import type { InternalTenantStore } from "../internalTenants/store";
import { withCourtesyOrders } from "../courtesy/hooks";
import { withCourtesyCapabilities, withCourtesyLimits, type CourtesyStore } from "../_core/courtesy/store";
import { accessOrigins, withCapabilityModules, type AccessOrigins } from "../licensing/accessOrigins";
import { planFee, type FeeSubscription } from "../licensing/planFee";
import type { QuoteCatalogProduct } from "../catalog/quote";
import { slugifyTenantId } from "../crm/activation";
import { TermsAcceptanceService, createTermsAcceptanceRouter, createTermsPublicAcceptanceRouter } from "../commercialTerms/acceptance";
import { activatePlatformAfterPayment, createPlatformActivationRouter, type PlatformActivationDeps } from "../commercialTerms/platformActivation";
import type { AcceptanceLinkStore } from "../commercialTerms/acceptanceLinks";
import type { Keyring } from "../_core/tenantRegistry/crypto";
import { tenantTermsReader } from "../commercialTerms/tenantView";
import { TermsBillingService, createTermsBillingRouter, type BillingLink, type NegotiatedBillingGateway } from "../commercialTerms/billing";
import type { TermsBillingStore } from "../commercialTerms/billingStore";
import { StripeNegotiatedGateway, catalogProductsOf } from "../commercialTerms/stripeGateway";
import { NegotiatedBillingService, mapStripeStatus, createNegotiatedBillingRouter } from "../commercialTerms/stripeBilling";
import { negotiatedCancelPort } from "../commercialTerms/tenantCancelPort";
import { negotiatedPlanPort } from "../commercialTerms/tenantPlanChange";
import { negotiatedTenantAccess } from "../commercialTerms/tenantAccess";
import { createManagementRequestsRouter } from "../commerce/subscriptionRequests";
import { createCancellationAuthorizationsRouter } from "../commerce/cancellationAuthorizations";
import type { TrialConclusionHook } from "../commercialTerms/trialDefer";
import { TermsLicences, createTermsLicencesRouter } from "../commercialTerms/licences";
import { CommercialTermsService, type TermsInput } from "../commercialTerms/service";
import type { TermsStore } from "../commercialTerms/store";
import { catalogFromWebStore, crmFromStore } from "../subscriptions/ports";
import { SubscriptionService as ContractSubscriptionService } from "../subscriptions/service";
import { ShadowBillingService } from "../subscriptions/shadow";
import type { SubscriptionStore } from "../subscriptions/store";
import { revenueByTenant, revenueMetrics } from "../revenue/metrics";
import type { ExternalEvent } from "../external/types";
import { buildProfitability, collectRevenue, dayAxis as profitDayAxis } from "../revenue/profitability";
import { buildCompanyEconomics, CONTRACT_SCAN, CURRENCY as ECONOMICS_CURRENCY, RISK_DAYS } from "../revenue/companyEconomics";
import type { CommercialEvent } from "../commercialEvents/types";
import { AtRiskError, AtRiskService, type AtRiskDeps } from "../revenue/atRisk";
import { Metrics } from "../_core/metering";
import { quote, type QuoteRequest } from "../catalog/quote";
import { CAPABILITY_STATUSES } from "../_core/capabilities/model";
import type { CapabilityStore } from "../_core/capabilities/store";
import { TemporaryCapabilities, TempCapError } from "./temporaryCapabilities";
import { LicensingError, LicensingService } from "../licensing/service";
import { tenantSchemaGate } from "../licensing/tenantSchemaGate";
import type { TenantLimitStore } from "../_core/limits/store";
import { TrialService, type TrialLimits } from "../trials/service";
import type { TrialStore } from "../trials/store";
import { trialCompanyFields, trialMarketingEvidence, trialOwnerContact } from "../trials/profile";
import { TrialOnboardingService, type TrialLicenceSync, type TrialNotifier } from "../trials/onboarding";
import { createPublicTrialRouter, createTrialAdminRouter, createTrialMilestoneRouter, type TrialExceptionConversion, type TrialRemindersOptOut } from "../trials/api";
import type { TrialFunnelCounter } from "../trials/funnel";
import { OrderError, TERMINAL_STATES } from "../orchestrator/types";
import { OrganizationError, OrganizationService, type OrganizationStore } from "../organization/service";
import { CommercialOrchestrator } from "../orchestrator/service";
import { LifecycleEngine, startLifecycleScheduler } from "../lifecycle/engine";
import type { LifecyclePolicy } from "../lifecycle/policy";
import type { SchedulerLock } from "../trials/scheduler";
import { createStripeRouter } from "../stripe/api";
import { StripeEventProcessor } from "../stripe/events";
import type { SubscriptionChangeStore } from "../stripe/changes";
import type { InvoiceLineStore } from "../stripe/invoiceLines";
import { ModulePurchaseService } from "../stripe/purchases";
import { CourtesyModuleService } from "../courtesyModules/service";
import { BillingMoveService } from "../stripe/billingMove";
import type { CourtesyModuleStore } from "../courtesyModules/store";
import type { ModuleAuthorizationStore } from "../courtesyModules/authorizations";
import { createModuleAuthorizationRouter } from "../courtesyModules/api";
import { moduleFiscalControls } from "../courtesyModules/fiscal";
import { DeferredItemsService } from "../stripe/deferredItems";
import { ExternalService, type ExternalUrls } from "../external/service";
import type { ExternalStore } from "../external/store";
import { createContractAcceptanceRouter, createExternalRouter } from "../external/api";
import { InvoicingService } from "../invoicing/service";
import type { InvoicingStore } from "../invoicing/store";
import type { Invoice } from "../invoicing/types";
import type { StripeSalesPort } from "../invoicing/stripeSales";
import { ChargeService, type ChargeStore } from "../invoicing/charges";
import { createInvoicingRouter } from "../invoicing/api";
import { invoiceHtml } from "../invoicing/document";
import { TenantPlanService, createTenantPlanRouter } from "../commerce/tenantPlan";
import { TenantBillingCenterService } from "../commerce/tenantBillingCenter";
import { ChargePaymentService, type ChargePaymentStore } from "../invoicing/chargePayments";
import { ExternalOperationsService, type OperationStore } from "../external/operations";
import { EXTERNAL_UPLOAD_PATHS, createExternalOperationsRouter } from "../external/operationsApi";
import type { ReceiptStore } from "../invoicing/transferReceipts";
import type { KeyedLock } from "../finance/ownInvoices";
import type { CompanyFiscal } from "../invoicing/rules";
import { ISSUER } from "../stripe/issuer";
import { createBillingPortalRouter, createPurchasesRouter } from "../stripe/purchasesApi";
import { createPanelCatalogRouter } from "../commerce/panelCatalog";
import { tenantHasCustomTerms } from "../subscriptions/customTerms";
import { createPanelRetryRouter, orderActivation, orderPlan } from "../commerce/panelActivation";
import { activationRecovery, startOrderRecovery, type OrderRecoveryPolicy } from "../orchestrator/recovery";
import { createPanelEventsRouter, createPanelStatsRouter, type PanelEventStore } from "../commerce/panelEvents";
import { createPanelRequestsRouter, panelRequestStates } from "../commerce/panelRequests";
import { createPlanRequestsRouter } from "../commerce/planRequests";
import { createPanelUsageRouter } from "../commerce/panelUsage";
import { createPanelSitesRouter } from "../commerce/panelSites";
import { BillingPortalService } from "../stripe/billingPortal";
import { SubscriptionSelfService, createSubscriptionSelfServiceRouter, type SelfServiceSubscriptionFlags } from "../stripe/subscriptionSelfService";
import { StripeReconciler, startStripeWorker } from "../stripe/reconcile";
import { stripeWebhookHandler } from "../stripe/webhook";
import { checkoutStatus, sessionIdRe } from "../stripe/status";
import { SelfServiceCheckout, buyerEligibility, createSelfServiceRouter } from "../stripe/selfService";
import { PublicCart } from "../stripe/publicCart";
import { PanelConversionService, createPanelConversionRouter } from "../stripe/panelConversion";
import { VatVerifier, type ViesPort } from "../stripe/vies";
import { WithdrawalService } from "../withdrawals/service";
import { createWithdrawalAdminRouter, createWithdrawalCommerceRouter } from "../withdrawals/api";
import type { WithdrawalStore } from "../withdrawals/store";
import type { GwEvent } from "../stripe/gateway";
import { StripeCheckoutService, type CheckoutUrls } from "../stripe/checkout";
import { checkoutBlockedReason, type StripeConfig } from "../stripe/config";
import type { StripeGateway } from "../stripe/gateway";
import type { ConsentVersions, FiscalScenario, TaxTreatment } from "../stripe/buyerProfile";
import type { StripeStore } from "../stripe/store";
import type { OrderStore } from "../orchestrator/store";
import type { TestPaymentPort } from "../orchestrator/payments";
import { createOrdersRouter, paymentsWebhookHandler } from "../orchestrator/api";
import { subscriptionBilling } from "../orchestrator/subscriptionBilling";
import { LINKED_STATES } from "../commercialTerms/billingStore";
import { createBillingNotifier } from "../commercialTerms/billingNotices";
import { customDomainDecision, exemptTenantsFromEnv, quotaPolicyForPhase, resolveCommercialState, trialEndFromGrants } from "../commercialState";
import { buildRelationshipExport, RelationshipNotFoundError } from "./relationshipExport";
import { CalendarUnavailableError } from "./madridCalendar";
import { createContractActivation } from "../crm/activation";
import type { PlatformMailer } from "../mail/platform";
import type { MailService } from "../mail/service";
import { maskRecipient, normalizeEmail, type MailPolicy } from "../mail/policy";
import { MANAGED_CATEGORIES, MAX_MANAGED_ADDRESSES, type SandboxAccess } from "../mail/sandboxAccess";
import { brevoWebhookHandler, postmarkWebhookHandler } from "../mail/webhook";

/** Aviso por defecto: NO envía nada; solo deja constancia (sin correo ni token) de que hay un aviso pendiente. */
const logOnlyTrialNotifier: TrialNotifier = {
  verification: async (_to, l) => void console.log(JSON.stringify({ ctx: "Trials", event: "verification_not_sent", trialId: l.trialId })),
  welcome: async (_to, i) => void console.log(JSON.stringify({ ctx: "Trials", event: "welcome_not_sent", tenantId: i.tenantId })),
  expiryNotice: async (_to, i) => void console.log(JSON.stringify({ ctx: "Trials", event: "expiry_notice_not_sent", trialId: i.trialId, daysLeft: i.daysLeft })),
  statusNotice: async (_to, i) => void console.log(JSON.stringify({ ctx: "Trials", event: "status_notice_not_sent", trialId: i.trialId, kind: i.kind })),
};
import { quoteCatalogFromSite } from "../catalog/snapshot";
import { rebindRequestContext, requestIdMiddleware, requestIdOf } from "../_core/ops/requestContext";
import { opsLog } from "../_core/ops/log";
import { diagnoseTenant } from "../_core/ops/diagnostics";
import type { BackupInventory, BackupRecord } from "../_core/ops/backupInventory";
import type { BackupCopyLedger } from "../_core/ops/backupCopies";
import { BACKUP_TENANT_STATUSES } from "../_core/ops/backupJob";
import { registerTenantAccessRoutes, type CoreAccessClient } from "./tenantAccess";
import { deliverAdminInvite, withAdminInviteDelivery } from "./adminInviteDelivery";
import type { IntegrationHealth } from "../_core/credentials/health";
import type { ModulesTechnicalReport } from "../_core/modules/technical";
import { moduleLayers } from "./tenantModulesTechnical";
import { CostModelConflict, activeCostModel, type CostModelStore } from "../_core/erm/costModelStore";
import { SHARED_COST_MAX_LINES, SharedCostMonthExists, allocateSharedMonth, breakdown as breakdownOf, sha256 as sha256Text, validateSharedCosts, type SharedCostStore } from "../_core/erm/sharedCosts";
import { costModelInputSchema } from "../_core/erm/costs";
import { OVERAGE_POLICY, WATCHED, collectorStatus, dailyUsage, detectAnomalies, exportDailyCsv, lastFullMadridDay } from "../_core/erm/insights";
import { integrationStatus, mysqlIntegrationRows, type IntegrationRow } from "./tenantIntegrations";
import { heldTenantMigrations, pendingCount, schemaState, tenantMigrations } from "./schemaVersions";
import { createSaleTraceRouter } from "../commerce/saleTraceApi";
import { createTelephonyRouter } from "./telephonyApi";
import { ConnectRequestError, ConnectRequestService, createConnectRequestsRouter, type ConnectRequestStore } from "./connectRequests";
import { CONNECT_REQUEST_PATH, verifyConnectOp } from "../zadarma/connectChannel";
import { CENTRAL_LEADS_PATH, centralLeadsTenant, isCaptureOrigin, verifyCapturedLead } from "../centralLeads/channel";
import { CapturedRequestService } from "../crm/capturedRequests";
import { connectNoticesEnabled } from "../notifications/connectNotices";
import { issuePartnerLink } from "./telephonyPartner";
import { PARTNER_LINK_PATH, verifyPartnerLinkRequest } from "../zadarma/partnerLink";
import { TelephonyError } from "./telephonyStore";
import { mysqlTelephonyProbe, type TelephonyTenantProbe } from "./telephonyCompanies";
import type { TelephonyStore } from "./telephonyStore";
import type { SaleTraceService } from "../commerce/saleTrace";

export interface ControlPlaneDeps {
  /** Gancho que la API rellena al montar las condiciones: la conclusión prueba → pago, usada por las tareas (no depende del worker de Stripe). */
  trialConclusion?: TrialConclusionHook;
  tokens: ServiceToken[];
  registry: TenantRegistryService;
  reader: TenantRegistryReader;
  /** `apply`/`remove`/`listModuleTenants`/`activeCounts` los da `EntitlementAdmin` (MySQL); sin ellos esas rutas responden 501. */
  entitlements: Pick<EntitlementAdmin, "listEntitlements" | "grant" | "setStatus" | "revoke"> &
    Partial<Pick<EntitlementAdmin, "apply" | "remove" | "listModuleTenants" | "activeCounts">>;
  quotas: Pick<QuotaAdmin, "listQuotas" | "set" | "remove">;
  provisioning?: ProvisioningService;
  billing?: SubscriptionService;
  billingStore?: BillingStore;
  usage?: UsageStore;
  /** Modelo de costes del Resource Manager (ERM_COST_MODEL); por defecto, la estimación. */
  costModel?: { model: CostModel; error: string | null };
  /** Tarifas editables desde Admin (registro 0014); sin ella, solo las del entorno o la estimación. */
  costModelStore?: CostModelStore;
  /** Meses de costes compartidos cargados y validados (registro 0019); sin él, las rutas de carga responden 501. */
  sharedCostStore?: SharedCostStore;
  /** Sonda de agregados de la base de cada empresa (tamaño y usuarios); por defecto, con su DSN del registro. */
  tenantDbProbe?: TenantDbProbe;
  /** Cuotas por defecto de plataforma (ERM_DEFAULT_QUOTAS); por defecto, las del ERM. */
  quotaDefaults?: DefaultQuota[];
  /** Destino CNAME de la plataforma para verificar dominios propios. */
  platformTarget: string;
  verifyDomain?: typeof verifyDomainOwnership;
  /** Alta de dominios propios en el proveedor (Railway con CP_RAILWAY_DOMAIN_TOKEN; si no, manual). */
  domainProvider?: DomainProvider;
  /** Registrador de dominios (cuenta reseller central). Sin credenciales: sin búsqueda ni saldo. Solo consultas. */
  registrar?: DinahostingClient | null;
  /** Compra de dominios (apagada si no se indica). */
  domainPurchase?: DomainPurchaseConfig;
  /** Centro de dominios del CRM (CRM 0057). `alerts`: avisos a Administración encendidos. */
  domainCenter?: { state: CenterStateStore; provider: ProviderReader | null; alerts: boolean };
  /** Correo profesional y traslados (CRM 0056); cada uno apagado por defecto. */
  domainServices?: DomainServicesConfig;
  /** Construye el DNS gestionado con las zonas de cada empresa; sin él, los registros se ponen a mano. */
  managedDnsFor?: (ownedZones: (tenantId: string) => Promise<string[]>) => ManagedDns;
  /** Autoservicio de dominios propios (por defecto, con el proveedor, el DNS y la comprobación HTTPS reales). */
  customDomains?: CustomDomainService;
  /** Cada cuánto se comprueban solos los dominios propios en curso y activos (ms; sin valor, no se programan). */
  domainChecksEveryMs?: number;
  /** Límite de peticiones por minuto y token (por defecto 120). */
  perMinute?: number;
  /** Tope de peticiones por minuto y IP para todo el plano de control (por defecto 600). */
  perIpMinute?: number;
  /** Acceso delegado de soporte (requiere SUPPORT_JWT_SECRET). */
  support?: Pick<SupportAdmin, "create" | "revoke"> & Partial<Pick<SupportAdmin, "listActive" | "listAllActive" | "getGrant" | "record" | "sessionEnded" | "sessionEntered">>;
  /** Inventario de copias de seguridad (registro, migración 0010). Sin él no hay rutas `/backups`. */
  backups?: {
    inventory: Pick<BackupInventory, "list" | "latestAttempts" | "lastSuccess">;
    maxAgeMs?: number;
    /** Estado del destino secundario (registro 0011); sin él, la respuesta no cambia. */
    copies?: Pick<BackupCopyLedger, "lastSuccess" | "latestAttempts">;
    secondaryMaxAgeMs?: number;
  };
  /** Incidencias operativas y evaluación de alertas. */
  ops?: { incidents: IncidentService; runAlerts?: () => Promise<AlertRunResult | null>; alertStatus?: () => AlertSchedulerStatus };
  /** Vigilancia de conexiones de MySQL (dbMonitor.ts): datos técnicos de la plataforma, solo superadmin. */
  dbMonitors?: ReadonlyArray<Pick<DbMonitor, "snapshot">>;
  /** Comprobación de la BD del registro para `/readyz` (sin ella, `/readyz` solo indica que el proceso vive). */
  health?: { registryPing: () => Promise<void>; timeoutMs?: number };
  /** Tickets de soporte de clientes. */
  tickets?: TicketService;
  /** Respuestas guardadas del equipo (sin él, el CRM no las ofrece). */
  supportReplies?: CannedReplyStore | null;
  /** Adjuntos de tickets (requiere la migración 0024; sin él no se ofrecen). */
  supportAttachments?: AttachmentService | null;
  /** Estado del análisis antivirus (cola, ClamAV, firmas, métricas) para el panel del equipo. */
  supportScanStatus?: (() => Promise<unknown>) | null;
  /** Personas y equipos a los que se puede asignar un ticket (sin él, el responsable sigue siendo texto libre). */
  supportDirectory?: SupportDirectory | null;
  /** Control por empresa de los adjuntos (denegación por defecto). Sin él, el servidor de producción no monta adjuntos. */
  supportAttachmentAccess?: AttachmentAccess | null;
  /** Control del análisis antivirus (activación por superadmin). Independiente de que los adjuntos estén montados. */
  supportAttachmentAntivirus?: AttachmentAntivirus | null;
  /** SSO corporativo (OIDC → sesión corta). */
  sso?: SsoService;
  /** Dominio base de los subdominios de plataforma (onboarding desde el CRM). */
  platformDomain?: string;
  /** CRM comercial (leads, oportunidades, contratos…). */
  crm?: { service: CrmService; store: CrmStore };
  /** Orígenes del navegador autorizados (CORS). Vacío = ninguno. Nunca comodín. */
  allowedOrigins?: string[];
  supportSecret?: string;
  /** Secreto del acceso corporativo (empleados → empresa interna); por defecto el de soporte. */
  corporateSecret?: string;
  /** Permisos granulares y presupuestos de Mi Big Elephant (registro 0021). Sin ellos rige el criterio anterior por permisos globales. */
  internalCapabilities?: import("../internalTenants/capabilities").CapabilityStore;
  internalBudgets?: import("../internalTenants/budgets").BudgetStore;
  /** Preferencias de aviso en el servidor y alertas de consumo de Mi Big Elephant (registro 0021). */
  internalAlerts?: CorporateServices["alerts"];
  /** Solo desarrollo local: origen del panel de una empresa (por defecto `https://<dominio>`). */
  corporateOrigin?: (domain: string) => string;
  /** Índice global de cuentas de cobro por empresa (registro 0018). Sin él, la ruta de reserva responde 501. */
  paymentAccounts?: AccountIndexWriter;
  /** Índice global de cuentas de telefonía (registro 0022): una cuenta de Zadarma pertenece a una sola empresa. */
  providerAccounts?: ProviderAccountIndex;
  /** Registro central de solicitudes de Elephant Connect (registro 0026). Sin él, ni la API de operador ni el canal firmado se montan. */
  connectRequests?: { store: ConnectRequestStore; env?: NodeJS.ProcessEnv };
  /** Administración central de la telefonía (registro 0022). Sin él, `/telephony/…` no se monta. */
  telephony?: { store: TelephonyStore; probe?: TelephonyTenantProbe; env?: NodeJS.ProcessEnv; /** Llavero del registro: habilita la configuración privada del programa de socios y la entrega del enlace. */ ring?: () => Keyring };
  /** Accesos de las empresas (Clientes SaaS → Accesos): el Core ejecuta cada acción en el contexto de la empresa. */
  tenantAccess?: { client: CoreAccessClient };
  /** Lectura de las integraciones de una empresa (solo proveedor, campo, fecha y autor); por defecto, con su DSN. */
  integrationRows?: (tenantId: string) => Promise<IntegrationRow[] | null>;
  /** Migraciones de empresa disponibles en esta versión del código (por defecto, db/migrations de la imagen). */
  schemaMigrations?: () => string[];
  /** Operadores humanos con usuario y contraseña (sesión por cookie HttpOnly + CSRF). */
  operators?: OperatorAuthService;
  /** Atributo Secure de la cookie de sesión: `auto` (HTTPS) por defecto. */
  cookieSecure?: "auto" | boolean;
  /** Proxies de confianza delante del servicio (`trust proxy` de Express): IP real y HTTPS. */
  trustProxy?: number | string;
  /**
   * API pública de captación de la web comercial (/cp/v1/public/*). Requiere `crm`. Sin esta
   * configuración no se monta: ninguna ruta pública existe por defecto.
   */
  publicIntake?: Omit<PublicIntakeConfig, "service" | "origins"> & { origins: string[] };
  /**
   * Web comercial: catálogo y contenidos administrados desde el CRM (BD del CRM, migración 0004).
   * La lectura pública (/cp/v1/public/site) además requiere `publicIntake` (orígenes y secreto).
   */
  web?: { store: WebStore; onPublish?: (version: string) => void; /** Imágenes y medición del marketplace (migración 0042). */ media?: MediaStore; events?: PanelEventStore };
  /**
   * Suscripciones v1 en MODO SOMBRA (BD del CRM, migración 0006). Requiere `crm` y `web` (precios
   * aprobados del catálogo). Nunca cobra, emite facturas fiscales ni toca licencias.
   */
  subscriptions?: { store: SubscriptionStore; now?: () => number; /** Condiciones comerciales personalizadas (CRM 0048). Sin almacén no hay rutas. */ terms?: TermsStore; /** Cobro en Stripe de condiciones personalizadas: apagado salvo interruptor, pasarela validada y enlace con Stripe. */ termsBilling?: { enabled: boolean; gateway?: NegotiatedBillingGateway | null; link?: (subscriptionId: number) => Promise<BillingLink | null>; /** Registro de lo que un operador puso a cobrar (CRM 0049): con él y Stripe montado se usa la pasarela real. */ store?: TermsBillingStore; /** Id del Product genérico de las partidas a medida, si no es el de por defecto. */ customProductId?: string }; /** Aplicación automática de licencias de los acuerdos (encendida salvo que se apague). */ termsLicences?: { auto: boolean } };
  /**
   * Aceptación de condiciones personalizadas: enlaces recuperables (cifrados con el llavero del registro) e historial de
   * envíos (CRM 0051), y logotipo del PDF del contrato aceptado. Sin enlaces, el enlace se entrega una sola vez.
   */
  termsAcceptance?: { links?: { store: AcceptanceLinkStore; keyring: Keyring } | null; logo?: () => Promise<Uint8Array | null> };
  /** Licencias por capacidad (registro, migración 0008). Sin ellas no se aplican licencias desde suscripciones. */
  capabilities?: CapabilityStore;
  /** Concesión temporal de capacidades (pruebas): entorno y reloj inyectables; por defecto RAILWAY_ENVIRONMENT_NAME y Date.now. */
  temporaryCapabilities?: { environment?: () => string | null | undefined; now?: () => number };
  /** Límites contratados y uso declarado por cada empresa (registro 0013). */
  limits?: TenantLimitStore;
  /** Concesiones sin cargo (registro 0020). Sin ellas no existen las rutas `/courtesy`. */
  courtesy?: CourtesyStore;
  /** Concesiones de fuentes de datos de Studio (registro 0025). Sin ellas no existen las rutas `/data-sources`. */
  dataSources?: DataGrantStore;
  /** Fuentes AUTORIZADAS para conceder (lista permitida). Por defecto la de `descriptors.ts`, hoy vacía: cerrado por defecto. Solo las pruebas la sustituyen. */
  dataSourceDescriptors?: readonly SourceDescriptor[];
  /** Empresas corporativas internas (registro 0021). Sin él no existen las rutas de empresas internas y nada se excluye. */
  internalTenants?: InternalTenantStore;
  /** Excepciones comerciales de cuota con caducidad (registro 0016). Sin ellas, las rutas de excepciones responden 501. */
  quotaExceptions?: QuotaExceptionStore;
  /**
   * Prueba gratuita de Essential (CRM 0007). Las rutas públicas solo existen con `publicEnabled`
   * (por defecto NO); `notify` es el único canal de comunicaciones (por defecto, solo un registro
   * sin datos personales ni tokens: no se envía nada). `activation`: aquí se publica la activación de la prueba
   * (la misma instancia que usan las rutas) para que la tarea programada reintente las altas incompletas.
   */
  trials?: { store: TrialStore; funnel?: TrialFunnelCounter | null; remindersOptOut?: TrialRemindersOptOut | null; marketingConsent?: (contactId: number, evidence: string) => Promise<void>; publicEnabled?: boolean; autoProvision?: boolean; verifyWaitMs?: number; lifeTrials?: boolean; notify?: TrialNotifier; limits?: Partial<TrialLimits>; blockedDomains?: string[]; activation?: { activate?: (trialId: number, actor: string) => Promise<unknown>; syncLicences?: (trialId: number, actor: string) => Promise<TrialLicenceSync> } };
  /** Sedes y entidades fiscales (registro 0009), con los límites del plan contratado. */
  organization?: OrganizationStore;
  /** Registro de eventos comerciales (CRM 0015), solo lectura. */
  commercialEvents?: CommercialEventReader & Partial<CommercialEventSink>;
  /**
   * Orquestador comercial (CRM 0010). Requiere suscripciones, CRM, web y licencias por capacidad. Los
   * pagos simulados son SOLO de prueba (`payments`; con Stripe en live no se admiten y la aplicación no se
   * crea); sin ellos, los pedidos se confirman por aprobación administrativa o por el pago en Stripe.
   */
  /** `mode`: modo de cobro del entorno (el de CP_STRIPE_MODE), también cuando Stripe no llega a montarse. */
  orders?: { store: OrderStore; payments?: TestPaymentPort | null; graceDays?: number; mode?: StripeConfig["mode"] };
  /** Desistimiento de consumidores (CRM 0022). Sin él, la función de desistimiento no se monta. */
  withdrawals?: { store: WithdrawalStore };
  /**
   * Servicios recurrentes de clientes externos (server/external, CRM 0026): contrato, aceptación digital, autorización
   * del método de pago y cobro con Stripe Billing, sin aprovisionar nada en Elephant Core. Requiere `stripe`.
   */
  external?: { store: ExternalStore; urls: ExternalUrls; ipSalt?: string; liveEnabled?: boolean };
  /**
   * Facturación propia (server/invoicing, CRM 0027): facturas por devengo de los servicios externos con el estado de
   * cobro leído de su historial. Sin `issueEnabled` solo prepara borradores (nunca expide).
   */
  invoicing?: { store: InvoicingStore; issueEnabled: boolean; seriesCode: string; charges?: ChargeStore; chargePayments?: ChargePaymentStore; operations?: OperationStore; receipts?: ReceiptStore; chargeLock?: KeyedLock; bankReconciled?: (invoiceId: number) => Promise<boolean>; automation?: { sendIssued(inv: Invoice): Promise<string> }; stripeSales?: StripeSalesPort };
  /**
   * Motor de transiciones temporales (server/lifecycle). Requiere `orders`. El plan (solo lectura) siempre
   * se puede consultar; la tarea periódica solo con `policy.enabled` y aplica solo en modo «apply».
   */
  lifecycle?: { policy: LifecyclePolicy; lock?: SchedulerLock };
  /**
   * Recuperación de las activaciones tras el cobro y conciliación diaria (server/orchestrator/recovery.ts). Requiere
   * `orders`. Sin ella, todo sigue como antes (solo `review` reanuda).
   */
  ordersRecovery?: { policy: OrderRecoveryPolicy; lock?: SchedulerLock };
  /**
   * Stripe Billing en modo pruebas o live (`config.mode`; server/stripe, CRM 0012 y 0013). Rutas de operador
   * en /stripe; Checkout solo con `checkoutEnabled`, URL de vuelta y, en live, una política fiscal decidida.
   * El almacén debe ser del mismo modo que la configuración. Requiere `orders`.
   */
  stripe?: {
    /** VIES (cliente y días de validez de una comprobación). Sin él, la inversión del sujeto pasivo no se cobra en live. */
    vies?: { client: ViesPort; maxAgeDays: number };
    config: StripeConfig;
    store: StripeStore;
    gateway: StripeGateway;
    urls: CheckoutUrls | null;
    checkoutEnabled: boolean;
    /** Verificación oficial de la firma del webhook (cuerpo original). */
    verifyWebhook: (rawBody: Buffer, signature: string) => GwEvent;
    /** Tarea periódica (eventos pendientes y conciliación). Apagada salvo CP_STRIPE_WORKER_ENABLED=1. */
    workerEnabled: boolean;
    /** Estado público del alta tras Checkout (`/public/checkout/status`). Apagado salvo CP_PUBLIC_CHECKOUT_ENABLED=1. */
    publicStatus: boolean;
    /** Contratación por autoservicio (`/public/checkout/start`). Apagada salvo CP_PUBLIC_SELF_SERVICE_ENABLED=1. */
    selfService: boolean;
    /**
     * Productos (además del plan) que se pueden comprar en la web con el autoservicio (CP_PUBLIC_CHECKOUT_PRODUCTS).
     * Vacío o ausente: ninguno, solo el plan.
     */
    publicProducts?: ReadonlySet<string>;
    /** Contratación desde el panel de una empresa en prueba (`/commerce/.../conversion`). Apagada salvo CP_PANEL_CONVERSION_ENABLED=1. */
    panelConversion?: boolean;
    /** Versión publicada de las condiciones de contratación (CP_TERMS_VERSION); sin ella el autoservicio no funciona. */
    termsVersion: string | null;
    /**
     * Perfil fiscal del comprador (B2B/B2C): escenarios aprobados (CP_STRIPE_FISCAL_SCENARIOS) y versiones de
     * consentimiento vigentes. Sin ello, ningún escenario está aprobado (en live no se abre Checkout).
     */
    fiscal?: {
      scenarios: Set<FiscalScenario>;
      consent: ConsentVersions;
      taxExpectations?: Map<FiscalScenario, TaxTreatment>;
      legalUrls?: { terms: string | null; privacy: string | null };
      /** Países por escenario (CP_STRIPE_SCENARIO_COUNTRIES) y tipos para particulares (CP_STRIPE_CONSUMER_RATES). */
      countries?: Map<FiscalScenario, Set<string> | "*">;
      consumerRates?: Map<string, number>;
    };
    /**
     * Compra de módulos y ampliaciones desde la plataforma (CRM 0018). `enabled` (CP_COMMERCE_PURCHASES_ENABLED)
     * apagado por defecto; sin `changes`, ni se monta ni se reconocen suscripciones multipartida.
     */
    purchases?: { enabled: boolean; changes: SubscriptionChangeStore; internalTenants?: ReadonlySet<string>; /** Solo pruebas (ver PurchaseDeps). */ legacyNetSales?: boolean; /** Compra de módulos con plan concedido por cortesía (CRM 0060). Sin él, esas empresas no compran. */ courtesyModules?: { store: CourtesyModuleStore; liveEnabled: boolean; /** CRM 0061: autorizaciones expresas y facturación de estas altas. */ authorizations?: ModuleAuthorizationStore } };
    /** Portal de facturación (CP_BILLING_PORTAL_ENABLED y CP_BILLING_PORTAL_CONFIGURATION): apagado por defecto. */
    billingPortal?: { enabled: boolean; configurationId: string | null };
    /**
     * Autoservicio de la suscripción cobrada en Stripe desde el panel: baja y reactivación
     * (CP_SELF_SERVICE_CANCEL_ENABLED) y cambio de plan (CP_SELF_SERVICE_PLAN_CHANGE_ENABLED). Apagados por defecto.
     */
    selfServiceSubscription?: SelfServiceSubscriptionFlags;
    /** Solicitudes asistidas (CP_SELF_SERVICE_ASSISTED_REQUESTS_ENABLED) y piloto por empresa (CP_SELF_SERVICE_PILOT_COMPANIES), aplicados a los tres controles. */
    selfServiceControls?: { assistedRequests: boolean; pilotCompanies: ReadonlySet<number> | null };
    /** Detalle por línea de las facturas cobradas y reparto de reembolsos (CRM 0019). Sin él, como hasta ahora. */
    invoiceLines?: InvoiceLineStore;
  };
  /**
   * Correo transaccional centralizado (server/mail, CRM 0011). `platform`: avisos de Elephant Source
   * (pedidos, alta asistida); webhook de Brevo autenticado por cabecera propia (`webhookToken`);
   * `tenantLane`: bandejas de las empresas para aplicar sus eventos; `diagnostics`: consulta de la cuenta.
   */
  mail?: {
    platform: PlatformMailer | null;
    webhookToken?: string | null;
    /** Token de la cabecera propia del webhook de Postmark (≥ 32 caracteres); sin él, 503. */
    postmarkWebhookToken?: string | null;
    tenantLane?: (tenantId: string) => Promise<MailService | null>;
    diagnostics?: () => Promise<unknown>;
    /** Trazabilidad de la bandeja de PLATAFORMA (solo lectura; sin direcciones completas ni cuerpos). */
    ledger?: MailLedgerReader | null;
    /** Buzones y tipos internos del correo de pruebas autorizados desde el CRM, con la política del entorno (el techo). */
    sandbox?: SandboxAccess | null;
    policy?: MailPolicy;
  };
  /**
   * Comunicaciones transaccionales (server/notifications): despachador de eventos comerciales. `since` es el
   * corte (ms): nada anterior se notifica. Sin él, solo se publica el catálogo (no se despacha nada).
   */
  notifications?: { since: number };
  /** Avisos internos de las solicitudes web al equipo (server/crm/leadNotices.ts; CRM 0025). */
  leadNotices?: LeadNoticeService | null;
  /** Alertas administrativas (familia D; server/adminAlerts, CRM 0030). */
  adminAlerts?: AdminAlertService | null;
  /** Traza de las altas de pago (server/commerce/saleTrace.ts), solo lectura: /orders/:id/trace y /orders/sales/recent. */
  saleTrace?: SaleTraceService | null;
  /** Estado real de los circuitos comerciales (Stripe externos/SaaS, pruebas, aprovisionamiento); solo lectura. */
  commerceCircuits?: () => CommerceCircuits;
  /** Solicitudes de derechos de protección de datos (RGPD; server/dataRequests, CRM 0032). */
  dataRequests?: DataRequestService | null;
  /** Finanzas corporativas de Big Elephant: libro contable (server/finance, CRM 0033). */
  finance?: FinanceService | null;
  /**
   * Implantación asistida (server/implementation, CRM 0034): expediente, orden de implantación con hitos, habilitación,
   * comunicación e inicio de la prueba o la suscripción. Solo con CP_ASSISTED_IMPLEMENTATION_ENABLED=1 y la migración.
   */
  implementation?: { store: ImplementationStore; assignees?: (() => Promise<ImplementationAssignee[]>) | null } | null;
  /** Operaciones de las finanzas (gastos, proveedores, bancos y caja; server/finance, CRM 0035). Requiere `finance`. */
  financeOps?: FinanceOpsService | null;
  /** Stripe y conciliación de las finanzas (server/finance, CRM 0035). Requiere `financeOps`. */
  financeStripe?: FinanceStripeService | null;
  /** Gestoría e impuestos de las finanzas (server/finance/tax*, CRM 0037). Requiere `financeOps`. */
  financeTax?: FinanceTaxService | null;
  /** Control diario, informes y análisis de las finanzas (server/finance/analysis*, CRM 0038). Requiere `financeOps`. */
  financeAnalysis?: FinanceAnalysisService | null;
  /** Parametrización fiscal de las finanzas (CRM 0039): sin la migración, sus rutas no se montan (404). */
  financeFiscal?: boolean;
  /** Conciliación bancaria automática por reglas (server/finance/bankAutoReconcile.ts). */
  financeBankRules?: BankAutoReconciler | null;
  /** Centro de envíos del CRM y consentimiento comercial por contacto (server/communications, CRM 0031). */
  communications?: CommunicationsService | null;
}

const idSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const periodSchema = z.enum(["minute", "hour", "day", "month"]);

function httpStatus(e: unknown): { status: number; code: string } {
  if (e instanceof RegistryError) {
    const m: Record<string, number> = {
      not_found: 404,
      forbidden: 403,
      conflict: 409,
      stale_version: 409,
      invalid_transition: 409,
      invalid_domain: 400,
    };
    return { status: m[e.code] ?? 400, code: e.code };
  }
  if (e instanceof ProvisioningError) {
    return { status: e.code === "not_found" ? 404 : e.code === "invalid_request" ? 400 : 409, code: e.code };
  }
  if (e instanceof BillingError) {
    return { status: e.code === "not_found" ? 404 : e.code === "invalid_signature" ? 400 : 409, code: e.code };
  }
  if (e instanceof ModuleError) {
    const conflict = e.code === "missing_dependency" || e.code === "dependency_active" || e.code === "dependency_inactive";
    return { status: e.code === "not_found" ? 404 : conflict ? 409 : 400, code: e.code };
  }
  if (e instanceof z.ZodError) return { status: 400, code: "invalid_request" };
  return { status: 500, code: "internal_error" };
}

const wrap =
  (fn: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch((e) => {
      const { status, code } = httpStatus(e);
      if (status === 500) opsLog("error", "ControlPlane", "internal_error", { method: req.method, error: e instanceof Error ? e.name : "error" });
      // Mensaje genérico en errores internos; los de dominio son seguros y útiles
      const message = status === 500 ? "Error interno" : e instanceof z.ZodError ? e.issues.map((i) => i.path.join(".")).join(", ") : (e as Error).message;
      res.status(status).json({ error: code, message });
      void next;
    });
  };

/** Tope de dominios propios por empresa cuando no hay límite de plan en el motor de suscripciones. */
export const DEFAULT_MAX_CUSTOM_DOMAINS = 3;

export function createControlPlaneApp(d: ControlPlaneDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  if (d.trustProxy !== undefined) app.set("trust proxy", d.trustProxy);
  // Identificador de correlación: aceptado solo si es seguro (si no, se genera) y devuelto siempre
  app.use(requestIdMiddleware);
  // CORS: solo orígenes explícitos, nunca comodín. Con operadores, credenciales (cookie de sesión)
  // únicamente para esos orígenes; los tokens de servicio siguen en la cabecera Authorization.
  const origins = new Set((d.allowedOrigins ?? []).filter((o) => /^https?:\/\/[^*]+$/.test(o)));
  // La API pública tiene su propia lista de orígenes (la web), sin credenciales ni cabeceras de sesión
  const publicOrigins = new Set((d.publicIntake?.origins ?? []).filter((o) => /^https?:\/\/[^*]+$/.test(o)));
  app.use((req, res, next) => {
    const o = req.headers.origin;
    if (req.path.startsWith("/cp/v1/public/")) {
      if (typeof o === "string" && publicOrigins.has(o)) {
        res.setHeader("Access-Control-Allow-Origin", o);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "content-type, idempotency-key, x-request-id");
        res.setHeader("Access-Control-Expose-Headers", "X-Request-Id");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.setHeader("Access-Control-Max-Age", "600");
      }
      if (req.method === "OPTIONS") return void res.status(204).end();
      return next();
    }
    if (typeof o === "string" && origins.has(o)) {
      res.setHeader("Access-Control-Allow-Origin", o);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", d.operators ? "authorization, content-type, x-csrf-token, x-request-id" : "authorization, content-type, x-request-id");
      res.setHeader("Access-Control-Expose-Headers", "X-Request-Id");
      if (d.operators) res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Max-Age", "600");
    }
    if (req.method === "OPTIONS") return void res.status(204).end();
    next();
  });
  // Webhook de Stripe (modo de la configuración): cuerpo ORIGINAL para la firma, por eso va ANTES de
  // express.json. El procesador se conecta más abajo, junto al orquestador; hasta entonces los eventos solo
  // se guardan.
  let stripeKick: ((eventId: string) => void) | undefined;
  if (d.stripe) {
    const st = d.stripe;
    // Un almacén de otro modo leería o escribiría filas del otro entorno: no se crea la aplicación
    if (st.store.mode !== st.config.mode) throw new Error(`El almacén de Stripe es de modo ${st.store.mode} y la configuración de modo ${st.config.mode}`);
    if (st.config.mode === "live" && d.orders?.payments) throw new Error("El proveedor de pagos simulados no puede montarse con Stripe en modo live");
    app.post(
      "/cp/v1/stripe/webhook",
      rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      express.raw({ type: "application/json", limit: "1mb" }),
      wrap(stripeWebhookHandler({ verify: st.verifyWebhook, store: st.store, mode: st.config.mode, onRecorded: (id) => stripeKick?.(id) })),
    );
  }
  // Adjuntos y extractos de las finanzas (hasta 10 MB en base64): los lee su propia ruta, tras comprobar el permiso
  app.use(express.json({ limit: "256kb", type: (req) => !FINANCE_UPLOAD_PATHS.test(req.url ?? "") && !TICKET_UPLOAD_PATHS.test(req.url ?? "") && !EXTERNAL_UPLOAD_PATHS.test(req.url ?? "") && String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json"), verify: (req, _res, buf) => void ((req as any).rawBody = buf.toString("utf8")) }));
  app.use(rebindRequestContext);

  // Auditoría de las sesiones de soporte delegado: la envía el Core firmada con el secreto compartido (no es un token de
  // servicio). Se valida contra la concesión: solo eventos de una concesión real de ESE tenant. Ver _core/support/audit.ts
  if (d.support?.getGrant && d.support.record && d.supportSecret) {
    const support = d.support as Required<NonNullable<ControlPlaneDeps["support"]>>;
    const secret = d.supportSecret;
    const seenAudit = new Map<string, number>();
    app.post(
      SUPPORT_AUDIT_PATH,
      rateLimit({ windowMs: 60_000, limit: 1200, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const c = await verifySupportAudit(String((req.body as { token?: unknown } | undefined)?.token ?? ""), secret);
        if (!c) return void res.status(401).json({ error: "unauthorized" });
        const nowS = Math.floor(Date.now() / 1000);
        seenAudit.forEach((exp, k) => exp < nowS && seenAudit.delete(k));
        if (seenAudit.has(c.jti)) return void res.status(409).json({ error: "replay" });
        seenAudit.set(c.jti, c.exp);
        const g = await support.getGrant(c.gid);
        if (!g || g.tenantId !== c.tid) return void res.status(404).json({ error: "grant_not_found" });
        // Entrada, modificaciones y exportaciones solo con la concesión vigente; salida y bloqueos se anotan siempre
        const live = grantActive(g);
        if (!live && (c.ev === "entered" || c.ev === "write" || c.ev === "export")) return void res.status(409).json({ error: "grant_inactive" });
        // La actividad de una autorización revocada o de una sesión ya cerrada no se anota (el Core no renueva la sesión)
        if (c.ev === "activity" && !live) return void res.status(409).json({ error: "grant_inactive" });
        if (c.ev === "activity" && c.d.session && support.sessionEnded && (await support.sessionEnded(g.tenantId, g.id, c.d.session, Math.max(g.createdAt, Date.now() - 13 * 3600_000)))) {
          return void res.status(409).json({ error: "session_ended" });
        }
        // Un enlace de entrada abre UNA sesión, también con varias réplicas o tras un reinicio del Core
        if (c.ev === "entered" && c.d.session && support.sessionEntered && (await support.sessionEntered(g.tenantId, g.id, c.d.session))) {
          return void res.status(409).json({ error: "entry_used" });
        }
        await support.record(g.tenantId, g.operator, `support.${c.ev}`, {
          grantId: g.id,
          readOnly: g.readOnly,
          ...(g.untilRevoked ? { untilRevoked: true } : {}),
          ...(c.ev === "entered" ? { reason: g.reason, expiresAt: g.untilRevoked ? null : new Date(g.expiresAt).toISOString() } : {}),
          ...c.d,
        });
        // Duración limitada: salir termina la concesión. «Hasta revocación»: salir cierra solo esa sesión (queda el
        // evento con su identificador, que el Core consulta); la autorización sigue hasta que alguien la revoque.
        if (c.ev === "exited" && live && !g.untilRevoked) await support.revoke(g.id, g.operator);
        res.status(201).json({ ok: true });
      }),
    );
  }

  // Reserva de la cuenta de cobro (Stripe Connect) de una empresa: la pide el Core, firmada con el secreto compartido. La
  // cuenta pertenece a UNA sola empresa (clave primaria del índice); ver paymentsConnect/accountIndex.ts
  if (d.supportSecret) {
    const secret = d.supportSecret;
    const seenClaims = new Map<string, number>();
    app.post(
      PAYMENT_CLAIM_PATH,
      rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        if (!d.paymentAccounts) return void res.status(501).json({ error: "not_implemented" });
        const c = await verifyPaymentClaim(String((req.body as { token?: unknown } | undefined)?.token ?? ""), secret);
        if (!c) return void res.status(401).json({ error: "unauthorized" });
        const nowS = Math.floor(Date.now() / 1000);
        seenClaims.forEach((exp, k) => exp < nowS && seenClaims.delete(k));
        if (seenClaims.has(c.jti)) return void res.status(409).json({ error: "replay" });
        seenClaims.set(c.jti, c.exp);
        const t = await d.reader.getTenant(c.tid);
        if (!t || t.status === "deleted" || t.status === "deleting") return void res.status(404).json({ error: "tenant_not_found" });
        const r = await d.paymentAccounts.claim(c.tid, c.mode, c.acct);
        if (!r.ok) return void res.status(409).json({ error: "conflict", reason: r.reason });
        res.status(r.alreadyOwned ? 200 : 201).json({ ok: true });
      }),
    );
  }

  // Reserva de la cuenta de telefonía (Zadarma) de una empresa: la pide el Core, firmada con el secreto compartido. Cada usuario
  // del proveedor y cada correo de titular pertenecen a UNA sola empresa; ver zadarma/accountIndex.ts
  if (d.supportSecret) {
    const secret = d.supportSecret;
    const seenProviderClaims = new Map<string, number>();
    app.post(
      PROVIDER_CLAIM_PATH,
      rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        if (!d.providerAccounts) return void res.status(501).json({ error: "not_implemented" });
        const c = await verifyProviderClaim(String((req.body as { token?: unknown } | undefined)?.token ?? ""), secret);
        if (!c) return void res.status(401).json({ error: "unauthorized" });
        const nowS = Math.floor(Date.now() / 1000);
        seenProviderClaims.forEach((exp, k) => exp < nowS && seenProviderClaims.delete(k));
        if (seenProviderClaims.has(c.jti)) return void res.status(409).json({ error: "replay" });
        seenProviderClaims.set(c.jti, c.exp);
        const t = await d.reader.getTenant(c.tid);
        if (!t || t.status === "deleted" || t.status === "deleting") return void res.status(404).json({ error: "tenant_not_found" });
        const r = await d.providerAccounts.claim(c.tid, c.provider, c.kind, c.ref);
        if (!r.ok) return void res.status(409).json({ error: "conflict", reason: r.reason });
        res.status(r.alreadyOwned ? 200 : 201).json({ ok: true });
      }),
    );
  }

  // Registro central de solicitudes de Elephant Connect: lo pide el Core, firmado (tipo de token propio, un solo uso). Ver zadarma/connectChannel.ts
  const connectEnv = () => d.connectRequests?.env ?? process.env;
  const connectService = d.connectRequests
    ? new ConnectRequestService({
        store: d.connectRequests.store,
        operatorTenant: () => (connectEnv().ZADARMA_PARTNER_TENANT ?? "big-elephant").trim().toLowerCase(),
        notices: d.mail?.platform ? { send: (t, k, c, to, content) => d.mail!.platform!.send(t, k, c, to, content), enabled: () => connectNoticesEnabled(connectEnv()) } : undefined,
        panelUrl: async (tenantId) => {
          const host = (await d.reader.listDomains(tenantId).catch(() => [])).find((x) => x.status === "active")?.domain;
          return host ? `https://${host}/admin/atencion-comercial/telefonia` : null;
        },
      })
    : null;
  if (d.supportSecret && connectService) {
    const secret = d.supportSecret;
    const seenConnectOps = new Map<string, number>();
    app.post(
      CONNECT_REQUEST_PATH,
      rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const c = await verifyConnectOp(String((req.body as { token?: unknown } | undefined)?.token ?? ""), secret);
        if (!c) return void res.status(401).json({ error: "unauthorized" });
        const nowS = Math.floor(Date.now() / 1000);
        seenConnectOps.forEach((exp, k) => exp < nowS && seenConnectOps.delete(k));
        if (seenConnectOps.has(c.jti)) return void res.status(409).json({ error: "replay" });
        seenConnectOps.set(c.jti, c.exp);
        const t = await d.reader.getTenant(c.tid);
        if (!t || t.status === "deleted" || t.status === "deleting") return void res.status(404).json({ error: "tenant_not_found" });
        try {
          if (c.op === "submit") {
            const r = await connectService.submit({ tenantId: c.tid, service: c.service, locale: c.locale, name: c.name, email: c.email });
            return void res.status(r.created ? 201 : 200).json(r);
          }
          const found = await connectService.syncApi({ tenantId: c.tid, service: c.service, by: c.by, facts: c.facts });
          return void res.status(found ? 200 : 404).json({ ok: found });
        } catch (e) {
          if (e instanceof ConnectRequestError) return void res.status(e.code === "forbidden" ? 403 : 409).json({ error: e.code });
          throw e;
        }
      }),
    );
  }

  // Entrega del enlace de socio a una empresa (telefonía): lo pide el Core, firmado con el secreto compartido y con tipo de token
  // propio. Solo si el programa está abierto; deja constancia en la traza. Ver zadarma/partnerLink.ts
  if (d.supportSecret && d.telephony?.ring) {
    const secret = d.supportSecret;
    const tel = d.telephony;
    const seenLinkRequests = new Map<string, number>();
    app.post(
      PARTNER_LINK_PATH,
      rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const c = await verifyPartnerLinkRequest(String((req.body as { token?: unknown } | undefined)?.token ?? ""), secret);
        if (!c) return void res.status(401).json({ error: "unauthorized" });
        const nowS = Math.floor(Date.now() / 1000);
        seenLinkRequests.forEach((exp, k) => exp < nowS && seenLinkRequests.delete(k));
        if (seenLinkRequests.has(c.jti)) return void res.status(409).json({ error: "replay" });
        seenLinkRequests.set(c.jti, c.exp);
        const t = await d.reader.getTenant(c.tid);
        if (!t || t.status === "deleted" || t.status === "deleting") return void res.status(404).json({ error: "tenant_not_found" });
        try {
          res.json(await issuePartnerLink(tel.store, tel.ring!(), c.tid));
        } catch (e) {
          if (e instanceof TelephonyError) return void res.status(409).json({ error: "not_available" });
          throw e;
        }
      }),
    );
  }

  // Webhook del proveedor de pagos: autenticado por firma, no por token
  if (d.billing) {
    app.post(
      "/cp/v1/billing/webhook",
      wrap(async (req, res) => {
        const sig = String(req.headers["stripe-signature"] ?? req.headers["x-signature"] ?? "");
        const out = await d.billing!.handleWebhook((req as any).rawBody ?? "", sig);
        res.json(out);
      }),
    );
  }

  // Webhook de eventos de Brevo: autenticado por la cabecera propia configurada al crearlo (no por token
  // de servicio). Sin token configurado responde 503 y no cambia nada. Ver server/mail/webhook.ts.
  if (d.mail) {
    const mail = d.mail;
    app.post(
      "/cp/v1/mail/brevo/webhook",
      rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(
        brevoWebhookHandler({
          token: mail.webhookToken,
          resolve: async (lane, tenantId) => (lane === "platform" ? (mail.platform?.service ?? null) : mail.tenantLane ? mail.tenantLane(tenantId) : null),
        }),
      ),
    );
    // Webhook de Postmark (proveedor alternativo): mismo mecanismo con su propio token (POSTMARK_WEBHOOK_TOKEN)
    app.post(
      "/cp/v1/mail/postmark/webhook",
      rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(
        postmarkWebhookHandler({
          token: mail.postmarkWebhookToken,
          resolve: async (lane, tenantId) => (lane === "platform" ? (mail.platform?.service ?? null) : mail.tenantLane ? mail.tenantLane(tenantId) : null),
        }),
      ),
    );
  }

  const router = express.Router();
  // Tope por IP antes que nada: sin él, cada cabecera Authorization inventada estrenaría un cubo nuevo
  // (probar tokens o /auth/oidc sin límite).
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: d.perIpMinute ?? 600,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}`,
    }),
  );
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: d.perMinute ?? 120,
      standardHeaders: true,
      legacyHeaders: false,
      // Por token o por sesión de operador (no un cubo común); sin credenciales, por IP
      keyGenerator: (req) => {
        // Nunca el token en claro como clave del limitador
        if (req.headers.authorization) return `tok:${hashToken(req.headers.authorization).slice(0, 24)}`;
        const c = readSessionCookie(req);
        return c ? `session:${hashToken(c).slice(0, 24)}` : `ip:${ipKeyGenerator(req.ip ?? "")}`;
      },
    }),
  );
  // Intercambio de id_token OIDC por sesión (sin autenticación previa; con límite de tasa)
  if (d.sso) {
    router.post(
      "/auth/oidc",
      wrap(async (req, res) => {
        const b = z.object({ idToken: z.string().min(20).max(8192) }).parse(req.body);
        try {
          res.json(await d.sso!.exchange(b.idToken));
        } catch (e) {
          if (e instanceof SsoError) return void res.status(e.code === "not_authorized" ? 403 : 401).json({ error: e.code });
          throw e;
        }
      }),
    );
  }
  const operatorRoutes = d.operators ? { service: d.operators, allowedOrigins: origins, cookieSecure: d.cookieSecure } : null;
  // Login y restablecimiento de contraseña de operadores: sin sesión previa
  if (operatorRoutes) router.use(createPublicAuthRouter(operatorRoutes));
  // Solicitudes comerciales de la web: cuelgan de los leads del CRM
  const leadNotices = d.leadNotices ?? null;
  const adminAlerts = d.adminAlerts ?? null;
  const crmStoreForAlerts = d.crm?.store;
  // Alerta administrativa de la solicitud (sin repetirla a quien ya recibe el aviso comercial de ese tipo)
  const leadAlert = async (r: LeadRequest) => {
    if (!adminAlerts || !crmStoreForAlerts) return;
    const lead = (await crmStoreForAlerts.get("leads", r.leadId).catch(() => null)) as { companyName?: string | null } | null;
    await adminAlerts.raise("admin.lead_request", {
      key: `lead-request:${r.id}`,
      occurredAt: r.createdAt,
      company: lead?.companyName ?? null,
      summary: isCaptureOrigin(r.sourcePage) ? `${LEAD_REQUEST_LABEL[r.type]} captado por ${r.sourcePage}.` : `${LEAD_REQUEST_LABEL[r.type]} desde la web${r.sourcePage ? ` (${r.sourcePage.slice(0, 80)})` : ""}.`,
      status: { label: "Pendiente de atender", tone: "info" },
      reference: r.reference,
      link: `#/comercial/leads/${r.leadId}`,
      skipRecipients: leadNotices ? await leadNotices.noticeEmails(r.type).catch(() => []) : [],
    });
  };
  // Implantación asistida: la solicitud de una solución asistida abre su expediente (lo monta el bloque de suscripciones)
  const intakeImplementation: { run?: (r: LeadRequest) => Promise<unknown> } = {};
  // Producto Net de sector pagado → expediente de implantación (lo monta el bloque de implantación; sin él, nada)
  const paidNet: { run?: PaidNetOpener } = {};
  /** Concesiones sin cargo: el servicio se monta con las licencias; el alta de plataforma, con el CRM. */
  const courtesyRef: { service?: CourtesyService; onboarding?: CrmOnboarding } = {};
  const webRequests = d.crm
    ? new WebRequestService({
        store: d.crm.store,
        crm: d.crm.service,
        onCreated:
          leadNotices || adminAlerts || d.implementation
            ? async (r) => {
                if (leadNotices) await leadNotices.onCreated(r);
                await leadAlert(r).catch(() => undefined);
                if (intakeImplementation.run) await intakeImplementation.run(r).catch(() => undefined);
              }
            : undefined,
      })
    : undefined;
  // Oportunidades que capta la recepcionista de la empresa operadora: las envía su Core, firmadas (ver centralLeads/channel.ts)
  if (d.crm && d.supportSecret) {
    const secret = d.supportSecret;
    const captured = new CapturedRequestService({
      store: d.crm.store,
      crm: d.crm.service,
      onCreated: async (r) => {
        if (leadNotices) await leadNotices.onCreated(r);
        await leadAlert(r).catch(() => undefined);
      },
    });
    app.post(
      CENTRAL_LEADS_PATH,
      rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
      wrap(async (req, res) => {
        res.setHeader("Cache-Control", "no-store");
        const c = await verifyCapturedLead(String((req.body as { token?: unknown } | undefined)?.token ?? ""), secret);
        if (!c) return void res.status(401).json({ error: "unauthorized" });
        // Aislamiento: solo la empresa operadora alimenta el CRM central. Repetir el envío no crea nada (idempotente)
        if (c.tenantId !== centralLeadsTenant()) return void res.status(403).json({ error: "forbidden" });
        try {
          const r = await captured.receive(c);
          res.status(r.outcome === "created" ? 201 : 200).json({ reference: r.request.reference, leadId: r.request.leadId });
        } catch (e) {
          if (e instanceof CrmError && e.code === "invalid_input") return void res.status(422).json({ error: e.code });
          throw e;
        }
      }),
    );
  }
  // Catálogo y contenidos de la web comercial (las referencias técnicas se leen del Core, no se copian)
  const webAdmin = d.web
    ? new WebAdminService({
        store: d.web.store,
        onPublish: d.web.onPublish,
        refs: {
          moduleIds: BUILTIN_MODULES.map((m) => m.id),
          planIds: () => {
            const b = d.billing as unknown as { getCatalog?: () => { plans: Array<{ id: string }> } } | undefined;
            return typeof b?.getCatalog === "function" ? b.getCatalog().plans.map((p) => p.id) : null;
          },
        },
      })
    : undefined;
  // Lectura pública del sitio (solo lo publicado): antes del router de captación, que exige Origin
  if (webAdmin && d.publicIntake) router.use("/public/site", createPublicSiteRouter({ service: webAdmin, secret: d.publicIntake.secret }));
  // Imágenes oficiales del marketplace: lectura pública de variantes inmutables (sin secreto: se usan en <img>)
  if (d.web?.media) router.use("/public/media", createPublicMediaRouter(d.web.media));
  // Captación pública desde la web: única ruta sin autenticación que escribe (solo solicitudes)
  // Prueba gratuita pública: reservada ANTES del router de captación (que responde 404 a lo demás);
  // el router real se asigna más abajo, cuando existen suscripciones y licencias.
  let publicTrial: express.Router | null = null;
  router.use("/public/trial", (req, res, next) => (publicTrial ? publicTrial(req, res, next) : void res.status(404).json({ error: "not_found" })));
  // Estado público del alta tras Stripe Checkout: reservado ANTES del router de captación; se asigna con
  // el procesador de Stripe y solo con CP_PUBLIC_CHECKOUT_ENABLED=1
  let publicCheckout: express.Router | null = null;
  // Aceptación pública de contratos de servicios externos (solo con el token del enlace): se asigna con Stripe
  let publicAcceptance: express.Router | null = null;
  // Aceptación pública de condiciones comerciales personalizadas (solo con el token del enlace): reservada ANTES de la
  // de servicios externos, de la que cuelga; se asigna con las suscripciones
  let publicTermsAcceptance: express.Router | null = null;
  // Alta de la plataforma de una empresa desde el CRM: si sale bien, sus suscripciones con condiciones personalizadas se
  // enlazan a la plataforma y reciben sus licencias (se asigna con las suscripciones; aquí solo se observa la respuesta)
  let onCompanyOnboarded: ((companyId: number, actor: string) => Promise<unknown>) | null = null;
  router.post("/crm/companies/:id/onboard", (req, res, next) => {
    res.on("finish", () => {
      const companyId = Number(req.params.id);
      const a = getAuth(req)?.actor;
      if (res.statusCode >= 200 && res.statusCode < 300 && onCompanyOnboarded && a && Number.isInteger(companyId)) void onCompanyOnboarded(companyId, `${a.type}:${a.id}`).catch(() => undefined);
    });
    next();
  });
  router.use("/public/contract-acceptance/condiciones", (req, res, next) => (publicTermsAcceptance ? publicTermsAcceptance(req, res, next) : void res.status(404).json({ error: "not_found" })));
  router.use("/public/contract-acceptance", (req, res, next) => (publicAcceptance ? publicAcceptance(req, res, next) : void res.status(404).json({ error: "not_found" })));
  router.use("/public/checkout", (req, res, next) => (publicCheckout ? publicCheckout(req, res, next) : void res.status(404).json({ error: "not_found" })));
  // Baja de comunicaciones comerciales y encuesta de soporte del Centro de envíos (solo con el enlace firmado)
  if (d.communications) router.use("/public/comunicaciones", createCommunicationsPublicRouter(d.communications));
  if (webRequests && d.publicIntake) router.use("/public", createPublicIntakeRouter({ ...d.publicIntake, origins: publicOrigins, service: webRequests }));
  router.use(
    authenticate(
      d.tokens,
      d.sso ? (t) => d.sso!.verifySession(t) : undefined,
      d.operators ? { operators: d.operators, allowedOrigins: origins } : undefined,
    ),
  );
  router.get("/auth/me", (req, res) => {
    const a = getAuth(req)!;
    res.json({ actor: a.actor, scopes: Array.from(a.scopes) });
  });
  // Sesión, cierre de sesión, contraseña propia y gestión de operadores
  if (operatorRoutes) router.use(createOperatorRouter(operatorRoutes));
  // La auditoría del registro (tenant_events.request_id) guarda el identificador de correlación
  const actor = (req: Request) => ({ ...getAuth(req)!.actor, requestId: requestIdOf(req) });

  // ── Tenants ────────────────────────────────────────────────────────────────
  router.get(
    "/tenants",
    requireScope("tenants:read"),
    wrap(async (_req, res) => {
      res.json({ tenants: await d.reader.listTenants() });
    }),
  );

  router.get(
    "/tenants/:id",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const t = await d.reader.getTenant(id);
      if (!t) throw new RegistryError("not_found", "Tenant no encontrado");
      const dbs = (await d.reader.listDatabases(id)).map((x) => ({ id: x.id, state: x.state, keyId: x.keyId, serverAlias: x.serverAlias }));
      res.json({ tenant: t, domains: await d.reader.listDomains(id), databases: dbs });
    }),
  );

  router.get(
    "/tenants/:id/events",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const limit = z.coerce.number().int().min(1).max(500).default(100).parse(req.query.limit ?? undefined);
      res.json({ events: await d.reader.listEvents(id, limit) });
    }),
  );

  /**
   * ¿La prueba sigue en plazo? Exige una fecha de fin conocida (licencias de prueba o módulos con caducidad) y futura, y que
   * sus licencias no estén detenidas ni sean ya de pago. Sin datos o si la lectura falla, no (falla cerrado).
   */
  const trialNotExpired = async (tenantId: string): Promise<boolean> => {
    try {
      const now = Date.now();
      const grants = d.capabilities ? await d.capabilities.list(tenantId) : [];
      if (resolveCommercialState({ multi: true, tenantId, status: "trial", grants, now }).phase !== "trial") return false;
      const ends = (await d.entitlements.listEntitlements(tenantId)).flatMap((e) => (e.status === "active" && e.validUntil ? [e.validUntil.getTime()] : []));
      const fromGrants = trialEndFromGrants(grants);
      if (fromGrants !== null) ends.push(fromGrants);
      return ends.length > 0 && Math.min(...ends) > now;
    } catch {
      return false;
    }
  };

  router.post(
    "/tenants/:id/status",
    requireScope("tenants:write"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const body = z
        .object({
          status: z.enum(["trial", "active", "grace", "suspended", "archived", "deleting", "deleted"]),
          reason: z.string().trim().max(200).optional(),
        })
        .parse(req.body);
      // Suspender, archivar o borrar deja a la empresa sin servicio: siempre con un motivo que quede en la auditoría
      if (["suspended", "archived", "deleting", "deleted"].includes(body.status) && (body.reason ?? "").length < 5) {
        return void res.status(400).json({ error: "reason_required", message: "Indica el motivo (al menos 5 caracteres) para suspender, archivar o borrar una empresa" });
      }
      const trialStillValid = body.status === "trial" && (await trialNotExpired(id));
      res.json({ tenant: await d.registry.setStatus(id, body.status, actor(req), { reason: body.reason, trialStillValid }) });
    }),
  );

  // Avisos al cliente sin evento comercial propio (dominio, compra pendiente, rectificativa): server/notifications/customerTriggers.ts
  const customerNotices: CustomerNoticeDeps | null = d.mail?.platform && d.crm ? { send: (t, k, c, to, content) => d.mail!.platform!.send(t, k, c, to, content), crmStore: d.crm.store, supportEmail: d.mail.platform.policy.supportEmail ?? null } : null;
  const domainProvider = d.domainProvider ?? manualDomainProvider;

  // ── Dominios ───────────────────────────────────────────────────────────────
  router.post(
    "/tenants/:id/domains",
    requireScope("domains:write"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const body = z
        .object({ domain: z.string().min(3).max(253), kind: z.enum(["custom", "platform_subdomain"]), primary: z.boolean().optional() })
        .parse(req.body);
      // Dominio propio solo tras el primer pago confirmado (flujo actual, con o sin el motor antiguo). El subdominio
      // de plataforma se permite siempre. Estado comercial: server/commercialState.ts
      if (body.kind === "custom") {
        const tenant = await d.reader.getTenant(id);
        if (tenant) {
          const grants = d.capabilities ? await d.capabilities.list(id).catch(() => "unavailable" as const) : null;
          const state = resolveCommercialState({ multi: true, tenantId: id, status: tenant.status, grants, now: Date.now(), exempt: exemptTenantsFromEnv() });
          const decision = customDomainDecision(state);
          if (!decision.allowed) return void res.status(403).json({ error: decision.code, message: decision.message });
        }
      }
      // Límite por plan (si hay motor de suscripciones)
      if (body.kind === "custom" && d.billing) {
        const count = (await d.reader.listDomains(id)).filter((x) => x.kind === "custom" && x.status !== "removed").length;
        if (!(await d.billing.canAddCustomDomain(id, count))) {
          throw new BillingError("domain_limit", "El plan no permite más dominios propios");
        }
      }
      const dom = await d.registry.addDomain(id, body.domain, body.kind, actor(req), { primary: body.primary });
      if (customerNotices && dom.kind === "custom" && dom.status === "pending_verification" && d.platformTarget) void domainPendingNotice(customerNotices, { tenantId: id, domain: dom.domain, platformTarget: d.platformTarget, token: dom.verificationToken ?? null });
      res.status(201).json({ domain: dom });
    }),
  );

  router.post(
    "/domains/:domain/verify",
    requireScope("domains:write"),
    wrap(async (req, res) => {
      const r = await d.reader.resolveDomain(req.params.domain.toLowerCase());
      if (!r) throw new RegistryError("not_found", "Dominio no encontrado");
      if (!r.domain.verificationToken) {
        res.json({ verified: r.domain.status !== "pending_verification", pending: [] });
        return;
      }
      const verify = d.verifyDomain ?? verifyDomainOwnership;
      const v: VerificationResult = await verify({
        domain: r.domain.domain,
        token: r.domain.verificationToken,
        platformTarget: d.platformTarget,
      });
      // Verificado o fallido: queda registrado (estado visible para la empresa)
      if (r.domain.status === "pending_verification") await d.registry.recordDomainVerification(r.domain.domain, v, actor(req));
      res.json({ verified: v.ok, cname: v.cname, txt: v.txt, pending: v.pending });
    }),
  );

  router.post(
    "/domains/:domain/activate",
    requireScope("domains:write"),
    wrap(async (req, res) => {
      const dom = await d.registry.activateDomain(req.params.domain.toLowerCase(), actor(req));
      if (customerNotices && dom.kind === "custom") void domainConnectedNotice(customerNotices, { tenantId: dom.tenantId, domain: dom.domain });
      // Dominio propio: alta en el proveedor (certificado TLS). Un fallo del proveedor no deshace la activación: se informa
      const provider = dom.kind === "custom" ? await domainProvider.ensure(dom.domain).catch((e: Error) => ({ provider: domainProvider.name, registered: false, certificate: "unknown" as const, detail: e.message })) : null;
      res.json({ domain: dom, provider });
    }),
  );

  router.get(
    "/domains/:domain/provider",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const r = await d.reader.resolveDomain(req.params.domain.toLowerCase());
      if (!r) throw new RegistryError("not_found", "Dominio no encontrado");
      if (r.domain.kind !== "custom") return void res.json({ provider: null });
      res.json({ provider: await domainProvider.status(r.domain.domain).catch((e: Error) => ({ provider: domainProvider.name, registered: false, certificate: "unknown", detail: e.message })) });
    }),
  );

  router.post(
    "/domains/:domain/disable",
    requireScope("domains:write"),
    wrap(async (req, res) => {
      const body = z.object({ reason: z.string().max(200).optional() }).parse(req.body ?? {});
      res.json({ domain: await d.registry.disableDomain(req.params.domain.toLowerCase(), actor(req), body.reason) });
    }),
  );

  // Autoservicio de dominios propios desde el panel de la empresa (canal del Core). Mismas reglas que el alta del
  // operador: primer pago confirmado (o exenta), licencia cms-domain si hay licencias y, con el motor de suscripciones,
  // el límite de su plan; si no, un tope de plataforma (DEFAULT_MAX_CUSTOM_DOMAINS).
  const customDomainAllowance = async (id: string, used: number): Promise<Allowance> => {
    const tenant = await d.reader.getTenant(id);
    if (!tenant) return { allowed: false, reason: "Empresa no encontrada", max: null };
    const grants = d.capabilities ? await d.capabilities.list(id).catch(() => "unavailable" as const) : null;
    const decision = customDomainDecision(resolveCommercialState({ multi: true, tenantId: id, status: tenant.status, grants, now: Date.now(), exempt: exemptTenantsFromEnv() }));
    if (!decision.allowed) return { allowed: false, reason: decision.message, max: 0 };
    const exempt = exemptTenantsFromEnv().has(id);
    if (!exempt && Array.isArray(grants) && grants.length > 0 && !grants.some((g) => g.capabilityId === "cms-domain" && g.status === "active")) {
      return { allowed: false, reason: "Tu plan no incluye dominio propio. Puedes ampliarlo desde Suscripción.", max: 0 };
    }
    let max = DEFAULT_MAX_CUSTOM_DOMAINS;
    if (d.billing && d.billingStore && (await d.billingStore.getSubscriptionByTenant(id).catch(() => null))) max = await d.billing.maxCustomDomains(id);
    if (used >= max) return { allowed: false, reason: max === 0 ? "Tu plan no permite dominios propios" : `Tu plan permite ${max} ${max === 1 ? "dominio propio" : "dominios propios"} y ya los tienes en uso. Desconecta uno para conectar otro.`, max };
    return { allowed: true, reason: null, max };
  };
  const customDomains =
    d.customDomains ??
    new CustomDomainService({
      reader: d.reader,
      registry: d.registry,
      provider: domainProvider,
      allowance: customDomainAllowance,
      platformDomains: d.platformDomain ? [d.platformDomain] : [],
      // DNS automático (apagado salvo CP_DOMAIN_AUTO_DNS=1): solo zonas que esa empresa registró aquí
      managedDns: d.managedDnsFor?.(async (tenantId) => (d.domainPurchase?.store ? (await d.domainPurchase.store.list({ tenantId, statuses: ["registered"] })).filter((o) => !o.simulated).map((o) => o.domain) : [])) ?? null,
      onActivated: customerNotices ? (tenantId, domain) => void domainConnectedNotice(customerNotices, { tenantId, domain }) : undefined,
      log: (event, data) => opsLog("info", "Domains", event, data),
    });
  router.use("/commerce", createPanelDomainsRouter(customDomains, (event, data) => opsLog("error", "Domains", event, data)));
  // Búsqueda en el registrador (canal del Core) y saldo/comprobación solo para la administración de Big Elephant
  const registrar = d.registrar ?? null;
  const domainSearch = createDomainSearch({ client: registrar, tenantExists: async (id) => !!(await d.reader.getTenant(id)), log: (event, data) => opsLog("error", "Domains", event, data) });
  router.use("/commerce", createPanelDomainSearchRouter(domainSearch));
  router.use(createRegistrarOperatorRouter(registrar));

  // Compra de dominios. El cobro real lo aporta el bloque de facturación (más abajo); hasta entonces no se puede pagar
  const purchase = d.domainPurchase;
  const domainBilling: { payments?: OrderPayments } = {};
  const domainPaymentFacts: { read?: (ref: string | null) => Promise<PaymentFacts | null> } = {};
  const billingNow = () => {
    if (!domainBilling.payments) throw new DomainOrderError(503, "not_enabled", "La compra de dominios todavía no está disponible.");
    return domainBilling.payments;
  };
  const domainPayments: OrderPayments =
    purchase?.mode === "real"
      ? { precheck: async (t) => billingNow().precheck(t), start: async (p, back) => billingNow().start(p, back), state: async (p) => billingNow().state(p) }
      : simulatedPayments();
  // Aviso interno al equipo (solo dominios reales): incidencias del alta y trabajo de renovación
  // Con los avisos del centro de dominios encendidos, estos avisos sueltos salen por él (sin duplicar)
  const domainTask = async (key: string, tenantId: string, summary: string, label: string) =>
    d.domainCenter?.alerts ? undefined : void (await adminAlerts?.raise("admin.billing_error", { key, occurredAt: Date.now(), companyId: null, company: tenantId, summary, status: { label, tone: "error" }, reference: key, link: "#/dominios/renovaciones" }));
  // Las renovaciones no dependen de que las altas estén abiertas: bastan sus tablas
  const simulated = simulatedPayments();
  const realRenewalPayments: OrderPayments = { precheck: async (t) => billingNow().precheck(t), start: async (p, back) => billingNow().start(p, back), state: async (p) => billingNow().state(p) };
  let domainRenewals: DomainRenewals | null = null;
  if (purchase?.store && purchase.renewals) {
    domainRenewals = createDomainRenewals({
      orders: purchase.store,
      renewals: purchase.renewals,
      payments: (isSimulated) => (isSimulated ? simulated : realRenewalPayments),
      autorenew: purchase.autorenew,
      autorenewPending: async (o) => domainTask(`domain-order:${o.id}:autorenew`, o.tenantId, `No se ha podido desactivar y verificar la autorrenovación de ${o.domain}: desactívala en Dinahosting y anótalo en Big Elephant.`, "Desactivar"),
      notify: async (n) => {
        if (!customerNotices) return false;
        const host = (await d.reader.listDomains(n.tenantId)).find((x) => x.status === "active")?.domain;
        return domainRenewalNotice(customerNotices, { ...n, panelUrl: host ? `https://${host}/admin/configuracion/dominios` : null });
      },
      alert: async (kind, r) => {
        if (r.simulated) return;
        const text =
          kind === "renewal_paid"
            ? `Renovación PAGADA de ${r.domain}: renuévalo a mano en Dinahosting y anota la nueva caducidad en Big Elephant.`
            : kind === "renewal_lapsed"
              ? `${r.domain} ha llegado a su vencimiento sin pago de renovación. Comprueba que no se autorrenueva.`
              : `No se ha podido enviar el aviso de renovación de ${r.domain}: avisa tú a la empresa.`;
        await domainTask(`domain-renewal:${r.id}:${kind}`, r.tenantId, text, "Revisar");
      },
      log: (event, data) => opsLog("error", "Domains", event, data),
    });
  }
  const domainOrders = createDomainOrders({
    mode: purchase?.mode ?? "off",
    tenants: purchase?.tenants ?? new Set(),
    prices: purchase?.prices ?? {},
    store: purchase?.store ?? null,
    registrar: purchase?.registrar ?? null,
    payments: domainPayments,
    renewalsOf: async (rows, tenantId) => (domainRenewals ? domainRenewals.currentFor(rows, tenantId) : new Map()),
    onRegistered: async (o) => {
      if (o.simulated) return;
      const off = (await domainRenewals?.secureAutorenew(o)) ?? false;
      await domainTask(`domain-order:${o.id}:registered`, o.tenantId, `${o.domain} registrado. ${off ? "Autorrenovación desactivada y verificada" : "Autorrenovación SIN verificar: compruébala en Dinahosting"}. Anota la caducidad en Big Elephant.`, "Comprobar");
    },
    tenantExists: async (id) => !!(await d.reader.getTenant(id)),
    alert: async (o) => {
      if (o.simulated) return;
      await adminAlerts?.raise("admin.billing_error", {
        key: `domain-order:${o.id}:${o.status}`,
        occurredAt: Date.now(),
        companyId: null,
        company: o.tenantId,
        summary: o.status === "refund_required" ? `El dominio ${o.domain} se cobró y NO quedó registrado: devuelve el importe en Stripe y anótalo.` : `El alta del dominio ${o.domain} no tiene resultado confirmado: revisa la cuenta del registrador. No repitas el alta.`,
        status: { label: "Revisar", tone: "error" },
        reference: `pedido de dominio ${o.id}`,
        link: "#/comercial/facturacion",
      });
    },
    log: (event, data) => opsLog(event === "domain_register_outcome" ? "info" : "error", "Domains", event, data),
  });
  router.use("/commerce", createDomainOrdersRouter(domainOrders, (event, data) => opsLog("error", "Domains", event, data), domainRenewals));
  router.use(createDomainOrdersOperatorRouter(domainOrders, (event, data) => opsLog("error", "Domains", event, data), domainRenewals));
  // Correo profesional y traslados: mismos pedidos, cobro y permiso que la compra
  const services = d.domainServices?.store ? d.domainServices : null;
  let mailRenewals: MailRenewals | null = null;
  if (services?.store && services.renewals) {
    mailRenewals = createMailRenewals({
      services: services.store,
      renewals: services.renewals,
      payments: (isSimulated) => (isSimulated ? simulated : realRenewalPayments),
      provider: services.renewalProvider,
      notify: async (n) => {
        if (!customerNotices) return false;
        const host = (await d.reader.listDomains(n.tenantId)).find((x) => x.status === "active")?.domain;
        return mailRenewalNotice(customerNotices, { ...n, panelUrl: host ? `https://${host}/admin/configuracion/dominios` : null });
      },
      alert: async (kind, r) => {
        if (r.simulated) return;
        const text: Record<string, string> = {
          paid_not_renewed: `Renovación del correo de ${r.domain} PAGADA y sin enviar: renuévalo a mano en Dinahosting.`,
          renewed: `Correo de ${r.domain} renovado: comprueba la nueva caducidad en Dinahosting.`,
          review: `Renovación del correo de ${r.domain} sin resultado confirmado: compruébalo en Dinahosting y no repitas la orden.`,
          refund_required: `Renovación del correo de ${r.domain} cobrada y NO realizada: devuelve el importe en Stripe.`,
          lapsed: `El correo de ${r.domain} ha llegado a su vencimiento sin pago de renovación.`,
          no_notice: `No se ha podido enviar el aviso de renovación del correo de ${r.domain}: avisa tú a la empresa.`,
        };
        await domainTask(`mail-renewal:${r.id}:${kind}`, r.tenantId, text[kind]!, "Revisar");
      },
      log: (event, data) => opsLog(event === "mail_renewal_outcome" ? "info" : "error", "Domains", event, data),
    });
  }
  const domainServices = services
    ? createDomainServices({
        renewalsOf: async (rows, tenantId) => (mailRenewals ? mailRenewals.currentFor(rows, tenantId) : new Map()),
        modes: services.modes,
        tenants: services.tenants,
        mailPrice: services.mailPrice,
        transferPrices: services.transferPrices,
        store: services.store,
        mailAudit: services.mailAudit ?? undefined,
        providers: services.providers,
        payments: (isSimulated) => (isSimulated ? simulated : realRenewalPayments),
        dns: publicDns,
        orders: purchase?.store ?? null,
        verifiedDomains: async (t) => (await d.reader.listDomains(t)).filter((x) => x.kind === "custom" && (x.status === "verified" || x.status === "active")).map((x) => x.domain),
        tenantExists: async (id) => !!(await d.reader.getTenant(id)),
        alert: async (s, reason) => {
          if (s.simulated) return;
          const what = s.kind === "mail" ? "Correo de" : "Traslado de";
          const text: Record<string, string> = {
            refund_required: `${what} ${s.domain}: se cobró y NO se ha prestado. Devuelve el importe en Stripe.`,
            review: `${what} ${s.domain}: sin resultado confirmado. Revisa la cuenta del registrador y no repitas la orden.`,
            mail_active: `Correo de ${s.domain} creado. Comprueba en Dinahosting que los registros de la web no han cambiado.`,
            mail_autorenew_unverified: `Correo de ${s.domain} creado: autorrenovación SIN verificar, compruébala en Dinahosting.`,
            transfer_active: `Traslado de ${s.domain} terminado. Ya figura en las renovaciones.`,
            transfer_autorenew_unverified: `Traslado de ${s.domain} terminado: autorrenovación SIN verificar.`,
          };
          await domainTask(`domain-service:${s.id}:${reason}`, s.tenantId, text[reason] ?? `${what} ${s.domain}: revisar.`, "Revisar");
        },
        log: (event, data) => opsLog(event === "domain_service_outcome" ? "info" : "error", "Domains", event, data),
      })
    : null;
  if (domainServices) {
    router.use("/commerce", createDomainServicesRouter(domainServices, (event, data) => opsLog("error", "Domains", event, data), mailRenewals));
    router.use(createDomainServicesOperatorRouter(domainServices, mailRenewals));
  }
  const center = d.domainCenter
    ? createDomainCenter({
        orders: purchase?.store ?? null,
        renewals: purchase?.renewals ?? null,
        services: d.domainServices?.store ?? null,
        mailRenewals: d.domainServices?.renewals ?? null,
        state: d.domainCenter.state,
        provider: d.domainCenter.provider,
        payment: async (ref) => (await domainPaymentFacts.read?.(ref)) ?? null,
        company: async (t) => {
          const c = d.crm ? ((await d.crm.store.list("companies", { tenantId: t }, { limit: 1 })) as unknown as Array<{ id: number; name: string }>)[0] : undefined;
          return c ? { id: c.id, name: c.name } : null;
        },
        tenants: async () => (await d.reader.listTenants()).filter((x) => x.status !== "deleted" && x.status !== "deleting").map((x) => x.id),
        connections: async (t) => (await d.reader.listDomains(t)).filter((x) => x.kind === "custom").map((x) => ({ domain: x.domain, status: x.status, createdAt: x.createdAt.getTime(), activatedAt: x.activatedAt ? x.activatedAt.getTime() : null })),
        log: (event, data) => opsLog("error", "Domains", event, data),
      })
    : null;
  if (center && d.domainCenter) {
    router.use(createDomainCenterRouter(center, (event, data) => opsLog("error", "Domains", event, data)));
    if (d.domainChecksEveryMs && d.domainChecksEveryMs > 0) {
      const notices = d.domainCenter.alerts && adminAlerts ? createCenterNotices({ center, state: d.domainCenter.state, raise: (id, facts) => adminAlerts.raise(id, facts) }) : null;
      const guard = (work: () => Promise<unknown>, event: string) => () => void work().catch((e) => opsLog("error", "Domains", event, { error: e instanceof Error ? e.name : "error" }));
      // Conciliación con el registrador (solo lectura): al arrancar y cada 6 horas
      const refresh = guard(() => center.refreshProvider(), "domain_center_refresh_failed");
      setTimeout(refresh, 60_000).unref();
      setInterval(refresh, 6 * 3_600_000).unref();
      if (notices) setInterval(guard(() => notices.run(), "domain_center_notices_failed"), 5 * 60_000).unref();
    }
  }
  if (((purchase && (purchase.mode !== "off" || domainRenewals)) || domainServices) && d.domainChecksEveryMs && d.domainChecksEveryMs > 0) {
    let sweeping = false;
    setInterval(() => {
      if (sweeping) return;
      sweeping = true;
      domainOrders
        .sweep()
        .then(() => domainRenewals?.sweep())
        .then(() => domainServices?.sweep())
        .then(() => mailRenewals?.sweep())
        .catch((e) => opsLog("error", "Domains", "domain_orders_sweep_failed", { error: e instanceof Error ? e.name : "error" }))
        .finally(() => (sweeping = false));
    }, 60_000).unref();
  }
  if (d.domainChecksEveryMs && d.domainChecksEveryMs > 0) {
    const every = Math.max(60_000, d.domainChecksEveryMs);
    let running = false;
    setInterval(() => {
      if (running) return;
      running = true;
      customDomains
        .runScheduled()
        .then((r) => r.checked > 0 && opsLog("info", "Domains", "scheduled_checks", r))
        .catch((e) => opsLog("error", "Domains", "scheduled_checks_failed", { error: e instanceof Error ? e.name : "error" }))
        .finally(() => (running = false));
    }, every).unref();
  }

  // ── Licencias y cuotas ─────────────────────────────────────────────────────
  // Para LEER lo que la empresa tiene de verdad: lo contratado más lo concedido sin cargo, como en la propia empresa.
  // Los motores de cobro y de licencias siguen usando d.capabilities y d.limits.
  const accessClock = d.subscriptions?.now ?? Date.now;
  const effectiveCapabilities = d.capabilities && d.courtesy ? withCourtesyCapabilities(d.capabilities, d.courtesy, accessClock) : d.capabilities;
  const effectiveLimits = d.limits && d.courtesy ? withCourtesyLimits(d.limits, d.courtesy, accessClock) : d.limits;
  const effectiveModules = async (tenantId: string, entries: ReturnType<typeof tenantModules>) =>
    effectiveCapabilities ? withCapabilityModules(entries, BUILTIN_MODULES, await effectiveCapabilities.list(tenantId), accessClock()) : entries;
  // Plan efectivo y origen de cada acceso. Se monta más abajo, con las suscripciones y el catálogo
  let readAccess: ((tenantId: string) => Promise<{ origins: AccessOrigins; subscriptions: Map<string, FeeSubscription>; catalog: Map<string, QuoteCatalogProduct>; now: number }>) | null = null;
  router.get(
    "/tenants/:id/entitlements",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      res.json({ entitlements: await d.entitlements.listEntitlements(idSchema.parse(req.params.id)) });
    }),
  );

  const reasonSchema = z
    .string()
    .trim()
    .min(5, "El motivo debe tener al menos 5 caracteres")
    .max(300, "El motivo admite como máximo 300 caracteres")
    .optional();
  const unknownModule = (res: Response) => void res.status(404).json({ error: "not_found", message: "Módulo desconocido" });
  const notAvailable = (res: Response) =>
    void res.status(501).json({ error: "not_implemented", message: "Operación de licencias no disponible en este despliegue" });
  const entitlementView = (e: { moduleId: string; status: string; validUntil: Date | null; source: string }) => ({
    moduleId: e.moduleId,
    status: e.status,
    validUntil: e.validUntil ? e.validUntil.toISOString() : null,
    source: e.source,
  });

  // PUT = estado final de la licencia (status por defecto «active»; validUntil omitido = sin caducidad).
  // Idempotente y en una sola transacción: repetir la misma petición no deja evento ni sube la versión.
  router.put(
    "/tenants/:id/entitlements/:module",
    requireScope("entitlements:write"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const body = z
        .object({
          status: z.enum(["active", "suspended", "expired"]).optional(),
          validUntil: z.string().datetime().nullable().optional(),
          reason: reasonSchema,
        })
        .parse(req.body ?? {});
      const mod = req.params.module;
      if (!BUILTIN_MODULES.some((m) => m.id === mod)) return unknownModule(res);
      if (!d.entitlements.apply) return notAvailable(res);
      const status = body.status ?? "active";
      const current = await d.entitlements.listEntitlements(id);
      // Activar comprueba dependencias; suspender o caducar, que nada activo dependa de él (igual que DELETE)
      if (status === "active") assertCanActivate(BUILTIN_MODULES, current, mod, Date.now());
      else assertCanDeactivate(BUILTIN_MODULES, current, mod, Date.now());
      const r = await d.entitlements.apply(id, mod, { status, validUntil: body.validUntil ? new Date(body.validUntil) : null }, actor(req), body.reason);
      res.json({
        changed: r.changed,
        previous: r.previous ? entitlementView(r.previous) : null,
        entitlement: entitlementView(r.entitlement),
        entitlements: await d.entitlements.listEntitlements(id),
      });
    }),
  );

  // ── Concesión TEMPORAL de capacidades a empresas de prueba (docs/elephant-source/CONCESION_TEMPORAL_CAPACIDADES.md) ──
  // Cerrada en production; solo roles con `capabilities:grant-temporary` (superadmin y admin), operadores y no tokens de servicio.
  // Escribe únicamente en el registro de licencias del propio entorno, con source=operator; no toca suscripciones ni módulos.
  if (d.capabilities) {
    const tempCaps = new TemporaryCapabilities({
      store: d.capabilities,
      now: d.temporaryCapabilities?.now,
      environment: d.temporaryCapabilities?.environment,
      audit: (tenantId, actorId, action, details) => d.registry.recordEvent(tenantId, { type: "operator", id: actorId.replace(/^operator:/, "") }, action, details),
    });
    const tempErr = (res: Response, e: unknown) => {
      if (e instanceof TempCapError) return void res.status(e.status).json({ error: e.message });
      if (e instanceof z.ZodError) return void res.status(400).json({ error: `Datos no válidos: ${e.issues.map((i) => i.path.join(".") || "cuerpo").join(", ")}` });
      if (e instanceof RegistryError) return void res.status(e.code === "not_found" ? 404 : 400).json({ error: e.message });
      opsLog("error", "ControlPlane", "temporary_capabilities_failed", { error: e instanceof Error ? e.name : "error" });
      res.status(500).json({ error: "Error interno" });
    };
    const operatorActor = (req: Request) => {
      const a = getAuth(req)!.actor;
      if (a.type !== "operator") throw new TempCapError("forbidden", "Solo un operador identificado puede conceder capacidades temporales");
      return `${a.type}:${a.id}`;
    };
    const tempBody = {
      grant: z.object({ capabilityId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/), reason: z.string().trim().min(10).max(200), expiresAt: z.number().int().positive() }).strict(),
      suspend: z.object({ reason: z.string().trim().min(10).max(200) }).strict(),
    };
    const tenantExists = async (id: string) => {
      if (!(await d.reader.getTenant(id))) throw new TempCapError("not_found", "Tenant no encontrado");
    };
    router.get(
      "/tenants/:id/temporary-capabilities",
      requireScope("tenants:read"),
      async (req, res) => {
        try {
          const id = idSchema.parse(req.params.id);
          await tenantExists(id);
          res.json(await tempCaps.view(id, getAuth(req)!.scopes.has("capabilities:grant-temporary") && getAuth(req)!.actor.type === "operator"));
        } catch (e) {
          tempErr(res, e);
        }
      },
    );
    router.post(
      "/tenants/:id/temporary-capabilities",
      requireScope("capabilities:grant-temporary"),
      async (req, res) => {
        try {
          const who = operatorActor(req);
          tempCaps.assertOpen();
          const id = idSchema.parse(req.params.id);
          const b = tempBody.grant.parse(req.body ?? {});
          tempCaps.precheck(id, b.capabilityId);
          await tenantExists(id);
          res.json({ ok: true, ...(await tempCaps.grant(id, b, who)) });
        } catch (e) {
          tempErr(res, e);
        }
      },
    );
    router.post(
      "/tenants/:id/temporary-capabilities/:capabilityId/suspend",
      requireScope("capabilities:grant-temporary"),
      async (req, res) => {
        try {
          const who = operatorActor(req);
          tempCaps.assertOpen();
          const id = idSchema.parse(req.params.id);
          const b = tempBody.suspend.parse(req.body ?? {});
          tempCaps.precheck(id, req.params.capabilityId);
          await tenantExists(id);
          res.json({ ok: true, ...(await tempCaps.suspend(id, req.params.capabilityId, b.reason, who)) });
        } catch (e) {
          tempErr(res, e);
        }
      },
    );
  }

  // Retira solo la licencia: los datos de la empresa no se tocan. Sin licencia → sin cambios ni evento.
  router.delete(
    "/tenants/:id/entitlements/:module",
    requireScope("entitlements:write"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const mod = req.params.module;
      if (!BUILTIN_MODULES.some((m) => m.id === mod)) return unknownModule(res);
      if (!d.entitlements.remove) return notAvailable(res);
      const rawReason = typeof req.query.reason === "string" ? req.query.reason : (req.body as { reason?: unknown } | undefined)?.reason;
      const reason = reasonSchema.parse(rawReason);
      assertCanDeactivate(BUILTIN_MODULES, await d.entitlements.listEntitlements(id), mod, Date.now());
      const r = await d.entitlements.remove(id, mod, actor(req), reason);
      res.json({ changed: r.changed, previous: r.previous ? entitlementView(r.previous) : null });
    }),
  );

  // ── Catálogo de módulos (marketplace) ──────────────────────────────────────
  /** Catálogo comercial si el motor de facturación lo expone (PR #62: getCatalog). */
  const billingCatalog = () => {
    const b = d.billing as unknown as { getCatalog?: () => { plans: PlanRef[]; modules: ModulePriceRef[] } } | undefined;
    return typeof b?.getCatalog === "function" ? b.getCatalog() : null;
  };
  router.get(
    "/modules",
    requireScope("tenants:read"),
    wrap(async (_req, res) => {
      const tenants = (await d.reader.listTenants()).filter((t) => t.status !== "deleted" && t.status !== "archived");
      const now = Date.now();
      let counts = new Map<string, number>();
      if (d.entitlements.activeCounts) counts = await d.entitlements.activeCounts(new Date(now));
      else {
        for (const t of tenants) {
          for (const e of await d.entitlements.listEntitlements(t.id)) {
            if (e.status === "active" && (!e.validUntil || e.validUntil.getTime() > now)) counts.set(e.moduleId, (counts.get(e.moduleId) ?? 0) + 1);
          }
        }
      }
      const cat = billingCatalog();
      res.json({
        ...buildCatalog({ manifests: BUILTIN_MODULES, coreVersion: CORE_VERSION, plans: cat?.plans, modulePrices: cat?.modules, activeCounts: counts, tenantCount: tenants.length }),
        commercialCatalog: cat !== null,
      });
    }),
  );
  // Qué empresas usan un módulo: una sola consulta al registro, sin datos empresariales.
  router.get(
    "/modules/:module/tenants",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const m = BUILTIN_MODULES.find((x) => x.id === req.params.module);
      if (!m) return unknownModule(res);
      if (!d.entitlements.listModuleTenants) return notAvailable(res);
      const base = Boolean(m.includedInBase);
      const now = Date.now();
      const tenants = (await d.entitlements.listModuleTenants(m.id, base)).map((r) => {
        const lapsed = r.licenseStatus === "active" && r.validUntil !== null && r.validUntil.getTime() <= now;
        return {
          tenantId: r.tenantId,
          displayName: r.displayName,
          tenantStatus: r.tenantStatus,
          included: base,
          state: base ? "included" : lapsed ? "expired" : r.licenseStatus,
          license: r.licenseStatus
            ? {
                status: r.licenseStatus,
                validUntil: r.validUntil ? r.validUntil.toISOString() : null,
                source: r.source,
                updatedAt: r.updatedAt ? r.updatedAt.toISOString() : null,
              }
            : null,
        };
      });
      res.json({
        module: { id: m.id, name: m.name, kind: m.kind, includedInBase: base },
        total: tenants.length,
        active: tenants.filter((t) => t.state === "included" || t.state === "active").length,
        tenants,
      });
    }),
  );
  router.get(
    "/tenants/:id/modules",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
      const cat = billingCatalog();
      const sub = d.billingStore ? await d.billingStore.getSubscriptionByTenant(id) : null;
      const planModules = [...(cat?.plans.find((p) => p.id === sub?.planId)?.includedModules ?? []), ...(sub?.modules ?? [])];
      res.json({ modules: await effectiveModules(id, tenantModules(BUILTIN_MODULES, await d.entitlements.listEntitlements(id), Date.now(), planModules)) });
    }),
  );
  const purchasedModules = async (tenantId: string) => {
    const origins = (await readAccess?.(tenantId).catch(() => null))?.origins;
    return origins ? new Set(Object.entries(origins.modules).filter(([, o]) => o.includes("plan") || o.includes("purchased")).map(([m]) => m)) : undefined;
  };
  // Capas de cada módulo para la empresa: instalado (Core), habilitado (Core), contratado y comercializable
  router.get(
    "/tenants/:id/modules/technical",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const t = await d.reader.getTenant(id);
      if (!t || t.status === "deleted") throw new RegistryError("not_found", "Tenant no encontrado");
      const cat = billingCatalog();
      const sub = d.billingStore ? await d.billingStore.getSubscriptionByTenant(id) : null;
      const planModules = [...(cat?.plans.find((p) => p.id === sub?.planId)?.includedModules ?? []), ...(sub?.modules ?? [])];
      const licensed = await effectiveModules(id, tenantModules(BUILTIN_MODULES, await d.entitlements.listEntitlements(id), Date.now(), planModules));
      let report: ModulesTechnicalReport | null = null;
      if (d.tenantAccess && !["provisioning", "archived", "deleting"].includes(t.status)) {
        const a = getAuth(req)!.actor;
        const r = await d.tenantAccess.client.call({ tenantId: id, act: "modules", operator: `${a.type}:${a.id}` }).catch(() => null);
        if (r?.status === 200 && r.body.modules) report = r.body.modules as ModulesTechnicalReport;
      }
      res.json({
        tenantId: id,
        technicalAvailable: report !== null,
        commercialCatalog: cat !== null,
        coreVersion: report?.coreVersion ?? null,
        contractVersion: report?.contractVersion ?? null,
        modules: moduleLayers(licensed, report, cat, await purchasedModules(id)),
        loadFailures: report?.loadFailures ?? [],
        obsolete: report?.obsolete ?? [],
      });
    }),
  );

  router.get(
    "/tenants/:id/quotas",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      res.json({ quotas: await d.quotas.listQuotas(idSchema.parse(req.params.id)) });
    }),
  );

  router.put(
    "/tenants/:id/quotas",
    requireScope("quotas:write"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const b = z
        .object({
          metric: z.string().regex(/^[a-z][a-z0-9_.]{1,63}$/),
          period: periodSchema,
          limit: z.number().int().min(0),
          enforcement: z.enum(["hard", "soft"]).default("hard"),
        })
        .parse(req.body);
      await d.quotas.set({ tenantId: id, ...b }, actor(req));
      res.json({ quotas: await d.quotas.listQuotas(id) });
    }),
  );

  router.delete(
    "/tenants/:id/quotas/:metric/:period",
    requireScope("quotas:write"),
    wrap(async (req, res) => {
      // Retira el override del tenant: vuelve a aplicar el valor por defecto (cambio auditado)
      const id = idSchema.parse(req.params.id);
      const metric = z.string().regex(/^[a-z][a-z0-9_.]{1,63}$/).parse(req.params.metric);
      const period = periodSchema.parse(req.params.period);
      if (!(await d.quotas.listQuotas(id)).some((q) => q.metric === metric && q.period === period)) {
        throw new RegistryError("not_found", "El tenant no tiene esa cuota propia");
      }
      await d.quotas.remove(id, metric, period, actor(req));
      res.json({ quotas: await d.quotas.listQuotas(id) });
    }),
  );

  router.get(
    "/tenants/:id/quotas/history",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
      const events = (await d.reader.listEvents(id, 500)).filter((e) => e.action.startsWith("quota."));
      res.json({
        history: events.map((e) => ({ at: e.at, action: e.action, actor: `${e.actorType}:${e.actorId}`, details: e.details })),
      });
    }),
  );

  // ── Política de consumo: límite efectivo con su desglose y excepciones comerciales con caducidad (registro 0016) ──
  const policyOfTenant = async (id: string, now: number) => {
    const grants = effectiveCapabilities ? await effectiveCapabilities.list(id) : null;
    // Fase comercial con la misma regla que aplica el Core (prueba gratuita no exenta: política de prueba)
    const status = (await d.reader.getTenant(id))?.status ?? null;
    const phase = quotaPolicyForPhase(resolveCommercialState({ multi: true, tenantId: id, status, grants, now, exempt: exemptTenantsFromEnv() }));
    return tenantPolicy({
      grants,
      contracted: effectiveLimits ? await effectiveLimits.limits(id) : [],
      overrides: await d.quotas.listQuotas(id),
      defaults: d.quotaDefaults ?? DEFAULT_QUOTAS,
      phase,
      exceptions: d.quotaExceptions ? await d.quotaExceptions.exceptions(id) : [],
      now,
    });
  };
  // El alta de entidades fiscales aplica exactamente el límite que se ve en Cuotas
  const fiscalLimitOf = async (tenantId: string): Promise<number | null> => (await policyOfTenant(tenantId, accessClock())).business.find((b) => b.metric === "fiscal_entities")!.limit;
  const existingTenant = async (req: Request) => {
    const id = idSchema.parse(req.params.id);
    const t = await d.reader.getTenant(id);
    if (!t || t.status === "deleted") throw new RegistryError("not_found", "Tenant no encontrado");
    return id;
  };
  const noExceptions = (res: express.Response) =>
    void res.status(501).json({ error: "not_available", message: "Excepciones de cuota no disponibles: falta la migración 0016 del registro" });
  const exceptionError = (res: express.Response, e: unknown) => {
    if (e instanceof QuotaExceptionError) return void res.status(e.code === "not_found" ? 404 : e.code === "conflict" ? 409 : 400).json({ error: e.code, message: e.message });
    throw e;
  };
  router.get(
    "/tenants/:id/quotas/policy",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = await existingTenant(req);
      const now = accessClock();
      const p = await policyOfTenant(id, now);
      res.json({
        tenantId: id,
        generatedAt: now,
        plan: p.plan,
        thresholds: { warning: POLICY_WARNING_RATIO, critical: POLICY_CRITICAL_RATIO },
        business: p.business.map((b) => ({ ...b, explanation: explainLimit(b) })),
        resources: p.resources.map((r) => ({ ...r, explanation: explainLimit(r) })),
        exceptionsAvailable: !!d.quotaExceptions,
        exceptions: d.quotaExceptions ? (await d.quotaExceptions.exceptions(id)).map((e) => withState(e, now)) : [],
      });
    }),
  );
  router.get(
    "/tenants/:id/quotas/exceptions",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = await existingTenant(req);
      if (!d.quotaExceptions) return noExceptions(res);
      const now = Date.now();
      res.json({ exceptions: (await d.quotaExceptions.exceptions(id)).map((e) => withState(e, now)) });
    }),
  );
  router.get(
    "/tenants/:id/quotas/exceptions/history",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = await existingTenant(req);
      if (!d.quotaExceptions) return noExceptions(res);
      res.json({ history: await d.quotaExceptions.history(id, 200) });
    }),
  );
  router.post(
    "/tenants/:id/quotas/exceptions",
    requireScope("quotas:write"),
    wrap(async (req, res) => {
      const id = await existingTenant(req);
      if (!d.quotaExceptions) return noExceptions(res);
      const b = z
        .object({
          metric: z.string().regex(/^[a-z][a-z0-9_.]{1,63}$/),
          period: z.enum(["total", "minute", "hour", "day", "month"]).default("total"),
          newLimit: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
          reason: z.string().max(300),
          startsAt: z.number().int().positive().optional(),
          expiresAt: z.number().int().positive(),
        })
        .strict()
        .parse(req.body);
      // Las cuotas de negocio no tienen periodo; las del Resource Manager, siempre
      if ((b.period === "total") !== BUSINESS_METRICS.includes(b.metric)) {
        return void res.status(400).json({ error: "invalid_input", message: b.period === "total" ? "Métrica de negocio desconocida (o falta el periodo de una métrica del Resource Manager)" : "Las cuotas de negocio no llevan periodo" });
      }
      const now = Date.now();
      const original = limitWithoutExceptions(await policyOfTenant(id, now), b.metric, b.period);
      const a = getAuth(req)!.actor;
      try {
        const e = await d.quotaExceptions.create(
          { tenantId: id, metric: b.metric, period: b.period, originalLimit: original ?? null, newLimit: b.newLimit, reason: b.reason, operator: `${a.type}:${a.id}`, startsAt: b.startsAt ?? now, expiresAt: b.expiresAt },
          now,
        );
        res.status(201).json({ exception: withState(e, now) });
      } catch (e) {
        exceptionError(res, e);
      }
    }),
  );
  router.post(
    "/tenants/:id/quotas/exceptions/:eid/revoke",
    requireScope("quotas:write"),
    wrap(async (req, res) => {
      const id = await existingTenant(req);
      if (!d.quotaExceptions) return noExceptions(res);
      const eid = z.coerce.number().int().positive().parse(req.params.eid);
      const b = z.object({ reason: z.string().max(300) }).strict().parse(req.body);
      const a = getAuth(req)!.actor;
      const now = Date.now();
      try {
        res.json({ exception: withState(await d.quotaExceptions.revoke(id, eid, { actor: `${a.type}:${a.id}`, reason: b.reason, now }), now) });
      } catch (e) {
        exceptionError(res, e);
      }
    }),
  );

  // ── Resource Manager: consumo frente a límites ─────────────────────────────
  const quotaDefaults = d.quotaDefaults ?? DEFAULT_QUOTAS;
  const rankState: Record<ResourceState, number> = { not_applicable: 0, ok: 1, warning: 2, exceeded: 3 };
  const notConfigured = { available: false, reason: "Medición no configurada (ERM_DATABASE_URL)", unmeasured: UNMEASURED };
  /** Ingreso recurrente por plataforma (real y modo sombra); null si no hay fuente de ingresos montada. */
  const tenantRevenue = async (now: number) => {
    if (!d.external && !d.subscriptions) return null;
    const external = await withoutInternalCompanies(d.external ? await d.external.store.list() : [], d.internalTenants, async (id) => (d.crm ? (await d.crm.store.get("companies", id))?.tenantId ?? null : null));
    const tenantOfCompany = new Map<number, string | null>();
    if (d.crm) for (const id of Array.from(new Set(external.map((x) => x.companyId)))) tenantOfCompany.set(id, (await d.crm.store.get("companies", id))?.tenantId ?? null);
    let shadow: Parameters<typeof revenueByTenant>[0]["shadow"] = null;
    if (d.subscriptions) {
      const subscriptions = await d.subscriptions.store.list({ status: "active", limit: 1000 });
      shadow = { subscriptions, items: new Map(await Promise.all(subscriptions.map(async (x) => [x.id, await d.subscriptions!.store.items(x.id)] as const))) };
    }
    return revenueByTenant({ external, tenantOfCompany, shadow, now });
  };
  // Límite de usuarios del plan (se asigna si hay organización y suscripciones; si no, «sin información del plan»)
  let seatLimitOf: ((tenantId: string) => Promise<number | null>) | undefined;
  router.get(
    "/tenants/:id/resources",
    requireScope("usage:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
      if (!d.usage) return void res.json(notConfigured);
      const r = await tenantResources({ quotas: d.quotas, usage: d.usage, defaults: quotaDefaults }, id, Date.now());
      res.json({ available: true, ...r, thresholds: { warning: WARNING_RATIO, exceeded: 1 }, unmeasured: UNMEASURED });
    }),
  );
  // Métricas de la empresa con su procedencia (medida / calculada / no disponible). Las calculadas leen agregados de la
  // base de la empresa con SUS credenciales (tamaño y usuarios); nunca datos personales
  const tenantProbe = d.tenantDbProbe ?? mysqlTenantDbProbe((id) => d.registry.getActiveDsn(id), (dsn) => mysql.createConnection({ uri: dsn, connectTimeout: 5_000 }));
  router.get(
    "/tenants/:id/metrics",
    requireScope("usage:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const t = await d.reader.getTenant(id);
      if (!t || t.status === "deleted") throw new RegistryError("not_found", "Tenant no encontrado");
      const days = z.coerce.number().int().min(1).max(90).default(30).parse(req.query.days ?? undefined);
      const live = !["provisioning", "archived", "deleting"].includes(t.status);
      // Fase 2D: visibilidad de las métricas academy.* ligada a la licencia `learning` (módulo o capacidad). Solo lectura.
      const academyLicensed = async (tid: string) => {
        const mods = tenantModules(BUILTIN_MODULES, await d.entitlements.listEntitlements(tid), Date.now());
        const grants = d.capabilities ? await d.capabilities.list(tid) : null;
        return academyLicensedOf({ moduleState: mods.find((m) => m.id === "learning")?.state, grants });
      };
      res.json({ tenantId: id, ...(await tenantMetrics({ usage: d.usage, probe: live ? tenantProbe : undefined, seatLimit: seatLimitOf, academyLicensed }, id, Date.now(), days)) });
    }),
  );
  router.get(
    "/resources/overview",
    requireScope("usage:read"),
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      if (!d.usage) return void res.json(notConfigured);
      const onlyAlerts = req.query.alerts === "1";
      const now = Date.now();
      const tenants = (await d.reader.listTenants()).filter((t) => t.status !== "deleted");
      const rows = [];
      for (const t of tenants) {
        const r = await tenantResources({ quotas: d.quotas, usage: d.usage, defaults: quotaDefaults }, t.id, now);
        if (onlyAlerts && r.worst !== "warning" && r.worst !== "exceeded") continue;
        rows.push({ ...r, displayName: t.displayName, status: t.status });
      }
      rows.sort((a, b) => rankState[b.worst] - rankState[a.worst] || (b.maxRatio ?? -1) - (a.maxRatio ?? -1));
      res.json({
        available: true,
        generatedAt: now,
        thresholds: { warning: WARNING_RATIO, exceeded: 1 },
        measurementLagSeconds: 15,
        tenants: rows,
        unmeasured: UNMEASURED,
      });
    }),
  );
  // Coste atribuible por empresa (solo lectura): consumo medido × tarifa + parte del coste compartido. Dato económico
  // interno: exige también billing:read y margins:read (costes y margen: solo administración)
  router.get(
    "/resources/costs",
    requireScope("usage:read"),
    requireScope("billing:read"),
    requireScope("margins:read"),
    wrap(async (req, res) => {
      if (!d.usage) return void res.json(notConfigured);
      const days = z.coerce.number().int().min(1).max(90).default(30).parse(req.query.days ?? undefined);
      const only = req.query.tenant === undefined ? undefined : idSchema.parse(req.query.tenant);
      const { model, error, origin, version } = activeCostModel(d.costModelStore ? await d.costModelStore.get() : null, d.costModel ?? { model: ESTIMATED_COST_MODEL, error: null });
      const all = (await d.reader.listTenants()).filter((t) => t.status !== "deleted");
      if (only && !all.some((t) => t.id === only)) throw new RegistryError("not_found", "Tenant no encontrado");
      const now = Date.now();
      // El reparto del coste compartido siempre se calcula entre TODAS las empresas, aunque se pida una sola
      const r = await tenantCosts(d.usage, model, all.map((t) => t.id), now, days);
      const name = new Map(all.map((t) => [t.id, t] as const));
      // Ingreso recurrente por plataforma (real y modo sombra) para el margen; el coste es una estimación del modelo
      const revenue = await tenantRevenue(now);
      const rows = r.tenants
        .filter((t) => !only || t.tenantId === only)
        .map((t) => {
          const rev = revenue?.get(t.tenantId) ?? null;
          const periodRevenueCents = rev ? Math.round((rev.realMrrCents * days) / 30) : null;
          return {
            ...t,
            displayName: name.get(t.tenantId)?.displayName ?? t.tenantId,
            status: name.get(t.tenantId)?.status ?? null,
            revenue: revenue ? { realMrrCents: rev?.realMrrCents ?? 0, shadowMrrCents: rev?.shadowMrrCents ?? 0, periodCents: periodRevenueCents ?? 0 } : null,
            // Margen solo con ingreso real (sin él no hay margen que estimar, no un margen negativo)
            marginCents: rev && rev.realMrrCents > 0 ? Math.round((periodRevenueCents! - t.totalCents) * 100) / 100 : null,
          };
        })
        .sort((a, b) => b.totalCents - a.totalCents);
      res.json({
        available: true,
        generatedAt: now,
        days,
        currency: model.currency,
        model: { source: model.source, origin, version, note: model.note, rates: model.rates, sharedMonthlyCents: model.sharedMonthlyCents, sharedBasis: model.sharedBasis, error },
        sharedPeriodCents: r.sharedPeriodCents,
        totals: { variableCents: Math.round(rows.reduce((s, t) => s + t.variableCents, 0) * 100) / 100, totalCents: Math.round(rows.reduce((s, t) => s + t.totalCents, 0) * 100) / 100 },
        tenants: rows,
        // Qué es medido, qué es estimado y qué no está disponible
        basis: { usage: "medido", cost: "estimado (tarifas del modelo)", revenue: revenue ? "contratado real; el modo sombra aparte y sin sumar" : "no disponible" },
        // Lo que no se mide no se atribuye (suele ser el mayor coste: almacenamiento y bases de datos)
        unattributed: UNMEASURED,
      });
    }),
  );
  // Rentabilidad por cliente (solo lectura): ingresos FACTURADOS live con su fuente, costes medidos y estimados del
  // Resource Manager y margen solo si los costes están completos. Dato económico interno: usage:read + billing:read
  router.get(
    "/resources/profitability",
    requireScope("usage:read"),
    requireScope("billing:read"),
    requireScope("margins:read"),
    wrap(async (req, res) => {
      const days = z.coerce.number().int().pipe(z.union([z.literal(30), z.literal(90), z.literal(365)])).default(30).parse(req.query.days ?? undefined);
      const only = req.query.tenant === undefined ? undefined : idSchema.parse(req.query.tenant);
      res.json(await profitabilityReport(days, only));
    }),
  );
  const profitabilityReport = async (days: number, only: string | undefined) => {
    const now = Date.now();
    const to = now + 3_600_000;
    const from = to - days * 86_400_000;
    const { model, origin } = activeCostModel(d.costModelStore ? await d.costModelStore.get() : null, d.costModel ?? { model: ESTIMATED_COST_MODEL, error: null });
    const all = (await d.reader.listTenants()).filter((t) => t.status !== "deleted");
    if (only && !all.some((t) => t.id === only)) throw new RegistryError("not_found", "Tenant no encontrado");
    // Costes: la misma función que /resources/costs (el reparto del compartido, siempre entre todas las empresas)
    const costs = d.usage ? await tenantCosts(d.usage, model, all.map((t) => t.id), now, days) : null;
    const shown = all.filter((t) => !only || t.id === only);
    const usageDaily = new Map<string, Map<string, Record<string, number>>>();
    const resources = new Map<string, Awaited<ReturnType<typeof tenantResources>>>();
    if (d.usage) {
      for (const t of shown) {
        usageDaily.set(t.id, await dailyUsage(d.usage, t.id, from, to));
        resources.set(t.id, await tenantResources({ quotas: d.quotas, usage: d.usage, defaults: quotaDefaults }, t.id, now));
      }
    }
    // Ingresos facturados: cada fuente con su entorno (solo live suma)
    const limit = 2000;
    const ownList = d.invoicing ? await d.invoicing.store.listBilled() : [];
    const ownMode = (d.invoicing?.store as { mode?: "test" | "live" } | undefined)?.mode ?? d.external?.store.mode ?? "test";
    const fiscalDocs = d.stripe ? await d.stripe.store.listFiscalDocuments({ limit }) : [];
    const orderOf = new Map<number, { companyId: number; tenantId: string | null }>();
    if (d.orders) {
      for (const oid of Array.from(new Set(fiscalDocs.map((x) => x.orderId)))) {
        const o = await d.orders.store.get(oid);
        if (o) orderOf.set(oid, { companyId: o.companyId, tenantId: o.tenantId });
      }
    }
    const externalSubs = d.external ? await d.external.store.list() : [];
    const externalEvents = d.external ? await d.external.store.eventsOf(externalSubs.map((x) => x.id)) : new Map<number, ExternalEvent[]>();
    let payments: CommercialEvent[] = [];
    let paymentsTruncated = false;
    if (d.commercialEvents) {
      let after: number | undefined;
      for (let page = 0; page < 20; page++) {
        const batch = await d.commercialEvents.list({ types: ["payment.succeeded", "renewal.paid"], afterId: after, limit: 1000 });
        payments = payments.concat(batch);
        if (batch.length < 1000) break;
        after = batch[batch.length - 1].id;
        paymentsTruncated = page === 19;
      }
    }
    const revenue = collectRevenue({
      from,
      to,
      ownInvoices: d.invoicing ? { mode: ownMode === "live" ? "live" : "test", invoices: ownList } : null,
      stripeFiscal: d.stripe ? { mode: d.stripe.config.mode === "live" ? "live" : "test", documents: fiscalDocs, orderOf, truncated: fiscalDocs.length >= limit } : null,
      external: d.external ? { mode: d.external.store.mode === "live" ? "live" : "test", subscriptions: externalSubs, events: externalEvents } : null,
      paymentEvents: d.commercialEvents ? { events: payments, truncated: paymentsTruncated } : null,
    });
    // Empresa del CRM → plataforma, y nombre de los clientes externos
    const tenantOfCompany = new Map<number, string | null>();
    const companyName = new Map<number, string>();
    const companies = new Set<number>([...revenue.entries.map((e) => e.companyId).filter((x): x is number => x !== null), ...externalSubs.map((x) => x.companyId)]);
    if (d.crm && companies.size) {
      // Una sola lectura de empresas; solo las que queden fuera de su tope se piden una a una
      const known = new Map((await d.crm.store.list("companies", {}, { limit: 5000, desc: true })).map((c) => [c.id, c] as const));
      for (const cid of Array.from(companies)) {
        const c = known.get(cid) ?? (await d.crm.store.get("companies", cid));
        tenantOfCompany.set(cid, c?.tenantId ?? null);
        if (c) companyName.set(cid, c.name);
      }
    }
    // Plan contratado y módulos activos (registro de licencias)
    const cat = billingCatalog();
    const plans: Parameters<typeof buildProfitability>[0]["plans"] = new Map();
    for (const t of shown) {
      const sub = d.billingStore ? await d.billingStore.getSubscriptionByTenant(t.id) : null;
      const planModules = [...(cat?.plans.find((p) => p.id === sub?.planId)?.includedModules ?? []), ...(sub?.modules ?? [])];
      const mods = (await effectiveModules(t.id, tenantModules(BUILTIN_MODULES, await d.entitlements.listEntitlements(t.id), now, planModules))).filter((m) => m.state === "active" || m.state === "included");
      // El plan es el que la empresa tiene de verdad (comprado o concedido); la facturación antigua solo si no consta otro
      const access = await readAccess?.(t.id).catch(() => null);
      const effective = access?.origins.plans.find((p) => p.origin === "purchased") ?? access?.origins.plans[0];
      const legacy = sub ? { id: sub.planId, name: cat?.plans.find((p) => p.id === sub.planId)?.name ?? sub.planId } : null;
      plans.set(t.id, {
        plan: effective
          ? { id: effective.key, name: effective.name, origin: effective.origin, reference: effective.reference, validUntil: effective.validUntil, fee: planFee(effective, effective.reference ? (access!.subscriptions.get(effective.reference) ?? null) : null, access!.catalog, access!.now) }
          : legacy,
        modules: mods.map((m) => ({ id: m.id, name: m.name })),
      });
    }
    // Alertas activas: incidencias operativas abiertas o reconocidas
    const incidents = d.ops ? (await d.ops.incidents.list({ limit: 500 })).filter((x) => x.status !== "resolved") : [];
    // Empresas internas: su coste operativo cuenta (consumo, almacenamiento, IA, proveedores) pero no entran en el análisis
    // comercial de clientes ni generan ingresos. Dos pasadas con los mismos datos: clientes por un lado, coste interno por otro.
    const internalIds: ReadonlySet<string> = d.internalTenants ? await d.internalTenants.ids() : new Set<string>();
    const build = (list: typeof shown, rev: typeof revenue) => buildProfitability({
      now,
      days,
      from,
      to,
      tenants: list.map((t) => ({ id: t.id, displayName: t.displayName, status: t.status })),
      costs,
      model,
      tariffOrigin: origin,
      usageDaily,
      dayAxis: profitDayAxis(now, days),
      revenue: rev,
      tenantOfCompany,
      companyName,
      plans,
      resources,
      incidents,
    });
    const isInternalEntry = (e: { tenantId?: string | null; companyId: number | null }) => {
      const t = e.tenantId ?? (e.companyId !== null ? (tenantOfCompany.get(e.companyId) ?? null) : null);
      return !!t && internalIds.has(t);
    };
    const r = build(shown.filter((t) => !internalIds.has(t.id)), { ...revenue, entries: revenue.entries.filter((e) => !isInternalEntry(e)) });
    const internalR = internalIds.size ? build(shown.filter((t) => internalIds.has(t.id)), { ...revenue, entries: [] }) : null;
    return {
      available: true,
      generatedAt: now,
      days,
      currency: model.currency,
      measurement: d.usage ? "configurada" : "no configurada (ERM_DATABASE_URL): sin costes",
      model: { source: model.source, origin, sharedMonthlyCents: model.sharedMonthlyCents, sharedPeriodCents: costs?.sharedPeriodCents ?? 0 },
      basis: { billed: "facturado (solo entorno live)", measured: "consumo medido × tarifa", estimated: "parte estimada del coste fijo compartido" },
      // Nota para Rentabilidad: último mes de costes compartidos cargado con facturas y su diferencia con el coste
      // fijo configurado en las tarifas. `null` sin la migración 0019 o sin ningún mes cargado
      sharedCostMonth: await sharedCostNote(model.sharedMonthlyCents),

      ...r,
      // Coste operativo de las empresas internas, aparte del análisis comercial (sin ingresos ni margen comercial)
      internalOperating: internalR ? { totals: internalR.totals, tenants: internalR.tenants, monthly: internalR.monthly, daily: internalR.daily } : null,
      // Lo que cuesta mantener Big Elephant: coste de los clientes + coste propio (los ingresos solo son los de clientes)
      globalOperating: {
        measuredCents: Math.round((r.totals.measuredCents + (internalR?.totals.measuredCents ?? 0)) * 100) / 100,
        estimatedCents: Math.round((r.totals.estimatedCents + (internalR?.totals.estimatedCents ?? 0)) * 100) / 100,
        totalCostCents: Math.round((r.totals.totalCostCents + (internalR?.totals.totalCostCents ?? 0)) * 100) / 100,
        internalShareCents: internalR?.totals.totalCostCents ?? 0,
      },
      // Con una empresa concreta, los clientes externos no se listan
      tenants: only ? [...r.tenants, ...(internalR?.tenants ?? [])].filter((t) => t.tenantId === only) : r.tenants,
    };
  };
  // Métricas de ingresos del Control Center (solo lectura): MRR real de los servicios con cobro, cobrado en la ventana,
  // riesgo, próximos cargos y churn; el modo sombra aparte. Dato económico interno: billing:read
  router.get(
    "/revenue/metrics",
    requireScope("billing:read"),
    wrap(async (req, res) => {
      if (!d.external && !d.subscriptions) return void res.json({ available: false, reason: "Sin servicios externos ni suscripciones montados en este plano de control" });
      const days = z.coerce.number().int().min(1).max(365).default(30).parse(req.query.days ?? undefined);
      res.json({ available: true, sources: { external: !!d.external, shadow: !!d.subscriptions }, ...(await revenueMetricsReport(days))! });
    }),
  );
  // Agregado económico por empresa para los listados del CRM (solo lectura): contratado, facturado, cobrado y
  // pendiente de hasta 100 empresas en una llamada. Mismos permisos que ver esos datos en la ficha: crm:read + billing:read
  router.get(
    "/revenue/companies",
    requireScope("crm:read"),
    requireScope("billing:read"),
    wrap(async (req, res) => {
      const raw = z.string().regex(/^[0-9]{1,9}(,[0-9]{1,9}){0,99}$/).parse(req.query.ids);
      const companyIds = Array.from(new Set(raw.split(",").map(Number)));
      if (!d.crm) return void res.json({ available: false, reason: "El CRM no está montado en este plano de control" });
      const contracts = await d.crm.store.list("contracts", {}, { limit: CONTRACT_SCAN, desc: true });
      const totals = d.invoicing ? await d.invoicing.store.totalsByCompany(companyIds) : null;
      const mode = (d.invoicing?.store as { mode?: "test" | "live" } | undefined)?.mode ?? d.external?.store.mode ?? "test";
      res.json({
        available: true,
        generatedAt: Date.now(),
        currency: ECONOMICS_CURRENCY,
        invoicingMode: d.invoicing ? (mode === "live" ? "live" : "test") : null,
        basis: {
          contracted: "pactado en contratos firmados o activos",
          billing: "facturación propia, base sin IVA (sin documentos fiscales de Stripe)",
          renewalRisk: `contrato vigente que renueva o vence en ${RISK_DAYS} días o menos sin renovación automática, o con cobros fallidos`,
        },
        companies: buildCompanyEconomics({ companyIds, contracts, totals, now: Date.now() }),
      });
    }),
  );
  // Las mismas métricas para las finanzas (fase 4, Revenue & Margin): null sin servicios externos ni suscripciones
  async function revenueMetricsReport(days: number) {
    if (!d.external && !d.subscriptions) return null;
    const external = await withoutInternalCompanies(d.external ? await d.external.store.list() : [], d.internalTenants, async (id) => (d.crm ? (await d.crm.store.get("companies", id))?.tenantId ?? null : null));
    const events = new Map(await Promise.all(external.map(async (x) => [x.id, await d.external!.store.events(x.id)] as const)));
    let shadow: Parameters<typeof revenueMetrics>[0]["shadow"] = null;
    if (d.subscriptions) {
      const subscriptions = await d.subscriptions.store.list({ status: "active", limit: 1000 });
      shadow = { subscriptions, items: new Map(await Promise.all(subscriptions.map(async (s) => [s.id, await d.subscriptions!.store.items(s.id)] as const))) };
    }
    // Cobros únicos (notas de cobro y cargos) de la ventana, por medio: Stripe, transferencia u otro
    const now = Date.now();
    const charges = d.invoicing?.chargePayments ? await d.invoicing.chargePayments.paidBetween(now - days * 86_400_000, now) : null;
    return revenueMetrics({ external, events, shadow, now, windowDays: days, charges });
  }
  // Tarifas de coste: vigentes, de dónde salen e historial de cambios. Editar exige billing:write, motivo y la versión
  // sobre la que se cambia (dos personas no se pisan). Sin tarifas guardadas, sigue la estimación declarada.
  router.get(
    "/resources/rates",
    requireScope("usage:read"),
    requireScope("billing:read"),
    requireScope("margins:read"),
    wrap(async (_req, res) => {
      const stored = d.costModelStore ? await d.costModelStore.get() : null;
      const a = activeCostModel(stored, d.costModel ?? { model: ESTIMATED_COST_MODEL, error: null });
      res.json({
        editable: !!d.costModelStore,
        origin: a.origin,
        version: a.version ?? 0,
        model: { note: a.model.note, currency: a.model.currency, rates: a.model.rates, sharedMonthlyCents: a.model.sharedMonthlyCents, sharedBasis: a.model.sharedBasis },
        error: a.error,
        updatedBy: stored?.updatedBy ?? null,
        updatedAt: stored?.updatedAt ?? null,
        history: d.costModelStore ? await d.costModelStore.history(20) : [],
      });
    }),
  );
  router.put(
    "/resources/rates",
    requireScope("billing:write"),
    requireScope("margins:read"),
    wrap(async (req, res) => {
      if (!d.costModelStore) return void res.status(501).json({ error: "not_available", message: "Tarifas editables no disponibles: falta la migración 0014 del registro" });
      const b = z.object({ model: costModelInputSchema, expectedVersion: z.number().int().min(0), reason: z.string().trim().min(5).max(300) }).strict().parse(req.body ?? {});
      const a = getAuth(req)!.actor;
      try {
        const saved = await d.costModelStore.save(b.model, { expectedVersion: b.expectedVersion, reason: b.reason, actor: `${a.type}:${a.id}`, now: Date.now() });
        res.json({ version: saved.version, updatedBy: saved.updatedBy, updatedAt: saved.updatedAt });
      } catch (e) {
        if (e instanceof CostModelConflict) return void res.status(409).json({ error: "conflict", message: e.message, currentVersion: e.current });
        throw e;
      }
    }),
  );
  // Costes compartidos de un mes cerrado: carga desde CSV (validada), lectura con desglose y reparto por peticiones.
  // Solo lectura económica interna (como /resources/costs): billing:read + margins:read; la carga, billing:write.
  // Las lecturas admiten además el perfil del CRM (crm:read) sin abrir los costes al perfil comercial (sin margins:read).
  const sharedCostNote = async (modelSharedMonthlyCents: number) => {
    if (!d.sharedCostStore) return null;
    const last = (await d.sharedCostStore.list())[0];
    if (!last) return null;
    return { period: last.period, totalCents: last.totalCents, lineCount: last.lineCount, loadedAt: last.loadedAt, modelSharedMonthlyCents, deltaCents: modelSharedMonthlyCents - last.totalCents };
  };
  const monthPeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
  const sharedCostBody = z
    .object({
      csv: z.string().min(1).max(200_000),
      fileName: z.string().trim().min(1).max(200).optional(),
      expectedTotalCents: z.number().int().min(-100_000_000).max(100_000_000).optional(),
      note: z.string().trim().max(300).optional(),
    })
    .strict();
  router.post(
    "/resources/shared-costs/validate",
    requireScope("billing:read"),
    requireScope("margins:read"),
    wrap(async (req, res) => {
      const b = sharedCostBody.extend({ period: monthPeriodSchema.optional() }).parse(req.body ?? {});
      const v = validateSharedCosts(b.csv, { period: b.period, totalCents: b.expectedTotalCents });
      res.status(v.ok ? 200 : 422).json({ ...v, lines: undefined, fileSha256: sha256Text(b.csv), maxLines: SHARED_COST_MAX_LINES, persisted: false });
    }),
  );
  router.get(
    "/resources/shared-costs/months",
    requireScope("billing:read"),
    requireScope("margins:read"),
    wrap(async (_req, res) => {
      if (!d.sharedCostStore) return void res.json({ available: false, reason: "Costes compartidos por mes no disponibles: falta la migración 0019 del registro", months: [] });
      const { model } = activeCostModel(d.costModelStore ? await d.costModelStore.get() : null, d.costModel ?? { model: ESTIMATED_COST_MODEL, error: null });
      res.json({ available: true, currency: "EUR", model: { sharedMonthlyCents: model.sharedMonthlyCents, sharedBasis: model.sharedBasis, sharedEvidence: model.sharedEvidence ?? null }, months: await d.sharedCostStore.list() });
    }),
  );
  router.get(
    "/resources/shared-costs/months/:period",
    requireScope("billing:read"),
    requireScope("margins:read"),
    wrap(async (req, res) => {
      const period = monthPeriodSchema.parse(req.params.period);
      if (!d.sharedCostStore) return void res.json({ available: false, reason: "Costes compartidos por mes no disponibles: falta la migración 0019 del registro" });
      const m = await d.sharedCostStore.get(period);
      if (!m) throw new RegistryError("not_found", `No hay costes compartidos cargados para ${period}`);
      const { model } = activeCostModel(d.costModelStore ? await d.costModelStore.get() : null, d.costModel ?? { model: ESTIMATED_COST_MODEL, error: null });
      const all = (await d.reader.listTenants()).filter((t) => t.status !== "deleted");
      const name = new Map(all.map((t) => [t.id, t] as const));
      const allocation = await allocateSharedMonth(d.usage, { period, totalCents: m.month.totalCents, basis: model.sharedBasis, tenantIds: all.map((t) => t.id) });
      const { byProvider, byConcept } = breakdownOf(m.lines);
      res.json({
        available: true,
        generatedAt: Date.now(),
        month: m.month,
        lines: m.lines,
        byProvider,
        byConcept,
        model: { sharedMonthlyCents: model.sharedMonthlyCents, sharedBasis: model.sharedBasis, deltaCents: model.sharedMonthlyCents - m.month.totalCents },
        allocation: {
          ...allocation,
          tenants: allocation.tenants.map((t) => ({ ...t, displayName: name.get(t.tenantId)?.displayName ?? t.tenantId, status: name.get(t.tenantId)?.status ?? null })),
        },
        basis: { lines: "facturas del proveedor, importe sin IVA", allocation: allocation.available ? `proporcional al consumo medido de «${model.sharedBasis}» en el mes natural` : "No disponible" },
      });
    }),
  );
  router.put(
    "/resources/shared-costs/months/:period",
    requireScope("billing:write"),
    requireScope("margins:read"),
    wrap(async (req, res) => {
      const period = monthPeriodSchema.parse(req.params.period);
      if (!d.sharedCostStore) return void res.status(501).json({ error: "not_available", message: "Costes compartidos por mes no disponibles: falta la migración 0019 del registro" });
      const b = sharedCostBody.extend({ replace: z.boolean().default(false), reason: z.string().trim().min(5).max(300) }).parse(req.body ?? {});
      const v = validateSharedCosts(b.csv, { period, totalCents: b.expectedTotalCents });
      if (!v.ok || v.period === null) return void res.status(422).json({ error: "invalid_file", message: "El fichero no supera la validación; no se ha cargado nada", ...v, lines: undefined, persisted: false });
      const a = getAuth(req)!.actor;
      try {
        const saved = await d.sharedCostStore.save({ ...v, period: v.period }, { fileName: b.fileName ?? null, fileSha256: sha256Text(b.csv), note: b.note ? `${b.note} · ${b.reason}` : b.reason, actor: `${a.type}:${a.id}`, now: Date.now(), replace: b.replace });
        res.status(saved.status === "created" ? 201 : 200).json({ status: saved.status, month: saved.month, warnings: v.warnings, byProvider: v.byProvider, byConcept: v.byConcept, persisted: saved.status !== "unchanged" });
      } catch (e) {
        if (e instanceof SharedCostMonthExists) return void res.status(409).json({ error: "conflict", message: e.message, period: e.period, currentVersion: e.version });
        throw e;
      }
    }),
  );
  // Anomalías del último día completo frente a los 14 anteriores (solo consumo medido)
  router.get(
    "/resources/anomalies",
    requireScope("usage:read"),
    requireScope("tenants:read"),
    wrap(async (_req, res) => {
      if (!d.usage) return void res.json(notConfigured);
      const usage = d.usage;
      const now = Date.now();
      const day = lastFullMadridDay(now);
      const tenants = (await d.reader.listTenants()).filter((t) => t.status !== "deleted" && t.status !== "archived");
      const anomalies = [];
      for (const t of tenants) anomalies.push(...detectAnomalies(t.id, await dailyUsage(usage, t.id, now - 17 * 86_400_000, now), day).map((x) => ({ ...x, displayName: t.displayName })));
      res.json({ available: true, generatedAt: now, day, reference: "14 días anteriores", watched: WATCHED, anomalies });
    }),
  );
  // Estado de la medición por empresa: cuándo llegó el último dato
  router.get(
    "/resources/collectors",
    requireScope("usage:read"),
    requireScope("tenants:read"),
    wrap(async (_req, res) => {
      if (!d.usage) return void res.json(notConfigured);
      const now = Date.now();
      const tenants = (await d.reader.listTenants()).filter((t) => t.status !== "deleted" && t.status !== "archived");
      const name = new Map(tenants.map((t) => [t.id, t.displayName]));
      const rows = (await collectorStatus(d.usage, tenants.map((t) => t.id), now)).map((r) => ({ ...r, displayName: name.get(r.tenantId) ?? r.tenantId }));
      res.json({
        available: true,
        generatedAt: now,
        staleAfterHours: 3,
        collectors: rows,
        summary: { ok: rows.filter((r) => r.state === "ok").length, stale: rows.filter((r) => r.state === "stale").length, noData: rows.filter((r) => r.state === "no_data").length },
      });
    }),
  );
  // Exportación diaria del consumo medido (CSV, día de Madrid; máximo 92 días; sin datos personales)
  router.get(
    "/resources/export",
    requireScope("usage:read"),
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      if (!d.usage) return void res.json(notConfigured);
      const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
      const q = z.object({ from: day, to: day, tenant: idSchema.optional() }).strict().parse(req.query);
      // Margen de 2 h por la diferencia con Madrid; las filas se filtran después por su día de Madrid
      const from = Date.parse(`${q.from}T00:00:00Z`) - 2 * 3_600_000;
      const to = Date.parse(`${q.to}T00:00:00Z`) + 86_400_000;
      if (!Number.isFinite(from) || !Number.isFinite(to) || q.to < q.from) return void res.status(400).json({ error: "invalid_input", message: "Periodo no válido" });
      if (to - from > 93 * 86_400_000) return void res.status(400).json({ error: "invalid_input", message: "Como máximo 92 días por exportación" });
      const all = (await d.reader.listTenants()).filter((t) => t.status !== "deleted");
      if (q.tenant && !all.some((t) => t.id === q.tenant)) throw new RegistryError("not_found", "Tenant no encontrado");
      const ids = q.tenant ? [q.tenant] : all.map((t) => t.id);
      const lines = (await exportDailyCsv(d.usage, ids, from, to)).split("\r\n");
      const csv = lines.filter((l, i) => i === 0 || l === "" || (l.split(",")[2] >= q.from && l.split(",")[2] <= q.to)).join("\r\n");
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="consumo-${q.from}-${q.to}.csv"`);
      res.send(csv);
    }),
  );
  // Política de exceso de cuota vigente (qué pasa al aviso y al límite; la suspensión nunca es automática)
  router.get("/resources/policy", requireScope("usage:read"), (_req, res) => void res.json(OVERAGE_POLICY));
  if (d.commerceCircuits) {
    const circuits = d.commerceCircuits;
    router.get("/commerce/circuits", requireScope("ops:read"), (_req, res) => void res.json(circuits()));
  }
  // Consumo de la propia empresa para su panel (solo lectura, mismo token que la compra)
  router.use("/commerce", createPanelUsageRouter({ quotas: d.quotas, usage: d.usage, defaults: quotaDefaults }));

  // Diagnóstico de una empresa (registro, dominios, BD de la empresa, esquema, licencias): solo operadores
  router.get(
    "/tenants/:id/diagnostics",
    requireScope("ops:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const expectedSchemaVersion = (d.schemaMigrations ?? tenantMigrations)().at(-1);
      const out = await diagnoseTenant({ reader: d.reader, registry: d.registry, entitlements: d.entitlements, quotas: d.quotas, expectedSchemaVersion, heldSchemaVersions: heldTenantMigrations() }, id);
      if (!out.ok) opsLog("warn", "Diagnostics", "tenant_not_healthy", { tenantId: id, failed: out.checks.filter((c) => !c.ok).map((c) => c.name) });
      res.json(out);
    }),
  );

  // Tareas en segundo plano del Core por empresa (solo lectura): cortocircuitos y ejecuciones colgadas. Viajan con el
  // estado técnico de la empresa (acción `modules` del canal interno), sin acción firmada nueva.
  // Sin `tenant`, todas las empresas con panel (4 a la vez); con `?all=1`, también las que solo acumulan fallos.
  router.get(
    "/jobs/circuits",
    requireScope("ops:read"),
    wrap(async (req, res) => {
      const only = typeof req.query.tenant === "string" ? idSchema.parse(req.query.tenant) : null;
      const a = getAuth(req)!.actor;
      const view = await collectJobCircuits({ client: d.tenantAccess?.client ?? null, listTenants: () => d.reader.listTenants(), operator: `${a.type}:${a.id}`, only, onlyOpen: req.query.all !== "1" });
      res.json(view.available ? view : { available: false, circuits: [], hung: {}, unreachable: [] });
    }),
  );

  // Supervisión de WhatsApp IA por empresa (solo lectura, sin secretos): licencia, conexión con Meta, webhook, mensajería,
  // proveedor de IA y créditos. Viaja con el estado técnico de la empresa (acción `modules` del canal interno).
  router.get(
    "/whatsapp/health",
    requireScope("ops:read"),
    wrap(async (req, res) => {
      const only = typeof req.query.tenant === "string" ? idSchema.parse(req.query.tenant) : null;
      const a = getAuth(req)!.actor;
      const view = await collectWhatsappSupervision({ client: d.tenantAccess?.client ?? null, listTenants: () => d.reader.listTenants(), operator: `${a.type}:${a.id}`, only });
      res.json(view);
    }),
  );

  // Integraciones de la empresa sin secretos (ficha 360°): proveedor, campos configurados y obligatorios que faltan
  const integrationRows = d.integrationRows ?? mysqlIntegrationRows((id) => d.registry.getActiveDsn(id), (dsn) => mysql.createConnection({ uri: dsn, connectTimeout: 5_000 }));
  router.get(
    "/tenants/:id/integrations",
    requireScope("tenants:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      const t = await d.reader.getTenant(id);
      if (!t || t.status === "deleted") throw new RegistryError("not_found", "Tenant no encontrado");
      const rows = ["provisioning", "archived", "deleting"].includes(t.status) ? null : await integrationRows(id).catch(() => null);
      if (!rows) return void res.json({ tenantId: id, available: false, reason: "No se pudo consultar la base de la empresa", integrations: [] });
      // Estado real desde el Core (comprobaciones y sincronizaciones registradas en la base de la empresa)
      let health: IntegrationHealth[] | null = null;
      let healthAvailable = false;
      if (d.tenantAccess) {
        const a = getAuth(req)!.actor;
        const r = await d.tenantAccess.client.call({ tenantId: id, act: "integrations", operator: `${a.type}:${a.id}` }).catch(() => null);
        const h = r?.status === 200 ? (r.body.integrations as { available?: boolean; providers?: IntegrationHealth[] } | undefined) : undefined;
        if (h?.available) {
          health = h.providers ?? [];
          healthAvailable = true;
        }
      }
      res.json({ tenantId: id, available: true, healthAvailable, integrations: integrationStatus(rows, health) });
    }),
  );
  // Comprobación de una integración AHORA, de solo lectura y con las credenciales de la empresa (nunca vistas aquí)
  if (d.tenantAccess) {
    const access = d.tenantAccess;
    router.post(
      "/tenants/:id/integrations/:provider/check",
      requireScope("support:write"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        const provider = z.string().regex(/^[a-z][a-z_]{1,31}$/).parse(req.params.provider);
        const b = z.object({ reason: z.string().trim().min(5).max(300) }).strict().parse(req.body ?? {});
        const t = await d.reader.getTenant(id);
        if (!t || t.status === "deleted" || t.status === "deleting") throw new RegistryError("not_found", "Tenant no encontrado");
        const a = getAuth(req)!.actor;
        const r = await access.client.call({ tenantId: id, act: "integration_check", prv: provider, operator: `${a.type}:${a.id}` });
        const ok = r.status === 200;
        const check = ok ? (r.body.check as { outcome: string; message: string }) : null;
        await d.registry.recordEvent(id, actor(req), "integration.check", { provider, reason: b.reason, result: ok ? check!.outcome : String(r.body.error ?? r.status) });
        if (!ok) return void res.status(r.status === 503 ? 503 : r.status === 404 ? 404 : 409).json({ error: r.body.error ?? "check_failed", message: String(r.body.message ?? "No se pudo comprobar") });
        res.json({ tenantId: id, provider, ...check });
      }),
    );
  }

  // Versiones de esquema: la última migración de empresa de este código frente a la aplicada en cada una
  router.get(
    "/platform/versions",
    requireScope("tenants:read"),
    wrap(async (_req, res) => {
      const known = (d.schemaMigrations ?? tenantMigrations)();
      const latest = known.at(-1) ?? null;
      const tenants = (await d.reader.listTenants())
        .filter((t) => t.status !== "deleted")
        .map((t) => ({ tenantId: t.id, displayName: t.displayName, status: t.status, schemaVersion: t.schemaVersion ?? null, state: schemaState(t.schemaVersion ?? null, latest, known), pending: pendingCount(t.schemaVersion ?? null, known) }));
      const n = (st: string) => tenants.filter((t) => t.state === st).length;
      res.json({ tenantSchema: { latest, available: known.length }, summary: { upToDate: n("up_to_date"), behind: n("behind"), ahead: n("ahead"), unknown: n("unknown") }, tenants });
    }),
  );

  // Copias de seguridad (inventario del registro, migración 0010): solo lectura para operadores
  if (d.backups) {
    const bk = d.backups;
    const maxAge = bk.maxAgeMs ?? 36 * 3_600_000;
    const view = (r: BackupRecord) => ({
      id: r.id,
      status: r.status,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      durationMs: r.durationMs,
      serverAlias: r.serverAlias,
      schemaVersion: r.schemaVersion,
      bytes: r.bytes,
      sha256: r.sha256,
      keyId: r.keyId,
      storage: r.storageKind,
      location: r.location,
      tables: r.tablesCount,
      rows: r.rowsCount,
      error: r.error,
    });
    router.get(
      "/backups",
      requireScope("ops:read"),
      wrap(async (_req, res) => {
        const now = Date.now();
        const [tenants, latest, okTenant, okRegistry, okCrm] = await Promise.all([
          d.reader.listTenants(),
          bk.inventory.latestAttempts(),
          bk.inventory.lastSuccess("tenant"),
          bk.inventory.lastSuccess("registry"),
          bk.inventory.lastSuccess("crm"),
        ]);
        const lastOf = (kind: string, id: string) => latest.find((r) => r.targetKind === kind && r.targetId === id) ?? null;
        const row = (kind: string, id: string, lastOk: number | undefined) => {
          const last = lastOf(kind, id);
          return {
            lastSuccessAt: lastOk ?? null,
            ageHours: lastOk ? Math.round(((now - lastOk) / 3_600_000) * 10) / 10 : null,
            fresh: !!lastOk && now - lastOk <= maxAge,
            lastAttempt: last ? view(last) : null,
            lastError: last?.status === "failed" ? last.error : null,
          };
        };
        const rows = tenants
          .filter((t) => (BACKUP_TENANT_STATUSES as readonly string[]).includes(t.status))
          .map((t) => ({ tenantId: t.id, displayName: t.displayName, status: t.status, ...row("tenant", t.id, okTenant[t.id]) }))
          .sort((a, b) => Number(a.fresh) - Number(b.fresh) || (a.lastSuccessAt ?? 0) - (b.lastSuccessAt ?? 0) || a.tenantId.localeCompare(b.tenantId));
        // Destino secundario: por empresa, última copia correcta y último intento (solo si hay datos)
        let secondary: Record<string, unknown> | null = null;
        if (bk.copies) {
          const [okSec, lastSec] = await Promise.all([bk.copies.lastSuccess("secondary", "tenant"), bk.copies.latestAttempts("secondary")]);
          if (lastSec.length) {
            const secMax = bk.secondaryMaxAgeMs ?? maxAge;
            const perTenant = rows.map((r) => {
              const at = okSec[r.tenantId];
              const last = lastSec.find((x) => x.targetKind === "tenant" && x.targetId === r.tenantId);
              return { tenantId: r.tenantId, lastSuccessAt: at ?? null, fresh: !!at && now - at <= secMax, lastStatus: last?.status ?? null, lastError: last?.status === "failed" ? last.error : null };
            });
            secondary = {
              maxAgeHours: secMax / 3_600_000,
              summary: {
                fresh: perTenant.filter((t) => t.fresh).length,
                stale: perTenant.filter((t) => !t.fresh && t.lastSuccessAt).length,
                never: perTenant.filter((t) => !t.lastSuccessAt).length,
                lastAttemptFailed: lastSec.filter((x) => x.status === "failed").length,
              },
              tenants: perTenant,
            };
          }
        }
        res.json({
          generatedAt: now,
          maxAgeHours: maxAge / 3_600_000,
          secondary,
          summary: {
            tenants: rows.length,
            fresh: rows.filter((r) => r.fresh).length,
            stale: rows.filter((r) => !r.fresh && r.lastSuccessAt).length,
            never: rows.filter((r) => !r.lastSuccessAt).length,
            lastAttemptFailed: rows.filter((r) => r.lastAttempt?.status === "failed").length,
          },
          platform: { registry: row("registry", "registry", okRegistry.registry), crm: row("crm", "crm", okCrm.crm) },
          tenants: rows,
        });
      }),
    );
    router.get(
      "/tenants/:id/backups",
      requireScope("ops:read"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        const limit = z.coerce.number().int().min(1).max(500).default(50).parse(req.query.limit ?? undefined);
        const [copies, files, okList] = await Promise.all([
          bk.inventory.list({ targetKind: "tenant", targetId: id, limit }),
          bk.inventory.list({ targetKind: "files", targetId: id, limit: 10 }),
          bk.inventory.list({ targetKind: "tenant", targetId: id, status: "ok", limit: 1 }),
        ]);
        const lastOk = okList[0] ?? null;
        res.json({
          tenantId: id,
          lastSuccessAt: lastOk?.finishedAt ?? null,
          fresh: !!lastOk?.finishedAt && Date.now() - lastOk.finishedAt <= maxAge,
          backups: copies.map(view),
          files: files.map(view),
        });
      }),
    );
  }

  router.get(
    "/platform/db-monitor",
    (req, res, next) => {
      const auth = getAuth(req);
      if (auth?.actor.type !== "operator" || auth.operator?.operator.role !== "superadmin") return void res.status(403).json({ error: "forbidden" });
      next();
    },
    wrap(async (req, res) => {
      const limit = z.coerce.number().int().min(1).max(1440).default(240).parse(req.query.limit);
      res.json({ available: !!d.dbMonitors?.length, servers: (d.dbMonitors ?? []).map((m) => m.snapshot(limit)) });
    }),
  );

  if (d.ops) {
    const ops = d.ops;
    router.get(
      "/incidents",
      requireScope("ops:read"),
      wrap(async (req, res) => {
        const status = z.enum(["open", "acknowledged", "resolved"]).optional().parse(req.query.status);
        const tenantId = idSchema.optional().parse(req.query.tenantId);
        res.json({ incidents: await ops.incidents.list({ status, tenantId, limit: 200 }) });
      }),
    );
    router.post(
      "/incidents/:id/ack",
      requireScope("ops:write"),
      wrap(async (req, res) => {
        res.json({ incident: await ops.incidents.acknowledge(z.coerce.number().int().positive().parse(req.params.id), getAuth(req)!.actor.id) });
      }),
    );
    router.post(
      "/incidents/:id/resolve",
      requireScope("ops:write"),
      wrap(async (req, res) => {
        res.json({ incident: await ops.incidents.resolve(z.coerce.number().int().positive().parse(req.params.id), getAuth(req)!.actor.id) });
      }),
    );
    if (ops.runAlerts) {
      router.post(
        "/alerts/run",
        requireScope("ops:write"),
        // null: ya había una evaluación en curso (no se lanzan dos a la vez)
        wrap(async (_req, res) => {
          const r = await ops.runAlerts!();
          res.json(r ?? { skipped: true, reason: "Ya hay una evaluación en curso" });
        }),
      );
    }
    // Estado del motor de alertas: si está programado, cada cuánto, la última evaluación y su último error
    router.get(
      "/alerts/status",
      requireScope("ops:read"),
      wrap(async (_req, res) => void res.json(ops.alertStatus ? { available: true, ...ops.alertStatus() } : { available: false })),
    );
  }

  if (d.crm) {
    const onboarding =
      d.provisioning && d.platformDomain
        ? new CrmOnboarding({
            store: d.crm.store,
            crm: d.crm.service,
            provisioning: d.provisioning,
            registry: d.reader,
            billing: d.billing,
            platformDomain: d.platformDomain,
            deliverInvite: d.tenantAccess ? (tenantId, adminEmail, a) => deliverAdminInvite(d.tenantAccess!.client, { tenantId, adminEmail, operator: `${a.type}:${a.id}` }) : undefined,
          })
        : undefined;
    courtesyRef.onboarding = onboarding;
    // Responsables posibles: operadores activos con permisos de escritura en el CRM
    const ops = d.operators;
    const assignees = ops
      ? async () =>
          (await ops.list())
            .filter((o) => o.status === "active" && ["superadmin", "admin", "sales"].includes(o.role))
            .map((o) => ({ value: o.displayName, label: o.displayName }))
      : undefined;
    const crmQuote = webAdmin ? async (r: QuoteRequest) => quote(quoteCatalogFromSite(await webAdmin!.site("published")), r) : undefined;
    const knownTenants = async () => new Set((await d.reader.listTenants()).filter((t) => t.status !== "deleted").map((t) => t.id));
    if (leadNotices) router.use("/crm/lead-notices", createLeadNoticesRouter(leadNotices));
    if (adminAlerts) router.use("/admin-alerts", createAdminAlertsRouter(adminAlerts));
    if (d.dataRequests) router.use("/data-requests", createDataRequestsRouter(d.dataRequests));
    // Fase 4: las métricas comerciales se consumen con las mismas funciones que /revenue/metrics y /resources/profitability
    if (d.finance) router.use("/finance", createFinanceRouter(d.finance, d.financeOps, d.financeStripe, d.financeTax, d.financeAnalysis, { metrics: () => revenueMetricsReport(30), profitability: (days) => profitabilityReport(days, undefined) }, !!d.financeFiscal, d.financeBankRules));
    // Centro de envíos y consentimiento por contacto (antes del router del CRM: /crm/contacts/:id/consent)
    if (d.communications) router.use(createCommunicationsRouter(d.communications));
    router.use(
      "/crm",
      createCrmRouter(d.crm.service, d.crm.store, { billing: d.billingStore, onboarding, requests: webRequests, assignees, quote: crmQuote, knownTenants, noticeSummaries: leadNotices ? (ids) => leadNotices.summaries(ids) : undefined }),
    );
  }

  if (webAdmin && d.web?.media) router.use("/web/media", createMediaAdminRouter(new MediaService({ store: d.web.media, web: d.web.store })));
  if (webAdmin && d.web?.events) router.use("/web/marketplace-stats", createPanelStatsRouter(d.web.events));
  if (webAdmin) {
    router.use(
      "/web",
      createWebAdminRouter(webAdmin, {
        previewSecret: d.publicIntake?.secret,
        refs: async () => ({
          modules: BUILTIN_MODULES.map((m) => ({ id: m.id, name: m.name, kind: m.kind, includedInBase: !!m.includedInBase })),
          plans: billingCatalog()?.plans.map((p) => ({ id: p.id, name: p.name })) ?? null,
          metrics: Object.values(Metrics),
        }),
      }),
    );
  }

  if (d.subscriptions && d.crm && d.web) {
    const crmPort = crmFromStore(d.crm.store);
    // Uso real para no bajar ampliaciones por debajo de lo usado: sedes, aquí; usuarios y almacenamiento los aporta la empresa (PR 3)
    const orgStore = d.organization;
    const svc = new ContractSubscriptionService({
      store: d.subscriptions.store,
      catalog: catalogFromWebStore(d.web.store),
      crm: crmPort,
      now: d.subscriptions.now,
      usage: {
        of: async (tenantId, metric) => {
          if (metric === "sites" && orgStore) return (await orgStore.sites(tenantId)).filter((x) => x.status === "active").length;
          // Usuarios y almacenamiento: lo que declara la propia empresa (registro 0013); sin dato, null
          const used = d.limits ? (await d.limits.usage(tenantId)).find((u) => u.metric === (metric === "storage_gb" ? "storage_bytes" : metric)) : undefined;
          if (!used) return null;
          return metric === "storage_gb" ? Math.ceil(used.used / 1024 ** 3) : used.used;
        },
      },
      // Precio de contrato (I-10): nunca en una suscripción cobrada por Stripe, por pagos verificados o por enlace
      stripeBilled: async (sid) => {
        if (!d.orders) return false;
        if ((await subscriptionBilling(d.orders.store, sid)).source === "stripe") return true;
        const orders = new Set((await d.orders.store.list({ subscriptionId: sid, limit: 50 })).map((o) => o.id));
        if (!d.stripe || !orders.size) return false;
        const sub = await d.subscriptions?.store.get(sid);
        for (const id of sub ? await d.stripe.store.subscriptionsOfCompany(sub.companyId) : []) if (orders.has((await d.stripe.store.subscription(id))?.orderId ?? -1)) return true;
        return false;
      },
    });
    let customTermsOfTenant: ReturnType<typeof tenantTermsReader> | null = null;
    // Estado de cobro de la contratación (se enlaza más abajo, cuando existe el cobro de condiciones personalizadas)
    let contractingStageOf: ((subscriptionId: number) => Promise<import("../commercialTerms/stripeBilling").ContractingStage | null>) | null = null;
    // Condiciones comerciales personalizadas: antes del router de suscripciones (que responde 404 a lo que no conoce)
    const orderStoreForTerms = d.orders?.store;
    let termsBilling: TermsBillingService | null = null;
    let termsLicences: TermsLicences | null = null;
    let platformAfterPayment: PlatformActivationDeps | null = null;
    // Avisos internos a Dirección (administracion@bigelephant.es): idempotentes por hecho de negocio, nunca frenan el cobro
    const billingNotifier =
      d.mail?.platform && d.subscriptions?.store && d.crm
        ? createBillingNotifier({
            subscriptions: d.subscriptions.store as never,
            crmStore: d.crm.store as never,
            billing: { plan: (sid) => termsBilling!.plan(sid) },
            send: (k, t, l) => d.mail!.platform!.billingNotice(k, t, l),
            crmUrl: process.env.CP_CRM_URL || undefined,
          })
        : undefined;
    const commercialTerms = d.subscriptions.terms
      ? new CommercialTermsService({
          store: d.subscriptions.terms,
          subscriptions: svc,
          subscriptionStore: d.subscriptions.store,
          catalog: catalogFromWebStore(d.web.store),
          crm: crmPort,
          now: d.subscriptions.now,
          // Una suscripción que YA cobra Stripe por el circuito ordinario (un pedido con pagos verificados) nunca admite
          // condiciones personalizadas, tampoco con su cobro encendido: ese cobro solo alcanza a las suscripciones que un
          // operador pone a cobrar de forma expresa (`stripeBilling.ts`), nunca a las de los clientes ordinarios
          stripeBilled: orderStoreForTerms ? async (sid) => (await subscriptionBilling(orderStoreForTerms, sid)).source === "stripe" : undefined,
          // Con el cobro abierto, cada cambio de lo contratado se lleva a Stripe (sin él, no hace nada)
          // y se aplican las licencias de los productos del acuerdo (si la suscripción o su empresa tienen plataforma)
          afterChange: async (sid, actor) => {
            await termsLicences?.afterChange(sid, actor);
            await termsBilling?.syncIfOpen(sid);
          },
        })
      : null;
    // Contrato y aceptación del cliente: mismo circuito y misma tabla de aceptaciones que los servicios externos
    const termsAcceptance =
      commercialTerms && d.subscriptions.terms && d.external
        ? new TermsAcceptanceService({
            terms: commercialTerms,
            termsStore: d.subscriptions.terms,
            subscriptions: svc,
            subscriptionStore: d.subscriptions.store,
            crm: d.crm.service,
            crmStore: d.crm.store,
            acceptances: d.external.store,
            url: `${d.external.urls.acceptance}/condiciones`,
            ipSalt: d.external.ipSalt,
            now: d.subscriptions.now,
            // El contrato sale por el correo de plataforma; el enlace se guarda cifrado si está la migración 0051
            mail: d.mail?.platform?.termsAcceptanceMail() ?? null,
            notice: billingNotifier,
            links: d.termsAcceptance?.links ?? null,
            logo: d.termsAcceptance?.logo,
            // Condiciones aceptadas con un producto Net de sector: expediente de implantación (idempotente)
            // Solo lo NUEVO de este acuerdo: lo que ya estaba en un acuerdo anterior de la empresa no abre otro expediente
            onActivated: async ({ terms, subscriptionId, contractId }) => {
              if (!paidNet.run || !d.subscriptions?.terms) return;
              const added = addedByTerms(terms, await d.subscriptions.terms.list({ companyId: terms.companyId, status: ["active", "scheduled", "superseded", "expired"] }));
              await paidNet.run.fromTerms({ companyId: terms.companyId, contractId, subscriptionId, productKeys: added, reference: `condiciones #${terms.id}` });
              // Connect asistido: sus licencias esperan la implantación; el expediente (idempotente) las activa al iniciarse
              await paidNet.run.assistedFromTerms({ companyId: terms.companyId, contractId, subscriptionId, productKeys: added, reference: `condiciones #${terms.id}` });
            },
            // Condiciones aceptadas sobre una suscripción en prueba: termina la prueba, se convierte su registro y se
            // aplican las licencias del acuerdo (sin cobro: modo sombra)
            trials: d.trials
              ? ((ts) => ({ byTenant: (tenantId: string) => ts.store.byTenant(tenantId), convert: (id: number, v: number, sid: number, actor: string) => new TrialService({ store: ts.store, subscriptions: d.subscriptions!.store, now: d.subscriptions!.now, limits: ts.limits, blockedDomains: ts.blockedDomains }).convert(id, v, sid, actor) }))(d.trials)
              : null,
            licences: { afterChange: async (sid, actor) => termsLicences?.afterChange(sid, actor) },
          })
        : null;
    if (termsAcceptance && d.trialConclusion) d.trialConclusion.concludeDue = (o) => termsAcceptance.concludeDue(o);
    if (termsAcceptance) {
      router.use(createTermsAcceptanceRouter(termsAcceptance));
      publicTermsAcceptance = createTermsPublicAcceptanceRouter(termsAcceptance);
    }
    // Alta de la plataforma tras el pago de unas condiciones aceptadas (con el alta del orquestador, sin lógica nueva de cobro)
    if (d.subscriptions.terms && d.provisioning && d.platformDomain) {
      platformAfterPayment = {
        subscriptions: { get: (id) => d.subscriptions!.store.get(id), linkTenant: (id, input, actor) => svc.linkTenant(id, input, actor) },
        terms: d.subscriptions.terms,
        crmStore: d.crm.store as unknown as PlatformActivationDeps["crmStore"],
        platform: createContractActivation({ provisioning: d.provisioning, platformDomain: d.platformDomain, actor: { type: "crm", id: "terms-payment" }, notifyWelcome: d.mail?.platform?.assistedWelcome(), stripeCustomers: () => d.stripe?.store }),
        afterChange: async (sid, actor) => termsLicences?.afterChange(sid, actor),
        // Primer cobro verificado: contratación vinculada en Stripe con una factura pagada (nunca por la sola aceptación)
        paymentVerified: async (sid) => {
          const row = await d.subscriptions?.termsBilling?.store?.bySubscription(sid);
          return !!row && !!row.linkedAt && !!row.lastPaidInvoiceId && ["active", "past_due", "suspended", "cancel_scheduled"].includes(row.status);
        },
        now: d.subscriptions.now,
      };
      router.use(createPlatformActivationRouter(platformAfterPayment));
    }
    if (commercialTerms) {
      router.use(
        createCommercialTermsRouter(commercialTerms, {
          release: termsAcceptance ? (id, input, actor) => termsAcceptance.releaseForCancel(id, input, actor) : undefined,
        }),
      );
    }
    // Cobro en Stripe de condiciones personalizadas: las rutas existen siempre; sin interruptor no llaman a Stripe
    if (commercialTerms && d.subscriptions.terms) {
      const tb = d.subscriptions.termsBilling;
      termsBilling = new TermsBillingService({ enabled: tb?.enabled === true, gateway: tb?.gateway ?? null, link: tb?.link, settle: (sid) => commercialTerms.settleDue(sid), termsStore: d.subscriptions.terms, subscriptionStore: d.subscriptions.store, now: d.subscriptions.now });
      router.use(createTermsBillingRouter(termsBilling));
    }
    // Lo que la empresa ve de sus condiciones (solo lectura, con la presentación elegida): lo usa «Mi plan»
    customTermsOfTenant = commercialTerms && d.subscriptions.terms ? tenantTermsReader(commercialTerms, d.subscriptions.terms, d.subscriptions.store, d.subscriptions.now ?? Date.now, (sid) => (contractingStageOf ? contractingStageOf(sid) : Promise.resolve(null))) : null;
    // Antes de calcular un periodo se resuelve el fin de las condiciones temporales (tarifa oficial vigente ese día)
    const shadowBilling = new ShadowBillingService({
      store: d.subscriptions.store,
      crm: crmPort,
      now: d.subscriptions.now,
      settle: commercialTerms
        ? async (sid) => {
            const out = await commercialTerms.settleDue(sid);
            // Prueba → pago al instante efectivo pactado (idempotente; solo actúa si el acuerdo aceptado ya está en vigor)
            await termsAcceptance?.concludeDue({ subscriptionId: sid }).catch(() => undefined);
            return out;
          }
        : undefined,
      // Licencias pendientes de plataforma o fallidas: se reintentan al REGISTRAR una simulación, nunca al consultar
      onSimulate: async (sid) => termsLicences?.retryIfPending(sid),
    });
    if (d.capabilities) {
      // Licencias por capacidad: Elephant Control es la autoridad técnica. Antes del router de
      // suscripciones (que responde 404 a lo que no conoce).
      const licensing = new LicensingService({
        capabilities: d.capabilities,
        subscriptions: d.subscriptions.store,
        crm: crmPort,
        catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")),
        now: d.subscriptions.now,
        limits: d.limits,
        events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined,
      });
      // Licencias de las suscripciones con condiciones personalizadas: automáticas al entrar en vigor el acuerdo y al
      // recibir la empresa su plataforma; a mano, desde el CRM
      if (commercialTerms && d.subscriptions.terms) {
        const crmCompanies = d.crm.store;
        termsLicences = new TermsLicences({
          auto: d.subscriptions.termsLicences?.auto !== false,
          licensing,
          // Límites y cupos del acuerdo (plan + ampliaciones): se fijan a la vez que las capacidades
          limits: d.limits,
          capabilities: d.capabilities,
          subscriptions: svc,
          subscriptionStore: d.subscriptions.store,
          termsStore: d.subscriptions.terms,
          companyTenant: async (companyId) => ((await crmCompanies.get("companies", companyId)) as { tenantId?: string | null } | null)?.tenantId ?? null,
          // Connect asistido pendiente de implantación: su expediente (idempotente), venga de donde venga la activación
          onPendingSetup: async ({ subscriptionId, companyId, contractId, productKeys, termsId }) => paidNet.run?.assistedFromTerms({ companyId, contractId, subscriptionId, productKeys, reference: `condiciones #${termsId}` }),
          now: d.subscriptions.now,
        });
        router.use(createTermsLicencesRouter(termsLicences));
        const licences = termsLicences;
        onCompanyOnboarded = (companyId, actor) => licences.companyOnboarded(companyId, actor);
      }
      // «Asignar plan o complemento» sin cargo: mismo catálogo y misma alta de plataforma; sin Stripe ni facturas
      if (d.courtesy) {
        const crmStore = d.crm.store;
        const crmService = d.crm.service;
        const subsStore = d.subscriptions.store;
        const termsStore = d.subscriptions.terms;
        const onboarding = courtesyRef.onboarding;
        courtesyRef.service = new CourtesyService({
          store: d.courtesy,
          capabilities: d.capabilities,
          limits: d.limits,
          catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")),
          crm: {
            company: async (id) => {
              const c = await crmStore.get("companies", id);
              return c ? { id: c.id, name: c.name, status: c.status, tenantId: c.tenantId ?? null } : null;
            },
            admins: async (companyId) =>
              (await crmStore.list("contacts", { companyId }, { limit: 200 })).flatMap((c) => (c.status === "active" && c.email ? [{ id: c.id, name: c.name, email: c.email }] : [])),
            log: async (companyId, text, author) => void (await crmService.log("company", companyId, "note", text, author)),
          },
          platform: onboarding
            ? {
                check: (tenantId, companyId) => onboarding.check(tenantId, companyId),
                onboard: async (companyId, input, actor) => {
                  const r = await onboarding.onboard(companyId, input, actor);
                  // La empresa acaba de recibir plataforma: sus condiciones aceptadas (si las hay) aplican sus licencias
                  if (r.status === "completed") await onCompanyOnboarded?.(companyId, `${actor.type}:${actor.id}`);
                  return r;
                },
              }
            : undefined,
          suggestTenantId: slugifyTenantId,
          audit: (tenantId, actor, action, details) => d.registry.recordEvent(tenantId, actor, action, details),
          subscriptions: {
            get: (id) => subsStore.get(id),
            // Partidas de la suscripción y, con condiciones personalizadas, las del acuerdo en vigor
            items: async (id) => {
              const items = (await subsStore.items(id)).map((i) => ({ productKey: i.productKey, effectiveFrom: i.effectiveFrom, effectiveTo: i.effectiveTo }));
              const agreed = termsStore ? (await termsStore.list({ subscriptionId: id })).filter((t) => t.status === "active") : [];
              return [...items, ...agreed.flatMap((t) => t.lines.flatMap((l) => (l.productKey ? [{ productKey: l.productKey, effectiveFrom: 0, effectiveTo: null }] : [])))];
            },
          },
          now: d.subscriptions.now,
        });
        router.use(createCourtesyRouter(courtesyRef.service));
      }
      if (d.dataSources) {
        router.use(createDataSourcesRouter({ service: new DataGrantService(d.dataSources), store: d.dataSources, sources: () => d.dataSourceDescriptors ?? SOURCE_DESCRIPTORS, tenantExists: async (tid) => !!(await d.reader.getTenant(tid)), audit: (tenantId, actor, action, details) => d.registry.recordEvent(tenantId, actor, action, details) }));
      }
      if (d.internalTenants) {
        const internalSvc = new InternalTenantService({ store: d.internalTenants, tenants: d.reader, audit: (tenantId, actor, action, details) => d.registry.recordEvent(tenantId, actor, action, details) });
        // La activación directa reutiliza el sistema de cortesías y el catálogo publicado: sin ellos solo hay designación
        const activation = courtesyRef.service && webAdmin ? new InternalActivationService({ designations: d.internalTenants, courtesy: courtesyRef.service, catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")),
          // Estado real de los conectores (el mismo que ve la ficha de integraciones); sin canal con el Core no se comprueba nada
          health: d.tenantAccess
            ? async (tenantId) => {
                const r = await d.tenantAccess!.client.call({ tenantId, act: "integrations", operator: "system:mi-big-elephant" }).catch(() => null);
                const h = r?.status === 200 ? (r.body.integrations as { available?: boolean; providers?: IntegrationHealth[] } | undefined) : undefined;
                return h?.available ? (h.providers ?? []) : null;
              }
            : undefined,
        }) : undefined;
        const corpSecret = d.corporateSecret; // específico: nunca se reutiliza el de soporte delegado
        const corpServices: CorporateServices | undefined =
          d.operators && d.internalCapabilities
            ? {
                caps: d.internalCapabilities,
                operators: d.operators,
                budgets: d.internalBudgets,
                record: (tenantId, actor, action, details) => d.registry.recordEvent(tenantId, actor as never, action, details),
                alerts: d.internalAlerts,
                resources:
                  d.usage && d.internalBudgets
                    ? resourcesProvider({
                        usage: d.usage,
                        quotas: d.quotas,
                        quotaDefaults,
                        budgets: d.internalBudgets,
                        costModel: async () => activeCostModel(d.costModelStore ? await d.costModelStore.get() : null, d.costModel ?? { model: ESTIMATED_COST_MODEL, error: null }).model,
                        allTenantIds: async () => (await d.reader.listTenants()).filter((x) => x.status !== "deleted").map((x) => x.id),
                        thresholds: d.internalAlerts ? async (id) => d.internalAlerts!.prefs.getTenant(id) : undefined,
                        commercialEquivalent: activation ? (id) => activation.commercialEquivalent(id) : undefined,
                      })
                    : undefined,
              }
            : undefined;
        router.use(
          createInternalTenantsRouter(
            internalSvc,
            activation,
            corpSecret
              ? {
                  secret: corpSecret,
                  origin: d.corporateOrigin,
                  primaryDomain: async (id) => pickEntryDomain(await d.reader.listDomains(id)),
                  record: (tenantId, actor, action, details) => d.registry.recordEvent(tenantId, actor as never, action, details),
                }
              : undefined,
            corpServices,
          ),
        );
      }
      const licErr = (res: express.Response, e: unknown) => {
        if (e instanceof LicensingError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_state" ? 409 : 400).json({ error: e.code, message: e.message });
        throw e;
      };
      const subId = z.coerce.number().int().positive();
      const licBody = z.object({ activate: z.boolean().default(true), reason: z.string().trim().max(300).optional() }).strict();
      router.post(
        "/subscriptions/:id/licences/preview",
        requireScope("subscriptions:read"),
        wrap(async (req, res) => {
          const b = licBody.parse(req.body ?? {});
          try {
            res.json(await licensing.preview(subId.parse(req.params.id), { activate: b.activate }));
          } catch (e) {
            licErr(res, e);
          }
        }),
      );
      router.post(
        "/subscriptions/:id/licences/apply",
        requireScope("subscriptions:write"),
        requireScope("entitlements:write"),
        wrap(async (req, res) => {
          const b = licBody.parse(req.body ?? {});
          const a = getAuth(req)!.actor;
          try {
            res.json(await licensing.apply(subId.parse(req.params.id), { activate: b.activate, actor: `${a.type}:${a.id}`, reason: b.reason ?? null }));
          } catch (e) {
            licErr(res, e);
          }
        }),
      );
      router.get(
        "/tenants/:id/capabilities",
        requireScope("tenants:read"),
        wrap(async (req, res) => {
          const id = idSchema.parse(req.params.id);
          if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
          const [capabilities, events] = await Promise.all([licensing.list(id), licensing.events(id)]);
          res.json({ capabilities, events });
        }),
      );
      // De dónde sale cada acceso (plan, compra, concesión sin cargo, equipo, prueba): solo lectura, para las fichas
      const originStore = d.subscriptions.store;
      const originTerms = d.subscriptions.terms;
      const originCrm = d.crm.store;
      readAccess = async (id: string) => {
        const now = accessClock();
        const company = ((await originCrm.list("companies", { tenantId: id }, { limit: 1 })) as Array<{ id: number }>)[0];
        const mine = company ? (await originStore.list({ companyId: company.id })).filter((x) => x.status !== "canceled" && (!x.tenantId || x.tenantId === id)) : [];
        const byReference = new Map<string, FeeSubscription>();
        const subscriptions = await Promise.all(
          mine.map(async (x) => {
            const items = (await originStore.items(x.id)).filter((i) => i.effectiveFrom <= now && (i.effectiveTo === null || i.effectiveTo > now));
            // Con condiciones personalizadas, también las partidas del acuerdo en vigor
            const agreed = originTerms ? (await originTerms.list({ subscriptionId: x.id })).filter((t) => t.status === "active") : [];
            if (x.reference) byReference.set(x.reference, { subscription: x, items, terms: agreed[0] ?? null });
            const lines = items.map((i) => ({ productKey: i.productKey, quantity: i.quantity }));
            const extra = agreed.flatMap((t) => t.lines.flatMap((l) => (l.productKey && !lines.some((i) => i.productKey === l.productKey) ? [{ productKey: l.productKey, quantity: l.quantity }] : [])));
            return { id: x.id, reference: x.reference, status: x.status, lines: [...lines, ...extra] };
          }),
        );
        const catalog = new Map(quoteCatalogFromSite(await webAdmin!.site("published")).products.map((p) => [p.key, p]));
        return {
          origins: accessOrigins({
            manifests: BUILTIN_MODULES,
            entitlements: await d.entitlements.listEntitlements(id),
            grants: await effectiveCapabilities!.list(id),
            courtesy: d.courtesy ? await d.courtesy.list(id) : [],
            subscriptions,
            catalog,
            now,
          }),
          subscriptions: byReference,
          catalog,
          now,
        };
      };
      router.get(
        "/tenants/:id/access-origins",
        requireScope("tenants:read"),
        wrap(async (req, res) => {
          const id = idSchema.parse(req.params.id);
          if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
          res.json((await readAccess!(id)).origins);
        }),
      );
      router.put(
        "/tenants/:id/capabilities/:capability",
        requireScope("entitlements:write"),
        wrap(async (req, res) => {
          const id = idSchema.parse(req.params.id);
          if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
          const b = z.object({ status: z.enum(CAPABILITY_STATUSES), reason: z.string().trim().min(5).max(300), siteId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/).optional() }).strict().parse(req.body);
          const a = getAuth(req)!.actor;
          try {
            res.json({ events: await licensing.setStatus(id, req.params.capability, b.status, { actor: `${a.type}:${a.id}`, reason: b.reason, siteId: b.siteId }) });
          } catch (e) {
            licErr(res, e);
          }
        }),
      );
    }
    if (d.organization) {
      const org = new OrganizationService({ store: d.organization, subscriptions: d.subscriptions.store, catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")), now: d.subscriptions.now, exceptions: d.quotaExceptions, courtesy: d.courtesy, fiscalLimit: effectiveCapabilities ? fiscalLimitOf : undefined });
      seatLimitOf = async (tenantId) => (await org.limits(tenantId)).users;
      const orgErr = (res: express.Response, e: unknown) => {
        if (e instanceof OrganizationError) return void res.status(e.code === "not_found" ? 404 : e.code === "invalid_input" ? 400 : e.code === "limit" ? 422 : 409).json({ error: e.code, message: e.message });
        throw e;
      };
      const tenantOf = async (req: express.Request) => {
        const id = idSchema.parse(req.params.id);
        if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
        return id;
      };
      const orgRoute = (fn: (req: express.Request, tenantId: string, actor: string) => Promise<unknown>) =>
        wrap(async (req, res) => {
          const tenantId = await tenantOf(req);
          const a = getAuth(req)!.actor;
          try {
            res.json(await fn(req, tenantId, `${a.type}:${a.id}`));
          } catch (e) {
            orgErr(res, e);
          }
        });
      const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
      router.get("/tenants/:id/organization", requireScope("tenants:read"), orgRoute((_req, t) => org.overview(t)));
      router.post(
        "/tenants/:id/fiscal-entities",
        requireScope("tenants:write"),
        orgRoute((req, t, actor) => {
          const b = z.object({ entityId: slug, legalName: z.string().max(200), taxId: z.string().max(32), country: z.string().length(2).optional(), address: z.string().max(300).nullable().optional() }).strict().parse(req.body);
          return org.createFiscalEntity(t, b, actor);
        }),
      );
      router.post("/tenants/:id/fiscal-entities/:entity/archive", requireScope("tenants:write"), orgRoute((req, t) => org.archiveFiscalEntity(t, slug.parse(req.params.entity))));
      router.post(
        "/tenants/:id/sites",
        requireScope("tenants:write"),
        orgRoute((req, t, actor) => {
          const b = z.object({ siteId: slug, name: z.string().max(160), fiscalEntityId: slug.nullable().optional() }).strict().parse(req.body);
          return org.createSite(t, b, actor);
        }),
      );
      router.post("/tenants/:id/sites/:site/archive", requireScope("tenants:write"), orgRoute((req, t) => org.archiveSite(t, slug.parse(req.params.site))));
      // Sedes desde el panel de la propia empresa (token del Core; el límite lo aplica OrganizationService)
      router.use("/commerce", createPanelSitesRouter({ org, tenantExists: async (t) => !!(await d.reader.getTenant(t)) }));
    }
    // La conversión excepcional de una prueba la monta el orquestador (más abajo); sin él, la ruta responde 409
    const trialConversion: { run?: TrialExceptionConversion } = {};
    if (d.capabilities && d.trials && d.provisioning && d.platformDomain) {
      const crmD = d.crm;
      const trialService = new TrialService({ store: d.trials.store, subscriptions: d.subscriptions.store, now: d.subscriptions.now, limits: d.trials.limits, blockedDomains: d.trials.blockedDomains });
      const catalogPort = catalogFromWebStore(d.web.store);
      const licensingForTrials = new LicensingService({ capabilities: d.capabilities, subscriptions: d.subscriptions.store, crm: crmPort, catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")), now: d.subscriptions.now, limits: d.limits, events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined });
      const provisioning = d.provisioning;
      const platformDomain = d.platformDomain;
      const onboarding = new TrialOnboardingService({
        trials: trialService,
        provision: (req) => provisioning.run(req, { type: "crm", id: "trial-onboarding" }),
        platformDomain,
        companies: {
          byTenant: async (tenantId) => (await crmD.store.list("companies", { tenantId }, { limit: 1 }))[0] ?? null,
          create: async (input, actor) => {
            let c: { id: number };
            // Datos de la empresa del formulario de la prueba (sector, país, teléfono y procedencia); nunca datos fiscales
            const extra = trialCompanyFields(input.profile ?? null, input.attribution ?? null);
            try {
              c = await crmD.service.createCompany({ name: input.name, email: input.email, ...extra }, actor);
            } catch (e) {
              // Otra empresa (otra prueba o un cliente) ya se llama así: se distingue por su plataforma
              // en lugar de dejar la prueba sin activar para siempre
              if (!(e instanceof CrmError && e.code === "conflict")) throw e;
              c = await crmD.service.createCompany({ name: `${input.name} (${input.tenantId})`, email: input.email, ...extra }, actor);
            }
            const company = await crmD.store.update("companies", c.id, { tenantId: input.tenantId });
            // El responsable de la prueba, contacto principal de la empresa (propietario). Un fallo aquí no deja la prueba sin activar.
            if (input.profile) {
              try {
                const contact = await crmD.service.createContact(company.id, trialOwnerContact(input.profile, input.email), actor);
                // Consentimiento comercial del formulario en el registro de consentimientos (el que filtra los envíos
                // comerciales), con su evidencia: novedades y promociones. Sin marcar, no se registra nada.
                if (input.profile.marketingConsent && d.trials?.marketingConsent) {
                  await d.trials.marketingConsent(contact.id, trialMarketingEvidence(input.profile)).catch((e) => opsLog("warn", "Trials", "trial_marketing_consent_failed", { companyId: company.id, error: e instanceof Error ? e.name : "error" }));
                }
              } catch (e) {
                opsLog("warn", "Trials", "trial_owner_contact_failed", { companyId: company.id, error: e instanceof Error ? e.name : "error" });
              }
            }
            return company;
          },
        },
        subscriptions: svc,
        licensing: licensingForTrials,
        priceOf: async (key, kind) => (await catalogPort.offer()).find((p) => p.key === key)?.prices.find((x) => x.kind === kind && x.status === "approved")?.id ?? null,
        notify: d.trials.notify ?? logOnlyTrialNotifier,
        // Solicitud web «Prueba de 15 días» en el CRM desde la recepción (con su aviso al equipo), no solo al verificar
        onRegistered: webRequests ? async (t) => void (await recordTrialRequest(webRequests, t)) : null,
        // Al aprovisionar: lead de la solicitud → «Convertido» en la empresa de la prueba (idempotente)
        onProvisioned: webRequests ? (t, target, actor) => linkTrialLead({ store: crmD.store, crm: crmD.service, requests: webRequests }, t, target, actor) : null,
        reissueInvite: (tenantId) => provisioning.reissueAdminInvite(tenantId),
        // Prueba del plan personal Life: apagada salvo CP_LIFE_TRIAL_ENABLED=1 (main.ts)
        lifeTrials: !!d.trials.lifeTrials,
        now: d.subscriptions.now,
      });
      router.use("/trials", createTrialAdminRouter({ onboarding, trials: trialService, store: d.trials.store, convert: trialConversion, funnel: d.trials.funnel ?? null }));
      // Hitos de activación que comunica el panel de la empresa (primer acceso y primera acción útil)
      router.use("/commerce", createTrialMilestoneRouter({ trials: trialService }));
      if (d.trials.publicEnabled) publicTrial = createPublicTrialRouter({ onboarding, autoProvision: !!d.trials.autoProvision, ...(d.trials.verifyWaitMs !== undefined ? { verifyWaitMs: d.trials.verifyWaitMs } : {}), funnel: d.trials.funnel ?? null, now: d.subscriptions.now, reminders: d.trials.remindersOptOut ?? null });
      if (d.trials.activation) d.trials.activation.activate = (trialId, actor) => onboarding.activate(trialId, actor);
      // Reconciliación del fin de las licencias de las pruebas (la monta main.ts con su propio intervalo)
      if (d.trials.activation) d.trials.activation.syncLicences = (trialId, actor) => onboarding.syncLicences(trialId, actor);
    }
    // Implantación asistida (CRM 0034): el inicio usa la suscripción del contrato (modo sombra) y sus licencias
    if (d.implementation && d.capabilities) {
      const crmD = d.crm;
      const licensingForImplementation = new LicensingService({ schemaGate: tenantSchemaGate, capabilities: d.capabilities, subscriptions: d.subscriptions.store, crm: crmPort, catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")), now: d.subscriptions.now, limits: d.limits, events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined });
      const provisioningForImplementation = d.provisioning;
      const implementation = new ImplementationService({
        store: d.implementation.store,
        crm: crmD.service,
        crmStore: crmD.store,
        solution: solutionFromWebStore(d.web.store),
        // Alta de la plataforma SIN bienvenida: la disponibilidad se comunica después, cuando el equipo lo decide
        platform: provisioningForImplementation && d.platformDomain ? createContractActivation({ provisioning: provisioningForImplementation, platformDomain: d.platformDomain, actor: { type: "crm", id: "implementation" }, stripeCustomers: () => d.stripe?.store }) : null,
        starter: subscriptionStarter({ subscriptions: svc, licensing: licensingForImplementation, catalog: catalogFromWebStore(d.web.store) }),
        notify: d.mail?.platform ? d.mail.platform.implementationNotifier() : null,
        reissueInvite: provisioningForImplementation ? (tenantId) => provisioningForImplementation.reissueAdminInvite(tenantId) : null,
        platformDomain: d.platformDomain ?? null,
        assignees: d.implementation.assignees ?? null,
        markAttended: webRequests ? (leadRequestId, actor) => webRequests.setStatus(leadRequestId, "attended", actor) : null,
        // Paquete personalizado de la contratación asistida (clase B): borrador de condiciones personalizadas, sin cobro
        packages: commercialTerms
          ? {
              offer: ((c) => () => c.offer())(catalogFromWebStore(d.web.store)),
              liveSubscription: async (companyId) => {
                const at = d.subscriptions!.now?.() ?? Date.now();
                // Solo una suscripción de pago: la de una prueba gratuita («trialing») no da plan Core al paquete
                for (const s of await d.subscriptions!.store.list({ companyId })) {
                  if (s.status !== "active") continue;
                  const plan = (await d.subscriptions!.store.items(s.id)).find((i) => i.family === "core_plan" && i.effectiveFrom <= at && (i.effectiveTo === null || i.effectiveTo > at));
                  if (plan) return s.id;
                }
                return null;
              },
              subscriptionBase: async (subscriptionId) => (await commercialTerms.base(subscriptionId)) as unknown as SubscriptionBase,
              createForSubscription: (subscriptionId, input, actor) => commercialTerms.createForSubscription(subscriptionId, input as unknown as TermsInput, actor),
              create: (companyId, input, actor) => commercialTerms.createPackage(companyId, input, actor),
              get: async (termsId) => commercialTerms.must(termsId).catch(() => null),
              ofCompany: async (companyId) => (await d.subscriptions!.terms!.list({ companyId })).map((t) => ({ id: t.id, status: t.status, companyId: t.companyId, acceptanceStatus: t.acceptanceStatus, productKeys: t.lines.map((l) => l.productKey).filter((k): k is string => !!k) })),
            }
          : null,
        // Expediente pagado que se inicia: activa las licencias de su solución que esperaban la implantación
        activateSolution: (subscriptionId, solutionKey, actor) => licensingForImplementation.activatePendingSetup(subscriptionId, solutionKey, { actor }),
        now: d.subscriptions.now,
      });
      intakeImplementation.run = (r) => implementation.fromIntake(r);
      const ordersForPaidNet = d.orders?.store;
      paidNet.run = paidNetOpener({ implementation, catalog: catalogFromWebStore(d.web.store), previousOrder: ordersForPaidNet ? (id) => ordersForPaidNet.get(id) : undefined, activateSolution: (subscriptionId, solutionKey, actor) => licensingForImplementation.activatePendingSetup(subscriptionId, solutionKey, { actor }) });
      router.use("/implementations", createImplementationRouter(implementation));
    }
    // Cobro de cargos (server/invoicing/chargePayments): lo crea el bloque de facturación; el procesador de Stripe lo consulta
    const chargePaymentsRef: { svc?: ChargePaymentService } = {};
    const courtesyModulesRef: { svc?: CourtesyModuleService } = {};
    // El catálogo del panel pregunta a la compra qué puede ofrecer a cada empresa (se monta más abajo)
    const purchasesRef: { svc?: ModulePurchaseService } = {};
    // Baja autorizada desde el CRM: el mismo servicio que programa la baja en el sistema de cobros
    const selfServiceRef: { svc?: SubscriptionSelfService } = {};
    const atRiskStripe: { deps?: AtRiskDeps["stripe"] } = {};
    if (d.orders && d.capabilities) {
      // El modo sale de la configuración de Stripe aunque Stripe no se monte (p. ej. live sin la 0013)
      if (d.stripe && d.orders.mode && d.orders.mode !== d.stripe.config.mode) throw new Error("El modo de los pedidos no coincide con el de Stripe");
      const ordersMode = d.stripe?.config.mode ?? d.orders.mode ?? "test";
      // Orquestador comercial: encadena contrato → confirmación → suscripción → licencias → activación
      const licensing = new LicensingService({ capabilities: d.capabilities, subscriptions: d.subscriptions.store, crm: crmPort, catalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")), now: d.subscriptions.now, limits: d.limits, events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined });
      const coverageHeld = d.stripe ? async (orderId: number) => (await d.stripe!.store.activeHolds(orderId)).length > 0 : undefined;
      // Fin de la gracia de un pedido cobrado en Stripe: su estado se relee en la API (nunca de la copia ni de un evento)
      const stripeStatus = d.stripe
        ? async (o: { id: number; companyId: number | null }) => {
            const st = d.stripe!;
            if (!o.companyId) return null;
            for (const id of await st.store.subscriptionsOfCompany(o.companyId)) {
              if ((await st.store.subscription(id))?.orderId !== o.id) continue;
              const sub = await st.gateway.subscription(id);
              if (!sub || sub.metadata.es_env !== st.config.namespace) return null;
              // Misma correspondencia que el webhook (stripe/events.ts) y las condiciones personalizadas: paused cuenta como unpaid
              return mapStripeStatus(sub.status);
            }
            return null;
          }
        : undefined;
      const ordersStore = d.orders.store;
      const tenantStatusSync = new TenantStatusSync({
        getTenant: (id) => d.reader.getTenant(id),
        setStatus: (id, to, a, o) => d.registry.setStatus(id, to, a, o),
        orders: (companyId) => ordersStore.list({ companyId, limit: 1000 }),
        events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined,
        now: d.subscriptions.now,
      });
      const orchestrator = new CommercialOrchestrator({
        store: d.orders.store,
        crm: d.crm.service,
        crmStore: d.crm.store,
        subscriptions: svc,
        subscriptionStore: d.subscriptions.store,
        shadow: shadowBilling,
        catalog: catalogFromWebStore(d.web.store),
        quote: async (r) => quote(quoteCatalogFromSite(await webAdmin!.site("published")), r),
        licensing,
        capabilities: d.capabilities,
        platform: d.provisioning && d.platformDomain ? createContractActivation({ provisioning: d.provisioning, platformDomain: d.platformDomain, actor: { type: "crm", id: "orchestrator" }, notifyWelcome: d.mail?.platform?.assistedWelcome(), stripeCustomers: () => d.stripe?.store }) : undefined,
        // Al activarse un pedido pagado, sustituye la concesión sin cargo del mismo producto
        notify: withCourtesyOrders(withPaidNet(d.mail?.platform ? d.mail.platform.orderNotifier({ crmStore: d.crm.store, orders: d.orders.store, reader: d.reader, mode: ordersMode }) : undefined, paidNet), courtesyRef),
        trials: d.trials ? new TrialService({ store: d.trials.store, subscriptions: d.subscriptions.store, now: d.subscriptions.now, limits: d.trials.limits, blockedDomains: d.trials.blockedDomains }) : undefined,
        payments: d.orders.payments ?? null,
        mode: ordersMode,
        graceDays: d.orders.graceDays,
        coverageHeld,
        stripeStatus,
        // Estado de la empresa en el registro según su situación comercial (nunca la deja en «trial» si ya paga)
        tenantStatus: tenantStatusSync,
        now: d.subscriptions.now,
      });
      // Conversión de una prueba por excepción administrativa: SIEMPRE con pedido y aprobación tipificada
      if (d.trials) {
        const trialStore = d.trials.store;
        trialConversion.run = async (trialId, input, who) => {
          const t = await trialStore.get(trialId);
          if (!t) throw new OrderError("not_found", "Prueba no encontrada");
          const plan = input.plan ?? t.configuration?.plan ?? "essential";
          const exceptionKey = `trial-exception-${String(trialId).padStart(8, "0")}`;
          // Con un pedido de conversión ya abierto (p. ej. el cliente está pagando), la excepción no se superpone: se
          // aprueba o se cancela ese pedido primero. Así nunca queda un pedido parado sin prueba que convertir
          const open = (await ordersStore.list({ trialId, limit: 50 })).find((o) => o.idempotencyKey !== exceptionKey && o.state !== "active" && !TERMINAL_STATES.has(o.state));
          if (open) throw new OrderError("conflict", `La prueba ya tiene un pedido de conversión abierto (#${open.id}, ${open.state}): apruébalo o cancélalo antes de convertirla por excepción`);
          let { order } = await orchestrator.create({ idempotencyKey: exceptionKey, trialId, request: { plan, interval: input.interval ?? "month", items: [] } }, who);
          if (order.state === "requested" || order.state === "quoted") order = (await orchestrator.accept(order.id, { signatureRef: `admin-exception:${input.category}`, approvalReason: input.reason }, who)).order;
          let error: string | null = order.lastError;
          if (order.state === "contracted") ({ order, error } = await orchestrator.approve(order.id, { reason: input.reason, category: input.category, reference: input.reference }, who));
          const after = await trialStore.get(trialId);
          return { order, trial: after ? TrialService.view(after) : null, error: order.state === "active" ? null : error };
        };
      }
      // Traza de extremo a extremo de las altas de pago (antes que /orders/:id para que /orders/sales/recent no choque)
      if (d.saleTrace) router.use("/orders", createSaleTraceRouter(d.saleTrace));
      router.use("/orders", createOrdersRouter(orchestrator));
      // Desistimiento de consumidores (CRM 0022): solicitud desde la cuenta (Core) y gestión de operadores. Sin
      // política jurídica aprobada no ejecuta reembolsos ni bajas: registra, evalúa, avisa y guarda la resolución
      if (d.withdrawals) {
        const withdrawals = new WithdrawalService({
          store: d.withdrawals.store,
          crmStore: d.crm.store,
          orders: d.orders.store,
          buyers: d.stripe?.store ?? { buyerProfile: async () => null },
          subscriptions: d.subscriptions.store,
          notify: d.mail?.platform?.withdrawalNotifier(),
          events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined,
          now: d.subscriptions.now,
        });
        router.use("/commerce", createWithdrawalCommerceRouter(withdrawals));
        router.use("/withdrawals", createWithdrawalAdminRouter(withdrawals));
      }
      if (d.lifecycle) {
        const policy = d.lifecycle.policy;
        const lifecycle = new LifecycleEngine({
          orders: d.orders.store,
          subscriptions: d.subscriptions.store,
          licensing,
          orchestrator,
          trials: d.trials?.store,
          coverageHeld,
          capabilities: d.capabilities,
          events: d.commercialEvents?.append ? (d.commercialEvents as CommercialEventSink) : undefined,
          graceMs: orchestrator.paymentsConfig.graceDays * 86_400_000,
          policy,
          lock: d.lifecycle.lock,
          now: d.subscriptions.now,
        });
        startLifecycleScheduler({ engine: lifecycle, policy });
        // Plan de solo lectura: qué haría el motor ahora (nada se aplica desde aquí)
        router.get(
          "/lifecycle/plan",
          requireScope("ops:read"),
          wrap(async (_req, res) => {
            const { enabled, mode, modeReason, intervalMs, dunningDays, trialNoticeDays, retentionDays } = policy;
            res.json({ policy: { enabled, mode, modeReason, intervalMs, dunningDays, trialNoticeDays, retentionDays, graceDays: orchestrator.paymentsConfig.graceDays }, plan: await lifecycle.plan() });
          }),
        );
      }
      // Recuperación de activaciones tras el cobro (reintentos progresivos) y conciliación diaria (server/orchestrator/recovery.ts)
      if (d.ordersRecovery) {
        const rec = startOrderRecovery({ orchestrator, policy: d.ordersRecovery.policy, lock: d.ordersRecovery.lock, log: (level, event, data) => opsLog(level, "OrdersRecovery", event, data) });
        opsLog("info", "OrdersRecovery", "started", { enabled: rec.enabled, intervalMs: d.ordersRecovery.policy.intervalMs, reconcileMs: d.ordersRecovery.policy.reconcileMs, expiryDays: d.ordersRecovery.policy.expiryDays, expiryMode: d.ordersRecovery.policy.expiryMode });
      }
      // Catálogo de módulos y ampliaciones para el panel de cada empresa (solo lectura, mismo token que la compra)
      if (webAdmin) {
        const wa = webAdmin;
        // Baja programada: el fin del servicio lo fija la suscripción de Stripe de la empresa (segundos → ms)
        const stripeStore = d.stripe?.store;
        const panelBilling = stripeStore
          ? async (o: { companyId: number; tenantId: string | null }) => {
              for (const sid of await stripeStore.subscriptionsOfCompany(o.companyId)) {
                const s = await stripeStore.subscription(sid);
                if (!s || (s.tenantId !== null && s.tenantId !== o.tenantId)) continue;
                return { cancelAt: s.cancelAt === null ? null : s.cancelAt * 1000, cancelAtPeriodEnd: s.cancelAtPeriodEnd, currentPeriodEnd: s.currentPeriodEnd === null ? null : s.currentPeriodEnd * 1000 };
              }
              return null;
            }
          : undefined;
        router.use("/commerce", createPanelCatalogRouter({ site: () => wa.site("published"), purchasesEnabled: !!d.stripe?.purchases?.enabled, tenantOffer: async (t) => (purchasesRef.svc ? purchasesRef.svc.tenantOffer(t) : null), internalTenants: d.stripe?.purchases?.internalTenants, activation: d.orders ? orderActivation({ crm: d.crm.store, orders: d.orders.store, now: d.subscriptions.now, subscriptions: d.subscriptions.store, billing: panelBilling, processing: (o, ev) => activationRecovery(o, ev) }) : undefined, marketplace: () => wa.marketplace("published"), planOf: d.orders ? orderPlan({ crm: d.crm.store, orders: d.orders.store }) : undefined, customTermsOf: d.crm && d.subscriptions ? ((c) => (t: string) => tenantHasCustomTerms(c, t))({ crm: d.crm.store, subscriptions: d.subscriptions.store, now: d.subscriptions.now ?? Date.now }) : undefined, requestStates: (t) => panelRequestStates({ crm: d.crm!.store, implementations: d.implementation?.store ?? null }, t) }));
        // Botón «Reintentar» del panel: reanuda la activación tras el cobro (solo de esa empresa; nunca cobra)
        router.use("/commerce", createPanelRetryRouter({ retry: (t, b, who) => orchestrator.retryActivation(t, b, who), now: d.subscriptions.now }));
        // Solicitudes del marketplace del panel («Solicitar información» y «Me interesa») como solicitudes del CRM
        // Medición del marketplace (agregada, sin datos personales): sin la migración 0042, 202 y se descarta
        router.use("/commerce", createPanelEventsRouter({ store: d.web?.events ?? null }));
        // Plan Core de la empresa: el de sus pedidos o, si no tiene (condiciones personalizadas, prueba), el de su suscripción
        const fromOrders = d.orders ? orderPlan({ crm: d.crm.store, orders: d.orders.store }) : null;
        const crmStoreForPlan = d.crm.store;
        const subsForPlan = d.subscriptions;
        const panelPlanOf = async (tenantId: string): Promise<string | null> => {
          const byOrder = fromOrders ? await fromOrders(tenantId).catch(() => null) : null;
          if (byOrder) return byOrder;
          const company = (await crmStoreForPlan.list("companies", { tenantId }, { limit: 2 }))[0] as { id: number } | undefined;
          if (!company) return null;
          const at = subsForPlan.now?.() ?? Date.now();
          for (const s of await subsForPlan.store.list({ companyId: company.id })) {
            if (s.status !== "active" && s.status !== "trialing") continue;
            const plan = (await subsForPlan.store.items(s.id)).find((i) => i.family === "core_plan" && i.effectiveFrom <= at && (i.effectiveTo === null || i.effectiveTo > at));
            if (plan) return plan.productKey;
          }
          return null;
        };
        if (webRequests) router.use("/commerce", createPanelRequestsRouter({ site: () => wa.site("published"), requests: webRequests, crm: d.crm.store, internalTenants: d.stripe?.purchases?.internalTenants, implementations: d.implementation?.store ?? null, planOf: panelPlanOf, supportGrant: d.support?.getGrant ? (id) => d.support!.getGrant!(id) : null }));
        // Solicitudes de plan desde Suscripción: oportunidad del CRM de la empresa (o solicitud web si aún no tiene ficha)
        if (webRequests && d.crm) router.use("/commerce", createPlanRequestsRouter({ site: () => wa.site("published"), crm: d.crm.service, store: d.crm.store, requests: webRequests }));
      }
      // Servicios externos en un entorno sin Stripe: contrato, aceptación y seguimiento (sin autorización de pago ni cobros)
      if (d.external && !d.stripe) {
        const svc = new ExternalService({ store: d.external.store, crm: d.crm.service, crmStore: d.crm.store, mode: "test", namespace: "sin-stripe", urls: d.external.urls, ipSalt: d.external.ipSalt, mail: d.mail?.platform?.externalMail(), now: d.subscriptions.now });
        router.use("/external", createExternalRouter(svc));
        publicAcceptance = createContractAcceptanceRouter(svc);
      }
      if (d.stripe) {
        const st = d.stripe;
        const stripeCatalog = catalogFromWebStore(d.web.store);
        // Doble cobro (11/11/2026): lo que la empresa ya tiene activo por otro origen no se vende en el alta ni en la conversión
        const crmForHeld = d.crm.store;
        const heldForSale = saleGuard({
          capabilities: d.capabilities,
          courtesy: d.courtesy,
          catalog: stripeCatalog,
          companyOfTenant: async (t) => ((await crmForHeld.list("companies", { tenantId: t }, { limit: 2 })) as Array<{ id: number }>)[0]?.id ?? null,
          subscriptions: d.subscriptions.store,
          now: d.subscriptions.now ?? Date.now,
        });
        // VIES con registro (CRM 0021) y reutilización de comprobaciones recientes
        const vat = st.vies ? new VatVerifier({ vies: st.vies.client, store: st.store, now: d.subscriptions.now, maxAgeDays: st.vies.maxAgeDays }) : undefined;
        // Cotizador del servidor (catálogo publicado): plan, módulos y ampliaciones del Checkout y de las compras
        const siteAdmin = webAdmin;
        const serverQuote = siteAdmin ? async (r: QuoteRequest) => quote(quoteCatalogFromSite(await siteAdmin.site("published")), r) : undefined;
        // Partidas mensuales de un plan anual: primer mes en el Checkout y recurrentes al activarse (mismo almacén de cambios)
        const deferredItems = serverQuote && st.purchases?.changes ? new DeferredItemsService({ namespace: st.config.namespace, catalog: stripeCatalog, store: st.store, gateway: st.gateway, changes: st.purchases.changes, quote: serverQuote, now: d.subscriptions.now }) : null;
        // En live sin política fiscal, Checkout no se monta aunque se pida (y el servicio también lo rechazaría)
        const checkout = st.checkoutEnabled && st.urls && !checkoutBlockedReason(st.config)
          ? new StripeCheckoutService({ store: st.store, gateway: st.gateway, orders: d.orders.store, crmStore: d.crm.store, catalog: stripeCatalog, urls: st.urls, now: d.subscriptions.now, namespace: st.config.namespace, mode: st.config.mode, taxPolicy: st.config.taxPolicy, fiscalScenarios: st.fiscal?.scenarios, taxExpectations: st.fiscal?.taxExpectations, vat, eligibility: { countries: st.fiscal?.countries, consumerRates: st.fiscal?.consumerRates, consent: st.fiscal?.consent }, quote: serverQuote, deferredItems: !!deferredItems, held: heldForSale })
          : null;
        // Partidas contratadas para el PRÓXIMO periodo (las que Stripe debe cobrar en la renovación): conciliación
        const subItems = d.subscriptions.store;
        const contractedItems = async (o: { subscriptionId: number | null }) => {
          if (!o.subscriptionId) return null;
          const sub = await svc.must(o.subscriptionId).catch(() => null);
          if (!sub || sub.status === "canceled") return null;
          const out = new Map<string, number>();
          for (const i of await subItems.items(sub.id))
            if ((i.family === "core_plan" || i.family === "extension" || i.family === "industry_module") && i.effectiveFrom <= sub.currentPeriodEnd && (i.effectiveTo === null || i.effectiveTo > sub.currentPeriodEnd))
              out.set(i.productKey, (out.get(i.productKey) ?? 0) + i.quantity);
          return out;
        };
        // Servicios de clientes externos: mismo Stripe (Customer por empresa, webhooks, conciliación), sin pedidos ni licencias
        const externalSvc = d.external
          ? new ExternalService({ store: d.external.store, crm: d.crm.service, crmStore: d.crm.store, stripeStore: st.store, gateway: st.gateway, mode: st.config.mode, namespace: st.config.namespace, urls: d.external.urls, ipSalt: d.external.ipSalt, liveEnabled: d.external.liveEnabled, mail: d.mail?.platform?.externalMail(), now: d.subscriptions.now })
          : null;
        const externalStore = d.external?.store;
        // Cobro de condiciones comerciales personalizadas sobre ESTA integración de Stripe (misma clave, mismos webhooks y
        // misma conciliación). Se monta con su registro (CRM 0049); con el interruptor apagado no llama a Stripe, y
        // encendido solo alcanza a lo que un operador pone a cobrar de forma expresa
        let negotiatedBilling: NegotiatedBillingService | null = null;
        const tb = d.subscriptions.termsBilling;
        const termsBillingSvc = termsBilling;
        const ordersForTerms = d.orders.store;
        if (termsBillingSvc && tb?.store && !tb.gateway && d.subscriptions.terms && st.urls && StripeNegotiatedGateway.supported(st.gateway)) {
          const adapter = new StripeNegotiatedGateway({
            gateway: st.gateway,
            namespace: st.config.namespace,
            mode: st.config.mode,
            taxPolicy: st.config.taxPolicy,
            customProductId: tb.customProductId,
            // Product de Stripe de cada producto del catálogo, según los precios ya enlazados (`es:<producto>:…`)
            catalogProducts: async () => catalogProductsOf(await st.store.listPrices()),
            allowed: (id) => (negotiatedBilling ? negotiatedBilling.allowed(id) : Promise.resolve(false)),
          });
          const licences = termsLicences;
          negotiatedBilling = new NegotiatedBillingService({
            enabled: tb.enabled === true,
            store: tb.store,
            stripeStore: st.store,
            gateway: st.gateway,
            adapter,
            billing: termsBillingSvc,
            termsStore: d.subscriptions.terms,
            subscriptionStore: d.subscriptions.store,
            crmStore: d.crm.store,
            capabilities: d.capabilities,
            licences: licences ? { ensure: (id, actor, o) => licences.ensure(id, actor, o) } : undefined,
            orderBilled: async (sid) => (await subscriptionBilling(ordersForTerms, sid)).source === "stripe",
            notice: billingNotifier,
            tenantAccess: negotiatedTenantAccess({
              getTenant: (id) => d.reader.getTenant(id),
              setStatus: (id, to, a, o) => d.registry.setStatus(id, to, a, o),
              // Un pedido estándar vigente (active/grace según desiredTenantStatus) mantiene el servicio: el fin del negociado no suspende
              keepsService: async (tenantId) => {
                const c = (await d.crm!.store.list("companies", { tenantId }, { limit: 2 })).filter((x) => x.tenantId === tenantId);
                if (c.length !== 1) return false;
                const want = desiredTenantStatus((await ordersForTerms.list({ companyId: c[0].id, limit: 1000 })).filter((o) => o.tenantId === tenantId));
                return want?.status === "active" || want?.status === "grace";
              },
              // Alcance autorizado: baja automática encendida y empresa en el piloto (falla cerrado). Fuera de él, comportamiento previo intacto
              enabled: async (tenantId) => {
                if (st.selfServiceSubscription?.cancel !== true) return false;
                const pilot = st.selfServiceControls?.pilotCompanies;
                if (!pilot) return false;
                const c = (await d.crm!.store.list("companies", { tenantId }, { limit: 2 })).filter((x) => x.tenantId === tenantId);
                return c.length === 1 && pilot.has(c[0].id);
              },
            }),
            afterFirstCharge:
              termsAcceptance || platformAfterPayment || courtesyRef.service
                ? async (sid) => {
                    const platformDeps = platformAfterPayment;
                    if (termsAcceptance) await termsAcceptance.concludeDue({ subscriptionId: sid });
                    // Primer cobro verificado: plataforma de la empresa (idempotente; nunca lanza)
                    if (platformDeps) await activatePlatformAfterPayment(platformDeps, sid);
                    // Pago confirmado: sustituye la concesión sin cargo del mismo producto (idempotente)
                    await courtesyRef.service?.supersedeBySubscription(sid);
                  }
                : undefined,
            urls: { success: st.urls.success, cancel: st.urls.cancel },
            namespace: st.config.namespace,
            mode: st.config.mode,
            taxPolicy: st.config.taxPolicy,
            fiscal: st.fiscal ? { config: { scenarios: st.fiscal.scenarios, taxExpectations: st.fiscal.taxExpectations ?? new Map(), countries: st.fiscal.countries ?? new Map(), consumerRates: st.fiscal.consumerRates ?? new Map(), consent: st.fiscal.consent }, vat } : undefined,
            now: d.subscriptions.now,
          });
          termsBillingSvc.attach({ gateway: negotiatedBilling.gatewayFor(), link: negotiatedBilling.link, billFrom: negotiatedBilling.billFrom, invalidate: negotiatedBilling.invalidate, cancelRequested: negotiatedBilling.cancelRequested, serialize: negotiatedBilling.serialize });
          router.use(createNegotiatedBillingRouter(negotiatedBilling));
          // Tras aceptar, la página pública del contrato ofrece configurar el pago con este mismo cobro (sin integración paralela)
          const nb = negotiatedBilling;
          termsAcceptance?.attachPayment({
            enabled: () => tb.enabled === true,
            isCheckoutUrl: (u) => u.startsWith("https://checkout.stripe.com/") || (st.config.mode === "test" && u.startsWith("https://checkout.stripe.test/")),
            start: async (sid, termsId, acceptanceId) => {
              const r = await nb.startForAcceptance(sid, termsId, acceptanceId);
              return r.status === "pending" ? { status: "pending" as const, url: r.url, expiresAt: r.expiresAt, firstChargeAt: r.firstChargeAt, recurringCents: r.recurringCents } : { status: r.status, message: r.status === "processing" ? r.message : undefined };
            },
            stage: (sid) => nb.stage(sid),
          });
          contractingStageOf = (sid) => nb.stage(sid);
        }
        const negotiated = negotiatedBilling;
        const processor = new StripeEventProcessor({ store: st.store, gateway: st.gateway, orders: d.orders.store, orchestrator, now: d.subscriptions.now, namespace: st.config.namespace, mode: st.config.mode, taxExpectations: st.fiscal?.taxExpectations, vat, catalog: stripeCatalog, changes: st.purchases?.changes, invoiceLines: st.invoiceLines, contractedItems, deferredItems: deferredItems ? (o, s) => deferredItems.attach(o, s) : undefined, negotiated: negotiated ? { handleSession: (id) => negotiated.handleSession(id), handleSubscription: (sub, hint) => negotiated.handleSubscription(sub, hint), handleCharge: (c, inv, sub) => negotiated.handleCharge(c, inv, sub) } : undefined, external: externalSvc && externalStore ? { handleSetupSession: async (id) => ((await externalStore.bySetupSession(id)) ? externalSvc.handleSetupSession(id) : null), handleSubscription: (sub, hint) => externalSvc.handleSubscription(sub, hint), handleCharge: (c, inv, sub) => externalSvc.handleCharge(c, inv, sub) } : undefined, charges: { handleSession: (id) => (chargePaymentsRef.svc ? chargePaymentsRef.svc.handleSession(id) : Promise.resolve(null)) }, courtesyModules: { invoicing: !!st.purchases?.courtesyModules?.authorizations, handleSession: (id) => (courtesyModulesRef.svc ? courtesyModulesRef.svc.handleSession(id) : Promise.resolve(null)), handleSubscription: async (sub, hint) => (courtesyModulesRef.svc ? courtesyModulesRef.svc.handleSubscription(sub, hint) : "Módulos de planes concedidos sin montar") } });
        if (externalSvc) {
          router.use("/external", createExternalRouter(externalSvc));
          publicAcceptance = createContractAcceptanceRouter(externalSvc);
        }
        const reconciler = new StripeReconciler({ store: st.store, gateway: st.gateway, processor, now: d.subscriptions.now, retentionDays: st.config.eventsRetentionDays, mode: st.config.mode, negotiated: negotiated ? { toRefresh: (before, limit) => negotiated.toRefresh(before, limit), closeExpiredSessions: (limit) => negotiated.closeExpiredSessions(limit), reconcileAll: (limit) => negotiated.reconcileAll(limit) } : undefined });
        const rechecks = new Map<string, number>();
        const stripeNow = d.subscriptions.now;
        // Tras guardar un evento del webhook se procesa enseguida (los fallos quedan para el reintento)
        stripeKick = () => void processor.processDue(10).catch(() => undefined);
        if (st.workerEnabled) startStripeWorker({ processor, reconciler, extra: async () => { await externalSvc?.evaluateOverdue(); await termsAcceptance?.concludeDue().catch(() => undefined); } });
        // Contratación desde el panel (empresa en prueba → pago): el estado se informa siempre; contratar, solo con el interruptor
        if (d.trials) {
          const eligibilityDeps = { mode: st.config.mode, buyers: st.store, vat, consent: st.fiscal?.consent, eligibility: st.fiscal ? { scenarios: st.fiscal.scenarios, taxExpectations: st.fiscal.taxExpectations ?? new Map(), countries: st.fiscal.countries ?? new Map(), consumerRates: st.fiscal.consumerRates ?? new Map(), consent: st.fiscal.consent } : undefined };
          const conversion = new PanelConversionService({
            enabled: !!st.panelConversion,
            trials: d.trials.store,
            orders: d.orders.store,
            orchestrator,
            sessions: st.store,
            checkout: checkout ?? null,
            catalog: stripeCatalog,
            quote: async (r) => quote(quoteCatalogFromSite(await webAdmin!.site("published")), r),
            termsVersion: st.termsVersion,
            consent: st.fiscal?.consent,
            buyers: st.store,
            eligibility: (b) => buyerEligibility(eligibilityDeps, b),
            mode: st.config.mode,
            held: heldForSale,
            now: d.subscriptions.now,
          });
          router.use("/commerce", createPanelConversionRouter(conversion));
        }
        const selfServiceOk = st.selfService && !!checkout && !!d.publicIntake && publicOrigins.size > 0;
        if (st.publicStatus || selfServiceOk) {
          const pc = express.Router();
          if (selfServiceOk) {
            // Carrito «plan + productos en línea»: con el catálogo publicado y la lista blanca (vacía: solo el plan)
            const cart = siteAdmin
              ? new PublicCart({ allowed: st.publicProducts ?? new Set(), catalog: stripeCatalog, site: async () => quoteCatalogFromSite(await siteAdmin.site("published")), store: st.store, gateway: st.gateway, requireExclusive: checkout!.taxPolicy === "stripe_tax_exclusive" })
              : undefined;
            const ss = new SelfServiceCheckout({ crm: d.crm.service, orders: d.orders.store, orchestrator, checkout: checkout!, catalog: stripeCatalog, ticketSecret: d.publicIntake!.secret, origins: publicOrigins, termsVersion: st.termsVersion, now: d.subscriptions.now, buyers: st.store, mode: st.config.mode, consent: st.fiscal?.consent, vat, eligibility: st.fiscal ? { scenarios: st.fiscal.scenarios, taxExpectations: st.fiscal.taxExpectations ?? new Map(), countries: st.fiscal.countries ?? new Map(), consumerRates: st.fiscal.consumerRates ?? new Map(), consent: st.fiscal.consent } : undefined, cart, taxTreatment: checkout!.taxPolicy, sessions: st.store });
            pc.use(createSelfServiceRouter(ss, publicOrigins));
          }
          if (st.publicStatus) pc.get(
            "/status",
            rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `ip:${ipKeyGenerator(req.ip ?? "")}` }),
            wrap(async (req, res) => {
              const sessionId = String(req.query.session_id ?? "");
              res.setHeader("Cache-Control", "no-store");
              if (!sessionIdRe(st.config.mode).test(sessionId)) return void res.status(400).json({ error: "invalid_session_id" });
              // Una sesión de condiciones personalizadas no es de ningún pedido: mismo contrato, desde su registro
              const view = (await checkoutStatus({ store: st.store, orders: d.orders!.store, processor, platformDomain: d.platformDomain ?? null, rechecks, now: stripeNow, mode: st.config.mode }, sessionId)) ?? (negotiated ? await negotiated.publicStatus(sessionId, d.platformDomain ?? null) : null);
              if (!view) return void res.status(404).json({ error: "not_found" });
              res.json(view);
            }),
          );
          // Lo que no exista aquí termina aquí (no cae en la captación ni en la autenticación de operadores)
          pc.use((_req, res) => void res.status(404).json({ error: "not_found" }));
          publicCheckout = pc;
        }
        if (st.purchases) {
          const customTermsOfTenant = ((c) => (t: string) => tenantHasCustomTerms(c, t))({ crm: d.crm.store, subscriptions: d.subscriptions.store, now: d.subscriptions.now ?? Date.now });
          // Planes estándar pagados fuera de Stripe: pasan a Stripe al contratar su primer módulo
          const billingMove = new BillingMoveService({
            namespace: st.config.namespace,
            automaticTax: st.config.mode === "live" && st.config.taxPolicy === "stripe_tax_exclusive",
            orchestrator,
            crmStore: d.crm.store,
            subscriptions: svc,
            catalog: stripeCatalog,
            quote: async (r) => quote(quoteCatalogFromSite(await webAdmin!.site("published")), r),
            gateway: st.gateway,
            store: st.store,
            settle: (subId) => processor.handleSubscription(subId),
            now: d.subscriptions.now,
          });
          // Módulos de empresas con plan concedido por cortesía: suscripción propia de Stripe solo de módulos
          if (st.purchases.courtesyModules && d.courtesy && d.capabilities && d.platformDomain && webAdmin) {
            const platformDomain = d.platformDomain;
            courtesyModulesRef.svc = new CourtesyModuleService({
              mode: st.config.mode,
              namespace: st.config.namespace,
              liveEnabled: st.purchases.courtesyModules.liveEnabled,
              store: st.purchases.courtesyModules.store,
              courtesy: d.courtesy,
              tenantStatus: async (t) => (await d.reader.getTenant(t))?.status ?? null,
              crmStore: d.crm.store,
              catalog: stripeCatalog,
              quoteCatalog: async () => quoteCatalogFromSite(await webAdmin!.site("published")),
              gateway: st.gateway,
              stripeStore: st.store,
              capabilities: d.capabilities,
              returnUrls: (t) => ({ success: `https://${t}.${platformDomain}/admin/ampliar`, cancel: `https://${t}.${platformDomain}/admin/ampliar` }),
              customTerms: customTermsOfTenant,
              billingMove: webAdmin ? billingMove : undefined,
              internalTenants: st.purchases.internalTenants,
              // Sin la 0061 no se puede guardar el perfil ni facturar: sin controles (en live, cerrado)
              fiscal: !st.purchases.courtesyModules.authorizations ? undefined : moduleFiscalControls({
                mode: st.config.mode,
                taxPolicy: st.config.taxPolicy,
                termsVersion: st.termsVersion,
                consent: st.fiscal?.consent,
                store: st.store,
                eligibility: { scenarios: st.fiscal?.scenarios ?? new Set(), taxExpectations: st.fiscal?.taxExpectations ?? new Map(), countries: st.fiscal?.countries ?? new Map(), consumerRates: st.fiscal?.consumerRates ?? new Map(), consent: st.fiscal?.consent },
                vat,
                invoicingReady: true,
                now: d.subscriptions.now,
              }),
              now: d.subscriptions.now,
            });
          }
          const purchases = new ModulePurchaseService({
            courtesy: d.courtesy,
            enabled: st.purchases.enabled,
            internalTenants: st.purchases.internalTenants,
            legacyNetSales: st.purchases.legacyNetSales,
            mode: st.config.mode,
            namespace: st.config.namespace,
            billingMode: st.config.billingMode ?? "classic",
            orchestrator,
            orders: d.orders.store,
            crmStore: d.crm.store,
            catalog: stripeCatalog,
            quote: async (r) => quote(quoteCatalogFromSite(await webAdmin!.site("published")), r),
            gateway: st.gateway,
            stripeStore: st.store,
            changes: st.purchases.changes,
            subscriptions: svc,
            subscriptionItems: d.subscriptions.store,
            customTerms: ((c) => (t: string) => tenantHasCustomTerms(c, t))({ crm: d.crm.store, subscriptions: d.subscriptions.store, now: d.subscriptions.now ?? Date.now }),
            settle: (subId, inv) => processor.handleSubscription(subId, inv),
            capabilities: d.capabilities,
            courtesyModules: courtesyModulesRef.svc,
            onPaymentPending: customerNotices
              ? async (i) => {
                  const order = await d.orders!.store.get(i.orderId);
                  if (!order) return;
                  const key = order.request?.items?.[0]?.key ?? null;
                  const productName = key ? ((await stripeCatalog.product(key).catch(() => null))?.name ?? key) : null;
                  await purchasePendingNotice(customerNotices, { orderId: order.id, companyId: order.companyId, tenantId: order.tenantId, productName, paymentUrl: i.paymentUrl });
                }
              : undefined,
            now: d.subscriptions.now,
          });
          router.use("/commerce", createPurchasesRouter(purchases));
          purchasesRef.svc = purchases;
          if (st.purchases.courtesyModules?.authorizations) {
            router.use("/module-authorizations", createModuleAuthorizationRouter({ store: st.purchases.courtesyModules.authorizations, catalog: stripeCatalog, tenantExists: async (t) => !!(await d.reader.getTenant(t)), now: d.subscriptions.now }));
          }
        }
        // Portal de facturación de Stripe (solo consulta de facturas y método de pago; apagado por defecto)
        router.use(
          "/commerce",
          createBillingPortalRouter(
            new BillingPortalService({
              enabled: st.billingPortal?.enabled ?? false,
              configurationId: st.billingPortal?.configurationId ?? null,
              companyOfTenant: async (t) => {
                const c = (await d.crm!.store.list("companies", { tenantId: t }, { limit: 2 })) as Array<{ id: number }>;
                return c.length === 1 ? c[0].id : null;
              },
              customerOfCompany: async (companyId) => (await st.store.customerByCompany(companyId))?.stripeCustomerId ?? null,
              portalConfigurations: () => st.gateway.portalConfigurations(),
              createSession: (i) => st.gateway.createPortalSession(i),
              tenantDomains: async (t) => (await d.reader.listDomains(t)).filter((x) => x.status === "active").map((x) => x.domain),
            }),
          ),
        );
        // Baja, reactivación y cambio de plan desde el panel (apagados por defecto). Solo piden el cambio a Stripe:
        // el reflejo en pedidos y licencias llega por el webhook de siempre
        router.use(
          "/commerce",
          createSubscriptionSelfServiceRouter(
            (selfServiceRef.svc = new SubscriptionSelfService({
              // Se leen en cada petición (getters): un cambio de los interruptores se ve sin reconstruir el servicio
              flags: {
                get cancel() {
                  return st.selfServiceSubscription?.cancel ?? false;
                },
                get planChange() {
                  return st.selfServiceSubscription?.planChange ?? false;
                },
                get assistedRequests() {
                  return st.selfServiceControls?.assistedRequests ?? false;
                },
              },
              namespace: st.config.namespace,
              crmStore: d.crm.store,
              orders: d.orders.store,
              stripeStore: st.store,
              gateway: st.gateway,
              catalog: stripeCatalog,
              note: async (companyId, summary, actor) => void (await d.crm!.service.log("company", companyId, "note", summary, actor)),
              // Contratos personalizados cobrados en Stripe (Quantum): la baja usa NegotiatedBillingService.setCancel. Todo se
              // resuelve desde el tenant de la sesión → su empresa → SUS suscripciones; nunca desde un identificador del navegador
              negotiated:
                negotiated && d.subscriptions.termsBilling?.store
                  ? negotiatedCancelPort({ crmStore: d.crm.store, subscriptions: d.subscriptions.store, billing: d.subscriptions.termsBilling.store, contracts: d.crm.store as never, now: () => (d.subscriptions?.now ?? Date.now)(), billingEnabled: () => d.subscriptions?.termsBilling?.enabled === true, negotiated })
                  : undefined,
              negotiatedPlan:
                negotiated && commercialTerms && d.subscriptions.termsBilling?.store
                  ? negotiatedPlanPort({ crmStore: d.crm.store, subscriptions: d.subscriptions.store, billingStore: d.subscriptions.termsBilling.store, terms: commercialTerms, billing: termsBillingSvc!, negotiated, catalog: stripeCatalog, contracts: d.crm.store as never, now: () => (d.subscriptions?.now ?? Date.now)() })
                  : undefined,
              now: d.subscriptions.now,
            })),
          ),
        );
        // Recuperación de cobros (bandeja «Cobros en riesgo»): Stripe solo para releer, reintentar y el portal
        atRiskStripe.deps = {
          mode: st.config.mode,
          liveRetryAllowed: process.env.CP_RECOVERY_LIVE_RETRY === "1",
          invoice: (id) => st.gateway.invoice(id),
          failure: st.gateway.invoicePaymentFailure ? (id) => st.gateway.invoicePaymentFailure!(id) : undefined,
          pay: st.gateway.payInvoice ? (id, key) => st.gateway.payInvoice!(id, key) : undefined,
          subscriptionOf: async (companyId) => {
            const subs = await st.store.subscriptionsOfCompany(companyId);
            return subs.length === 1 ? st.gateway.subscription(subs[0]) : null;
          },
          settle: async (sub) => String(await processor.handleSubscription(sub.id)),
          portal: async (companyId) => {
            const link = await st.store.customerByCompany(companyId);
            const c = (await d.crm!.store.get("companies", companyId)) as { tenantId?: string | null } | null;
            const domain = c?.tenantId ? (await d.reader.listDomains(c.tenantId)).find((x) => x.status === "active")?.domain : undefined;
            if (!link || !domain) return null;
            return st.gateway.createPortalSession({ customerId: link.stripeCustomerId, returnUrl: `https://${domain}/admin/suscripcion`, ...(st.billingPortal?.configurationId ? { configuration: st.billingPortal.configurationId } : {}) });
          },
        };
        router.use("/stripe", createStripeRouter({ modulePurchases: () => ({ liveMissing: courtesyModulesRef.svc?.liveMissing() ?? ["courtesy_modules_unmounted"] }), config: st.config, store: st.store, gateway: st.gateway, catalog: stripeCatalog, checkout, processor, reconciler, now: d.subscriptions.now, orders: d.orders.store, fiscal: st.fiscal, legalUrls: st.fiscal?.legalUrls }));
      }
      // Webhook del proveedor de PRUEBAS: autenticado por firma (antes del montaje del router con tokens)
      if (d.orders.payments) app.post("/cp/v1/payments/test/webhook", paymentsWebhookHandler(orchestrator));
      // Bandeja «Cobros en riesgo»: impagos de suscripciones SaaS y de servicios externos, con acciones de recuperación
      const atRisk = new AtRiskService({
        orders: () => ordersStore.list({ states: ["past_due", "suspended"], limit: 500 }),
        company: async (id) => (await d.crm!.store.get("companies", id)) as { id: number; name: string; tenantId?: string | null } | null,
        invoices: d.stripe ? (orderId) => d.stripe!.store.listInvoiceRecords({ orderId, limit: 20 }) : undefined,
        events: d.commercialEvents ? (orderId) => d.commercialEvents!.list({ orderId, limit: 50 }) : undefined,
        get stripe() {
          return atRiskStripe.deps;
        },
        external: d.external
          ? async () => {
              const external = await d.external!.store.list();
              const events = new Map(await Promise.all(external.filter((x) => x.status === "past_due").map(async (x) => [x.id, await d.external!.store.events(x.id)] as const)));
              return revenueMetrics({ external, events, shadow: null, now: Date.now(), windowDays: 30 }).atRisk;
            }
          : undefined,
      });
      const atRiskWrap = (fn: (req: Request, res: Response) => Promise<void>) =>
        wrap(async (req, res) => {
          try {
            await fn(req, res);
          } catch (e) {
            if (!(e instanceof AtRiskError)) throw e;
            res.status(e.code === "not_found" ? 404 : e.code === "forbidden" ? 403 : 409).json({ error: e.code, message: e.message });
          }
        });
      const orderParam = (req: Request) => z.coerce.number().int().positive().parse(req.params.orderId);
      router.get("/revenue/at-risk", requireScope("billing:read"), atRiskWrap(async (_req, res) => void res.json(await atRisk.list())));
      router.post("/revenue/at-risk/:orderId/sync", requireScope("billing:write"), atRiskWrap(async (req, res) => {
        const out = await atRisk.sync(orderParam(req));
        opsLog("info", "Recovery", "sync", { orderId: orderParam(req), outcome: out.outcome, by: getAuth(req)?.tokenId ?? "operador" });
        res.json(out);
      }));
      router.post("/revenue/at-risk/:orderId/retry", requireScope("billing:write"), atRiskWrap(async (req, res) => {
        const out = await atRisk.retry(orderParam(req));
        opsLog("info", "Recovery", "retry", { orderId: orderParam(req), status: out.status, by: getAuth(req)?.tokenId ?? "operador" });
        res.json(out);
      }));
      router.post("/revenue/at-risk/:orderId/portal", requireScope("billing:write"), atRiskWrap(async (req, res) => {
        const out = await atRisk.portal(orderParam(req));
        opsLog("info", "Recovery", "portal_link", { orderId: orderParam(req), by: getAuth(req)?.tokenId ?? "operador" });
        res.setHeader("Cache-Control", "no-store");
        res.json(out);
      }));
    }
    // Origen del cobro (Stripe o simulación) desde los pedidos; sin pedidos activos, todo es simulación
    const orderStore = d.orders?.store;
    // Una suscripción cobrada en Stripe por condiciones personalizadas (sin pedido) también consta como Stripe: la ficha de empresa y la
    // suscripción no pueden decir «simulada» cuando Stripe ya cobró. Solo lectura; `orderId` 0 = sin pedido.
    const termsBillingStore = d.subscriptions?.termsBilling?.store;
    const originOf =
      orderStore || termsBillingStore
        ? async (sid: number) => {
            const byOrder = orderStore ? await subscriptionBilling(orderStore, sid) : ({ source: "shadow" } as const);
            if (byOrder.source === "stripe" || !termsBillingStore) return byOrder;
            const row = await termsBillingStore.bySubscription(sid);
            if (!row || !row.linkedAt || !LINKED_STATES.includes(row.status)) return byOrder;
            // Fuente de verdad del cobro: una factura PAGADA de importe mayor que cero. La suscripción activa, la prueba gratuita o
            // una factura de 0 € no son un cobro (no se infiere de campos secundarios).
            const paid = (await termsBillingStore.invoices(row.id, 100).catch(() => [])).filter((i) => i.status === "paid" && i.amountPaidCents > 0).sort((x, y) => (y.paidAt ?? y.createdAt) - (x.paidAt ?? x.createdAt))[0];
            // Plan contratado según las condiciones vigentes (el contrato del CRM puede no llevar plan)
            const live = await d.subscriptions?.terms?.list({ subscriptionId: sid, status: ["active", "scheduled"] }).catch(() => []);
            const planLine = (live ?? []).flatMap((t) => t.lines).find((l) => l.kind === "catalog" && l.chargeClass === "recurring" && l.catalog?.family === "core_plan");
            return {
              source: "stripe" as const,
              planName: planLine?.name ?? null,
              mode: d.stripe?.config.mode === "live" ? ("live" as const) : ("test" as const),
              orderId: 0,
              orderReference: null,
              orderState: "terms_billing" as never,
              graceEndsAt: row.graceEndsAt,
              stripeStatus: row.stripeStatus,
              trialEnd: row.stripeStatus === "trialing" ? row.currentPeriodEnd : null,
              lastPayment: paid
                ? { status: "succeeded" as const, purpose: paid.billingReason === "subscription_cycle" ? ("renewal" as const) : ("initial" as const), amountCents: paid.amountPaidCents, currency: paid.currency, at: paid.paidAt ?? paid.createdAt, periodStart: paid.periodStart }
                : null,
            };
          }
        : undefined;
    router.use("/subscriptions", createSubscriptionsRouter(svc, shadowBilling, originOf));
    // Facturación propia: emisor de las facturas = entidad jurídica de DF-1 (server/stripe/issuer.ts, solo lectura)
    if (d.invoicing) {
      const crmStore = d.crm.store;
      const issuer = { legalName: ISSUER.legalName, taxId: ISSUER.taxId, address: `${ISSUER.address.line1}, ${ISSUER.address.line2}`, postalCode: ISSUER.address.postalCode, city: ISSUER.address.city, country: ISSUER.address.country };
      const invoicing = new InvoicingService({
        store: d.invoicing.store,
        external: d.external?.store,
        company: async (id) => (await crmStore.get("companies", id)) as CompanyFiscal | null,
        issuer,
        seriesCode: d.invoicing.seriesCode,
        issueEnabled: d.invoicing.issueEnabled,
        // Ventas cobradas por Stripe desde el panel: comprador del perfil fiscal y documento fiscal emitido al expedir
        stripeSales: d.invoicing.stripeSales ?? null,
        // Factura expedida: alerta a la administración y, si es rectificativa, aviso al cliente con su número
        onIssued: async (inv) => {
          const company = ((await crmStore.get("companies", inv.companyId)) as { name?: string } | null)?.name ?? null;
          await adminAlerts?.raise("admin.invoice_issued", { key: `invoice:${inv.id}:issued`, occurredAt: inv.issuedAt ?? Date.now(), companyId: inv.companyId, company, summary: `${inv.kind === "rectification" ? "Factura rectificativa" : "Factura"} ${inv.number ?? ""} expedida.`.replace("  ", " "), status: { label: "Expedida", tone: "success" }, reference: inv.number, amount: { cents: inv.totalCents, currency: inv.currency }, link: "#/comercial/facturacion" });
          if (inv.kind === "rectification" && inv.number && customerNotices) await creditNoteNotice(customerNotices, { invoiceId: inv.id, companyId: inv.companyId, number: inv.number });
          // Factura expedida a mano: el mismo envío del PDF al correo de facturación que la automática (idempotente)
          if (inv.kind === "invoice") await d.invoicing?.automation?.sendIssued(inv);
        },
        now: d.subscriptions.now,
      });
      // Cargos extraordinarios y gastos variables (CRM 0028): solo con su tabla
      const company = async (id: number) => (await crmStore.get("companies", id)) as CompanyFiscal | null;
      const charges = d.invoicing.charges ? new ChargeService({ charges: d.invoicing.charges, invoices: d.invoicing.store, company, now: d.subscriptions.now }) : undefined;
      // Cobro de los cargos aprobados (CRM 0029): pago externo siempre; enlace de Stripe solo con Stripe y con la página
      // pública del CRM para las vueltas
      if (charges && d.invoicing.chargePayments) {
        const pub = d.external?.urls.acceptance;
        chargePaymentsRef.svc = new ChargePaymentService({
          payments: d.invoicing.chargePayments,
          charges,
          invoices: d.invoicing.store,
          company: async (id) => (await crmStore.get("companies", id)) as Awaited<ReturnType<ConstructorParameters<typeof ChargePaymentService>[0]["company"]>>,
          gateway: pub ? d.stripe?.gateway : undefined,
          stripeStore: d.stripe?.store,
          mode: d.stripe?.config.mode ?? "test",
          namespace: d.stripe?.config.namespace ?? "sin-stripe",
          liveEnabled: d.external?.liveEnabled,
          urls: { success: pub ? `${pub}/pago-recibido` : "", cancel: pub ? `${pub}/pago-cancelado` : "" },
          now: d.subscriptions.now,
          // Transferencias con justificante (CRM 0050): almacén privado de documentos y cerrojo por cargo entre procesos
          receipts: d.invoicing.receipts,
          lock: d.invoicing.chargeLock,
          bankReconciled: d.invoicing.bankReconciled,
          // Cobro de Stripe de una nota ya pagada por otra vía: no se contabiliza; error de cobro para revisar y reembolsar
          onDuplicate: async (x) => {
            const name = ((await crmStore.get("companies", x.charge.companyId)) as { name?: string } | null)?.name ?? null;
            await adminAlerts?.raise("admin.billing_error", {
              key: `charge-duplicate:${x.sessionId}`,
              occurredAt: Date.now(),
              companyId: x.charge.companyId,
              company: name,
              summary: `Cobro duplicado en Stripe de «${x.charge.concept}»: la nota de cobro ya estaba pagada${x.settledBy?.method === "bank_transfer" ? " por transferencia" : " por otra vía"}. No se ha contabilizado otra vez: revisa el caso y reembolsa el importe en Stripe.`,
              status: { label: "Revisar y reembolsar", tone: "error" },
              reference: x.invoice?.number ?? `cargo ${x.charge.id}`,
              ...(x.amountTotalCents !== null ? { amount: { cents: x.amountTotalCents, currency: x.charge.currency } } : {}),
              link: "#/comercial/servicios-externos",
            });
          },
        });
      }
      // Documentos con la marca de prueba cuando esta facturación trabaja en modo «test» (el mismo invoicingMode de /revenue/companies)
      // Cobro de los pedidos de dominio: el cargo puntual de siempre (solo modo real)
      // También con las altas apagadas: las renovaciones de dominios reales se siguen cobrando
      if (charges) {
        const chargeStore = d.invoicing.charges!;
        const invoices = d.invoicing.store;
        // Cobro de un pedido para el centro de dominios: el cargo y su factura (pagada tras el webhook firmado)
        domainPaymentFacts.read = async (ref) => {
          const m = /^charge:([0-9]+)$/.exec(ref ?? "");
          if (!m) return null;
          const charge = await chargeStore.get(Number(m[1]));
          const invoice = charge?.invoiceId ? await invoices.get(charge.invoiceId) : null;
          return { chargeId: charge?.id ?? null, invoiceId: invoice?.id ?? null, paid: invoice?.paymentStatus === "paid", paidAt: (invoice as { paidAt?: number | null } | null)?.paidAt ?? null, totalCents: invoice?.totalCents ?? null };
        };
      }
      if (d.domainPurchase?.store && charges && chargePaymentsRef.svc) {
        const invoiceStore = d.invoicing.store;
        domainBilling.payments = billingPayments({
          charges,
          links: chargePaymentsRef.svc,
          invoiceOfCharge: async (id) => {
            const charge = await d.invoicing!.charges!.get(id);
            return charge?.invoiceId ? invoiceStore.get(charge.invoiceId) : null;
          },
          companyOfTenant: async (t) => {
            const c = (await crmStore.list("companies", { tenantId: t }, { limit: 2 })) as Array<{ id: number }>;
            return c.length === 1 ? c[0].id : null;
          },
          company,
          tenantDomains: async (t) => (await d.reader.listDomains(t)).filter((x) => x.status === "active").map((x) => x.domain),
        });
      }
      router.use("/invoicing", createInvoicingRouter(invoicing, issuer, charges, chargePaymentsRef.svc, { mode: (d.invoicing.store as { mode?: "test" | "live" }).mode ?? "test" }));
      // Cobros únicos e infraestructura recurrente de clientes externos (CRM 0041): emiten cargos de esta facturación
      if (charges && d.invoicing.operations) {
        const ops = new ExternalOperationsService({
          store: d.invoicing.operations,
          company: async (id) => (await crmStore.get("companies", id)) as Awaited<ReturnType<ConstructorParameters<typeof ExternalOperationsService>[0]["company"]>>,
          charges,
          invoices: d.invoicing.store,
          payments: chargePaymentsRef.svc,
          mail: d.mail?.platform?.externalOperationsMail(),
          namespace: d.stripe?.config.namespace ?? "sin-stripe",
          now: d.subscriptions.now,
        });
        router.use("/external-ops", createExternalOperationsRouter(ops));
      }
    }
    // «Mi plan» de cada empresa (solo lectura, token de comercio del Core): contrato, periodo, cobro y facturas propias
    if (orderStore) {
      const crmStore = d.crm.store;
      const inv = d.invoicing;
      const stripe = d.stripe;
      const issuer = { legalName: ISSUER.legalName, taxId: ISSUER.taxId, address: `${ISSUER.address.line1}, ${ISSUER.address.line2}`, postalCode: ISSUER.address.postalCode, city: ISSUER.address.city, country: ISSUER.address.country };
      const plan = new TenantPlanService({
        companyOfTenant: async (t) => {
          const c = (await crmStore.list("companies", { tenantId: t }, { limit: 2 })) as Array<{ id: number; name: string }>;
          return c.length === 1 ? { id: c[0].id, name: c[0].name } : null;
        },
        orders: (companyId) => orderStore.list({ companyId }),
        subscription: (id) => svc.must(id).catch(() => null),
        customTerms: customTermsOfTenant ?? undefined,
        invoices: inv ? (companyId) => inv.store.list({ companyId, limit: 100 }) : undefined,
        invoiceHtml: inv ? (i) => invoiceHtml(i, issuer) : undefined,
        stripeStatus: stripe
          ? async (companyId) => {
              const subs = await stripe.store.subscriptionsOfCompany(companyId);
              if (subs.length !== 1) return null;
              const s = await stripe.gateway.subscription(subs[0]);
              return s ? { status: s.status, cancelAtPeriodEnd: s.cancelAtPeriodEnd || !!s.cancelAt } : null;
            }
          : undefined,
        billingPortalEnabled: stripe?.billingPortal?.enabled ?? false,
      });
      // Centro de suscripción, pagos y facturas: reutiliza «Mi plan», las condiciones vigentes, el cobro por condiciones
      // personalizadas (Stripe) y las facturas expedidas. No crea ningún libro nuevo ni escribe nada.
      const billingRows = d.subscriptions?.termsBilling?.store;
      const center = new TenantBillingCenterService({
        companyOfTenant: async (t) => {
          const c = (await crmStore.list("companies", { tenantId: t }, { limit: 2 })) as Array<{ id: number; name: string }>;
          return c.length === 1 ? { id: c[0].id, name: c[0].name } : null;
        },
        subscriptionsOf: async (companyId, tenantId) => ((await d.subscriptions?.store.list({ companyId })) ?? []).filter((s) => s.companyId === companyId && (s.tenantId === tenantId || s.tenantId === null)),
        billingRow: async (sid) => (billingRows ? billingRows.bySubscription(sid) : null),
        billingInvoices: async (bid) => (billingRows ? billingRows.invoices(bid, 100) : []),
        customTerms: customTermsOfTenant ? (t, companyId, sid) => customTermsOfTenant!(t, companyId, sid) : undefined,
        planName: async (sid) => {
          const live = await d.subscriptions?.terms?.list({ subscriptionId: sid, status: ["active", "scheduled"] }).catch(() => []);
          return (live ?? []).flatMap((x) => x.lines).find((l) => l.kind === "catalog" && l.chargeClass === "recurring" && l.catalog?.family === "core_plan")?.name ?? null;
        },
        order: (t) => plan.summary(t).catch(() => null),
        crmInvoices: inv ? (companyId) => inv.store.list({ companyId, limit: 100 }) : undefined,
        invoiceHtml: inv ? (i) => invoiceHtml(i, issuer) : undefined,
        stripeInvoiceLinks: stripe
          ? async (id) => {
              const g = await stripe.gateway.invoice(id);
              return g ? { pdfUrl: g.invoicePdf ?? null, hostedUrl: g.hostedInvoiceUrl ?? null, customerId: g.customerId } : null;
            }
          : undefined,
        portalEnabled: stripe?.billingPortal?.enabled ?? false,
        now: d.subscriptions?.now ?? Date.now,
      });
      router.use("/commerce", createTenantPlanRouter(plan, center));
      // Solicitudes de gestión de la suscripción (baja y cambio de plan asistidos): oportunidad del CRM con acuse y estado.
      // El plan y los módulos actuales salen del centro de suscripción de la empresa (nunca del navegador).
      // Pedir no cobra ni cambia nada, así que está disponible para cualquier empresa: la baja la autoriza un operador
      router.use(
        "/commerce",
        createManagementRequestsRouter({
          enabled: () => true,
          onCancelRequest: async (x) => {
            await adminAlerts?.raise("admin.cancellation_requested", {
              key: `cancel-request:${x.reference}`,
              occurredAt: x.createdAt,
              companyId: x.companyId,
              company: x.company,
              summary: "Un administrador de la empresa pide la baja de la suscripción.",
              status: { label: "Por autorizar", tone: "warning" },
              reference: x.reference,
              link: "#/soporte/bajas",
            });
          },
          crm: d.crm.service,
          store: crmStore,
          context: async (t) => {
            const c = await center.center(t);
            const fee = c.fee ? `${(c.fee.totalCents / 100).toFixed(2).replace(".", ",")} ${c.fee.currency}${c.fee.interval === "year" ? " al año" : c.fee.interval === "month" ? " al mes" : ""} con impuestos` : null;
            return { planName: c.contracted?.planName ?? null, included: c.included, fee, customTerms: c.customTerms };
          },
          now: d.subscriptions?.now,
        }),
      );
      // Bajas por autorizar (CRM): lista y decisión del operador
      router.use(
        "/cancellation-requests",
        createCancellationAuthorizationsRouter({
          crm: d.crm.service,
          store: crmStore,
          cancel: selfServiceRef.svc ? (t, reason, opts) => selfServiceRef.svc!.authorizedCancel(t, { reason }, opts) : null,
        }),
      );
    }
    // Catálogo de comunicaciones (solo lectura) y despacho manual de las pendientes
    router.get("/notifications/catalog", requireScope("ops:read"), wrap(async (_req, res) => void res.json({ templates: catalogView() })));
    const queue = d.commercialEvents as (typeof d.commercialEvents & Partial<CommercialEventDispatchQueue>) | undefined;
    if (d.notifications && d.mail?.platform && queue?.claimDispatch && queue.finishDispatch) {
      const mailer = d.mail.platform;
      const products = catalogFromWebStore(d.web.store);
      const dispatcher = new NotificationDispatcher({
        queue: queue as CommercialEventDispatchQueue,
        send: (t, k, c, to, content) => mailer.send(t, k, c, to, content),
        crmStore: d.crm.store,
        orders: d.orders?.store,
        hostOf: async (tenantId) => choosePublicDomain(await d.reader.listDomains(tenantId))?.domain ?? null,
        productName: async (key) => (await products.product(key))?.name ?? null,
        supportEmail: mailer.policy.supportEmail ?? null,
        since: d.notifications.since,
        now: d.subscriptions.now,
      });
      router.post("/notifications/dispatch", requireScope("ops:write"), wrap(async (_req, res) => void res.json(await dispatcher.run(100))));
    }
  }

  // Vista previa de las comunicaciones con DATOS FICTICIOS (no envía nada ni lee datos de clientes)
  // Centro de Plantillas: catálogo maestro (todas las comunicaciones) con metadatos y su vista previa con datos ficticios
  router.get("/notifications/templates", requireScope("ops:read"), wrap(async (_req, res) => void res.json({ templates: allTestEmails().map(({ html: _h, text: _t, ...m }) => m) })));
  router.get(
    "/notifications/templates/:id",
    requireScope("ops:read"),
    wrap(async (req, res) => {
      const t = allTestEmails().find((x) => x.id === String(req.params.id));
      if (!t) return void res.status(404).json({ error: "not_found", message: "Plantilla no encontrada" });
      res.setHeader("Cache-Control", "no-store");
      res.json({ template: t });
    }),
  );
  router.get("/notifications/preview", requireScope("ops:read"), wrap(async (_req, res) => void res.json({ ids: TEMPLATE_CATALOG.filter(hasPreview).map((t) => t.id) })));
  router.get(
    "/notifications/preview/:id",
    requireScope("ops:read"),
    wrap(async (req, res) => {
      const p = previewTemplate(String(req.params.id));
      if (!p) return void res.status(404).json({ error: "not_found", message: "Esa comunicación no tiene vista previa (la envía Stripe o aún no tiene disparador)" });
      res.json({ preview: p });
    }),
  );

  // Envío de PRUEBA de las comunicaciones de plataforma (datos ficticios) a UN destinatario, por la bandeja real. Solo con
  // MAIL_MODE=sandbox: la política entrega únicamente a la lista de autorizados. En live u off, 409 (nunca a clientes).
  if (d.mail?.platform) {
    const mailer = d.mail.platform;
    router.post(
      "/notifications/test-send",
      requireScope("ops:write"),
      wrap(async (req, res) => {
        const b = z.object({ to: z.string().trim().email().max(254), ids: z.array(z.string().max(80)).max(120).optional() }).strict().parse(req.body);
        if (mailer.policy.mode === "off") return void res.status(409).json({ error: "mail_off", message: "El correo de la plataforma está desactivado (MAIL_MODE=off)" });
        // Con el correo real, las pruebas (datos ficticios) solo van a buzones autorizados por su dirección exacta: los del
        // entorno o los de CRM → Correo de pruebas. Nunca a un cliente.
        const to = normalizeEmail(b.to);
        if (mailer.policy.mode === "live" && !(to && (mailer.policy.allowAddresses.has(to) || d.mail?.sandbox?.snapshot().addresses.has(to))))
          return void res.status(403).json({ error: "test_recipient_not_allowed", message: "Con el correo real, las pruebas solo se envían a buzones de prueba autorizados (Comunicaciones → Alertas administrativas → Correo de pruebas)" });
        const run = Date.now().toString(36);
        // Catálogo maestro (todas las plantillas, datos ficticios); cada una, un mensaje con su número en el asunto
        const list = allTestEmails().filter((x) => !b.ids || b.ids.includes(x.id));
        const results: Array<{ id: string; name: string; status: string; reason: string | null; outboxId: number | null }> = [];
        for (let n = 0; n < list.length; n++) {
          const p = list[n];
          const subject = `[PRUEBA ${String(n + 1).padStart(2, "0")}/${list.length}] Big Elephant — ${p.name}`;
          const r = await mailer.send(null, `test:${run}:${p.id}`, "operational", b.to, { subject, html: p.html, text: p.text });
          results.push({ id: p.id, name: p.name, status: r.status, reason: r.reason, outboxId: r.id });
        }
        // Entrega inmediata (sin esperar al ciclo de la bandeja); el resultado del proveedor queda en la trazabilidad
        await mailer.service.drain(list.length).catch(() => undefined);
        opsLog("info", "Mail", "test_send", { run, count: results.length, by: getAuth(req)?.tokenId ?? "operador" });
        res.json({ run, sent: results.length, results });
      }),
    );

    // Prueba CONTROLADA de los avisos internos de contratación y cobro a Dirección: un evento SINTÉTICO, claramente marcado como
    // prueba (sin contrato, cobro ni operación real), enviado dos veces con la misma clave para comprobar la idempotencia.
    // Mismo camino que los avisos reales (PlatformMailer.billingNotice → bandeja → proveedor).
    router.post(
      "/billing-notices/test",
      requireScope("ops:write"),
      wrap(async (req, res) => {
        z.object({}).strict().parse(req.body ?? {});
        if (mailer.policy.mode === "off") return void res.status(409).json({ error: "mail_off", message: "El correo de la plataforma está desactivado (MAIL_MODE=off)" });
        const run = Date.now().toString(36);
        const when = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", dateStyle: "long", timeStyle: "short" }).format(new Date());
        const title = "[PRUEBA] Aviso de cobro sintético · sin contrato ni cobro reales";
        const lines = [
          "PRUEBA CONTROLADA del servicio de avisos a Dirección. Este evento es SINTÉTICO: no corresponde a ningún contrato, cobro ni operación real y no requiere ninguna acción.",
          "Acontecimiento: Primer cobro real confirmado (SIMULADO).",
          `Fecha y hora (España): ${when}.`,
          "Empresa: EMPRESA DE PRUEBA (n.º 0). Contrato: CT-PRUEBA · Suscripción: SUB-PRUEBA.",
          "Plan y servicios: Plan de prueba. Cuota contratada: 0,00 € + IVA 0,00 € = 0,00 € (simulada).",
          "Importe efectivamente cobrado: 0,00 € (sintético; ningún cargo real).",
          "Estado de la suscripción: ficticio. Estado de la plataforma: ficticio.",
          "Acción requerida: ninguna.",
          `Identificador de la prueba: ${run}`,
        ];
        const key = `test:${run}`;
        const first = await mailer.billingNotice(key, title, lines);
        const second = await mailer.billingNotice(key, title, lines);
        // Entrega inmediata; el resultado del proveedor queda en la bandeja de salida (CRM → Comunicaciones)
        await mailer.service.drain(5).catch(() => undefined);
        const pick = (r: typeof first) => (r ? { status: r.status, reason: r.reason ?? null, outboxId: r.id ?? null, duplicate: r.duplicate ?? false } : null);
        opsLog("info", "Mail", "billing_notice_test", { run, by: getAuth(req)?.tokenId ?? "operador" });
        res.json({ run, key: `billing-notice:${key}`, first: pick(first), secondSameKey: pick(second), idempotent: !!second && (second.duplicate === true || second.id === first?.id) });
      }),
    );
  }

  // Trazabilidad de los avisos de plataforma: qué se envió, a quién (enmascarado), por qué evento, cuándo, estado,
  // error e historial (incluidos los eventos del proveedor). Solo lectura; sin direcciones completas ni cuerpos.
  if (d.mail?.ledger) {
    const ledger = d.mail.ledger;
    const listQuery = z
      .object({
        status: z.enum(MAIL_STATUSES).optional(),
        category: z.string().trim().regex(/^[a-z_]{1,40}$/).optional(),
        tenantId: z.string().trim().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/).optional(),
        template: z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,80}$/).optional(),
        beforeId: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .strict();
    router.get("/mail/outbox", requireScope("ops:read"), wrap(async (req, res) => void res.json({ messages: await ledger.list(listQuery.parse(req.query)) })));
    router.get(
      "/mail/outbox/:id",
      requireScope("ops:read"),
      wrap(async (req, res) => {
        const id = z.coerce.number().int().positive().parse(req.params.id);
        const h = await ledger.history(id);
        if (!h) return void res.status(404).json({ error: "not_found", message: "Mensaje no encontrado" });
        res.json(h);
      }),
    );
  }

  // Correo de pruebas gestionado desde el CRM: buzones y tipos internos que se suman a los del entorno. Solo cuentan en
  // sandbox (no cambian el modo ni el ámbito de empresas); editar exige operators:write y queda versionado.
  if (d.mail?.sandbox && d.mail.policy) {
    const sandbox = d.mail.sandbox;
    const policy = d.mail.policy;
    const view = async () => ({
      mode: policy.mode,
      environment: {
        addresses: Array.from(policy.allowAddresses).map(maskRecipient),
        domains: Array.from(policy.allowDomains),
        categories: policy.scope.categories ? Array.from(policy.scope.categories) : null,
        tenants: policy.scope.tenants ? Array.from(policy.scope.tenants) : null,
      },
      managed: await sandbox.read(),
      managedCategories: MANAGED_CATEGORIES,
      maxAddresses: MAX_MANAGED_ADDRESSES,
    });
    const body = z.object({ addresses: z.array(z.string().max(254)).max(50), categories: z.array(z.string().max(40)).max(10), expectedVersion: z.number().int().min(0) }).strict();
    router.get("/mail/sandbox", requireScope("ops:read"), wrap(async (_req, res) => void res.json(await view())));
    router.get("/mail/sandbox/history", requireScope("ops:read"), wrap(async (_req, res) => void res.json({ history: await sandbox.history(20) })));
    router.put(
      "/mail/sandbox",
      requireScope("operators:write"),
      wrap(async (req, res) => {
        const b = body.parse(req.body);
        const auth = getAuth(req)!;
        await sandbox.save({ addresses: b.addresses, categories: b.categories }, b.expectedVersion, `${auth.actor.type}:${auth.actor.id}`);
        res.json(await view());
      }),
    );
  }

  if (d.tickets) {
    const tickets = d.tickets;
    router.use("/tickets", createTicketRepliesRouter(tickets, d.supportReplies ?? null));
    router.use("/tickets", createTicketAttachmentsRouter(tickets, d.supportAttachments ?? null, { scanStatus: d.supportScanStatus ?? null, access: d.supportAttachmentAccess }));
    if (d.supportAttachmentAntivirus) router.use("/", createAttachmentAntivirusRouter(d.supportAttachmentAntivirus));
    if (d.supportAttachments && d.supportAttachmentAccess) router.use("/", createAttachmentAccessRouter(d.supportAttachmentAccess, async (t) => (await d.reader.getTenant(t)) !== null));
    router.use("/tickets", createTicketsRouter(tickets, { ledger: d.mail?.ledger ?? null, directory: d.supportDirectory ?? null }));
    // Soporte desde el panel de cada empresa (token del Core; nunca notas internas ni datos del equipo)
    router.use("/commerce", createCustomerAttachmentsRouter(tickets, d.supportAttachments ?? null, { access: d.supportAttachmentAccess }));
    router.use("/commerce", createCustomerTicketsRouter(tickets, { attachments: d.supportAttachments ?? null, attachmentAccess: d.supportAttachmentAccess, grants: d.capabilities ? (t) => d.capabilities!.list(t) : undefined }));
    // Vista por empresa: el tenant de la ruta fuerza el filtro y valida su existencia.
    router.get(
      "/tenants/:id/tickets",
      requireScope("tickets:read"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        if (!(await d.reader.getTenant(id))) throw new RegistryError("not_found", "Tenant no encontrado");
        const status = z.enum(["open", "in_progress", "waiting_customer", "resolved", "closed"]).optional().parse(req.query.status);
        const limit = z.coerce.number().int().min(1).max(200).default(50).parse(req.query.limit);
        const offset = z.coerce.number().int().min(0).max(100_000).default(0).parse(req.query.offset);
        const { items, total } = await tickets.list({ tenantId: id, status, limit, offset });
        res.json({ tickets: items, total, limit, offset });
      }),
    );
  }

  // ── Documentación de la relación contractual (operadores; entrega por procedimiento verificable) ──
  router.get(
    "/tenants/:id/relationship-export",
    requireScope("billing:read"),
    requireScope("tickets:read"),
    wrap(async (req, res) => {
      const id = idSchema.parse(req.params.id);
      try {
        const bundle = await buildRelationshipExport(
          id,
          {
            tenant: async (t) => {
              const x = await d.reader.getTenant(t);
              return x ? { id: x.id, displayName: x.displayName, status: x.status, statusReason: x.statusReason, createdAt: x.createdAt, updatedAt: x.updatedAt } : null;
            },
            orders: d.orders ? async () => (await d.orders!.store.list({ limit: 500 })) as unknown as Array<Record<string, unknown> & { id: number; tenantId: string | null }> : undefined,
            billing: d.billingStore ? async (t) => ({ subscription: await d.billingStore!.getSubscriptionByTenant(t), invoices: await d.billingStore!.listInvoices(t) }) : undefined,
            stripeInvoices: d.stripe ? (orderId) => d.stripe!.store.listInvoiceRecords({ orderId, limit: 200 }) : undefined,
            fiscalDocuments: d.stripe ? (orderId) => d.stripe!.store.listFiscalDocuments({ orderId, limit: 200 }) : undefined,
            tickets: d.tickets
              ? async (t) => {
                  const { items } = await d.tickets!.list({ tenantId: t, limit: 200, offset: 0 });
                  return Promise.all(items.map((x) => d.tickets!.get(x.id, { tenantId: t }))) as unknown as Array<{ ticket: Record<string, unknown>; events: Array<Record<string, unknown> & { internal: boolean }> }>;
                }
              : undefined,
          },
          {
            now: Date.now(),
            by: getAuth(req)?.tokenId ?? "operador",
            // Fecha de la solicitud de la persona propietaria (para el plazo de 5 días hábiles)
            requestedAt: req.query.requestedAt ? z.coerce.date().parse(req.query.requestedAt).getTime() : undefined,
          },
        );
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Disposition", `attachment; filename="relacion-${id}.json"`);
        res.json(bundle);
      } catch (e) {
        if (e instanceof RelationshipNotFoundError) return void res.status(404).json({ error: "not_found", message: "Tenant no encontrado" });
        if (e instanceof CalendarUnavailableError) return void res.status(409).json({ error: "calendar_unavailable", message: e.message });
        throw e;
      }
    }),
  );

  // ── Métricas (Prometheus) ──────────────────────────────────────────────────
  router.get(
    "/metrics",
    requireScope("usage:read"),
    wrap(async (_req, res) => {
      res.type("text/plain; version=0.0.4").send(await renderMetrics({ reader: d.reader, usage: d.usage, entitlements: d.entitlements }));
    }),
  );

  // ── Plantillas ─────────────────────────────────────────────────────────────
  router.get(
    "/templates",
    requireScope("tenants:read"),
    wrap(async (_req, res) => {
      res.json({
        templates: TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, sector: t.sector, recommendedModules: t.recommendedModules })),
      });
    }),
  );

  // ── Aprovisionamiento ──────────────────────────────────────────────────────
  if (d.provisioning) {
    router.post(
      "/provisioning",
      requireScope("provisioning:write"),
      wrap(async (req, res) => {
        const b = z
          .object({
            tenantId: z.string(),
            displayName: z.string().min(1).max(200),
            adminEmail: z.string().email(),
            adminName: z.string().max(120).optional(),
            platformDomain: z.string(),
            modules: z.array(z.string()).max(50).optional(),
            trialDays: z.number().int().min(1).max(90).optional(),
            brand: z.record(z.string(), z.string().max(300)).optional(),
            templateId: z.string().max(64).optional(),
          })
          .parse(req.body);
        const a = actor(req);
        const access = d.tenantAccess;
        const r = await withAdminInviteDelivery(
          await d.provisioning!.run(b, a),
          access ? () => deliverAdminInvite(access.client, { tenantId: b.tenantId, adminEmail: b.adminEmail, operator: `${a.type}:${a.id}` }) : null,
        );
        res.status(r.status === "completed" ? 201 : 202).json(r);
      }),
    );
    // Listado global de altas para Operación SaaS (sin datos personales: ni el correo del administrador)
    const provisioningStatus = z.enum(["pending", "running", "failed", "completed", "aborted"]);
    router.get(
      "/provisioning",
      requireScope("tenants:read"),
      wrap(async (req, res) => {
        const status = provisioningStatus.optional().parse(req.query.status);
        const limit = z.coerce.number().int().min(1).max(200).default(50).parse(req.query.limit);
        const offset = z.coerce.number().int().min(0).max(100_000).default(0).parse(req.query.offset);
        const { items, total } = await d.provisioning!.list({ status, limit, offset });
        res.json({
          provisioning: items.map((r) => {
            const failed = Object.entries(r.steps).find(([, s]) => s?.state === "failed")?.[0] ?? null;
            return {
              tenantId: r.tenantId,
              displayName: r.request.displayName,
              status: r.status,
              attempts: r.attempts,
              completedSteps: Object.values(r.steps).filter((s) => s?.state === "done").length,
              failedStep: r.status === "failed" ? failed : null,
              lastError: r.lastError,
              updatedAt: r.updatedAt,
            };
          }),
          total,
          limit,
          offset,
        });
      }),
    );
    // Reintento idempotente con la petición GUARDADA (el cuerpo no se admite: no se puede cambiar el alta)
    router.post(
      "/provisioning/:id/retry",
      requireScope("provisioning:write"),
      wrap(async (req, res) => {
        if (req.body && Object.keys(req.body).length) throw new ProvisioningError("invalid_request", "El reintento usa la petición guardada: no admite cuerpo");
        const r = await d.provisioning!.retry(idSchema.parse(req.params.id), actor(req));
        res.status(r.status === "completed" ? 200 : 202).json(r);
      }),
    );
    router.get(
      "/provisioning/:id",
      requireScope("tenants:read"),
      wrap(async (req, res) => {
        const s = await d.provisioning!.status(idSchema.parse(req.params.id));
        if (!s) throw new ProvisioningError("not_found", "Sin alta para ese tenant");
        res.json({ status: s.status, steps: s.steps, attempts: s.attempts, lastError: s.lastError });
      }),
    );
    router.post(
      "/provisioning/:id/abort",
      requireScope("provisioning:write"),
      wrap(async (req, res) => {
        const b = z.object({ reason: z.string().min(3).max(200) }).parse(req.body);
        await d.provisioning!.abort(idSchema.parse(req.params.id), { ...actor(req), type: "operator" }, b.reason);
        res.status(204).end();
      }),
    );
  }

  // ── Facturación ────────────────────────────────────────────────────────────
  if (d.billing && d.billingStore) {
    // Debe registrarse antes de `/billing/:id` para que "plans" no se interprete como id de empresa.
    router.get(
      "/billing/plans",
      requireScope("billing:read"),
      wrap(async (_req, res) => {
        const c = d.billing!.getCatalog();
        res.json({
          plans: c.plans.map((p) => ({
            id: p.id,
            name: p.name,
            kind: p.kind,
            interval: p.interval,
            priceCents: p.priceCents,
            currency: p.currency,
            includedModules: p.includedModules,
            maxCustomDomains: p.maxCustomDomains,
            quotas: p.quotas,
            billable: p.priceCents !== null,
          })),
          modules: c.modules,
          trialDays: c.trialDays,
          graceDays: c.graceDays,
        });
      }),
    );
    router.post(
      "/billing/:id/trial",
      requireScope("billing:write"),
      wrap(async (req, res) => {
        const b = z.object({ planId: z.string(), modules: z.array(z.string()).optional(), customerId: z.string().optional() }).parse(req.body);
        res.status(201).json({ subscription: await d.billing!.startTrial({ tenantId: idSchema.parse(req.params.id), ...b }) });
      }),
    );
    router.post(
      "/billing/:id/subscribe",
      requireScope("billing:write"),
      wrap(async (req, res) => {
        const b = z.object({ customerId: z.string().optional() }).parse(req.body ?? {});
        res.json(await d.billing!.subscribe(idSchema.parse(req.params.id), b));
      }),
    );
    router.post(
      "/billing/:id/plan",
      requireScope("billing:write"),
      wrap(async (req, res) => {
        const b = z.object({ planId: z.string(), when: z.enum(["now", "period_end"]).default("period_end") }).parse(req.body);
        res.json({ subscription: await d.billing!.changePlan(idSchema.parse(req.params.id), b.planId, b.when) });
      }),
    );
    router.post(
      "/billing/:id/cancel",
      requireScope("billing:write"),
      wrap(async (req, res) => {
        const b = z.object({ atPeriodEnd: z.boolean().default(true) }).parse(req.body ?? {});
        res.json({ subscription: await d.billing!.cancel(idSchema.parse(req.params.id), b) });
      }),
    );
    router.get(
      "/billing/:id",
      requireScope("billing:read"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        res.json({ subscription: await d.billingStore!.getSubscriptionByTenant(id), invoices: await d.billingStore!.listInvoices(id) });
      }),
    );
  }

  // ── Soporte delegado ───────────────────────────────────────────────────────
  if (d.support && d.supportSecret) {
    router.post(
      "/tenants/:id/support-access",
      requireScope("support:write"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        const b = z
          .object({
            // Se ignora: el acceso queda a nombre de la identidad AUTENTICADA (auditoría no falsificable)
            operator: z.string().min(2).max(100).optional(),
            reason: z.string().min(5).max(300),
            // Duración limitada (minutos) o «hasta revocación» (sin caducidad fija de la autorización)
            minutes: z.number().int().min(1).max(240).optional(),
            untilRevoked: z.boolean().default(false),
            readOnly: z.boolean().default(true),
          })
          .refine((x) => x.untilRevoked || x.minutes !== undefined, { message: "Indica la duración o «hasta revocación»", path: ["minutes"] })
          .parse(req.body);
        const t = await d.reader.getTenant(id);
        if (!t) throw new RegistryError("not_found", "Tenant no encontrado");
        if (t.status === "deleted" || t.status === "deleting") throw new RegistryError("conflict", "El tenant no admite acceso");
        const auth = getAuth(req)!;
        const a = auth.actor;
        const isAdmin = SUPPORT_WRITE_ROLES.has(auth.operator?.operator.role ?? "");
        // Modificación: solo administración (admin o superadmin) con sesión de operador humano; soporte, solo lectura.
        // Nunca por defecto: hay que pedirla expresamente (readOnly:false) en cada sesión.
        if (!b.readOnly && !isAdmin) {
          return void res.status(403).json({ error: "forbidden", message: "Solo administración puede abrir un acceso de soporte con modificación" });
        }
        // «Hasta revocación»: también solo administración (no amplía permisos: mismos vetos y la misma auditoría)
        if (b.untilRevoked && !isAdmin) {
          return void res.status(403).json({ error: "forbidden", message: "Solo administración puede conceder un acceso de soporte hasta revocación" });
        }
        const primary = (await d.reader.listDomains(id)).find((x) => x.isPrimary && x.status === "active");
        // Una autorización indefinida que no se puede usar no se crea (quedaría vigente sin que nadie la vea abrirse)
        if (b.untilRevoked && !primary) {
          return void res.status(409).json({ error: "no_primary_domain", message: "La empresa no tiene dominio principal activo: no se puede abrir su panel" });
        }
        const g = await d.support!.create({ tenantId: id, reason: b.reason, readOnly: b.readOnly, untilRevoked: b.untilRevoked, minutes: b.untilRevoked ? undefined : b.minutes, operator: `${a.type}:${a.id}` });
        // Enlace de entrada de 120 s y un solo uso (la cookie de la sesión la emite el Core al canjearlo)
        const token = await signSupportToken(g, d.supportSecret!);
        res.status(201).json({
          grantId: g.id,
          expiresAt: g.untilRevoked ? null : new Date(g.expiresAt).toISOString(),
          untilRevoked: g.untilRevoked,
          readOnly: g.readOnly,
          enterUrl: primary ? `https://${primary.domain}/_support/enter?t=${token}` : null,
          token: primary ? undefined : token,
        });
      }),
    );
    const grantView = (g: SupportGrantListed) => ({
      grantId: g.id,
      tenantId: g.tenantId,
      tenantName: g.tenantName,
      operator: g.operator,
      reason: g.reason,
      readOnly: g.readOnly,
      untilRevoked: g.untilRevoked,
      createdAt: new Date(g.createdAt).toISOString(),
      expiresAt: g.untilRevoked ? null : new Date(g.expiresAt).toISOString(),
      lastActivityAt: g.lastActivityAt ? new Date(g.lastActivityAt).toISOString() : null,
      state: "active" as const,
    });
    // Accesos de soporte vigentes de una empresa (para verlos y revocarlos desde el CRM)
    router.get(
      "/tenants/:id/support-access",
      requireScope("support:write"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        const rows = d.support!.listActive ? await d.support!.listActive(id) : [];
        res.setHeader("Cache-Control", "no-store");
        res.json({ grants: rows.map(grantView) });
      }),
    );
    // Accesos de soporte vigentes de TODAS las empresas (gestión de accesos delegados del CRM)
    router.get(
      "/support-access",
      requireScope("support:write"),
      wrap(async (_req, res) => {
        const rows = d.support!.listAllActive ? await d.support!.listAllActive() : [];
        res.setHeader("Cache-Control", "no-store");
        res.json({ grants: rows.map(grantView) });
      }),
    );
    // Nueva sesión de una autorización vigente (renovación): solo su beneficiario, autenticado ahora en el CRM, y con
    // modificación solo si sigue siendo administración. La autorización no cambia; queda `support.session_renewed`.
    router.post(
      "/support-access/:grantId/session",
      requireScope("support:write"),
      wrap(async (req, res) => {
        const grantId = z.string().regex(/^[a-f0-9]{32}$/).parse(req.params.grantId);
        const auth = getAuth(req)!;
        const a = auth.actor;
        const me = `${a.type}:${a.id}`;
        const g = d.support!.getGrant ? await d.support!.getGrant(grantId) : null;
        if (!g || !grantActive(g)) return void res.status(404).json({ error: "not_found", message: "El acceso de soporte no existe o ya no está vigente" });
        if (g.operator !== me) return void res.status(403).json({ error: "forbidden", message: "Solo el operador autorizado puede abrir una sesión con este acceso" });
        // Con modificación o «hasta revocación» (que solo concede administración): solo si sigue siendo administración
        if ((!g.readOnly || g.untilRevoked) && !SUPPORT_WRITE_ROLES.has(auth.operator?.operator.role ?? "")) {
          return void res.status(403).json({ error: "forbidden", message: "Tu rol ya no permite abrir sesiones con este acceso de soporte" });
        }
        const t = await d.reader.getTenant(g.tenantId);
        if (!t || t.status === "deleted" || t.status === "deleting") throw new RegistryError("conflict", "El tenant no admite acceso");
        if (!d.support!.record) throw new Error("Auditoría de soporte no disponible");
        // Sin registro no hay sesión nueva
        await d.support!.record(g.tenantId, me, "support.session_renewed", { grantId: g.id, readOnly: g.readOnly, untilRevoked: g.untilRevoked });
        const token = await signSupportToken(g, d.supportSecret!);
        const primary = (await d.reader.listDomains(g.tenantId)).find((x) => x.isPrimary && x.status === "active");
        res.setHeader("Cache-Control", "no-store");
        res.status(201).json({
          grantId: g.id,
          untilRevoked: g.untilRevoked,
          readOnly: g.readOnly,
          expiresAt: g.untilRevoked ? null : new Date(g.expiresAt).toISOString(),
          enterUrl: primary ? `https://${primary.domain}/_support/enter?t=${token}` : null,
          token: primary ? undefined : token,
        });
      }),
    );
    // Revocar la autorización: deja de valer en el servidor para todas sus sesiones (el Core la lee en cada petición)
    router.delete(
      "/support-access/:grantId",
      requireScope("support:write"),
      wrap(async (req, res) => {
        const a = getAuth(req)!.actor;
        const operator = `${a.type}:${a.id}`; // nunca el nombre que envíe quien llama
        const grantId = z.string().regex(/^[a-f0-9]{32}$/).parse(req.params.grantId);
        if (d.support!.getGrant && !(await d.support!.getGrant(grantId))) return void res.status(404).json({ error: "not_found", message: "Acceso de soporte no encontrado" });
        await d.support!.revoke(grantId, operator);
        res.status(204).end();
      }),
    );
  }

  // ── Accesos de las empresas clientes ─────────────────────────────────────────
  if (d.tenantAccess) {
    registerTenantAccessRoutes(router, {
      client: d.tenantAccess.client,
      tenantExists: async (id) => {
        const t = await d.reader.getTenant(id);
        return !!t && t.status !== "deleted" && t.status !== "deleting";
      },
      record: (req, id, action, details) => d.registry.recordEvent(id, actor(req), action, details),
      operatorOf: (req) => {
        const a = getAuth(req)!.actor;
        return `${a.type}:${a.id}`;
      },
      requireRead: requireScope("tenants:read"),
      requireWrite: requireScope("support:write"),
      // Soporte invita personal; conceder «Administrador» queda para quien administra empresas (tenants:write)
      canGrant: (req, role) => {
        const scopes = getAuth(req)!.scopes;
        return scopes.has("support:write") && (role !== "admin" || scopes.has("tenants:write"));
      },
      wrap,
    });
  }

  // ── Uso ────────────────────────────────────────────────────────────────────
  if (d.usage) {
    router.get(
      "/usage/:id",
      requireScope("usage:read"),
      wrap(async (req, res) => {
        const id = idSchema.parse(req.params.id);
        const days = z.coerce.number().int().min(1).max(90).default(30).parse(req.query.days ?? undefined);
        const to = Date.now() + 3_600_000;
        const rows = await d.usage!.list(id, to - days * 86_400_000, to);
        const totals: Record<string, number> = {};
        for (const r of rows) totals[r.metric] = (totals[r.metric] ?? 0) + r.quantity;
        res.json({ tenantId: id, days, totals, hourly: rows });
      }),
    );
  }

  // Registro de eventos comerciales: solo lectura y siempre acotado a una operación, empresa o tenant
  if (d.commercialEvents) {
    const log = d.commercialEvents;
    router.get(
      "/commercial-events",
      requireScope("ops:read"),
      wrap(async (req, res) => {
        const q = req.query as Record<string, string | undefined>;
        const bad = (message: string) => void res.status(400).json({ error: "invalid_input", message });
        const badInt = ["companyId", "orderId", "subscriptionId", "trialId", "afterId", "limit"].find((k) => q[k] !== undefined && !(Number.isInteger(Number(q[k])) && Number(q[k]) > 0));
        if (badInt) return bad(`${badInt} no es válido`);
        const int = (k: string) => (q[k] === undefined ? undefined : Number(q[k]));
        const f: CommercialEventFilter = {
          correlationId: q.correlationId?.slice(0, 40),
          tenantId: q.tenantId?.slice(0, 63),
          companyId: int("companyId"),
          orderId: int("orderId"),
          subscriptionId: int("subscriptionId"),
          trialId: int("trialId"),
          afterId: int("afterId"),
          limit: Math.min(int("limit") ?? 200, 1000),
        };
        if ([f.correlationId, f.tenantId, f.companyId, f.orderId, f.subscriptionId, f.trialId].every((x) => x === undefined))
          return bad("Indica correlationId, tenantId, companyId, orderId, subscriptionId o trialId");
        if (q.types) {
          const types = q.types.split(",").map((t) => t.trim());
          if (types.some((t) => !(COMMERCIAL_EVENT_TYPES as readonly string[]).includes(t))) return bad("Tipo de evento desconocido");
          f.types = types as CommercialEventType[];
        }
        res.json({ events: await log.list(f) });
      }),
    );
  }

  // Correo: modo efectivo y diagnóstico de la cuenta del proveedor (solo lecturas; nunca envía)
  if (d.mail) {
    const mail = d.mail;
    router.get(
      "/mail/diagnostics",
      requireScope("ops:read"),
      wrap(async (_req, res) => {
        const p = mail.platform?.policy;
        res.json({
          platformOutbox: !!mail.platform,
          mode: mail.platform?.service.mode ?? "off",
          degradedReason: p?.degradedReason ?? null,
          sendingDomain: p?.sendingDomain ?? null,
          webhookConfigured: !!mail.webhookToken && mail.webhookToken.length >= 32,
          provider: mail.diagnostics ? await mail.diagnostics() : null,
        });
      }),
    );
  }

  // Telefonía: proveedor, empresas y comisiones (solo recuentos y estados de cada empresa; ver telephonyApi.ts)
  if (d.telephony) {
    router.use(
      createTelephonyRouter({
        store: d.telephony.store,
        ring: d.telephony.ring,
        env: d.telephony.env,
        reader: d.reader,
        probe: d.telephony.probe ?? mysqlTelephonyProbe((id) => d.registry.getActiveDsn(id), (dsn) => mysql.createConnection({ uri: dsn, connectTimeout: 5_000 })),
        capabilities: effectiveCapabilities
          ? async (id) => (await effectiveCapabilities.list(id)).filter((g) => g.status === "active" && (g.validUntil === null || g.validUntil > Date.now())).map((g) => g.capabilityId)
          : undefined,
        tenantAudit: (tenantId, actor, action, details) => d.registry.recordEvent(tenantId, actor, action, details),
      }),
    );
  }

  // Registro central de solicitudes de Elephant Connect: API de operador (CRM). Ver connectRequests.ts
  if (connectService) router.use(createConnectRequestsRouter(connectService));

  app.use("/cp/v1", router);
  app.get("/healthz", (_req, res) => void res.json({ ok: true }));
  // Readiness: BD del registro. Sin detalles internos (solo un estado por comprobación).
  app.get("/readyz", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (!d.health) return void res.json({ status: "ready", checks: {} });
    const ms = d.health.timeoutMs ?? 3000;
    Promise.race([d.health.registryPing(), new Promise((_r, rej) => setTimeout(() => rej(new Error("timeout")), ms).unref?.())]).then(
      () => void res.json({ status: "ready", checks: { registry: "ok" } }),
      () => {
        opsLog("error", "Health", "registry_unavailable", {});
        res.status(503).json({ status: "degraded", checks: { registry: "error" } });
      },
    );
  });
  app.use((_req, res) => void res.status(404).json({ error: "not_found" }));
  // Errores no capturados por las rutas (p. ej. los que delegan con `next(e)`): JSON genérico y log estructurado
  app.use((e: unknown, req: Request, res: Response, _next: NextFunction) => {
    const status = (e as { status?: number; statusCode?: number })?.status ?? (e as { statusCode?: number })?.statusCode;
    if (typeof status === "number" && status >= 400 && status < 500) return void res.status(status).json({ error: "invalid_request" });
    opsLog("error", "ControlPlane", "unhandled_error", { method: req.method, error: e instanceof Error ? e.name : "error" });
    if (res.headersSent) return;
    res.status(500).json({ error: "internal_error", message: "Error interno" });
  });
  return app;
}

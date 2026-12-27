/**
 * Punto de entrada del servicio del plano de control (proceso SEPARADO del Core).
 *
 *   pnpm exec tsx server/controlPlane/main.ts
 *
 * Variables:
 *   CP_PORT                     puerto (defecto 4100)
 *   CP_TOKENS                   JSON [{ id, sha256, scopes[] }] (solo hashes)
 *   REGISTRY_ADMIN_DATABASE_URL BD del registro con usuario de ESCRITURA
 *   REGISTRY_KEYS / REGISTRY_ACTIVE_KEY_ID   claves de cifrado de DSN
 *   CP_PLATFORM_TARGET          host CNAME de la plataforma (verificación de dominios)
 *   ERM_DATABASE_URL            (opcional) métricas de uso
 *   PROVISIONING_DB_ADMIN_URL   (opcional) servidor MySQL para crear BD de tenants
 *   PROVISIONING_DB_SERVERS     (opcional) varios servidores MySQL (ver server/_core/provisioning/servers.ts)
 *   BACKUP_MAX_AGE_HOURS        (opcional) antigüedad máxima de la última copia antes de alertar (36)
 *   BILLING_DATABASE_URL        (opcional) BD comercial
 *
 * Sin CP_TOKENS válidos el servicio NO arranca (nunca queda abierto).
 */
import { REPOSITORIES } from "../../shared/repositories";
import path from "node:path";
import mysql from "mysql2/promise";
import { EntitlementAdmin } from "../_core/modules/mysqlEntitlements";
import { MysqlQuotaExceptionStore, QuotaAdmin } from "../_core/erm/mysqlQuotas";
import { DEFAULT_QUOTAS, parseDefaultQuotas } from "../_core/erm/quota";
import { crmContactOf, runUsageNotices, usageNoticesEnabled } from "../commerce/usageNotices";
import { choosePublicDomain } from "../_core/tenantIdentity";
import { MysqlUsageStore } from "../_core/erm/usage";
import { costModelFromEnv } from "../_core/erm/costs";
import { MysqlCostModelStore, activeCostModel } from "../_core/erm/costModelStore";
import { MysqlSharedCostStore } from "../_core/erm/sharedCosts";
import { tenantResources } from "../_core/erm/overview";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { MysqlTenantRegistryStore } from "../_core/tenantRegistry/mysqlStore";
import { MysqlAccountIndex } from "../paymentsConnect/accountIndex";
import { MysqlProviderAccountIndex } from "../zadarma/accountIndex";
import { MysqlTelephonyStore } from "./telephonyStore";
import { MysqlConnectRequestStore } from "./connectRequests";
import { TenantRegistryService } from "../_core/tenantRegistry/service";
import { platformDomainsFromEnv } from "../_core/tenantRegistry/platformDomains";
import { ProvisioningService } from "../_core/provisioning/service";
import { MysqlProvisioningStore, MysqlSchemaApplier, MysqlTenantSeeder } from "../_core/provisioning/mysqlAdapters";
import { DatabaseServers, MultiServerDatabaseProvisioner, parseDatabaseServers, registryServerUsage } from "../_core/provisioning/servers";
import { MysqlBackupInventory } from "../_core/ops/backupInventory";
import { MysqlBackupCopyLedger } from "../_core/ops/backupCopies";
import { SupportAdmin } from "../_core/support/grants";
import { MysqlWebStore } from "../web/store";
import { MysqlMediaStore } from "../web/media";
import { MysqlPanelEventStore, purgePanelEventKeys } from "../commerce/panelEvents";
import { MysqlSubscriptionStore } from "../subscriptions/store";
import { MysqlTermsStore } from "../commercialTerms/store";
import { agreementDeferral, startAgreementConclusion, type TrialConclusionHook } from "../commercialTerms/trialDefer";
import { MysqlTermsBillingStore } from "../commercialTerms/billingStore";
import { MysqlAcceptanceLinkStore } from "../commercialTerms/acceptanceLinks";
import { describeTermsBilling } from "../commercialTerms/billing";
import { MysqlCapabilityStore } from "../_core/capabilities/store";
import { TemporaryCapabilities } from "./temporaryCapabilities";
import { MysqlTenantLimitStore } from "../_core/limits/store";
import { MysqlCourtesyStore } from "../_core/courtesy/store";
import { MysqlDataGrantStore } from "../dataSources/store";
import { REGISTRY_FEATURE_TABLES, missingTables, watchLateMigrations } from "./lateMigrations";
import { MysqlInternalTenantStore } from "../internalTenants/store";
import { MysqlCorporateCapabilityStore } from "../internalTenants/capabilities";
import { MysqlBudgetStore } from "../internalTenants/budgets";
import { buildInternalAlerts } from "../internalTenants/alertsWiring";
import { MysqlTrialStore } from "../trials/store";
import { TrialService } from "../trials/service";
import { MysqlTrialFunnelCounter } from "../trials/funnel";
import type { TrialRemindersOptOut } from "../trials/api";
import { MysqlCommercialEventLog, commercialEventsProblem } from "../commercialEvents/log";
import { trialNotifierFromEnv } from "../trials/emailNotifier";
import { TrialScheduler, mysqlAdvisoryLock, startTrialScheduler } from "../trials/scheduler";
import { TrialLicenceReconciler, startTrialLicenceSync } from "../trials/licenceSync";
import { lifecyclePolicyFromEnv } from "../lifecycle/policy";
import { blockedDomainsFromEnv } from "../trials/service";
import { lifeTrialsEnabled, type TrialLicenceSync, type TrialNotifier } from "../trials/onboarding";
import { platformMailFromEnv, tenantLaneResolver } from "../mail/platform";
import { SandboxAccess } from "../mail/sandboxAccess";
import { MysqlMailStore } from "../mail/store";
import { scopeAllows } from "../mail/policy";
import { brevoDiagnostics, mailProviderConfig } from "../mail/providers";
import { MysqlOrganizationStore } from "../organization/service";
import { MysqlOrderStore } from "../orchestrator/store";
import { testPaymentsFromEnv, type TestPaymentPort } from "../orchestrator/payments";
import { orderRecoveryPolicyFromEnv } from "../orchestrator/recovery";
import { checkoutBlockedReason, describeStripeConfig, liveStartupProblem, namespaceCheck, stripeConfigFromEnv } from "../stripe/config";
import { stripeGateway, stripeWebhookVerifier } from "../stripe/gateway";
import { MysqlStripeStore } from "../stripe/store";
import { parsePilotCompanies } from "../stripe/subscriptionSelfService";
import { MysqlSubscriptionChangeStore } from "../stripe/changes";
import { MysqlCourtesyModuleStore, isCourtesyPurchaseId } from "../courtesyModules/store";
import { MysqlModuleAuthorizationStore } from "../courtesyModules/authorizations";
import { MysqlExternalStore } from "../external/store";
import { MysqlInvoicingStore } from "../invoicing/store";
import { MysqlChargeStore } from "../invoicing/charges";
import { MysqlChargePaymentStore } from "../invoicing/chargePayments";
import { receiptsOnFinanceDocuments, type ReceiptStore } from "../invoicing/transferReceipts";
import { MysqlOperationStore } from "../external/operationsStore";
import { crmPublicOrigin } from "../external/urls";
import type { ExternalUrls } from "../external/service";
import { internalTenantsFromEnv } from "../stripe/purchases";
import { publicCheckoutProductsFromEnv } from "../stripe/publicCart";
import { MysqlInvoiceLineStore } from "../stripe/invoiceLines";
import { notificationsFromEnv } from "../notifications/config";
import { liveOrdersProblem, liveSchemaProblem } from "../stripe/liveReadiness";
import { consumerWithdrawalFromEnv, fiscalScenariosFromEnv, taxExpectationsFromEnv } from "../stripe/buyerProfile";
import { consumerRatesFromEnv, eligibilitySummary, scenarioCountriesFromEnv } from "../stripe/eligibility";
import { viesClient, viesMaxAgeDaysFromEnv } from "../stripe/vies";
import { MysqlWithdrawalStore } from "../withdrawals/store";
import { checkoutUrlsFromEnv } from "../stripe/checkout";
import { MysqlCrmStore } from "../crm/mysqlStore";
import { CrmService } from "../crm/service";
import { createContractActivation } from "../crm/activation";
import { createControlPlaneApp } from "./api";
import { createDbMonitor } from "./dbMonitor";
import { parseTokens } from "./auth";
import fs from "node:fs";
import { fixedPoolOptions } from "../_core/dbPoolConfig";
import { MysqlBillingStore } from "../_core/billing/mysqlStore";
import { SubscriptionService } from "../_core/billing/service";
import { createPaymentProvider } from "../_core/billing/providers";
import { RegistryTenantEffects } from "../_core/billing/effects";
import { IncidentService, MysqlIncidentStore, webhookNotifier, type IncidentNotifier } from "../_core/ops/incidents";
import { MysqlTicketStore, TicketService } from "../_core/support/tickets";
import { runAlerts, academyStorageInfoBytes } from "../_core/ops/alerts";
import { mysqlTenantDbProbe } from "../_core/erm/tenantMetrics";
import { AlertScheduler } from "../_core/ops/alertScheduler";
import { FailureAlerts, configureFailureAlerts } from "../_core/ops/failureAlerts";
import { STRIPE_FAILURE_RULES } from "../stripe/alerts";
import { SsoService, parseSsoUsers } from "./sso";
import { createRemoteJWKSet } from "jose";
import { operatorAuthFromEnv } from "./operatorSetup";
import { DEFAULT_CORE_INTERNAL_URL, coreAccessClient } from "./tenantAccess";
import { commerceCircuits } from "./commerceCircuits";
import { collectJobCircuits, jobCircuitAlerts } from "./jobCircuits";
import { collectWhatsappSupervision, whatsappSupervisionAlerts } from "./whatsappSupervision";
import { domainProviderFromEnv } from "./domainProvider";
import { dinahostingFromEnv } from "./dinahostingClient";
import { domainPurchaseFromEnv } from "../commerce/domainPurchaseConfig";
import { domainServicesFromEnv } from "../commerce/domainServicesConfig";
import { dinahostingReader, MysqlCenterStateStore } from "../domainCenter/io";
import { MysqlDomainServiceStore, MysqlMailRenewalStore, MysqlMailAudit } from "../commerce/domainServicesMysql";
import { autoDnsHosts, createDinahostingDns } from "./managedDns";
import { MysqlDomainOrderStore, MysqlDomainRenewalStore } from "../commerce/domainOrdersMysql";
import { outboxMfaNotice, outboxOperatorSecurityMail, outboxResetMailer, resetUnavailableReason } from "./operatorResetMail";
import { AttachmentAccess } from "../_core/support/attachmentAccess";
import { AttachmentAntivirus } from "../_core/support/attachmentAntivirus";
import { LeadNoticeService, MysqlSettingsStore, crmUrlFromEnv, settingsTablesReady } from "../crm/leadNotices";
import { AdminAlertService } from "../adminAlerts/service";
import { MysqlAdminAlertStore, adminAlertTablesReady } from "../adminAlerts/store";
import { CommercialEventWatcher, ConsumptionWatcher, usageThresholdsFromEnv, withExternalAlerts } from "../adminAlerts/sources";
import { startAlertCycle } from "../adminAlerts/runtime";
import { SaleTraceService, SaleTraceWatcher } from "../commerce/saleTrace";
import { MysqlSaleTraceReader } from "../commerce/saleTraceStore";
import { DeployWatcher, RestoreDrillWatcher, SERVED_STATUSES, UptimeMonitor, githubGet, isTestTenant } from "../adminAlerts/operations";
import { AttachmentService, MysqlAttachmentStore, attachmentsTableReady } from "../_core/support/attachments";
import { clamdFromEnv } from "../_core/files/scan/scanner";
import { ScanWorker } from "../_core/files/scan/worker";
import { opsLog } from "../_core/ops/log";
import { CannedReplyStore } from "../_core/support/cannedReplies";
import { SupportDirectory } from "../_core/support/directory";
import { AntivirusWatcher, type AvStatus } from "../adminAlerts/antivirus";
import { AttachmentScopeReviewWatcher, type ScopeReviewView } from "../adminAlerts/scopeReview";
import { DataRequestService, operatorAssignees } from "../dataRequests/service";
import { MysqlDataRequestStore, dataRequestTablesReady } from "../dataRequests/store";
import { FinanceService } from "../finance/service";
import { MysqlFinanceStore, finTablesReady } from "../finance/store";
import { MysqlImplementationStore, implementationTablesReady } from "../implementation/store";
import { assistedImplementationEnabled } from "../implementation/config";
import { FinanceOpsService } from "../finance/opsService";
import { MysqlFinanceOpsStore, finExpenseInvoiceRefReady, finOpsTablesReady } from "../finance/opsStore";
import { startFinanceRecurringScheduler } from "../finance/recurringScheduler";
import { FinanceStripeService } from "../finance/stripeService";
import { MysqlFinanceStripeStore, MysqlStripeInvoiceDirectory, finStripeTablesReady } from "../finance/stripeStore";
import { MysqlOwnInvoiceDirectory, mysqlKeyedLock } from "../finance/ownInvoices";
import { FinanceTaxService } from "../finance/taxService";
import { MysqlFinanceTaxStore, finFiscalTablesReady, finTaxTablesReady } from "../finance/taxStore";
import { MysqlFiscalInvoiceSource } from "../finance/taxSources";
import { runTaxReminders, taxRemindersEnabled } from "../finance/taxReminders";
import { FinanceAnalysisService } from "../finance/analysisService";
import { FinanceAutomation, startFinanceAutomation } from "../finance/automation";
import { BankAutoReconciler } from "../finance/bankAutoReconcile";
import { FinanceIntegrity } from "../finance/integrity";
import { StripeApiBalanceReader } from "../finance/stripeBalanceApi";
import { InvoicingService } from "../invoicing/service";
import { fiscalCasesFromEnv } from "../invoicing/fiscalCases";
import { StripeSalesInvoicing } from "../invoicing/stripeSales";
import { DEFAULT_PROFORMA_LEAD_DAYS, InvoicingAutomation } from "../invoicing/delivery";
import { billingContact } from "../notifications/customerTriggers";
import { fetchBrandLogo } from "../documents/brandPdf";
import type { CompanyFiscal } from "../invoicing/rules";
import { MysqlFinanceAnalysisStore, MysqlPaymentEventSource, finAnalysisTablesReady } from "../finance/analysisStore";
import { ISSUER } from "../stripe/issuer";
import { ConsentService, MysqlConsentStore, commsTablesReady } from "../communications/consent";
import { LinkSigner, linkSecretFromDb } from "../communications/links";
import { CommunicationsService } from "../communications/service";
import { MysqlSendStore } from "../communications/store";

async function main() {
  const tokens = parseTokens(process.env.CP_TOKENS);
  if (tokens.length === 0) throw new Error("CP_TOKENS vacío o no válido: el plano de control no arranca sin tokens");
  const regUrl = process.env.REGISTRY_ADMIN_DATABASE_URL;
  if (!regUrl) throw new Error("Falta REGISTRY_ADMIN_DATABASE_URL");

  // Tamaños de los pools fijos configurables por entorno (ver docs/runbooks/OPERACIONES_MULTITENANT.md)
  const pool = mysql.createPool({ uri: regUrl, ...fixedPoolOptions("CP_REGISTRY_POOL_CONNECTIONS", 5) });
  const store = new MysqlTenantRegistryStore(pool);
  // Instantánea de las migraciones del registro que aún faltan: si se aplican después del arranque (LIVE), se reinicia solo (ver lateMigrations.ts)
  const missingRegistryTables = await missingTables(pool, REGISTRY_FEATURE_TABLES).catch(() => [] as string[]);
  const ring = keyringFromEnv(process.env);
  // Dominios de plataforma: CP_PLATFORM_DOMAINS (lista; el primero para las altas) o CP_PLATFORM_DOMAIN
  const platformDomains = platformDomainsFromEnv(process.env);
  const platformDomain = platformDomains[0];
  console.log(JSON.stringify({ ctx: "ControlPlane", event: "platform_domains", platformDomains, ...(platformDomains.length ? {} : { warning: "sin dominios de plataforma: platform_subdomain sin comprobar" }) }));
  const registry = new TenantRegistryService(store, () => ring, { platformDomains });
  const entitlements = new EntitlementAdmin(pool);
  const quotas = new QuotaAdmin(pool);

  let provisioning: ProvisioningService | undefined;
  // Uno o varios servidores MySQL (PROVISIONING_DB_SERVERS, o PROVISIONING_DB_ADMIN_URL como único servidor)
  const dbServers = parseDatabaseServers(process.env);
  if (dbServers) {
    const servers = new DatabaseServers(dbServers);
    console.log(JSON.stringify({ ctx: "Provisioning", servers: servers.aliases(), placement: dbServers.placement }));
    provisioning = new ProvisioningService({
      registry,
      reader: store,
      databases: new MultiServerDatabaseProvisioner(servers, { usage: () => registryServerUsage(pool) }),
      schema: new MysqlSchemaApplier({
        baselinePath: path.resolve(process.cwd(), "db/baseline/0000_baseline.sql"),
        migrationsDir: path.resolve(process.cwd(), "db/migrations"),
      }),
      seeder: new MysqlTenantSeeder(),
      entitlements,
      quotas,
      store: new MysqlProvisioningStore(pool),
    });
  }

  const usage = process.env.ERM_DATABASE_URL
    ? new MysqlUsageStore(mysql.createPool({ uri: process.env.ERM_DATABASE_URL, ...fixedPoolOptions("CP_ERM_POOL_CONNECTIONS", 2) }))
    : undefined;

  // Facturación: requiere BD comercial y catálogo; los cobros siguen apagados salvo
  // BILLING_PROVIDER + BILLING_CHARGES_ENABLED=true (ver server/_core/billing/providers.ts).
  let billing: SubscriptionService | undefined;
  let billingStore: MysqlBillingStore | undefined;
  if (process.env.BILLING_DATABASE_URL && process.env.BILLING_CATALOG_FILE) {
    billingStore = new MysqlBillingStore(mysql.createPool({ uri: process.env.BILLING_DATABASE_URL, ...fixedPoolOptions("CP_BILLING_POOL_CONNECTIONS", 3) }));
    const cfg = createPaymentProvider(process.env);
    billing = new SubscriptionService({
      catalog: JSON.parse(fs.readFileSync(process.env.BILLING_CATALOG_FILE, "utf8")),
      store: billingStore,
      provider: cfg.provider,
      chargesEnabled: cfg.chargesEnabled,
      effects: new RegistryTenantEffects(registry, store, entitlements, quotas),
    });
    console.log(JSON.stringify({ ctx: "Billing", provider: cfg.kind, chargesEnabled: cfg.chargesEnabled }));
  }
  let sso: SsoService | undefined;
  if (process.env.CP_OIDC_ISSUER && process.env.CP_OIDC_CLIENT_ID && process.env.CP_OIDC_JWKS_URL && process.env.CP_SESSION_SECRET) {
    sso = new SsoService({
      issuer: process.env.CP_OIDC_ISSUER,
      clientId: process.env.CP_OIDC_CLIENT_ID,
      sessionSecret: process.env.CP_SESSION_SECRET,
      users: parseSsoUsers(process.env.CP_OIDC_USERS),
      getKey: createRemoteJWKSet(new URL(process.env.CP_OIDC_JWKS_URL)),
    });
  }
  // Avisos de incidencias: webhook (CP_ALERT_WEBHOOK) y, cuando el correo de plataforma está listo, correo al equipo
  // (CP_ALERT_EMAIL). Uno que falle no impide los demás
  const alertNotifiers: IncidentNotifier[] = process.env.CP_ALERT_WEBHOOK ? [webhookNotifier(process.env.CP_ALERT_WEBHOOK)] : [];
  const incidents = new IncidentService(new MysqlIncidentStore(pool), {
    notify: async (i, event) => {
      for (const n of alertNotifiers) await n.notify(i, event).catch(() => undefined);
    },
  });
  // Alertas por repetición de fallos (altas, correo, contratación): incidencias deduplicadas `rate:*`
  configureFailureAlerts(new FailureAlerts({ incidents, rules: STRIPE_FAILURE_RULES }));
  // Inventario de copias (registro 0010): alimenta la alerta backup.stale y /cp/v1/backups
  const backupsReady = await pool.query("SELECT 1 FROM backup_inventory LIMIT 0").then(() => true, () => false);
  const backupInventory = backupsReady ? new MysqlBackupInventory(pool) : undefined;
  const maxAgeHours = Number(process.env.BACKUP_MAX_AGE_HOURS ?? 36);
  const backupMaxAgeMs = (Number.isFinite(maxAgeHours) && maxAgeHours >= 1 ? maxAgeHours : 36) * 3_600_000;
  // Estado por destino (registro 0011): alertas del destino secundario (solo si alguna vez se usó)
  const copiesLedger = new MysqlBackupCopyLedger(pool);
  const copiesReady = backupsReady && (await copiesLedger.ready());
  const secHours = Number(process.env.BACKUP_SECONDARY_MAX_AGE_HOURS ?? backupMaxAgeMs / 3_600_000);
  const secondaryMaxAgeMs = (Number.isFinite(secHours) && secHours >= 1 ? secHours : backupMaxAgeMs / 3_600_000) * 3_600_000;
  console.log(JSON.stringify({ ctx: "Backups", inventory: backupsReady, copies: copiesReady, maxAgeHours: backupMaxAgeMs / 3_600_000, ...(backupsReady ? {} : { reason: "registry_migration_0010_missing" }) }));
  // Aviso informativo interno de almacenamiento del aula (ACADEMY_STORAGE_INFO_GB; sin definir = apagado, nunca bloquea)
  const academyProbe = mysqlTenantDbProbe((id) => registry.getActiveDsn(id), (dsn) => mysql.createConnection({ uri: dsn, connectTimeout: 5_000 }));
  const academyStorageReader = async (id: string) => (await academyProbe(id))?.academyStorageBytes ?? null;
  const evaluate = () =>
    runAlerts({
      reader: store,
      incidents,
      usage,
      quotas,
      entitlements,
      lastBackupAt: backupInventory ? () => backupInventory.lastSuccess("tenant") : undefined,
      academyStorage: { thresholdBytes: academyStorageInfoBytes(process.env), read: academyStorageReader },
      backupMaxAgeMs,
      secondaryBackups: copiesReady
        ? { lastSuccessAt: () => copiesLedger.lastSuccess("secondary", "tenant"), latestAttempts: () => copiesLedger.latestAttempts("secondary"), maxAgeMs: secondaryMaxAgeMs }
        : undefined,
    });
  // Una evaluación a la vez y su estado visible en el Control Center (GET /alerts/status)
  const alertScheduler = new AlertScheduler(evaluate, { log: (event, detail) => console.error(JSON.stringify({ ctx: "Alerts", event, ...detail })) });
  const alertsEvery = Number(process.env.CP_ALERTS_EVERY_SECONDS);
  if (Number.isFinite(alertsEvery) && alertsEvery > 0) alertScheduler.start(alertsEvery);
  console.log(JSON.stringify({ ctx: "Alerts", scheduled: alertScheduler.status().scheduled, everySeconds: alertScheduler.status().everySeconds }));
  // Un único pool para la BD del CRM (CRM, web, suscripciones, pruebas y pedidos) en lugar de cinco
  // pools fijos (17 conexiones): tamaño CP_CRM_POOL_CONNECTIONS, 8 por defecto.
  const crmPool = process.env.CRM_DATABASE_URL
    ? mysql.createPool({ uri: process.env.CRM_DATABASE_URL, ...fixedPoolOptions("CP_CRM_POOL_CONNECTIONS", 8) })
    : null;
  // Correo de plataforma (CRM 0011): MAIL_MODE off por defecto; sandbox solo a MAIL_SANDBOX_ALLOWLIST;
  // live solo con MAIL_LIVE_AUTHORIZED=1. Ver docs/runbooks/CORREO_BREVO.md.
  // Buzones y tipos internos del correo de PRUEBAS autorizados desde el CRM (ajuste mail_sandbox, CRM 0025): solo en sandbox
  const sandboxAccess = crmPool ? new SandboxAccess({ settings: new MysqlSettingsStore(crmPool), log: (event, data) => console.log(JSON.stringify({ ctx: "Mail", event, ...data })) }) : null;
  if (sandboxAccess) {
    await sandboxAccess.refresh();
    setInterval(() => void sandboxAccess.refresh(), 60_000).unref();
  }
  const platformMail = await platformMailFromEnv(crmPool, process.env, { sandboxAccess: sandboxAccess ? () => sandboxAccess.snapshot() : undefined });
  const mailPolicy = platformMail.policy;
  if (platformMail.mailer?.opsRecipients.length) alertNotifiers.push(platformMail.mailer.incidentNotifier());
  // Registro de eventos comerciales (CRM 0015): pedidos y pagos, pruebas, suscripciones y cargos de Stripe
  // escriben sus hechos en la misma transacción que su cambio de estado. Entorno = modo comercial
  // (CP_STRIPE_MODE=live → live; si no, test). Sin la migración, o con filas del otro entorno, no se monta y
  // todo funciona igual, sin registro.
  const commercialEnvironment = (process.env.CP_STRIPE_MODE ?? "").trim().toLowerCase() === "live" ? "live" : "test";
  let commercialEvents: MysqlCommercialEventLog | undefined;
  if (crmPool) {
    const problem = await commercialEventsProblem(crmPool, commercialEnvironment);
    if (!problem) commercialEvents = new MysqlCommercialEventLog(crmPool, commercialEnvironment);
    console.log(JSON.stringify({ ctx: "CommercialEvents", enabled: !!commercialEvents, environment: commercialEnvironment, ...(problem ? { reason: problem === "missing_table" ? "migration_0015_missing" : problem } : {}) }));
  }
  console.log(JSON.stringify({ ctx: "Mail", outbox: !!platformMail.mailer, mode: mailPolicy.mode, provider: mailProviderConfig(process.env).provider?.name ?? null, ...(mailProviderConfig(process.env).problem ? { providerProblem: mailProviderConfig(process.env).problem } : {}), sendingDomain: mailPolicy.sendingDomain, opsRecipients: platformMail.mailer?.opsRecipients.length ?? 0, webhook: (process.env.BREVO_WEBHOOK_TOKEN ?? "").length >= 32, postmarkWebhook: (process.env.POSTMARK_WEBHOOK_TOKEN ?? "").length >= 32, ...(mailPolicy.degradedReason ? { degradedReason: mailPolicy.degradedReason } : {}), ...(platformMail.reason ? { reason: platformMail.reason } : {}) }));
  if (platformMail.mailer) {
    const every = Math.max(30, Number(process.env.CP_MAIL_DRAIN_EVERY_SECONDS ?? 60) || 60) * 1000;
    const t = setInterval(() => void platformMail.mailer!.service.drain(50).catch(() => undefined), every);
    t.unref?.();
  }
  // Estado del antivirus para las alertas (se rellena cuando arranca el análisis de adjuntos, más abajo)
  const avStatusRef: { current?: () => Promise<AvStatus | null> } = {};
  // Alcance «General con revisión» de los adjuntos: se rellena al montar el control por empresa (más abajo)
  const scopeReviewRef: { current?: () => Promise<ScopeReviewView | null> } = {};
  const internalStoreRef: { current?: { ids(): Promise<ReadonlySet<string>> } } = {};
  let crm: { service: CrmService; store: MysqlCrmStore } | undefined;
  if (crmPool) {
    const store = new MysqlCrmStore(crmPool);
    const activation =
      provisioning && platformDomain
        ? createContractActivation({ provisioning, platformDomain, actor: { type: "crm", id: "crm-contracts" }, notifyWelcome: platformMail.mailer?.assistedWelcome(), stripeCustomers: () => stripe?.store })
        : undefined;
    crm = { service: new CrmService({ store, activation, internal: { ids: async () => (internalStoreRef.current ? internalStoreRef.current.ids() : new Set<string>()) } }), store };
  }

  // Avisos de consumo a cada empresa (80 % / 100 % de un límite de su plan), al ritmo de las alertas pero con interruptor propio
  // (CP_USAGE_NOTICES_ENABLED=1, apagado por defecto): las alertas internas no escriben a clientes
  if (usage && crm && platformMail.mailer && process.env.CP_ALERTS_EVERY_SECONDS && usageNoticesEnabled()) {
    const crmStore = crm.store;
    const notify = platformMail.mailer.usageNotifier();
    const defaults = parseDefaultQuotas(process.env.ERM_DEFAULT_QUOTAS) ?? DEFAULT_QUOTAS;
    const every = Math.max(60, Number(process.env.CP_ALERTS_EVERY_SECONDS)) * 1000;
    const t = setInterval(
      () =>
        void runUsageNotices({
          reader: store,
          quotas,
          usage,
          defaults,
          recipientOf: (id) => crmContactOf(crmStore, id),
          hostOf: async (id) => choosePublicDomain(await store.listDomains(id))?.domain ?? null,
          notify,
        }).catch((e) => console.error(JSON.stringify({ ctx: "UsageNotices", event: "run_failed", error: e instanceof Error ? e.name : "error" }))),
      every,
    );
    t.unref?.();
  }

  // Operadores humanos (usuario y contraseña): solo si la migración 0007 está aplicada
  // (segundo factor TOTP con la migración 0012; el secreto se cifra con el llavero del registro)
  // Restablecimiento de operadores: sin SMTP propio, por la bandeja de la plataforma (Brevo, dominio corporativo),
  // solo si el correo no está apagado (con MAIL_MODE=off no se ofrece en vez de fingir un envío)
  // Tampoco si el ámbito del correo lo deja fuera (p. ej. production solo con los avisos de solicitudes)
  const operatorResetMailer = platformMail.mailer && mailPolicy.mode !== "off" && scopeAllows(mailPolicy, "platform", "password_reset") ? outboxResetMailer(platformMail.mailer) : undefined;
  // Aviso de seguridad al operador al activar o retirar su segundo factor (si el ámbito del correo lo permite)
  const operatorMfaNotice = platformMail.mailer && mailPolicy.mode !== "off" && scopeAllows(mailPolicy, "platform", "security_notice") ? outboxMfaNotice(platformMail.mailer) : undefined;
  // Contraseña cambiada, dispositivo nuevo y cambio de correo verificado (la confirmación, solo si el ámbito admite email_verification)
  const operatorSecurityMail = platformMail.mailer && mailPolicy.mode !== "off" ? outboxOperatorSecurityMail(platformMail.mailer, { notices: scopeAllows(mailPolicy, "platform", "security_notice"), emailVerification: scopeAllows(mailPolicy, "platform", "email_verification"), crmUrl: crmUrlFromEnv(process.env) }) : undefined;
  const operators = await operatorAuthFromEnv(pool, process.env, { keyring: ring, resetMailer: operatorResetMailer, securityNotice: operatorMfaNotice, securityMail: operatorSecurityMail });
  // Avisos internos de solicitudes web (CRM 0025): destinatarios elegidos en el CRM entre los operadores; salen por la
  // bandeja de la plataforma con su política (modo, destinatarios autorizados, ámbito). Sin migración, no se monta.
  let leadNotices: LeadNoticeService | null = null;
  if (crm && crmPool && operators.service && (await settingsTablesReady(crmPool))) {
    const ops = operators.service;
    leadNotices = new LeadNoticeService({
      settings: new MysqlSettingsStore(crmPool),
      store: crm.store,
      crm: crm.service,
      mailer: platformMail.mailer,
      ledger: platformMail.mailer ? new MysqlMailStore(crmPool) : null,
      operators: async () => (await ops.list()).map((o) => ({ id: o.id, email: o.email, displayName: o.displayName, role: o.role, status: o.status })),
      crmUrl: crmUrlFromEnv(process.env),
      killSwitch: (process.env.CP_LEAD_NOTICES ?? "").trim().toLowerCase() === "off",
    });
    const every = Math.max(60, Number(process.env.CP_LEAD_NOTICES_SWEEP_SECONDS ?? 300) || 300) * 1000;
    const t = setInterval(() => void leadNotices!.sweep().catch(() => undefined), every);
    t.unref?.();
  }
  console.log(JSON.stringify({ ctx: "LeadNotices", mounted: !!leadNotices, ...(leadNotices ? leadNotices.status() : { reason: !crm ? "crm_not_configured" : "migration_0025_missing_or_no_operators" }), crmLink: !!crmUrlFromEnv(process.env) }));
  console.log(JSON.stringify({ ctx: "OperatorAuth", enabled: !!operators.service, ...(operators.reason ? { reason: operators.reason } : {}), passwordReset: !!operators.service?.resetAvailable, resetTransport: operators.resetTransport ?? null, ...(operators.service && !operators.service.resetAvailable ? { resetUnavailable: resetUnavailableReason({ resetUrl: process.env.CP_RESET_URL, smtp: !!(process.env.CP_RESET_SMTP_URL && process.env.CP_RESET_FROM), mailer: !!platformMail.mailer, policy: mailPolicy }) } : {}), mfa: operators.mfa ?? null, emailChange: !!operators.service?.emailChangeAvailable }));

  // Web comercial (catálogo y contenidos): misma BD del CRM; solo si la migración 0004 está aplicada
  let web: { store: MysqlWebStore; onPublish?: (version: string) => void; media?: MysqlMediaStore; events?: MysqlPanelEventStore } | undefined;
  if (crmPool) {
    const webPool = crmPool;
    const ready = await webPool.query("SELECT 1 FROM web_entries LIMIT 0").then(() => true, () => false);
    const hook = process.env.CP_WEB_PUBLISH_HOOK ?? "";
    // Solo https, o http a la propia máquina (desarrollo local)
    const hookOk = /^https:\/\//.test(hook) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(hook);
    if (ready) {
      // Imágenes del marketplace: solo con la migración 0042 aplicada
      const mediaReady = await webPool.query("SELECT 1 FROM marketplace_media LIMIT 0").then(() => true, () => false);
      web = {
        store: new MysqlWebStore(webPool),
        ...(mediaReady ? { media: new MysqlMediaStore(webPool), events: new MysqlPanelEventStore(webPool) } : {}),
        // Aviso de publicación (p. ej. hook de regeneración de la web); nunca bloquea ni deshace nada
        onPublish: hookOk
          ? (version) =>
              void fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version }), signal: AbortSignal.timeout(5000) }).catch(() => undefined)
          : undefined,
      };
    }
    console.log(JSON.stringify({ ctx: "WebAdmin", enabled: ready, ...(ready ? { publishHook: hookOk } : { reason: "migration_0004_missing" }) }));
    // Medición del marketplace: depura cada hora las claves de deduplicación de más de 7 días (los contadores se conservan)
    if (web?.events) {
      const events = web.events;
      const every = Math.max(300, Number(process.env.CP_MARKETPLACE_KEYS_PURGE_SECONDS ?? 3600) || 3600) * 1000;
      const t = setInterval(() => void purgePanelEventKeys(events, Date.now()).catch((e) => console.error(JSON.stringify({ ctx: "Commerce", event: "panel_event_keys_purge_failed", error: e instanceof Error ? e.name : "error" }))), every);
      t.unref?.();
    }
  }

  // Licencias por capacidad (registro): solo si la migración 0008 del registro está aplicada
  const capabilitiesReady = await pool.query("SELECT 1 FROM tenant_capabilities LIMIT 0").then(() => true, () => false);
  const capabilities = capabilitiesReady ? new MysqlCapabilityStore(pool) : undefined;
  // Caducidad automática de las concesiones temporales de operador (no depende de que alguien abra la pantalla). Idempotente.
  // El Core las deja de aceptar en cuanto vencen (decide) y lee el registro con una caché de 30 s.
  if (capabilities) {
    const temp = new TemporaryCapabilities({ store: capabilities });
    const every = Math.max(10, Number(process.env.CP_TEMP_CAPABILITY_SWEEP_SECONDS ?? 60) || 60) * 1000;
    const run = () =>
      void temp
        .sweep()
        .then((n) => n > 0 && console.log(JSON.stringify({ ctx: "Capabilities", event: "temporary_grants_expired", count: n })))
        .catch((e) => console.error(JSON.stringify({ ctx: "Capabilities", event: "temporary_expiry_sweep_failed", error: e instanceof Error ? e.name : "error" })));
    run();
    setInterval(run, every).unref?.();
  }
  console.log(JSON.stringify({ ctx: "Capabilities", enabled: capabilitiesReady, ...(capabilitiesReady ? {} : { reason: "registry_migration_0008_missing" }) }));
  // Límites contratados y uso declarado (registro 0013): sin la migración, las licencias solo aplican capacidades
  const limitsReady = await pool.query("SELECT 1 FROM tenant_entitlement_limits LIMIT 0").then(() => true, () => false);
  const limits = limitsReady ? new MysqlTenantLimitStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "Limits", enabled: limitsReady, ...(limitsReady ? {} : { reason: "registry_migration_0013_missing" }) }));
  // Concesiones sin cargo (registro 0020): sin la migración, la opción no aparece en el CRM
  const courtesyReady = await pool.query("SELECT 1 FROM tenant_courtesy_grants LIMIT 0").then(() => true, () => false);
  const courtesy = courtesyReady ? new MysqlCourtesyStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "Courtesy", enabled: courtesyReady, ...(courtesyReady ? {} : { reason: "registry_migration_0020_missing" }) }));
  // Concesiones de fuentes de datos de Studio (registro 0025): sin la migración no existen las rutas de gestión (y el acceso a fuentes ajenas sigue cerrado)
  const dataSourcesReady = await pool.query("SELECT 1 FROM data_source_grants LIMIT 0").then(() => true, () => false);
  const dataSources = dataSourcesReady ? new MysqlDataGrantStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "DataSources", enabled: dataSourcesReady, ...(dataSourcesReady ? {} : { reason: "registry_migration_0025_missing" }) }));
  // Empresas corporativas internas (registro 0021): sin la migración no hay empresas internas y nada cambia
  const internalReady = await pool.query("SELECT 1 FROM tenant_license_class LIMIT 0").then(() => true, () => false);
  const internalTenants = internalReady ? new MysqlInternalTenantStore(pool) : undefined;
  internalStoreRef.current = internalTenants;
  const internalCapabilities = internalReady ? new MysqlCorporateCapabilityStore(pool) : undefined;
  const internalBudgets = internalReady ? new MysqlBudgetStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "InternalTenants", enabled: internalReady, ...(internalReady ? {} : { reason: "registry_migration_0021_missing" }) }));
  // Tarifas del Resource Manager editables (registro 0014): sin la migración, solo las del entorno o la estimación
  const costRatesReady = await pool.query("SELECT 1 FROM erm_cost_model LIMIT 0").then(() => true, () => false);
  const costModelStore = costRatesReady ? new MysqlCostModelStore(pool) : undefined;
  // Costes compartidos cargados por mes (registro 0019): sin la migración, las rutas de carga responden 501 y la lectura «no disponible»
  const sharedCostsReady = await pool.query("SELECT 1 FROM erm_shared_cost_months LIMIT 0").then(() => true, () => false);
  const sharedCostStore = sharedCostsReady ? new MysqlSharedCostStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "SharedCosts", enabled: sharedCostsReady, ...(sharedCostsReady ? {} : { reason: "registry_migration_0019_missing" }) }));
  // Excepciones comerciales de cuota con caducidad (registro 0016): sin la migración, solo lo contractual
  // Índice global de cuentas de cobro (registro 0018): sin la tabla, la reserva responde 501 y el Core falla cerrado
  // Índice global de cuentas de telefonía (registro 0022, Zadarma): sin la tabla, la reserva responde 501 y el Core falla cerrado
  const providerAccountsReady = await pool.query("SELECT 1 FROM tenant_provider_accounts LIMIT 0").then(() => true, () => false);
  const connectRequestsReady = await pool.query("SELECT 1 FROM connect_requests LIMIT 0").then(() => true, () => false);
  const telephonyReady = await pool.query("SELECT 1 FROM telephony_audit LIMIT 0").then(() => true, () => false);
  // El programa de socios (registro 0023) es opcional: sin su tabla, el resto de la telefonía central sigue funcionando
  const telephonyPartnerReady = telephonyReady && (await pool.query("SELECT 1 FROM telephony_partner_program LIMIT 0").then(() => true, () => false));
  const paymentAccountsReady = await pool.query("SELECT 1 FROM tenant_payment_accounts LIMIT 0").then(() => true, () => false);
  const quotaExceptionsReady = await pool.query("SELECT 1 FROM tenant_quota_exceptions LIMIT 0").then(() => true, () => false);
  const quotaExceptions = quotaExceptionsReady ? new MysqlQuotaExceptionStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "QuotaExceptions", enabled: quotaExceptionsReady, ...(quotaExceptionsReady ? {} : { reason: "registry_migration_0016_missing" }) }));
  console.log(JSON.stringify({ ctx: "CostRates", editable: costRatesReady, ...(costRatesReady ? {} : { reason: "registry_migration_0014_missing" }) }));
  // Sedes y entidades fiscales: solo si la migración 0009 del registro está aplicada
  const organizationReady = await pool.query("SELECT 1 FROM tenant_sites LIMIT 0").then(() => true, () => false);
  const organization = organizationReady ? new MysqlOrganizationStore(pool) : undefined;
  console.log(JSON.stringify({ ctx: "Organization", enabled: organizationReady, ...(organizationReady ? {} : { reason: "registry_migration_0009_missing" }) }));

  // Suscripciones en modo sombra: misma BD del CRM; solo si la migración 0006 está aplicada
  const trialConclusion: TrialConclusionHook = { concludeDue: null };
  let subscriptions: { store: MysqlSubscriptionStore; terms?: MysqlTermsStore; termsBilling?: { enabled: boolean; store?: MysqlTermsBillingStore; customProductId?: string }; termsLicences?: { auto: boolean } } | undefined;
  // Línea de arranque de las condiciones personalizadas: se escribe después de montar Stripe (su cobro depende de él)
  let termsStartup: { enabled: boolean; billingRegistry: boolean } | null = null;
  let termsAcceptanceLinks: { store: MysqlAcceptanceLinkStore; keyring: typeof ring } | null = null;
  if (crmPool && web) {
    const subsPool = crmPool;
    const ready = await subsPool.query("SELECT 1 FROM subscriptions LIMIT 0").then(() => true, () => false);
    if (ready) subscriptions = { store: new MysqlSubscriptionStore(subsPool, commercialEvents) };
    console.log(JSON.stringify({ ctx: "Subscriptions", enabled: ready, mode: "shadow", ...(ready ? {} : { reason: "migration_0006_missing" }) }));
    // Condiciones comerciales personalizadas: solo si la migración 0048 del CRM está aplicada
    const termsReady = ready && (await subsPool.query("SELECT 1 FROM commercial_terms LIMIT 0").then(() => true, () => false));
    if (subscriptions && termsReady) subscriptions.terms = new MysqlTermsStore(subsPool);
    // Cobro en Stripe de condiciones personalizadas: APAGADO salvo CP_CUSTOM_TERMS_BILLING_ENABLED=1. Encendido, solo
    // cobra lo que un operador ponga a cobrar de forma expresa (registro de la migración 0049 del CRM), sobre el Stripe
    // de este entorno (docs/elephant-source/CONDICIONES_PERSONALIZADAS.md). CP_CUSTOM_TERMS_STRIPE_PRODUCT (opcional):
    // id del Product genérico de las partidas a medida, si no es el de por defecto
    if (subscriptions && termsReady) subscriptions.termsBilling = { enabled: process.env.CP_CUSTOM_TERMS_BILLING_ENABLED === "1" };
    if (subscriptions?.termsBilling) subscriptions.termsBilling.customProductId = (process.env.CP_CUSTOM_TERMS_STRIPE_PRODUCT ?? "").trim() || undefined;
    const termsBillingRegistry = termsReady && (await subsPool.query("SELECT 1 FROM commercial_terms_billing LIMIT 0").then(() => true, () => false));
    // Licencias de los acuerdos: aplicación automática ENCENDIDA; solo se apaga con CP_CUSTOM_TERMS_AUTO_LICENCES=0
    if (subscriptions && termsReady) subscriptions.termsLicences = { auto: process.env.CP_CUSTOM_TERMS_AUTO_LICENCES !== "0" };
    termsStartup = { enabled: termsReady, billingRegistry: termsBillingRegistry };
    // Enlace de aceptación recuperable (cifrado con el llavero del registro) e historial de envíos: migración 0051 del CRM
    const linksReady = termsReady && (await subsPool.query("SELECT 1 FROM commercial_terms_acceptance_links, commercial_terms_acceptance_sends LIMIT 0").then(() => true, () => false));
    if (linksReady) termsAcceptanceLinks = { store: new MysqlAcceptanceLinkStore(subsPool), keyring: ring };
    if (termsReady) console.log(JSON.stringify({ ctx: "CommercialTermsAcceptance", recoverableLinks: linksReady, ...(linksReady ? {} : { reason: "crm_migration_0051_missing" }) }));
  }

  // Prueba gratuita de Essential: misma BD del CRM; solo si la migración 0007 está aplicada. Las rutas
  // públicas y la activación automática solo con CP_PUBLIC_TRIAL_ENABLED=1 / CP_TRIAL_AUTO_PROVISION=1.
  // No se envía ningún correo salvo con CP_TRIAL_EMAIL_MODE=sandbox|live y SMTP configurado; por defecto el
  // aviso solo deja constancia sin datos personales.
  let trials: { store: MysqlTrialStore; funnel?: MysqlTrialFunnelCounter | null; remindersOptOut?: TrialRemindersOptOut | null; marketingConsent?: (contactId: number, evidence: string) => Promise<void>; publicEnabled: boolean; autoProvision: boolean; lifeTrials?: boolean; notify?: TrialNotifier; blockedDomains: string[]; activation: { activate?: (trialId: number, actor: string) => Promise<unknown>; syncLicences?: (trialId: number, actor: string) => Promise<TrialLicenceSync> } } | undefined;
  if (crmPool && subscriptions) {
    const trialPool = crmPool;
    const ready = await trialPool.query("SELECT 1 FROM trial_requests LIMIT 0").then(() => true, () => false);
    // Con la bandeja de plataforma, los avisos de la prueba salen por ella; si no, el notificador SMTP propio
    const email = !ready ? null : platformMail.mailer ? { notifier: platformMail.mailer.trialNotifier(), mode: mailPolicy.mode, provider: "outbox", reason: undefined as string | undefined } : trialNotifierFromEnv(process.env);
    if (ready) trials = { store: new MysqlTrialStore(trialPool, commercialEvents), publicEnabled: process.env.CP_PUBLIC_TRIAL_ENABLED === "1", autoProvision: process.env.CP_TRIAL_AUTO_PROVISION === "1", notify: email?.notifier, blockedDomains: blockedDomainsFromEnv(process.env), activation: {} };
    // Prueba del plan personal Life (08/11/2026): apagada salvo su interruptor (server/trials/onboarding.ts)
    if (trials) trials.lifeTrials = lifeTrialsEnabled(process.env);
    // Contador anónimo de la página de la prueba (CRM 0046). Se crea siempre: las migraciones de live se aplican después
    // de arrancar, y mientras falte la tabla el contador descarta sin error (server/trials/funnel.ts)
    if (trials) trials.funnel = new MysqlTrialFunnelCounter(trialPool);
    // Recordatorios de la prueba (server/trials/reminders.ts): enlace de baja firmado con el secreto de los enlaces del
    // CRM (0031) y servido por el CRM en /cp/v1/public/trial/recordatorios. Sin el secreto o sin origen, sin recordatorios.
    // El secreto se resuelve al usarlo (la tabla 0031 puede llegar con las migraciones después de arrancar) y la baja
    // solo existe con el alta pública abierta: sin ella no se envía ningún recordatorio (el enlace daría 404).
    let reminderLinks: { signer: () => Promise<LinkSigner | null>; origin: string } | null = null;
    if (trials && trials.publicEnabled) {
      const origin = crmPublicOrigin(process.env);
      let cached: LinkSigner | null = null;
      let warned = false;
      const signer = async () => {
        if (cached) return cached;
        try {
          cached = new LinkSigner(await linkSecretFromDb(trialPool));
        } catch (e) {
          if (!warned) console.log(JSON.stringify({ ctx: "Trials", event: "reminder_links_unavailable", reason: e instanceof Error ? e.name : "error" }));
          warned = true;
        }
        return cached;
      };
      if (origin) {
        reminderLinks = { signer, origin };
        const store = trials.store;
        trials.remindersOptOut = {
          verify: async (token) => (await signer())?.verifyTrialReminders(token) ?? null,
          optOut: async (id) => !!(await new TrialService({ store }).optOutReminders(id, "web:enlace"))?.changed,
        };
      } else console.log(JSON.stringify({ ctx: "Trials", event: "reminder_links_unavailable", reason: "no_public_origin" }));
    }
    console.log(JSON.stringify({ ctx: "Trials", enabled: ready, publicEnabled: trials?.publicEnabled ?? false, autoProvision: trials?.autoProvision ?? false, email: { mode: email?.mode ?? "off", provider: email?.provider ?? null, ...(email?.reason ? { reason: email.reason } : {}) }, ...(ready ? {} : { reason: "migration_0007_missing" }) }));
    // Tarea programada de vencimiento y avisos: APAGADA salvo CP_TRIALS_SCHEDULER_ENABLED=1. Una sola réplica
    // trabaja en cada tick (GET_LOCK); nunca suspende, cancela ni borra. Sin notificador, los avisos solo se registran.
    // Con CP_TRIAL_AUTO_PROVISION=1 también reintenta las altas incompletas con la activación que monta la API.
    if (trials) {
      const notify = trials.notify ?? { expiryNotice: async (_to: string, i: { trialId: number; daysLeft: number }) => void console.log(JSON.stringify({ ctx: "Trials", event: "expiry_notice_not_sent", trialId: i.trialId, daysLeft: i.daysLeft })) };
      const t = trials;
      const recovery = () => (t.activation.activate ? { autoProvision: t.autoProvision, activate: t.activation.activate, raise: (id: string, f: Parameters<AdminAlertService["raise"]>[1]) => (adminAlerts ? adminAlerts.raise(id, f) : Promise.resolve(null)) } : null);
      const links = reminderLinks;
      const reminders = links
        ? {
            platformDomain: platformDomain ?? null,
            optOutUrl: async (id: number) => {
              const s = await links.signer();
              return s ? `${links.origin}/cp/v1/public/trial/recordatorios?t=${encodeURIComponent(s.trialRemindersToken(id))}` : null;
            },
          }
        : undefined;
      // Una prueba con un acuerdo aceptado (con plan) no se marca vencida ni se avisa de su fin mientras la tarea de condiciones la concluye
      const subs = subscriptions;
      const crmForDefer = crm;
      const deferExpiry = subs?.terms && crmForDefer
        ? agreementDeferral({ companyOfTenant: async (tenantId) => (await crmForDefer.store.list("companies", { tenantId }, { limit: 1 }))[0] ?? null, subscriptions: subs.store, terms: subs.terms, conclusion: trialConclusion })
        : undefined;
      startTrialScheduler({ scheduler: new TrialScheduler({ store: trials.store, notify, lock: mysqlAdvisoryLock(trialPool), recovery, reminders, deferExpiry }), env: process.env });
      // Fin de las licencias = fin de la prueba (ampliaciones): ENCENDIDA salvo CP_TRIAL_LICENCE_SYNC=off; solo alinea fechas
      startTrialLicenceSync({ reconciler: new TrialLicenceReconciler({ store: trials.store, sync: () => t.activation.syncLicences ?? null, lock: mysqlAdvisoryLock(trialPool) }), env: process.env });
    }
  }

  // Stripe Billing: apagado sin CP_STRIPE_MODE (test o live); cualquier credencial del otro modo o
  // configuración insegura impide arrancar (server/stripe/config.ts). Requiere pedidos y la migración 0012.
  // En live, además: NODE_ENV=production (si no, no arranca), la migración 0013 completa (si no, no se
  // monta) y Checkout apagado mientras la política fiscal esté pendiente (CP_STRIPE_TAX_POLICY). La
  // configuración se lee ANTES de los pedidos: el modo del orquestador sale de ella.
  const stripeConfig = stripeConfigFromEnv(process.env);
  const liveProblem = liveStartupProblem(stripeConfig, process.env);
  if (liveProblem) throw new Error(liveProblem);

  // Orquestador comercial: APAGADO salvo CP_ORCHESTRATOR_ENABLED=1 y con la migración 0010 del CRM.
  // Pagos simulados solo de prueba (CP_PAYMENTS_PROVIDER=simulated + secreto); el cobro automático no existe.
  // En live, ni pedidos ni pagos si la BD trae datos del entorno de pruebas (pagos de prueba cobrados en
  // pedidos vivos o un prefijo de entorno guardado distinto), aunque Stripe no llegue a montarse.
  const ordersMode = stripeConfig?.mode ?? "test";
  let orders: { store: MysqlOrderStore; payments: TestPaymentPort | null; mode: typeof ordersMode } | undefined;
  if (process.env.CP_ORCHESTRATOR_ENABLED === "1" && crmPool && subscriptions && capabilities) {
    const payments = testPaymentsFromEnv(process.env);
    const ordersPool = crmPool;
    const ready = await ordersPool.query("SELECT 1 FROM commercial_orders LIMIT 0").then(() => true, () => false);
    const liveData = ready && stripeConfig?.mode === "live" ? await liveOrdersProblem(ordersPool, stripeConfig.namespace) : null;
    if (ready && !liveData) orders = { store: new MysqlOrderStore(ordersPool, commercialEvents), payments: payments.provider, mode: ordersMode };
    console.log(JSON.stringify({ ctx: "Orders", enabled: !!orders, mode: ordersMode, payments: { provider: payments.provider?.kind ?? null, mode: "test", autoCharge: false, ...(payments.reason ? { reason: payments.reason } : {}) }, ...(!ready ? { reason: "migration_0010_missing" } : liveData ? { reason: liveData } : {}) }));
  }
  // Motor de transiciones temporales: tarea APAGADA por defecto (CP_LIFECYCLE_SCHEDULER_ENABLED=1) y en modo
  // «plan» (solo calcula) salvo CP_LIFECYCLE_MODE=apply; en live, además CP_LIFECYCLE_LIVE_APPLY=1. Una sola
  // réplica trabaja en cada tick (GET_LOCK). Nunca borra datos ni convierte pruebas a pago.
  const lifecyclePolicy = lifecyclePolicyFromEnv(process.env);
  const lifecycle = orders && crmPool ? { policy: lifecyclePolicy, lock: mysqlAdvisoryLock(crmPool) } : undefined;
  // Recuperación de activaciones tras el cobro: ENCENDIDA con los pedidos (CP_ORDERS_RECOVERY_ENABLED=0 la apaga).
  // Reintentos progresivos cada CP_ORDERS_RECOVERY_INTERVAL_MS (mínimo 30 s) y conciliación diaria con el vencimiento de
  // pedidos sin cobro (CP_ORDERS_EXPIRY_DAYS, 0 = no vencen). Una réplica por tick (GET_LOCK); un fallo solo se registra.
  const ordersRecoveryPolicy = orderRecoveryPolicyFromEnv(process.env);
  const ordersRecovery = orders && crmPool ? { policy: ordersRecoveryPolicy, lock: mysqlAdvisoryLock(crmPool) } : undefined;
  console.log(JSON.stringify({ ctx: "OrdersRecovery", mounted: !!ordersRecovery, ...ordersRecoveryPolicy }));
  console.log(JSON.stringify({ ctx: "Lifecycle", mounted: !!lifecycle, enabled: lifecyclePolicy.enabled, mode: lifecyclePolicy.mode, ...(lifecyclePolicy.modeReason ? { reason: lifecyclePolicy.modeReason } : {}), intervalMs: lifecyclePolicy.intervalMs }));

  // Escenarios fiscales aprobados y versiones de consentimiento. Un valor no admitido impide arrancar (nunca a medias)
  const fiscal = {
    scenarios: fiscalScenariosFromEnv(process.env),
    taxExpectations: taxExpectationsFromEnv(process.env),
    // Elegibilidad por país (CP_STRIPE_SCENARIO_COUNTRIES) y tipo decidido para mostrar el precio final a particulares
    // (CP_STRIPE_CONSUMER_RATES). Un valor no admitido impide arrancar
    countries: scenarioCountriesFromEnv(process.env),
    consumerRates: consumerRatesFromEnv(process.env),
    // URL de los textos legales publicados (para el Customer Portal); sin ellas, el plan del Portal las marca pendientes
    legalUrls: { terms: (process.env.CP_TERMS_URL ?? "").trim() || null, privacy: (process.env.CP_PRIVACY_URL ?? "").trim() || null },
    consent: {
      terms: (process.env.CP_TERMS_VERSION ?? "").trim() || null,
      privacy: (process.env.CP_PRIVACY_VERSION ?? "").trim() || null,
      precontract: (process.env.CP_PRECONTRACT_VERSION ?? "").trim() || null,
      withdrawal: consumerWithdrawalFromEnv(process.env),
    },
  };
  // Servicios de clientes externos (CRM 0026): solo con Stripe montado, sus tablas y un origen https del CRM
  let external: { store: MysqlExternalStore; urls: ExternalUrls; ipSalt?: string; liveEnabled?: boolean } | undefined;
  let stripe: { config: NonNullable<typeof stripeConfig>; store: MysqlStripeStore; gateway: ReturnType<typeof stripeGateway>; urls: ReturnType<typeof checkoutUrlsFromEnv>; checkoutEnabled: boolean; verifyWebhook: ReturnType<typeof stripeWebhookVerifier>; workerEnabled: boolean; publicStatus: boolean; selfService: boolean; publicProducts: ReadonlySet<string>; panelConversion: boolean; termsVersion: string | null; fiscal: typeof fiscal; purchases?: { enabled: boolean; changes: MysqlSubscriptionChangeStore; internalTenants: ReadonlySet<string>; courtesyModules?: { store: MysqlCourtesyModuleStore; liveEnabled: boolean } }; invoiceLines?: MysqlInvoiceLineStore; vies?: { client: ReturnType<typeof viesClient>; maxAgeDays: number }; billingPortal?: { enabled: boolean; configurationId: string | null }; selfServiceSubscription?: { cancel: boolean; planChange: boolean }; selfServiceControls?: { assistedRequests: boolean; pilotCompanies: ReadonlySet<number> | null } } | undefined;
  if (stripeConfig) {
    const urls = checkoutUrlsFromEnv(process.env);
    // La bandera sigue apagada por defecto; en live sin política fiscal, Checkout queda apagado aunque esté a 1
    const checkoutBlocked = checkoutBlockedReason(stripeConfig);
    const checkoutEnabled = process.env.CP_STRIPE_CHECKOUT_ENABLED === "1" && !checkoutBlocked;
    const workerEnabled = process.env.CP_STRIPE_WORKER_ENABLED === "1";
    const publicStatus = process.env.CP_PUBLIC_CHECKOUT_ENABLED === "1";
    const selfService = process.env.CP_PUBLIC_SELF_SERVICE_ENABLED === "1";
    // Contratación desde el panel de una empresa en prueba (conversión a pago): apagada salvo decisión comercial
    const panelConversion = process.env.CP_PANEL_CONVERSION_ENABLED === "1";
    const termsVersion = (process.env.CP_TERMS_VERSION ?? "").trim() || null;
    // Sin proxy de confianza los límites por IP del webhook serían comunes a todo el tráfico
    const trustProxyOk = process.env.NODE_ENV !== "production" || !!process.env.CP_TRUST_PROXY;
    const migrated = trustProxyOk && !!orders && !!crmPool && (await crmPool.query("SELECT 1 FROM stripe_prices LIMIT 0").then(() => true, () => false));
    // En live, la BD debe admitir filas live (migración 0013 entera y registrada, sin migraciones a medias)
    const liveSchema = stripeConfig.mode === "live" && migrated ? await liveSchemaProblem(crmPool!).catch(() => "migration_0013_missing") : null;
    const liveMigrated = stripeConfig.mode !== "live" || (migrated && !liveSchema);
    // El prefijo del entorno no puede cambiar: los objetos ya creados en Stripe dejarían de reconocerse. Se fija POR MODO:
    // los objetos de pruebas y los live son de cuentas distintas, así que el prefijo de pruebas no ata al de live
    let namespaceOk = true;
    if (migrated && liveMigrated) {
      const st = new MysqlStripeStore(crmPool!, stripeConfig.mode);
      const stateKey = stripeConfig.mode === "live" ? "namespace:live" : "namespace";
      const saved = await st.getState(stateKey);
      const verdict = saved ? namespaceCheck(stripeConfig.mode, typeof saved.namespace === "string" ? saved.namespace : "", stripeConfig.namespace) : "replace";
      if (verdict === "replace") await st.setState(stateKey, { namespace: stripeConfig.namespace }, Date.now());
      else namespaceOk = verdict === "ok";
      if (!namespaceOk) console.log(JSON.stringify({ ctx: "Stripe", event: "namespace_mismatch", mode: stripeConfig.mode, saved: saved?.namespace, configured: stripeConfig.namespace }));
    }
    const ready = migrated && liveMigrated && namespaceOk;
    // Compra de módulos (CRM 0018) y líneas de factura (CRM 0019): solo si la tabla existe; la compra, además,
    // con CP_COMMERCE_PURCHASES_ENABLED=1 (apagada por defecto). Sin las tablas, todo funciona como antes
    const hasTable = async (t: string) => (ready ? await crmPool!.query(`SELECT 1 FROM ${t} LIMIT 0`).then(() => true, () => false) : false);
    const changesReady = await hasTable("stripe_subscription_changes");
    const linesReady = await hasTable("stripe_invoice_lines");
    const purchasesEnabled = process.env.CP_COMMERCE_PURCHASES_ENABLED === "1";
    // Empresas de prueba que pueden comprar productos internos (vacío: ninguna). Un id no válido impide arrancar
    const internalTenants = internalTenantsFromEnv(process.env);
    // Productos comprables en la web además del plan (vacío: ninguno). Una lista no válida se ignora entera (solo plan)
    // y se avisa en el registro: una errata no impide arrancar ni abre la venta a otra cosa
    let publicProducts: ReadonlySet<string> = new Set();
    try {
      publicProducts = publicCheckoutProductsFromEnv(process.env);
    } catch (e) {
      console.log(JSON.stringify({ ctx: "Stripe", event: "public_products_invalid", error: e instanceof Error ? e.message : "error" }));
    }
    if (ready)
      stripe = {
        config: stripeConfig,
        store: new MysqlStripeStore(crmPool!, stripeConfig.mode, commercialEvents),
        gateway: stripeGateway(stripeConfig),
        urls,
        checkoutEnabled,
        verifyWebhook: stripeWebhookVerifier(stripeConfig),
        workerEnabled,
        publicStatus,
        selfService,
        publicProducts,
        panelConversion,
        termsVersion,
        fiscal,
        // VIES (API REST de la Comisión Europea): verificación del NIF-IVA antes de la inversión del sujeto pasivo
        vies: { client: viesClient(), maxAgeDays: viesMaxAgeDaysFromEnv(process.env) },
        ...(changesReady
          ? {
              purchases: {
                enabled: purchasesEnabled,
                changes: new MysqlSubscriptionChangeStore(crmPool!, stripeConfig.mode),
                internalTenants,
                // Módulos de empresas con plan concedido por cortesía (CRM 0060); en live, solo con CP_COURTESY_MODULES_LIVE=1
                ...((await hasTable("courtesy_module_purchases")) ? { courtesyModules: { store: new MysqlCourtesyModuleStore(crmPool!, stripeConfig.mode), liveEnabled: process.env.CP_COURTESY_MODULES_LIVE === "1", ...((await hasTable("module_purchase_authorizations")) ? { authorizations: new MysqlModuleAuthorizationStore(crmPool!, stripeConfig.mode) } : {}) } } : {}),
              },
            }
          : {}),
        // Portal de facturación (solo facturas y método de pago; apagado salvo CP_BILLING_PORTAL_ENABLED=1)
        billingPortal: {
          enabled: process.env.CP_BILLING_PORTAL_ENABLED === "1",
          configurationId: /^bpc_[A-Za-z0-9]{8,64}$/.test((process.env.CP_BILLING_PORTAL_CONFIGURATION ?? "").trim()) ? process.env.CP_BILLING_PORTAL_CONFIGURATION!.trim() : null,
        },
        // Baja/reactivación y cambio de plan desde el panel (solo piden el cambio a Stripe; apagados salvo =1)
        selfServiceSubscription: { cancel: process.env.CP_SELF_SERVICE_CANCEL_ENABLED === "1", planChange: process.env.CP_SELF_SERVICE_PLAN_CHANGE_ENABLED !== "0" },
        // Control propio de las solicitudes asistidas (apagado por defecto) y piloto por empresa (ids de empresa; sin definir = sin piloto)
        selfServiceControls: { assistedRequests: process.env.CP_SELF_SERVICE_ASSISTED_REQUESTS_ENABLED === "1", pilotCompanies: parsePilotCompanies(process.env.CP_SELF_SERVICE_PILOT_COMPANIES) },
        ...(linesReady ? { invoiceLines: new MysqlInvoiceLineStore(crmPool!, stripeConfig.mode) } : {}),
      };
    const externalReady = (await hasTable("external_subscriptions")) && (await hasTable("crm_contract_acceptances")) && (await hasTable("external_subscription_events"));
    // La página pública de aceptación y las vueltas de Stripe van en el dominio del CRM (sirve /cp/v1)
    const crmOrigin = crmPublicOrigin(process.env);
    if (ready && externalReady && crmOrigin) {
      const pub = `${crmOrigin}/cp/v1/public/contract-acceptance`;
      external = { store: new MysqlExternalStore(crmPool!, stripeConfig.mode), urls: { acceptance: pub, setupSuccess: `${pub}/autorizado`, setupCancel: `${pub}/cancelado`, portalReturn: `${pub}/portal` }, ipSalt: (process.env.CP_PUBLIC_FORM_SECRET ?? "").trim() || undefined, liveEnabled: process.env.CP_EXTERNAL_LIVE_ENABLED === "1" };
    }
    console.log(JSON.stringify({ ctx: "External", mounted: !!external, liveCharges: !!external?.liveEnabled && stripeConfig.mode === "live", ...(ready && !externalReady ? { reason: "migration_0026_missing" } : ready && !crmOrigin ? { reason: "crm_origin_missing" } : {}) }));
    console.log(JSON.stringify({ ctx: "Commerce", purchases: { mounted: changesReady, enabled: changesReady && purchasesEnabled, internalTenants: internalTenants.size, ...(ready && !changesReady ? { reason: "migration_0018_missing" } : {}) }, invoiceLines: { mounted: linesReady, ...(ready && !linesReady ? { reason: "migration_0019_missing" } : {}) } }));
    console.log(
      JSON.stringify({
        ctx: "Stripe",
        ...describeStripeConfig(stripeConfig),
        mounted: ready,
        checkout: ready && checkoutEnabled && !!urls,
        ...(checkoutBlocked ? { checkoutReason: checkoutBlocked } : {}),
        worker: ready && workerEnabled,
        publicStatus: ready && publicStatus,
        selfService: ready && selfService,
        publicProducts: ready ? Array.from(publicProducts) : [],
        panelConversion: ready && panelConversion,
        selfServiceCancel: ready && process.env.CP_SELF_SERVICE_CANCEL_ENABLED === "1",
        selfServiceAssistedRequests: ready && process.env.CP_SELF_SERVICE_ASSISTED_REQUESTS_ENABLED === "1",
        selfServicePilotCompanies: ready ? parsePilotCompanies(process.env.CP_SELF_SERVICE_PILOT_COMPANIES).size : undefined,
        selfServicePlanChange: ready && process.env.CP_SELF_SERVICE_PLAN_CHANGE_ENABLED !== "0",
        termsPublished: !!termsVersion,
        fiscalScenarios: Array.from(fiscal.scenarios),
        taxExpectations: Object.fromEntries(fiscal.taxExpectations),
        consumerWithdrawal: fiscal.consent.withdrawal,
        // Qué escenarios se pueden cobrar de verdad y en qué países (sin datos personales)
        eligibility: Object.fromEntries(Object.entries(eligibilitySummary({ ...fiscal, consent: fiscal.consent })).filter(([, v]) => v.approved)),
        consumerRates: Object.fromEntries(fiscal.consumerRates),
        ...(ready ? {} : { reason: !trustProxyOk ? "trust_proxy_missing" : !orders ? "orders_not_enabled" : !migrated ? "migration_0012_missing" : !liveMigrated ? (liveSchema ?? "migration_0013_missing") : "namespace_changed" }),
      }),
    );
  }
  // Sin Stripe en el entorno, los servicios externos también se montan: contrato, aceptación y seguimiento funcionan; la
  // autorización del método de pago y los cobros responden que Stripe no está configurado
  if (!stripe && crmPool && crm) {
    const pool = crmPool;
    const has = (t: string) => pool.query(`SELECT 1 FROM ${t} LIMIT 0`).then(() => true, () => false);
    const origin = crmPublicOrigin(process.env);
    const tables = (await has("external_subscriptions")) && (await has("crm_contract_acceptances")) && (await has("external_subscription_events"));
    if (tables && origin) {
      const pub = `${origin}/cp/v1/public/contract-acceptance`;
      external = { store: new MysqlExternalStore(pool, "test"), urls: { acceptance: pub, setupSuccess: `${pub}/autorizado`, setupCancel: `${pub}/cancelado`, portalReturn: `${pub}/portal` }, ipSalt: (process.env.CP_PUBLIC_FORM_SECRET ?? "").trim() || undefined, liveEnabled: false };
    }
    console.log(JSON.stringify({ ctx: "External", mounted: !!external, stripe: false, ...(!tables ? { reason: "migration_0026_missing" } : !origin ? { reason: "crm_origin_missing" } : {}) }));
  }
  // Condiciones personalizadas: su cobro usa el Stripe YA montado (misma clave, webhooks y conciliación) y el registro
  // de la 0049. Sin interruptor no se llama a Stripe; con él, solo se cobra lo que un operador ponga a cobrar
  if (termsStartup) {
    if (subscriptions?.termsBilling && termsStartup.billingRegistry && stripe && crmPool) subscriptions.termsBilling.store = new MysqlTermsBillingStore(crmPool, stripe.config.mode);
    // Suscripciones ya enlazadas y vivas en Stripe: con el interruptor apagado se siguen cobrando (se dice en el arranque)
    const termsLinked = termsStartup.billingRegistry && stripe && crmPool ? await crmPool.query("SELECT COUNT(*) AS n FROM commercial_terms_billing WHERE livemode = ? AND stripe_subscription_id IS NOT NULL AND status IN ('active','past_due','suspended','cancel_scheduled')", [stripe.config.mode === "live" ? 1 : 0]).then(([rows]) => Number((rows as Array<{ n: number }>)[0]?.n ?? 0), () => undefined) : undefined;
    console.log(
      JSON.stringify({
        ctx: "CommercialTerms",
        enabled: termsStartup.enabled,
        ...describeTermsBilling({ switchOn: subscriptions?.termsBilling?.enabled === true, registry: termsStartup.billingRegistry, stripe: stripe ? { mode: stripe.config.mode, taxPolicy: stripe.config.taxPolicy, urls: !!stripe.urls } : null, linked: termsLinked }),
        autoLicences: subscriptions?.termsLicences?.auto !== false,
        ...(termsStartup.enabled ? {} : { reason: "crm_migration_0048_missing" }),
      }),
    );
  }

  // Facturación propia (CRM 0027): borradores por devengo; expedir solo con CP_INVOICING_ISSUE_ENABLED=1. Mismo entorno
  // (livemode) que los servicios externos cuyos cobros lee
  let invoicing: { store: MysqlInvoicingStore; issueEnabled: boolean; seriesCode: string; charges?: MysqlChargeStore; chargePayments?: MysqlChargePaymentStore; operations?: MysqlOperationStore; receipts?: ReceiptStore; chargeLock?: ReturnType<typeof mysqlKeyedLock>; bankReconciled?: (invoiceId: number) => Promise<boolean>; automation?: InvoicingAutomation; stripeSales?: StripeSalesInvoicing } | undefined;
  if (crmPool && crm) {
    const pool = crmPool;
    const has = (t: string) => pool.query(`SELECT 1 FROM ${t} LIMIT 0`).then(() => true, () => false);
    const tables = (await has("invoices")) && (await has("invoice_lines")) && (await has("invoice_series"));
    const series = (process.env.CP_INVOICING_SERIES ?? "").trim().toUpperCase();
    if (tables) invoicing = { store: new MysqlInvoicingStore(pool, external?.store.mode ?? "test"), issueEnabled: process.env.CP_INVOICING_ISSUE_ENABLED === "1", seriesCode: /^[A-Z]{1,8}$/.test(series) ? series : "EB" };
    // Cargos extraordinarios y gastos variables (CRM 0028): solo con su tabla
    const chargesReady = !!invoicing && (await has("billing_charges"));
    if (invoicing && chargesReady) invoicing.charges = new MysqlChargeStore(pool, external?.store.mode ?? "test");
    // Cobro de los cargos (CRM 0029): solo con su tabla; sin ella los cargos se aprueban y facturan, pero no se cobran aquí
    const paymentsReady = chargesReady && (await has("billing_charge_payments"));
    // Transferencias con justificante (CRM 0050): columnas nuevas de los cobros y el almacén privado de documentos (0035)
    const transfersReady = paymentsReady && (await pool.query("SELECT settles_charge_id, receipt_document_id FROM billing_charge_payments LIMIT 0").then(() => true, () => false));
    const receiptsReady = transfersReady && (await has("fin_documents"));
    if (invoicing && paymentsReady) invoicing.chargePayments = new MysqlChargePaymentStore(pool, external?.store.mode ?? "test", { transfers: transfersReady });
    if (invoicing && paymentsReady) invoicing.chargeLock = mysqlKeyedLock(pool);
    if (invoicing && receiptsReady) invoicing.receipts = receiptsOnFinanceDocuments(new MysqlFinanceOpsStore(pool, { fiscal: false, supplierInvoiceRef: false }));
    // Abono de la transferencia ya conciliado con el banco (finanzas, CRM 0035): entonces no se anula
    if (invoicing && receiptsReady) {
      const finOps = new MysqlFinanceOpsStore(pool, { fiscal: false, supplierInvoiceRef: false });
      invoicing.bankReconciled = async (invoiceId) => (await finOps.movementsByMatch("invoice_payment", [invoiceId])).length > 0;
    }
    if (invoicing && paymentsReady) console.log(JSON.stringify({ ctx: "Invoicing", transfers: transfersReady && receiptsReady, ...(transfersReady ? (receiptsReady ? {} : { reason: "migration_0035_missing" }) : { reason: "migration_0050_missing" }) }));
    // Cobros únicos e infraestructura de clientes externos (CRM 0041): emiten cargos, así que van con ellos
    const operationsReady = chargesReady && (await has("external_operations")) && (await has("external_operation_periods")) && (await has("external_operation_events"));
    if (invoicing && operationsReady) invoicing.operations = new MysqlOperationStore(pool, external?.store.mode ?? "test");
    if (invoicing && chargesReady) console.log(JSON.stringify({ ctx: "ExternalOps", mounted: operationsReady, ...(operationsReady ? {} : { reason: "migration_0041_missing" }) }));
    if (invoicing && chargesReady) console.log(JSON.stringify({ ctx: "Invoicing", chargePayments: paymentsReady, ...(paymentsReady ? {} : { reason: "migration_0029_missing" }) }));
    console.log(JSON.stringify({ ctx: "Invoicing", mounted: !!invoicing, ...(invoicing ? { issueEnabled: invoicing.issueEnabled, series: invoicing.seriesCode } : { reason: "migration_0027_missing" }) }));
    if (invoicing) console.log(JSON.stringify({ ctx: "Invoicing", charges: chargesReady, ...(chargesReady ? {} : { reason: "migration_0028_missing" }) }));
  }

  // API pública de captación de la web comercial: solo con CRM, orígenes explícitos y secreto propio
  const publicOrigins = (process.env.CP_PUBLIC_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const publicSecret = process.env.CP_PUBLIC_FORM_SECRET ?? "";
  const publicReason = !crm ? "crm_not_configured" : !publicOrigins.length ? "no_origins" : publicSecret.length < 32 ? "secret_missing_or_short" : null;
  const publicIntake = publicReason ? undefined : { origins: publicOrigins, secret: publicSecret };
  console.log(JSON.stringify({ ctx: "PublicIntake", enabled: !!publicIntake, ...(publicReason ? { reason: publicReason } : { origins: publicOrigins }) }));

  const tickets = new TicketService(new MysqlTicketStore(pool), async (id) => (await store.getTenant(id)) !== null, Date.now, platformMail.mailer?.ticketNotifier());

  // Desistimiento de consumidores (CRM 0022): solo con pedidos y la tabla; si no, la función no se monta
  let withdrawals: { store: MysqlWithdrawalStore } | undefined;
  if (orders && crmPool) {
    const ready = await crmPool.query("SELECT 1 FROM consumer_withdrawals LIMIT 0").then(() => true, () => false);
    if (ready) withdrawals = { store: new MysqlWithdrawalStore(crmPool, orders.mode) };
    console.log(JSON.stringify({ ctx: "Withdrawals", mounted: ready, receipts: !!platformMail.mailer && mailPolicy.mode !== "off", ...(ready ? {} : { reason: "migration_0022_missing" }) }));
  }

  // Alertas administrativas (familia D, CRM 0030 y ajustes 0025): avisos internos a la administración por hechos
  // confirmados. Sin las tablas no se monta y los avisos internos siguen como antes (CP_ALERT_EMAIL).
  let adminAlerts: AdminAlertService | null = null;
  // Mis recursos (Mi Big Elephant): preferencias de aviso en el servidor y alertas de consumo sobre el sistema de alertas
  // administrativas. El correo personal es SIMULADO por defecto (MIBE_RESOURCE_EMAIL: off | simulated | live) y hoy no hay transporte real.
  const internalAlerts = internalReady
    ? buildInternalAlerts({
        pool,
        env: process.env,
        usage,
        quotas,
        quotaDefaults: parseDefaultQuotas(process.env.ERM_DEFAULT_QUOTAS) ?? DEFAULT_QUOTAS,
        budgets: internalBudgets,
        caps: internalCapabilities,
        operators: operators.service,
        costModel: async () => activeCostModel(costModelStore ? await costModelStore.get() : null, costModelFromEnv(process.env)).model,
        allTenantIds: async () => (await store.listTenants()).filter((t) => t.status !== "deleted").map((t) => t.id),
        company: async (id) => (await store.getTenant(id).catch(() => null))?.displayName ?? null,
        raise: async (id, f) => (adminAlerts ? adminAlerts.raise(id, f as never) : { status: "unavailable" }),
      })
    : undefined;
  if (internalAlerts) console.log(JSON.stringify({ ctx: "InternalResourceAlerts", emailMode: internalAlerts.channel.mode, emailDowngraded: !!internalAlerts.emailDowngraded }));
  // Solicitudes de derechos de protección de datos (RGPD, CRM 0032): registro desde el CRM con plazo legal de 30 días
  const dataRequests = crm && crmPool && (await dataRequestTablesReady(crmPool)) ? new DataRequestService({ store: new MysqlDataRequestStore(crmPool), raise: (id, f) => (adminAlerts ? adminAlerts.raise(id, f) : Promise.resolve(null)), assignees: operators.service ? async () => operatorAssignees(await operators.service!.list()) : null }) : null;
  console.log(JSON.stringify({ ctx: "DataRequests", mounted: !!dataRequests, ...(dataRequests ? {} : { reason: !crm ? "crm_not_configured" : "migration_0032_missing" }) }));
  // Finanzas corporativas de Big Elephant (CRM 0033): libro contable; lee las facturas expedidas de la facturación propia
  const finance = crm && crmPool && (await finTablesReady(crmPool)) ? new FinanceService({ store: new MysqlFinanceStore(crmPool), invoices: invoicing?.store ?? null }) : null;
  console.log(JSON.stringify({ ctx: "Finance", mounted: !!finance, ...(finance ? { invoiceSync: !!invoicing } : { reason: !crm ? "crm_not_configured" : "migration_0033_missing" }) }));
  // Implantación asistida (CRM 0034): apagada por defecto; con el interruptor y la migración se monta en /implementations
  const implementationOn = assistedImplementationEnabled(process.env);
  const implementationReady = implementationOn && !!crm && !!crmPool && (await implementationTablesReady(crmPool));
  const implementation = implementationReady && crmPool ? { store: new MysqlImplementationStore(crmPool), assignees: operators.service ? async () => operatorAssignees(await operators.service!.list()) : null } : null;
  console.log(JSON.stringify({ ctx: "AssistedImplementation", mounted: !!implementation, ...(implementation ? {} : { reason: !implementationOn ? "disabled" : !crm ? "crm_not_configured" : "migration_0034_missing" }) }));
  // Parametrización fiscal (CRM 0039): tratamiento del IVA de gastos y comisiones, validación de la configuración fiscal,
  // Impuesto sobre Sociedades por ejercicio y configuración del análisis. Sin la migración, todo como antes y lo nuevo, 404
  const finFiscal = !!finance && !!crmPool && (await finFiscalTablesReady(crmPool));
  // CRM 0044: factura de Stripe que agrupa sus gastos automáticos (sin ella, los gastos se crean igual y no se vinculan)
  const finInvoiceRef = !!finance && !!crmPool && (await finExpenseInvoiceRefReady(crmPool));
  // Operaciones (CRM 0035): gastos, proveedores, bancos y caja sobre el libro; sin la migración, solo el libro
  const financeOps = finance && crmPool && (await finOpsTablesReady(crmPool)) ? new FinanceOpsService({ store: new MysqlFinanceOpsStore(crmPool, { fiscal: finFiscal, supplierInvoiceRef: finInvoiceRef }), finance, ledger: new MysqlFinanceStore(crmPool), fiscal: finFiscal }) : null;
  if (finance) console.log(JSON.stringify({ ctx: "FinanceOps", mounted: !!financeOps, ...(financeOps ? {} : { reason: "migration_0035_missing" }) }));
  if (financeOps) console.log(JSON.stringify({ ctx: "FinanceFiscal", mounted: finFiscal, ...(finFiscal ? {} : { reason: "migration_0039_missing" }) }));
  // Stripe como TPV (CRM 0036): importación de informes, contabilización y conciliación; sin la migración, no se monta
  const financeStripe = financeOps && finance && crmPool && (await finStripeTablesReady(crmPool)) ? new FinanceStripeService({ store: new MysqlFinanceStripeStore(crmPool), finance, ops: new MysqlFinanceOpsStore(crmPool, { fiscal: finFiscal, supplierInvoiceRef: finInvoiceRef }), ledger: new MysqlFinanceStore(crmPool), invoices: invoicing ? new MysqlOwnInvoiceDirectory(crmPool, external?.store.mode ?? "test") : null, stripeInvoices: new MysqlStripeInvoiceDirectory(crmPool), lock: mysqlKeyedLock(crmPool), fiscal: finFiscal }) : null;
  if (financeOps) console.log(JSON.stringify({ ctx: "FinanceStripe", mounted: !!financeStripe, ...(financeStripe ? {} : { reason: "migration_0036_missing" }) }));
  if (financeOps && financeStripe) financeOps.useReconciliation(financeStripe);
  // CRM 0039: facturas de comisiones de Stripe que liquidan las importadas (per_invoice o domestic)
  if (financeOps && financeStripe && finFiscal) financeOps.useStripeFeeInvoices(financeStripe);
  // Gestoría e impuestos (CRM 0037): borradores, calendario fiscal, nóminas, aplazamientos y expedientes; nunca presenta nada
  const financeTax =
    financeOps && finance && crmPool && (await finTaxTablesReady(crmPool))
      ? new FinanceTaxService({ store: new MysqlFinanceTaxStore(crmPool, { fiscal: finFiscal }), finance, ledger: new MysqlFinanceStore(crmPool), ops: new MysqlFinanceOpsStore(crmPool, { fiscal: finFiscal, supplierInvoiceRef: finInvoiceRef }), documents: financeOps, stripe: financeStripe ? new MysqlFinanceStripeStore(crmPool) : null, invoices: invoicing ? new MysqlFiscalInvoiceSource(crmPool, external?.store.mode ?? "test") : null, issuer: { legalName: ISSUER.legalName, taxId: ISSUER.taxId }, fiscal: finFiscal, stripeFeeVat: financeStripe })
      : null;
  if (financeOps) console.log(JSON.stringify({ ctx: "FinanceTax", mounted: !!financeTax, ...(financeTax ? { reminders: taxRemindersEnabled(process.env) } : { reason: "migration_0037_missing" }) }));
  if (financeOps && financeTax) financeOps.useTaxDocumentOwners((type, id) => financeTax.documentOwnerExists(type, id));
  // Automatización contable: ejercicio inicial, configuración fiscal confirmada (sin validar), borradores y proformas de
  // los servicios externos, expedición de lo cobrado (contrastado con Stripe y solo con la emisión real habilitada en el
  // entorno), envío de la factura, facturas expedidas al libro y Stripe por API en solo lectura
  const crmStore = crm?.store;
  const stripeReader = financeStripe && stripe ? new StripeApiBalanceReader({ apiKey: stripe.config.apiKey }) : null;
  const issuerParty = { legalName: ISSUER.legalName, taxId: ISSUER.taxId, address: `${ISSUER.address.line1}, ${ISSUER.address.line2}`, postalCode: ISSUER.address.postalCode, city: ISSUER.address.city, country: ISSUER.address.country };
  const proformaDays = Number(process.env.CP_INVOICING_PROFORMA_DAYS ?? DEFAULT_PROFORMA_LEAD_DAYS);
  // Ventas cobradas por Stripe desde el panel (pedidos comerciales): factura propia de cada cobro verificado. Solo con el
  // registro de Stripe y los pedidos montados, y en el mismo entorno (pruebas o real) que la facturación propia
  const salesOrders = orders?.store;
  const salesMode = external?.store.mode ?? "test";
  // Casos fiscales preparados además de la península y Baleares (CP_INVOICING_FISCAL_CASES, CP_INVOICING_SIMPLIFIED):
  // ninguno sin las variables; un valor no admitido impide arrancar
  const invoicingFiscalCases = fiscalCasesFromEnv();
  const stripeSales =
    invoicing && stripe && salesOrders && crmStore && stripe.store.mode === salesMode
      ? new StripeSalesInvoicing({ stripe: stripe.store, lines: stripe.invoiceLines ?? null, orderCompany: async (id) => (isCourtesyPurchaseId(id) ? ((await stripe!.purchases?.courtesyModules?.store.byId(id))?.companyId ?? null) : ((await salesOrders.get(id))?.companyId ?? null)), company: async (id) => (await crmStore.get("companies", id)) as CompanyFiscal | null, fiscalCases: invoicingFiscalCases })
      : null;
  if (invoicing && stripeSales) invoicing.stripeSales = stripeSales;
  const stripeSalesReason = stripeSales ? null : !stripe ? "stripe_not_mounted" : !salesOrders ? "orders_not_mounted" : stripe.store.mode !== salesMode ? "mode_mismatch" : "crm_not_mounted";
  const invoicingAuto =
    invoicing && crmStore
      ? new InvoicingService({
          store: invoicing.store,
          external: external?.store,
          company: async (id) => (await crmStore.get("companies", id)) as CompanyFiscal | null,
          issuer: issuerParty,
          seriesCode: invoicing.seriesCode,
          issueEnabled: invoicing.issueEnabled,
          proformaLeadDays: Number.isInteger(proformaDays) && proformaDays >= 0 && proformaDays <= 30 ? proformaDays : DEFAULT_PROFORMA_LEAD_DAYS,
          stripeSales,
          onIssued: async (inv) => {
            const company = ((await crmStore.get("companies", inv.companyId)) as { name?: string } | null)?.name ?? null;
            await adminAlerts?.raise("admin.invoice_issued", { key: `invoice:${inv.id}:issued`, occurredAt: inv.issuedAt ?? Date.now(), companyId: inv.companyId, company, summary: `Factura ${inv.number ?? ""} expedida automáticamente.`, status: { label: "Expedida", tone: "success" }, reference: inv.number, amount: { cents: inv.totalCents, currency: inv.currency }, link: "#/comercial/facturacion" });
          },
        })
      : null;
  const mailService = platformMail.mailer?.service;
  const invoiceIssuing =
    invoicing && invoicingAuto && crmStore
      ? new InvoicingAutomation({
          svc: invoicingAuto,
          store: invoicing.store,
          issueEnabled: invoicing.issueEnabled,
          stripeInvoice: stripeReader ? (id) => stripeReader.invoice(id) : null,
          delivery: mailService
            ? {
                send: async (m) => {
                  const r = await mailService.send({ tenantId: "platform", idempotencyKey: m.key, category: m.category, to: m.to, subject: m.content.subject, html: m.content.html, text: m.content.text, attachments: m.attachments, sender: { lane: "platform" } });
                  return { status: r.status, duplicate: r.duplicate };
                },
                recipient: async (inv) => inv.customer?.email ?? (await billingContact(crmStore, { companyId: inv.companyId })),
                issuer: issuerParty,
                supportEmail: mailPolicy.supportEmail ?? null,
                logo: () => fetchBrandLogo(),
                // En modo «test» el PDF adjunto lleva la marca de documento de prueba
                testMode: invoicing.store.mode === "test",
              }
            : null,
        })
      : null;
  if (invoicing) invoicing.automation = invoiceIssuing ?? undefined;
  // Conciliación bancaria automática por reglas deterministas (comisiones, cargos de proveedores conocidos y pagos a la AEAT)
  const bankRules = financeOps && crmPool ? new BankAutoReconciler({ ops: financeOps, store: new MysqlFinanceOpsStore(crmPool, { fiscal: finFiscal, supplierInvoiceRef: finInvoiceRef }), tax: financeTax }) : null;
  const financeAutomation =
    finance && crmPool
      ? new FinanceAutomation({
          finance,
          ledger: new MysqlFinanceStore(crmPool),
          stripe: financeStripe,
          stripeApi: stripeReader,
          tax: financeTax,
          invoicing: invoicingAuto,
          issuing: invoiceIssuing,
          issuer: { legalName: ISSUER.legalName, taxId: ISSUER.taxId },
          bankRules,
        })
      : null;
  if (invoicing) console.log(JSON.stringify({ ctx: "InvoicingAutomation", mounted: !!invoiceIssuing, issueEnabled: invoicing.issueEnabled, proformaLeadDays: invoicingAuto ? (Number.isInteger(proformaDays) && proformaDays >= 0 && proformaDays <= 30 ? proformaDays : DEFAULT_PROFORMA_LEAD_DAYS) : null, mail: !!mailService, stripeCheck: !!stripeReader, stripeSales: !!stripeSales, ...(stripeSalesReason ? { stripeSalesReason } : {}) }));
  // Integridad: hechos confirmados (webhooks de Stripe) frente al libro y estado de las fuentes, para el control diario y el panel
  const financeIntegrity =
    finance && financeOps && crmPool
      ? new FinanceIntegrity({ finance, ledger: new MysqlFinanceStore(crmPool), ops: new MysqlFinanceOpsStore(crmPool, { fiscal: finFiscal, supplierInvoiceRef: finInvoiceRef }), external: external?.store ?? null, invoices: invoicing ? new MysqlOwnInvoiceDirectory(crmPool, external?.store.mode ?? "test") : null, invoiceStore: invoicing?.store ?? null, issueEnabled: !!invoicing?.issueEnabled, stripe: financeStripe ? { service: financeStripe, store: new MysqlFinanceStripeStore(crmPool) } : null, tax: financeTax, automation: financeAutomation })
      : null;
  // Control diario, informes y análisis (CRM 0038): lectura de las fases 1–3; solo guarda la revisión diaria y la marca de coste directo
  const financeAnalysis =
    financeOps && finance && crmPool && (await finAnalysisTablesReady(crmPool))
      ? new FinanceAnalysisService({ store: new MysqlFinanceAnalysisStore(crmPool, { fiscal: finFiscal }), finance, ledger: new MysqlFinanceStore(crmPool), ops: new MysqlFinanceOpsStore(crmPool, { fiscal: finFiscal, supplierInvoiceRef: finInvoiceRef }), fiscal: finFiscal, stripe: financeStripe ? { service: financeStripe, store: new MysqlFinanceStripeStore(crmPool) } : null, tax: financeTax, invoices: invoicing ? new MysqlOwnInvoiceDirectory(crmPool, external?.store.mode ?? "test") : null, paymentEvents: new MysqlPaymentEventSource(crmPool, commercialEnvironment), integrity: financeIntegrity })
      : null;
  if (financeOps) console.log(JSON.stringify({ ctx: "FinanceAnalysis", mounted: !!financeAnalysis, ...(financeAnalysis ? {} : { reason: "migration_0038_missing" }) }));
  // CRM 0039: la conciliación bancaria resuelve la naturaleza de una comisión con la configuración del análisis
  if (financeOps && financeAnalysis && finFiscal) financeOps.useBankFeeNatures((n) => financeAnalysis.natureAccount(n));
  // Automatización contable cada 15 minutos (una réplica por tick, GET_LOCK)
  if (financeAutomation && crmPool) startFinanceAutomation({ automation: financeAutomation, lock: mysqlAdvisoryLock(crmPool) });
  // Borradores de gastos recurrentes: tarea APAGADA salvo CP_FINANCE_RECURRING_ENABLED=1 (una réplica por tick, GET_LOCK)
  if (financeOps && crmPool) startFinanceRecurringScheduler({ ops: financeOps, lock: mysqlAdvisoryLock(crmPool), env: process.env });
  // Traza de extremo a extremo de las altas de pago (solo lectura): API de operador y alerta admin.sale_trace
  const saleTrace =
    orders && crmPool
      ? new SaleTraceService({
          orders: orders.store,
          reader: new MysqlSaleTraceReader(crmPool, ordersMode),
          mode: ordersMode,
          capabilities: capabilities ?? null,
          subscriptions: subscriptions?.store ?? null,
          trials: trials?.store ?? null,
          companyTenant: crm ? async (id) => ((await crm.store.get("companies", id)) as { tenantId?: string | null } | null)?.tenantId ?? null : null,
          tenantName: async (id) => (await store.getTenant(id))?.displayName ?? null,
          internalTenants: stripe?.purchases?.internalTenants,
        })
      : null;
  console.log(JSON.stringify({ ctx: "SaleTrace", mounted: !!saleTrace, ...(saleTrace ? { mode: ordersMode } : { reason: !orders ? "orders_disabled" : "crm_not_configured" }) }));
  if (crm && crmPool && (await settingsTablesReady(crmPool))) {
    const alertPool = crmPool;
    const alertStore = new MysqlAdminAlertStore(alertPool);
    const crmStore = crm.store;
    const alerts = new AdminAlertService({
      store: alertStore,
      settings: new MysqlSettingsStore(alertPool),
      mailer: platformMail.mailer,
      envRecipients: platformMail.mailer?.opsRecipients ?? [],
      crmUrl: crmUrlFromEnv(process.env),
      environment: process.env.RAILWAY_ENVIRONMENT_NAME?.trim() || null,
      tablesReady: () => adminAlertTablesReady(alertPool),
    });
    await alerts.checkReady();
    adminAlerts = alerts;
    platformMail.mailer?.setAdminAlerts(alerts);
    // Las incidencias llegan también sin CP_ALERT_EMAIL (los destinatarios los decide el CRM; sin alertas activas, nada)
    if (platformMail.mailer && !platformMail.mailer.opsRecipients.length) alertNotifiers.push(platformMail.mailer.incidentNotifier());
    const raise = (id: string, f: Parameters<AdminAlertService["raise"]>[1]) => alerts.raise(id, f);
    const companyName = async (id: number) => ((await crmStore.get("companies", id)) as { name?: string } | null)?.name ?? null;
    if (external) external = { ...external, store: withExternalAlerts(external.store, { raise, companyName }) };
    const events = commercialEvents;
    const watcher = events
      ? new CommercialEventWatcher({
          events,
          store: alertStore,
          raise,
          latestId: async () => {
            const [r] = (await alertPool.query("SELECT COALESCE(MAX(id), 0) AS id FROM commercial_events WHERE environment = ?", [commercialEnvironment])) as unknown as [Array<{ id: number }>];
            return Number(r[0]?.id ?? 0);
          },
          context: async (e) => ({ company: e.companyId ? await companyName(e.companyId) : null, reference: e.orderId && orders ? ((await orders.store.get(e.orderId))?.reference ?? null) : null }),
        })
      : null;
    const ordersStore = orders?.store;
    const externalStore = external?.store;
    // Disponibilidad de cada empresa y publicación automática: por defecto solo en production (en live todas las empresas
    // son de prueba y las publicaciones las vigila production); CP_UPTIME_WATCH / CP_DEPLOY_WATCH = 1 o 0 lo fuerzan
    const isProduction = (process.env.RAILWAY_ENVIRONMENT_NAME ?? "").trim() === "production";
    const watch = (v: string | undefined) => v === "1" || (v !== "0" && isProduction);
    // Una sola instancia: guarda en memoria la caída en curso, las muestras de errores y el último recuento de bloqueos
    const antivirusWatcher = new AntivirusWatcher({ status: async () => (avStatusRef.current ? avStatusRef.current() : null), store: alertStore, raise });
    const scopeReviewWatcher = new AttachmentScopeReviewWatcher({ scope: async () => (scopeReviewRef.current ? scopeReviewRef.current() : null), store: alertStore, raise });
    const uptime = watch(process.env.CP_UPTIME_WATCH)
      ? new UptimeMonitor({
          store: alertStore,
          raise,
          targets: async () => {
            const out = [];
            for (const t of await store.listTenants()) {
              if (!SERVED_STATUSES.includes(t.status) || isTestTenant(t.id, t.displayName)) continue;
              const domain = choosePublicDomain(await store.listDomains(t.id))?.domain;
              if (domain) out.push({ tenantId: t.id, company: t.displayName, url: `https://${domain}/readyz` });
            }
            return out;
          },
        })
      : null;
    const deploys = watch(process.env.CP_DEPLOY_WATCH) ? new DeployWatcher({ get: githubGet(), repo: `jorgemgrande-stack/${REPOSITORIES.core}`, branch: "integration/elephant-source", store: alertStore, raise }) : null;
    // Consumo del Resource Manager (umbrales ERM_ADMIN_ALERT_THRESHOLDS, anomalías, coste e integraciones externas)
    const usageStore = usage;
    const quotaDefaults = parseDefaultQuotas(process.env.ERM_DEFAULT_QUOTAS) ?? DEFAULT_QUOTAS;
    // Canal interno con el Core (el mismo que /cp/v1/jobs/circuits): sin el secreto compartido no se vigilan las tareas
    const jobCircuitsClient =
      process.env.SUPPORT_JWT_SECRET && process.env.SUPPORT_JWT_SECRET.length >= 32 ? coreAccessClient({ baseUrl: process.env.CP_CORE_INTERNAL_URL || DEFAULT_CORE_INTERNAL_URL, secret: process.env.SUPPORT_JWT_SECRET }) : null;
    const consumption = usageStore
      ? new ConsumptionWatcher({
          tenants: async () => (await store.listTenants()).filter((t) => SERVED_STATUSES.includes(t.status)).map((t) => ({ id: t.id, company: t.displayName })),
          resources: async (id, now) => (await tenantResources({ quotas, usage: usageStore, defaults: quotaDefaults }, id, now)).rows,
          usage: usageStore,
          costModel: async () => activeCostModel(costModelStore ? await costModelStore.get() : null, costModelFromEnv(process.env)).model,
          thresholds: usageThresholdsFromEnv(process.env),
          skipThresholds: async () => (internalStoreRef.current ? internalStoreRef.current.ids() : new Set<string>()),
          store: alertStore,
          raise,
        })
      : null;
    console.log(JSON.stringify({ ctx: "AdminAlerts", uptimeWatch: !!uptime, deployWatch: !!deploys, restoreDrills: copiesReady, consumption: !!consumption }));
    const every = Math.max(60, Number(process.env.CP_ADMIN_ALERTS_EVERY_SECONDS ?? 120) || 120) * 1000;
    startAlertCycle(
      {
        alerts,
        watcher,
        pastDueOrders: ordersStore ? () => ordersStore.list({ states: ["past_due"], limit: 500 }) : undefined,
        pastDueExternals: externalStore ? () => externalStore.list({ status: "past_due" }) : undefined,
        openTickets: async () => Promise.all((await tickets.list({ active: true, limit: 200 })).items.map(async (t) => ({ ticket: t, events: (await tickets.get(t.id)).events }))),
        operations: [
          // Vencimientos fiscales de Big Elephant (fase 3): APAGADO salvo CP_FINANCE_TAX_REMINDERS_ENABLED=1
          ...(financeTax && taxRemindersEnabled(process.env) ? [{ name: "taxDeadlines", run: () => runTaxReminders(financeTax, raise) }] : []),
          ...(dataRequests ? [{ name: "dataRequests", run: async () => { const list = await dataRequests.escalate(Date.now()); for (const a of list) await alerts.raise(a.id, a.facts); return list.length; } }] : []),
          ...(copiesReady ? [{ name: "restoreDrills", run: () => new RestoreDrillWatcher({ restores: () => copiesLedger.listRestores(50), store: alertStore, raise }).tick() }] : []),
          // Mis recursos: presupuestos y límites de las empresas internas contra sus umbrales guardados (una alerta por umbral y periodo)
          ...(internalAlerts && internalStoreRef.current
            ? [{ name: "internalResources", run: async () => { let n = 0; for (const id of Array.from(await internalStoreRef.current!.ids())) n += (await internalAlerts.service.run(id)).newEvents; return n; } }]
            : []),
          // Antivirus: no disponible, firmas, cola, errores, saturación, hallazgos y recuperación (una alerta por causa)
          { name: "antivirus", run: () => antivirusWatcher.tick() },
          // Revisión cada 90 días del alcance general de adjuntos: solo avisa, nunca corta el servicio
          { name: "attachmentScopeReview", run: () => scopeReviewWatcher.tick() },
          ...(uptime ? [{ name: "uptime", run: async () => (await uptime.tick()).down }] : []),
          ...(deploys ? [{ name: "deploys", run: () => deploys.tick() }] : []),
          // Traza de las altas de pago: al detectar el primer cobro, a los 20 minutos y a las 48 horas (factura)
          ...(saleTrace ? [{ name: "saleTraces", run: () => new SaleTraceWatcher({ traces: saleTrace, store: alertStore, raise, companyName }).tick() }] : []),
          // Tareas en segundo plano en cortocircuito para una empresa (Core, por el canal interno): un aviso por apertura
          ...(jobCircuitsClient
            ? [{ name: "jobCircuits", run: async () => { const v = await collectJobCircuits({ client: jobCircuitsClient, listTenants: () => store.listTenants(), operator: "system:admin-alerts" }); const list = jobCircuitAlerts(v.circuits, Date.now()); for (const a of list) await raise(a.id, a.facts); return list.length; } }]
            : []),
          // WhatsApp IA por empresa: fallos persistentes (envío por Meta, proveedor de IA, licencia sin aplicar); un aviso por empresa, causa y día
          ...(jobCircuitsClient
            ? [{ name: "whatsappSupervision", run: async () => { const v = await collectWhatsappSupervision({ client: jobCircuitsClient, listTenants: () => store.listTenants(), operator: "system:admin-alerts" }); const list = whatsappSupervisionAlerts(v.companies, Date.now()); for (const a of list) await raise(a.id, a.facts); return list.length; } }]
            : []),
        ],
        consumption,
      },
      every,
    );
  }
  console.log(JSON.stringify({ ctx: "AdminAlerts", mounted: !!adminAlerts, ...(adminAlerts ? adminAlerts.status() : { reason: !crm ? "crm_not_configured" : "migration_0025_missing" }), crmLink: !!crmUrlFromEnv(process.env) }));

  // Centro de envíos del CRM y consentimiento comercial (CRM 0031): con sus tablas y el dominio público del CRM (los
  // enlaces de baja y de encuesta van en los correos). Nada se envía solo: cada envío lo confirma un operador.
  let communications: CommunicationsService | null = null;
  const commOrigin = crmPublicOrigin(process.env);
  const commTables = !!crm && !!crmPool && (await commsTablesReady(crmPool));
  if (crm && crmPool && commTables && commOrigin) {
    const commPool = crmPool;
    const crmStore = crm.store;
    const mailer = platformMail.mailer;
    const outbox = new MysqlMailStore(commPool);
    const asSurvey = (t: { id: number; tenantId: string; title: string; status: string; requester: string | null; resolvedAt: number | null }) => ({ id: t.id, tenantId: t.tenantId, title: t.title, status: t.status, requester: t.requester, resolvedAt: t.resolvedAt });
    const consents = new ConsentService({ store: new MysqlConsentStore(commPool), contactExists: async (id) => !!(await crmStore.get("contacts", id)) });
    // Casilla comercial del formulario de la prueba → consentimiento registrado (novedades y promociones) con su evidencia
    if (trials) {
      trials.marketingConsent = async (contactId, evidence) => {
        for (const purpose of ["newsletter", "promotions"] as const) await consents.record(contactId, { purpose, status: "granted", source: "web:prueba-gratuita", evidence }, "web:prueba-gratuita");
      };
    }
    const comms = new CommunicationsService({
      store: new MysqlSendStore(commPool),
      crm: crmStore,
      consents,
      signer: new LinkSigner(await linkSecretFromDb(commPool)),
      publicOrigin: commOrigin,
      mailer: mailer ? { send: (t, k, c, to, content, o) => mailer.send(t, k, c, to, content, o), status: (id) => mailer.service.status(id) } : null,
      suppressed: (tenantId, hash) => outbox.isSuppressed(tenantId, hash),
      tickets: {
        resolved: async (since) => {
          const all = [...(await tickets.list({ status: "resolved", limit: 500 })).items, ...(await tickets.list({ status: "closed", limit: 500 })).items];
          return all.filter((t) => (t.resolvedAt ?? 0) >= since).map(asSurvey);
        },
        get: async (id) => {
          const r = await tickets.get(id).catch(() => null);
          return r ? asSurvey(r.ticket) : null;
        },
      },
      planOf: billingStore ? async (tenantId) => (await billingStore!.getSubscriptionByTenant(tenantId))?.planId ?? null : undefined,
      log: (event, data) => console.log(JSON.stringify({ ctx: "Communications", event, ...data })),
    });
    // Baja en un clic (List-Unsubscribe) en las comerciales del centro
    mailer?.service.setHeaderResolver((row) => comms.headersFor(row));
    // Envíos que quedaron a medias por un reinicio: se reanudan con los pendientes (idempotentes)
    void comms.resumeAll().catch(() => undefined);
    communications = comms;
  }
  console.log(JSON.stringify({ ctx: "Communications", mounted: !!communications, mail: !!platformMail.mailer, ...(communications ? {} : { reason: !crm || !crmPool ? "crm_not_configured" : !commTables ? "migration_0031_missing" : "crm_origin_missing" }) }));

  // Compra de dominios (CRM 0054): apagada salvo CP_DOMAIN_PURCHASE_MODE
  const domainTable = crmPool ? await crmPool.query("SELECT 1 FROM domain_orders LIMIT 0").then(() => true, () => false) : false;
  const renewalTable = domainTable && crmPool ? await crmPool.query("SELECT 1 FROM domain_renewals LIMIT 0").then(() => true, () => false) : false;
  const domainPurchase = domainPurchaseFromEnv(process.env, {
    renewals: crmPool && renewalTable ? new MysqlDomainRenewalStore(crmPool, commercialEnvironment) : null,
    client: dinahostingFromEnv(process.env),
    store: crmPool && domainTable ? new MysqlDomainOrderStore(crmPool, commercialEnvironment) : null,
    stripeMode: commercialEnvironment,
  });
  console.log(JSON.stringify({ ctx: "Domains", purchase: domainPurchase.mode, ...(domainPurchase.reason ? { reason: domainPurchase.reason } : {}) }));
  // Correo profesional y traslados (CRM 0056): apagados salvo su modo y su precio
  const servicesTable = domainTable && crmPool ? await crmPool.query("SELECT 1 FROM domain_services LIMIT 0").then(() => true, () => false) : false;
  const domainServices = domainServicesFromEnv(process.env, {
    client: dinahostingFromEnv(process.env),
    store: crmPool && servicesTable ? new MysqlDomainServiceStore(crmPool, commercialEnvironment) : null,
    renewals: crmPool && servicesTable ? new MysqlMailRenewalStore(crmPool, commercialEnvironment) : null,
    // Historial de la gestión del correo (CRM 0059): sin él no se hacen cambios en los buzones
    mailAudit: crmPool && (await crmPool.query("SELECT 1 FROM domain_mail_events LIMIT 0").then(() => true, () => false)) ? new MysqlMailAudit(crmPool, commercialEnvironment) : null,
    stripeMode: commercialEnvironment,
  });
  // Centro de dominios del CRM (CRM 0057): solo consultas al registrador. Avisos apagados salvo CP_DOMAIN_CENTER_ALERTS=1
  const centerTable = crmPool ? await crmPool.query("SELECT 1 FROM domain_center_state LIMIT 0").then(() => true, () => false) : false;
  const centerClient = dinahostingFromEnv(process.env);
  const domainCenter = crmPool && centerTable
    ? {
        state: new MysqlCenterStateStore(crmPool, commercialEnvironment),
        provider: centerClient ? dinahostingReader(centerClient, { username: process.env.CP_DINAHOSTING_API_USER!.trim(), password: process.env.CP_DINAHOSTING_API_PASSWORD! }) : null,
        alerts: process.env.CP_DOMAIN_CENTER_ALERTS?.trim() === "1",
      }
    : undefined;
  console.log(JSON.stringify({ ctx: "Domains", center: !!domainCenter, centerAlerts: !!domainCenter?.alerts }));
  console.log(JSON.stringify({ ctx: "Domains", mail: domainServices.modes.mail, transfer: domainServices.modes.transfer, reasons: domainServices.reasons }));

  // Los adjuntos de soporte están APAGADOS por defecto: se activan con CP_SUPPORT_ATTACHMENTS=on una vez resueltas las
  // salvaguardas de seguridad (análisis antivirus, retirada, CSV seguro). Sin el interruptor no hay rutas ni subida.
  const attachmentsSwitch = (process.env.CP_SUPPORT_ATTACHMENTS ?? "").trim().toLowerCase() === "on";
  const attachmentsTable = await attachmentsTableReady(pool);
  // Análisis antivirus: con ClamAV (CLAMD_HOST) los archivos nacen en CUARENTENA; sin él, los adjuntos NO se activan.
  // CP_SUPPORT_ATTACHMENTS_SCAN=off lo desactiva de forma explícita (solo para pruebas): los archivos pasan como «skipped».
  const scanOff = (process.env.CP_SUPPORT_ATTACHMENTS_SCAN ?? "").trim().toLowerCase() === "off";
  const scanner = scanOff ? null : clamdFromEnv(process.env);
  // Control por empresa (denegación por defecto): sin el almacén de ajustes del CRM no se montan adjuntos para nadie
  // Control del análisis antivirus: sin activación explícita de un superadmin NINGUNA empresa usa adjuntos (se suma a la lista por empresa)
  const avRequeue: { fn: (() => Promise<number>) | null } = { fn: null };
  const supportAttachmentAntivirus = crmPool && (await settingsTablesReady(crmPool)) ? new AttachmentAntivirus({ settings: new MysqlSettingsStore(crmPool), scanner: clamdFromEnv(process.env), switchOn: attachmentsSwitch, tableReady: attachmentsTable, scanOff, onActivated: async () => (avRequeue.fn ? avRequeue.fn() : 0) }) : null;
  const supportAttachmentAccess = crmPool && (await settingsTablesReady(crmPool)) ? new AttachmentAccess({ settings: new MysqlSettingsStore(crmPool), ...(supportAttachmentAntivirus ? { gate: () => supportAttachmentAntivirus.gate(), scanningActive: () => supportAttachmentAntivirus.active(), scanningReady: async () => (await supportAttachmentAntivirus.status()).canActivate } : {}) }) : null;
  // El escáner ya NO es requisito de arranque: la puerta global (antivirus activado o modo temporal «sin analizar» vigente) decide
  // si hay adjuntos, y sin la puerta o con un fallo ninguna empresa los usa. Los archivos sin analizar nunca se marcan limpios.
  if (supportAttachmentAccess) scopeReviewRef.current = async () => { const s = await supportAttachmentAccess.scope(); return { standing: s.standing, reviewDueAt: s.reviewDueAt, reviewOverdue: s.reviewOverdue }; };
  const attachmentsReady = attachmentsSwitch && attachmentsTable && !!supportAttachmentAccess && !!supportAttachmentAntivirus;
  const supportAttachments = attachmentsReady ? new AttachmentService(new MysqlAttachmentStore(pool), { initialScan: () => supportAttachmentAntivirus!.initialScan(), unscannedAllowed: () => supportAttachmentAntivirus!.unscannedAllowed() }) : null;
  if (supportAttachments) avRequeue.fn = () => supportAttachments.requeueUnscanned();
  let supportScanWorker: ScanWorker | null = null;
  if (supportAttachments && scanner) {
    supportScanWorker = new ScanWorker(supportAttachments.scanStore(), scanner, { log: (event, data) => opsLog(event === "scan_failed" || event === "scan_tick_failed" ? "error" : event === "scan_blocked" ? "warn" : "info", "Support", event, data) });
    supportScanWorker.start();
    avStatusRef.current = () => supportScanWorker!.status();
  }
  console.log(JSON.stringify({ ctx: "Support", attachments: !!supportAttachments, switch: attachmentsSwitch, table: attachmentsTable, scan: scanOff ? "off" : scanner ? "clamd" : "none", ...(attachmentsSwitch && attachmentsTable && !scanOff && !scanner ? { reason: "scanner_not_configured" } : {}) }));
  if (scanOff && supportAttachments) console.warn(JSON.stringify({ ctx: "Support", event: "attachments_scan_disabled", warning: "Los adjuntos se aceptan SIN análisis antivirus (CP_SUPPORT_ATTACHMENTS_SCAN=off)" }));
  // Los archivos subidos y nunca enviados con un mensaje caducan a las 24 h: se purgan cada hora (y al arrancar)
  if (supportAttachments) {
    const purge = () => void supportAttachments.purgePending().catch(() => undefined);
    purge();
    setInterval(purge, 3600_000).unref?.();
  }
  const supportReplies = crm && crmPool && (await settingsTablesReady(crmPool)) ? new CannedReplyStore({ settings: new MysqlSettingsStore(crmPool) }) : null;
  // Responsables de tickets: personas (operadores con permiso de escritura) y equipos (ajuste versionado del CRM)
  const supportDirectory = crm && crmPool && operators.service && (await settingsTablesReady(crmPool)) ? new SupportDirectory({ settings: new MysqlSettingsStore(crmPool), agents: async () => operatorAssignees(await operators.service!.list()) }) : null;
  // Vigilancia de las conexiones de MySQL: una conexión de administración propia por servidor (CP_DB_MONITOR=off la apaga)
  const dbMonitors = dbServers && process.env.CP_DB_MONITOR !== "off"
    ? (() => {
        const servers = new DatabaseServers(dbServers);
        return servers.aliases().map((alias) =>
          createDbMonitor({
            server: alias,
            incidents,
            connect: async () => {
              const c = await mysql.createConnection({ uri: servers.adminUrl(alias), connectTimeout: 5_000 });
              c.on("error", () => undefined);
              return { query: async (sql) => (await c.query<mysql.RowDataPacket[]>({ sql, timeout: 5_000 }))[0], close: () => c.end() };
            },
          }),
        );
      })()
    : [];
  dbMonitors.forEach((m) => m.start());
  const app = createControlPlaneApp({
    dbMonitors,
    trialConclusion,
    tickets,
    supportReplies,
    supportAttachments,
    supportAttachmentAccess,
    supportAttachmentAntivirus,
    supportScanStatus: supportScanWorker ? () => supportScanWorker!.status() : null,
    supportDirectory,
    billing,
    billingStore,
    ops: { incidents, runAlerts: () => alertScheduler.run(), alertStatus: () => alertScheduler.status() },
    backups: backupInventory ? { inventory: backupInventory, maxAgeMs: backupMaxAgeMs, copies: copiesReady ? copiesLedger : undefined, secondaryMaxAgeMs } : undefined,
    health: { registryPing: async () => void (await pool.query("SELECT 1")) },
    sso,
    crm,
    tokens,
    registry,
    reader: store,
    entitlements,
    quotas,
    provisioning,
    usage,
    costModel: costModelFromEnv(process.env),
    costModelStore,
    sharedCostStore,
    quotaDefaults: parseDefaultQuotas(process.env.ERM_DEFAULT_QUOTAS) ?? undefined,
    platformTarget: process.env.CP_PLATFORM_TARGET ?? "",
    domainProvider: domainProviderFromEnv(process.env),
    registrar: dinahostingFromEnv(process.env),
    domainPurchase,
    domainServices,
    domainCenter,
    ...(process.env.CP_DOMAIN_AUTO_DNS?.trim() === "1" && process.env.CP_DINAHOSTING_API_USER?.trim() && process.env.CP_DINAHOSTING_API_PASSWORD
      ? { managedDnsFor: (ownedZones: (tenantId: string) => Promise<string[]>) => createDinahostingDns({ username: process.env.CP_DINAHOSTING_API_USER!.trim(), password: process.env.CP_DINAHOSTING_API_PASSWORD!, ownedZones, allowedHost: autoDnsHosts(process.env.CP_DOMAIN_AUTO_DNS_HOSTS), log: (event, data) => console.log(JSON.stringify({ ctx: "Domains", event, ...data })) }) }
      : {}),
    // Dominios propios en curso y activos: DNS, certificado y HTTPS cada 5 minutos (CP_DOMAIN_CHECKS_SECONDS; 0 = apagado)
    domainChecksEveryMs: (process.env.CP_DOMAIN_CHECKS_SECONDS === undefined ? 300 : Number(process.env.CP_DOMAIN_CHECKS_SECONDS) || 0) * 1000,
    platformDomain,
    support: new SupportAdmin(pool),
    paymentAccounts: paymentAccountsReady ? new MysqlAccountIndex(pool) : undefined,
    providerAccounts: providerAccountsReady ? new MysqlProviderAccountIndex(pool) : undefined,
    connectRequests: connectRequestsReady ? { store: new MysqlConnectRequestStore(pool) } : undefined,
    telephony: telephonyReady ? { store: new MysqlTelephonyStore(pool), ring: telephonyPartnerReady ? () => ring : undefined } : undefined,
    allowedOrigins: (process.env.CP_ALLOWED_ORIGINS ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    internalCapabilities,
    internalBudgets,
    internalAlerts,
    corporateSecret: process.env.CORPORATE_ACCESS_SECRET && process.env.CORPORATE_ACCESS_SECRET.length >= 32 ? process.env.CORPORATE_ACCESS_SECRET : undefined,
    supportSecret: process.env.SUPPORT_JWT_SECRET && process.env.SUPPORT_JWT_SECRET.length >= 32 ? process.env.SUPPORT_JWT_SECRET : undefined,
    // Accesos de las empresas: el Core por la red privada (el mismo destino que su pasarela), con el secreto compartido
    tenantAccess:
      process.env.SUPPORT_JWT_SECRET && process.env.SUPPORT_JWT_SECRET.length >= 32
        ? { client: coreAccessClient({ baseUrl: process.env.CP_CORE_INTERNAL_URL || DEFAULT_CORE_INTERNAL_URL, secret: process.env.SUPPORT_JWT_SECRET }) }
        : undefined,
    operators: operators.service,
    cookieSecure: operators.cookieSecure,
    trustProxy: process.env.CP_TRUST_PROXY ? Number(process.env.CP_TRUST_PROXY) || process.env.CP_TRUST_PROXY : undefined,
    publicIntake,
    web,
    subscriptions,
    capabilities,
    limits,
    courtesy,
    ...(dataSources ? { dataSources } : {}),
    internalTenants,
    quotaExceptions,
    trials,
    organization,
    orders,
    withdrawals,
    lifecycle,
    ordersRecovery,
    stripe,
    external,
    termsAcceptance: { links: termsAcceptanceLinks, logo: () => fetchBrandLogo() },
    invoicing,
    commercialEvents,
    leadNotices,
    adminAlerts,
    saleTrace,
    commerceCircuits: () =>
      commerceCircuits({
        stripe: stripeConfig,
        switches: {
          externalLiveCharges: !!external?.liveEnabled,
          trialsReady: !!trials,
          publicTrial: !!trials?.publicEnabled,
          autoProvision: !!trials?.autoProvision,
          panelConversion: !!stripe?.panelConversion,
          termsPublished: !!stripe?.termsVersion,
          checkoutMounted: !!stripe?.checkoutEnabled && !!stripe?.urls,
          trialScheduler: process.env.CP_TRIALS_SCHEDULER_ENABLED === "1",
          lifecycle: { enabled: lifecyclePolicy.enabled, mode: lifecyclePolicy.mode },
          notificationsDispatch: !!notificationsFromEnv(process.env),
          railwayDomains: !!(process.env.CP_RAILWAY_DOMAIN_TOKEN ?? "").trim(),
        },
        mailMode: mailPolicy.mode,
      }),
    dataRequests,
    finance,
    implementation,
    financeOps,
    financeStripe,
    financeTax,
    financeAnalysis,
    financeFiscal: finFiscal,
    financeBankRules: bankRules,
    communications,
    notifications: notificationsFromEnv(process.env),
    mail: {
      platform: platformMail.mailer,
      webhookToken: process.env.BREVO_WEBHOOK_TOKEN ?? null,
      postmarkWebhookToken: process.env.POSTMARK_WEBHOOK_TOKEN ?? null,
      tenantLane: tenantLaneResolver({ dsnOf: (id) => registry.getActiveDsn(id), policy: mailPolicy }),
      // Trazabilidad de la bandeja de plataforma (la misma tabla del CRM; solo lectura)
      ledger: platformMail.mailer && crmPool ? new MysqlMailStore(crmPool) : null,
      sandbox: platformMail.mailer ? sandboxAccess : null,
      policy: mailPolicy,
      diagnostics: process.env.BREVO_API_KEY ? () => brevoDiagnostics({ apiKey: process.env.BREVO_API_KEY!, sendingDomain: mailPolicy.sendingDomain, baseUrl: process.env.BREVO_API_BASE_URL }) : undefined,
    },
  });

  const port = Number(process.env.CP_PORT ?? 4100);
  console.log(JSON.stringify({ ctx: "Notifications", dispatch: !!notificationsFromEnv(process.env), mail: !!platformMail.mailer, events: !!commercialEvents }));
  // La conclusión prueba → pago de los acuerdos aceptados no depende del worker de Stripe ni de la tarea de pruebas (CP_TERMS_AUTO_CONCLUDE=0 la apaga)
  startAgreementConclusion({ conclusion: trialConclusion });
  app.listen(port, () => console.log(JSON.stringify({ ctx: "ControlPlane", event: "listening", port })));
  // Una migración del registro aplicada tras el arranque reinicia el servicio (política ON_FAILURE) para montar sus funciones sin intervención manual
  watchLateMigrations({
    db: pool,
    missingAtStart: missingRegistryTables,
    intervalMs: Number(process.env.CP_LATE_MIGRATION_POLL_MS ?? 30_000),
    log: (l) => console.log(l),
    onAppeared: (appeared) => {
      console.log(JSON.stringify({ ctx: "LateMigrations", event: "migration_applied_after_start_restarting", tables: appeared }));
      setTimeout(() => process.exit(1), 2_000).unref?.();
    },
  });
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : "error");
  process.exit(1);
});

/**
 * Pila completa de Elephant Source para pruebas de punta a punta y de rendimiento (solo pruebas, opt-in
 * con REGISTRY_TEST_DATABASE_URL). Dos servidores HTTP reales sobre MySQL:
 *
 *  - Plano de control: catálogo oficial publicado (lectura pública y cotizador), CRM comercial, prueba
 *    gratuita pública con aprovisionamiento REAL de la BD de cada empresa, suscripciones, licencias por
 *    capacidad (registro), orquestador comercial y proveedor de pagos de PRUEBAS (eventos firmados).
 *  - Aplicación multiempresa montada como el arranque real (`installTenantResolution` +
 *    `installTenantBinding`), con CAPABILITY_ENFORCEMENT=on, autenticación local, Redsys (notificación
 *    firmada) y vista de facturas.
 *
 * Reloj común controlable (`stack.clock`) para simular vencimientos sin esperar. Correos: el plano de
 * control usa un buzón en memoria; la aplicación, el `vi.mock("./mailer")` del fichero de prueba y un
 * `fetch` bloqueado (ninguna salida de red real). Solo datos sintéticos (dominios `.example`).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import express from "express";
import mysql from "mysql2/promise";

export const PLATFORM = "elephant.test";
export const WEB = "https://web.example";
export const DAY = 86_400_000;

export interface Res {
  status: number;
  json: any;
  raw: string;
  cookie?: string;
  headers: http.IncomingHttpHeaders;
}

export interface ReqOpts {
  host?: string;
  token?: string;
  cookie?: string;
  body?: unknown;
  raw?: string;
  headers?: Record<string, string>;
}

export interface ElephantStack {
  /** Con `support: true`: tickets del plano de control y correo de plataforma EN MEMORIA (`provider.failWith` simula un fallo de correo). */
  support?: {
    tickets: import("./_core/support/tickets").TicketService;
    mailStore: import("./mail/store").MemoryMailStore;
    provider: ReturnType<typeof import("./mail/providers").memoryProvider>;
    mailer: import("./mail/platform").PlatformMailer;
    /** Antivirus simulado: `down = true` lo deja sin servicio (cuarentena y reintentos). */
    av: { down: boolean; /** Pruebas: retiene el veredicto (el archivo sigue en cuarentena hasta soltarlo) */ hold?: boolean };
  };
  run: string;
  /** Reloj común del plano de control y de las decisiones de licencia. */
  clock: { now: number };
  /** Con `humanOperators` y `usage`: alertas de consumo de Mi Big Elephant. `raised` = avisos al sistema de alertas administrativas (simulado), `transportCalls` = envíos reales de correo (siempre 0 en pruebas). */
  resourceAlerts: { raised: Array<{ id: string; key: string }>; transportCalls: number[]; setMode(mode: "off" | "simulated" | "live"): void };
  admin: mysql.Pool;
  regPool: mysql.Pool;
  crmPool: mysql.Pool;
  trialOutbox: Array<{ to: string; subject: string; text: string; tag: string }>;
  /** Correos que la aplicación intentó enviar por la API HTTP del proveedor (bloqueados). */
  blockedFetches: string[];
  adminToken: string;
  /** Token de operador solo de lectura (tenants:read), para las pruebas de permisos. */
  readerToken: string;
  /** Sesiones de persona (operador) con los permisos de cada rol, para las acciones que no admiten un token de servicio. */
  operatorTokens: { admin: string; sales: string; support: string; superadmin: string };
  cpPort: number;
  appPort: number;
  /** Con `humanOperators`: sesión de una PERSONA del CRM (cookie + CSRF + origen) para `username` (root=superadmin, sara=admin, ana=ventas). */
  operatorSession(username: "root" | "sara" | "ana" | "marta"): Promise<{ headers: Record<string, string>; email: string }>;
  request(port: number, method: string, p: string, o?: ReqOpts): Promise<Res>;
  cp(method: string, p: string, o?: ReqOpts): Promise<Res>;
  hostOf(tenantId: string): string;
  q(tenantId: string, proc: string, input: unknown, cookie?: string): Promise<Res>;
  m(tenantId: string, proc: string, input: unknown, cookie?: string): Promise<Res>;
  app(tenantId: string, method: string, p: string, o?: ReqOpts): Promise<Res>;
  /** Firma un evento del proveedor de pagos de PRUEBAS (nunca un cobro real). */
  signPayment(body: string): string;
  tenantConn(tenantId: string): Promise<mysql.Connection>;
  verificationLink(to: string): { id: number; token: string };
  welcomeLink(to: string): { host: string; token: string } | null;
  /** Empresas creadas en la prueba: sus BD se borran al cerrar. */
  tenants: string[];
  close(): Promise<void>;
}

export const data = (r: Res) => r.json?.result?.data?.json;
export const errCode = (r: Res) => r.json?.error?.json?.data?.code;

/**
 * IP de cliente simulada para el registro público de pruebas: estable por alta (email o id de prueba), de modo que cada
 * alta cuenta contra su propio cupo del limitador (20/hora por IP) igual que en produccion, donde cada visitante tiene su IP.
 */
export function trialClientIp(body: unknown): string {
  const b = (body ?? {}) as { email?: string; id?: number };
  const h = crypto.createHash("sha256").update(String(b.email ?? b.id ?? "anon")).digest();
  return `10.${h[0]}.${h[1]}.${h[2] || 1}`;
}

/**
 * Verifica el alta de prueba y devuelve la respuesta con `domain`. El aprovisionamiento puede tardar mas que la espera
 * del router (responde 200 con domain:null): la verificacion es idempotente, asi que se repite hasta tener dominio
 * (tope `timeoutMs`) con pausa creciente (3 s a 10 s). Un 429 se espera segun Retry-After / RateLimit-Reset (tope 60 s)
 * en vez de abandonar o martillear; otros 4xx (enlace rechazado) fallan al instante. Si no aparece dominio, lanza un
 * error claro con estado, cuerpo y numero de intentos. `first` reutiliza una primera respuesta ya obtenida.
 */
export async function verifyTrialDomain(s: ElephantStack, email: string, first?: Res, timeoutMs = 90_000): Promise<Res> {
  const deadline = Date.now() + timeoutMs;
  let v = first ?? (await s.cp("POST", "/public/trial/verify", { body: s.verificationLink(email) }));
  let tries = 1;
  let pause = 3000;
  while (!(v.status === 200 && v.json?.domain)) {
    if (v.status >= 400 && v.status < 500 && v.status !== 429) break;
    let wait = pause;
    if (v.status === 429) {
      const hdr = Number(v.headers?.["retry-after"] ?? v.headers?.["ratelimit-reset"]);
      wait = Number.isFinite(hdr) && hdr > 0 ? Math.min(hdr * 1000, 60_000) : Math.min(pause * 2, 60_000);
    }
    if (Date.now() + wait >= deadline) break;
    await new Promise((r) => setTimeout(r, wait));
    pause = Math.min(Math.round(pause * 1.5), 10_000);
    v = await s.cp("POST", "/public/trial/verify", { body: s.verificationLink(email) });
    tries++;
  }
  if (!(v.status === 200 && v.json?.domain)) throw new Error(`verificacion sin dominio para ${email} tras ${tries} intento(s): ${v.status} ${v.raw}`);
  return v;
}

export async function startElephantStack(url: string, o: { label: string; perMinute?: number; opsAccessSecret?: string; corporateSecret?: string; humanOperators?: boolean; usage?: boolean; humanOrigin?: string; corporateOrigin?: (domain: string) => string; /** Administración central de telefonía (recorrido de validación; pestaña Socios del CRM) */ telephony?: boolean; support?: boolean; /** Con `support`: `false` = adjuntos APAGADOS (sin servicio, como en producción con CP_SUPPORT_ATTACHMENTS sin definir). Por defecto activos. */ supportAttachments?: boolean; /** Con `support`: control de adjuntos POR EMPRESA (denegación por defecto, ajuste en MySQL del CRM), como en producción. Por defecto sin límite. */ attachmentAccess?: boolean; /** Con `attachmentAccess`: control del análisis antivirus (denegado hasta que un superadmin lo active). El modo fija cómo responde el servicio antivirus simulado. */ antivirus?: "up" | "down" | "stale" | "unconfigured" } = { label: "e2e" }): Promise<ElephantStack> {
  const run = crypto.randomBytes(3).toString("hex");
  const REG_DB = `${o.label}_reg_${run}`;
  const CRM_DB = `${o.label}_crm_${run}`;
  const ADMIN = `stack-admin-${run}-${crypto.randomBytes(12).toString("hex")}`;
  const READER = `stack-reader-${run}-${crypto.randomBytes(12).toString("hex")}`;
  const OPERATOR = { admin: `stack-op-admin-${run}-${crypto.randomBytes(12).toString("hex")}`, sales: `stack-op-sales-${run}-${crypto.randomBytes(12).toString("hex")}`, support: `stack-op-support-${run}-${crypto.randomBytes(12).toString("hex")}`, superadmin: `stack-op-super-${run}-${crypto.randomBytes(12).toString("hex")}` };
  const PAY_SECRET = `secreto-pagos-de-pruebas-${crypto.randomBytes(16).toString("hex")}`;
  const clock = { now: Date.now() };
  const u = new URL(url);
  const at = (db: string) => {
    const x = new URL(url);
    x.pathname = `/${db}`;
    return x.toString();
  };

  process.env.TENANT_MODE = "multi";
  process.env.CAPABILITY_ENFORCEMENT = "on";
  process.env.REGISTRY_DATABASE_URL = at(REG_DB);
  process.env.REGISTRY_KEYS = `k1:${crypto.randomBytes(32).toString("base64")}`;
  process.env.REGISTRY_ACTIVE_KEY_ID = "k1";
  process.env.INTEGRATION_KEYS = `ik1:${crypto.randomBytes(32).toString("base64")}`;
  process.env.INTEGRATION_ACTIVE_KEY_ID = "ik1";
  process.env.JWT_SECRET = `jwt-secret-de-prueba-${run}-${crypto.randomBytes(12).toString("hex")}`;
  process.env.DATABASE_URL = "mysql://nadie:nada@127.0.0.1:1/no_debe_usarse";
  // Canal de Accesos plano de control → Core (opcional): el mismo secreto en los dos lados, como en Railway
  if (o.corporateSecret) process.env.CORPORATE_ACCESS_SECRET = o.corporateSecret;
  else delete process.env.CORPORATE_ACCESS_SECRET;
  if (o.opsAccessSecret) process.env.SUPPORT_JWT_SECRET = o.opsAccessSecret;
  else delete process.env.SUPPORT_JWT_SECRET;
  for (const k of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "REDSYS_MERCHANT_KEY", "REDSYS_MERCHANT_CODE", "ADMIN_EMAIL", "S3_ENDPOINT", "BUILT_IN_FORGE_API_URL", "BREVO_API_KEY", "ERM_DATABASE_URL"]) delete process.env[k];
  // Ninguna salida de red real desde la aplicación
  const blockedFetches: string[] = [];
  const realFetch = globalThis.fetch;
  // Con `support`: el Core habla con el plano de control LOCAL de esta pila (único destino permitido)
  const allowedPrefixes: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const target = String(input instanceof URL ? input.href : typeof input === "string" ? input : (input as { url: string }).url);
    if (allowedPrefixes.some((p) => target.startsWith(p))) return realFetch(input as RequestInfo, init);
    blockedFetches.push(target);
    throw new Error(`Salida de red bloqueada en pruebas: ${target}`);
  }) as typeof fetch;

  const admin = mysql.createPool({ uri: url, connectionLimit: 4 });
  for (const db of [REG_DB, CRM_DB]) {
    await admin.query(`DROP DATABASE IF EXISTS \`${db}\``);
    await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4`);
  }
  const regPool = mysql.createPool({ uri: at(REG_DB), connectionLimit: 10, multipleStatements: true });
  const crmPool = mysql.createPool({ uri: at(CRM_DB), connectionLimit: 10 });

  const { migrateRegistry } = await import("./_core/tenantRegistry/migrate");
  await migrateRegistry(regPool, path.resolve(__dirname, "../db/registry"), { dryRun: false });
  const { loadMigrations, splitStatements } = await import("../scripts/db/migrationLib");
  const ddl = fs.readFileSync(path.resolve(__dirname, "../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
  for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await crmPool.query(s);
  for (const mig of loadMigrations(path.resolve(__dirname, "../db/crm/migrations")).migrations) for (const s of splitStatements(mig.up)) await crmPool.query(s);

  // ── Plano de control ─────────────────────────────────────────────────────
  const { MysqlTenantRegistryStore } = await import("./_core/tenantRegistry/mysqlStore");
  const { TenantRegistryService } = await import("./_core/tenantRegistry/service");
  const { keyringFromEnv } = await import("./_core/tenantRegistry/crypto");
  const { ProvisioningService } = await import("./_core/provisioning/service");
  const prov = await import("./_core/provisioning/mysqlAdapters");
  const { EntitlementAdmin } = await import("./_core/modules/mysqlEntitlements");
  const { QuotaAdmin, MysqlQuotaExceptionStore } = await import("./_core/erm/mysqlQuotas");
  const { MysqlOrganizationStore } = await import("./organization/service");
  const { MysqlCapabilityStore } = await import("./_core/capabilities/store");
  const { MysqlTenantLimitStore } = await import("./_core/limits/store");
  const { MysqlCourtesyStore, withCourtesyCapabilities, withCourtesyLimits } = await import("./_core/courtesy/store");
  const { ROLE_SCOPES } = await import("./controlPlane/operatorRoles");
  const { configureLimitAccess } = await import("./_core/limits/access");
  const { createControlPlaneApp } = await import("./controlPlane/api");
  const { coreAccessClient } = await import("./controlPlane/tenantAccess");
  const { hashToken } = await import("./controlPlane/auth");
  const { CrmService } = await import("./crm/service");
  const { createContractActivation } = await import("./crm/activation");
  const { MysqlCrmStore } = await import("./crm/mysqlStore");
  const { WebAdminService } = await import("./web/service");
  const { MysqlWebStore } = await import("./web/store");
  const { MysqlSubscriptionStore } = await import("./subscriptions/store");
  const { MysqlTrialStore } = await import("./trials/store");
  const { createEmailTrialNotifier, memoryEmailPort } = await import("./trials/emailNotifier");
  const { seedElephantSource } = await import("./catalog/seed");
  const { BUILTIN_MODULES } = await import("./_core/modules/builtin");
  const { MysqlOrderStore } = await import("./orchestrator/store");
  const { SignedTestProvider } = await import("./orchestrator/payments");

  const store = new MysqlTenantRegistryStore(regPool);
  const ring = keyringFromEnv(process.env);
  const registry = new TenantRegistryService(store, () => ring);
  const databases = new prov.MysqlDatabaseProvisioner(regPool, { host: u.hostname, port: Number(u.port || 3306), alias: "test-server", userHost: "%" });
  const provisioning = new ProvisioningService({
    registry,
    reader: store,
    databases,
    schema: new prov.MysqlSchemaApplier({ baselinePath: path.resolve(__dirname, "../db/baseline/0000_baseline.sql"), migrationsDir: path.resolve(__dirname, "../db/migrations") }),
    seeder: new prov.MysqlTenantSeeder(),
    entitlements: new EntitlementAdmin(regPool),
    quotas: new QuotaAdmin(regPool),
    store: new prov.MysqlProvisioningStore(regPool),
    maxAttemptsPerStep: 1,
    sleep: async () => undefined,
  });
  // Catálogo oficial publicado por el flujo normal (borrador → publicar → precio aprobado)
  const webStore = new MysqlWebStore(crmPool);
  await seedElephantSource(new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((x) => x.id), planIds: () => null }, now: () => clock.now }), webStore);
  const crmStore = new MysqlCrmStore(crmPool);
  const port = memoryEmailPort();
  const provider = new SignedTestProvider({ webhookSecret: PAY_SECRET });
  const scopes = ["tenants:read", "provisioning:write", "subscriptions:read", "subscriptions:write", "entitlements:write", "crm:read", "crm:write", "web:read", "orders:read", "orders:write", "orders:approve", "billing:write", "usage:read", ...(o.opsAccessSecret ? (["support:write"] as const) : []), ...(o.support ? (["commerce:purchase", "tickets:read", "tickets:write", "operators:write"] as const) : [])] as const;
  // El Core escucha después que el plano de control: su dirección se resuelve al llamar
  let coreBase = "";
  const { MysqlInternalTenantStore } = await import("./internalTenants/store");
  const internalTenants = new MysqlInternalTenantStore(regPool);
  const HUMAN_ORIGIN = o.humanOrigin ?? "https://crm.elephant.test";
  // STACK_HUMAN_PASSWORD (solo CI de validación remota): una contraseña efímera para los cuatro operadores en lugar de las fijas de prueba
  const EPH = process.env.STACK_HUMAN_PASSWORD;
  const HUMAN_PW = EPH ? { root: EPH, sara: EPH, ana: EPH, marta: EPH } : { root: "Raiz-Segura-Prado-2026!", sara: "Monte-Gestion-Roble-7731", ana: "Ventas-Luna-Sol-4821", marta: "Soporte-Alba-Mar-5521" };
  let humanOps: import("./controlPlane/operatorAuth").OperatorAuthService | undefined;
  if (o.humanOperators) {
    const { OperatorAuthService } = await import("./controlPlane/operatorAuth");
    const { MemoryOperatorStore } = await import("./controlPlane/operatorStore");
    humanOps = new OperatorAuthService(new MemoryOperatorStore());
    await humanOps.bootstrap({ username: "root", displayName: "Raíz", email: `root-${run}@big.example`, password: HUMAN_PW.root });
    const root = { id: 1, username: "root", role: "superadmin" as const };
    await humanOps.create(root, { username: "sara", email: `sara-${run}@big.example`, displayName: "Sara Admin", role: "admin", password: HUMAN_PW.sara });
    await humanOps.create(root, { username: "ana", email: `ana-${run}@big.example`, displayName: "Ana Ventas", role: "sales", password: HUMAN_PW.ana });
    await humanOps.create(root, { username: "marta", email: `marta-${run}@big.example`, displayName: "Marta Soporte", role: "support", password: HUMAN_PW.marta });
  }
  if (o.usage) await regPool.query("CREATE TABLE IF NOT EXISTS usage_hourly (tenant_id VARCHAR(63) NOT NULL, metric VARCHAR(64) NOT NULL, hour_start TIMESTAMP(3) NOT NULL, quantity DOUBLE NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, metric, hour_start)) ENGINE=InnoDB");
  // Alertas de «Mis recursos»: el sistema de alertas administrativas se sustituye por un registro, y el transporte de correo real por un contador (debe quedar a 0)
  const resourceAlerts: ElephantStack["resourceAlerts"] = { raised: [], transportCalls: [], setMode: () => undefined };
  const internalAlertsKit = humanOps && o.usage
    ? (await import("./internalTenants/alertsWiring")).buildInternalAlerts({
        pool: regPool,
        env: {},
        mode: "simulated",
        usage: new (await import("./_core/erm/usage")).MysqlUsageStore(regPool),
        quotas: new QuotaAdmin(regPool),
        quotaDefaults: (await import("./_core/erm/quota")).DEFAULT_QUOTAS,
        budgets: new (await import("./internalTenants/budgets")).MysqlBudgetStore(regPool),
        caps: new (await import("./internalTenants/capabilities")).MysqlCorporateCapabilityStore(regPool),
        operators: humanOps,
        costModel: async () => (await import("./_core/erm/costs")).ESTIMATED_COST_MODEL,
        allTenantIds: async () => (await store.listTenants()).map((t) => t.id),
        company: async (id) => id,
        raise: async (id, f) => {
          const seen = resourceAlerts.raised.some((x) => x.key === f.key);
          if (seen) return { status: "duplicate" };
          resourceAlerts.raised.push({ id, key: f.key });
          return { status: "sent" };
        },
        transport: { send: async () => { resourceAlerts.transportCalls.push(Date.now()); } },
      })
    : undefined;
  if (internalAlertsKit) resourceAlerts.setMode = (mode) => internalAlertsKit.channel.setMode(mode);
  // Soporte (opcional): tickets reales sobre el registro MySQL y correo de PLATAFORMA en memoria (nada sale de la máquina)
  let supportKit: ElephantStack["support"];
  if (o.support) {
    const { MemoryMailStore } = await import("./mail/store");
    const { memoryProvider } = await import("./mail/providers");
    const { MailService } = await import("./mail/service");
    const { mailPolicyFromEnv } = await import("./mail/policy");
    const { PlatformMailer } = await import("./mail/platform");
    const { MysqlTicketStore, TicketService } = await import("./_core/support/tickets");
    const mailStore = new MemoryMailStore();
    const provider = memoryProvider();
    const policy = mailPolicyFromEnv({ MAIL_MODE: "sandbox", MAIL_SENDING_DOMAIN: "bigelephant.es", MAIL_SANDBOX_ALLOWLIST: "example.com,bigelephant.es" } as NodeJS.ProcessEnv);
    const mailService = new MailService({ lane: "platform", store: mailStore, provider, policy, now: () => Date.now() });
    const mailer = new PlatformMailer(mailService, policy, { opsRecipients: process.env.QA_OPS_RECIPIENT ? [process.env.QA_OPS_RECIPIENT] : [] });
    const tickets = new TicketService(new MysqlTicketStore(regPool), async (id) => (await store.getTenant(id)) !== null, Date.now, mailer.ticketNotifier());
    supportKit = { tickets, mailStore, provider, mailer, av: { down: false } };
  }
  // Adjuntos y respuestas guardadas de soporte (fase 3): en memoria, sobre el mismo servicio de tickets
  const { AttachmentService, MemoryAttachmentStore } = await import("./_core/support/attachments");
  const { CannedReplyStore } = await import("./_core/support/cannedReplies");
  const { MemorySettingsStore } = await import("./crm/leadNotices");
  // Control del antivirus y del modo temporal «sin analizar» (opcional): mismos ajustes en MySQL del CRM que en producción
  const avMode = o.antivirus;
  const avSettings = avMode ? new (await import("./crm/leadNotices")).MysqlSettingsStore(crmPool) : null;
  const fakeScanner = avMode && avMode !== "unconfigured" ? { scan: async () => ({ verdict: "clean" as const }), health: async () => (avMode === "down" ? { up: false, version: null, signaturesAt: null, reason: "timeout" } : { up: true, version: "ClamAV 1.4.1/27500", signaturesAt: Date.now() - (avMode === "stale" ? 72 : 2) * 3600_000 }) } : null;
  const avRequeue: { fn: (() => Promise<number>) | null } = { fn: null };
  const supportAttachmentAntivirus = avSettings ? new (await import("./_core/support/attachmentAntivirus")).AttachmentAntivirus({ settings: avSettings, scanner: fakeScanner, switchOn: true, tableReady: true, onActivated: async () => (avRequeue.fn ? avRequeue.fn() : 0) }) : undefined;
  const supportAttachments = supportKit && o.supportAttachments !== false ? new AttachmentService(new MemoryAttachmentStore(), supportAttachmentAntivirus ? { initialScan: () => supportAttachmentAntivirus.initialScan(), unscannedAllowed: () => supportAttachmentAntivirus.unscannedAllowed() } : {}) : null;
  if (supportAttachments) avRequeue.fn = () => supportAttachments.requeueUnscanned();
  // Antivirus simulado en proceso (sin ClamAV): reconoce la cadena de prueba EICAR; analiza cada segundo
  const { ScanWorker } = await import("./_core/files/scan/worker");
  // Interruptor de pruebas: `av.down = true` simula ClamAV caído (los archivos siguen en cuarentena y se reintentan)
  const av = supportKit?.av ?? { down: false };
  const scanWorker = supportAttachments
    ? new ScanWorker(supportAttachments.scanStore(), {
        scan: async (d) => { while (av.hold) await new Promise((r) => setTimeout(r, 20)); return av.down ? { verdict: "error" as const, reason: "simulado_no_disponible" } : (d.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") ? { verdict: "infected" as const, signature: "Eicar-Test-Signature" } : { verdict: "clean" as const }); },
        health: async () => ({ up: !av.down, version: "simulado", signaturesAt: Date.now() }),
      })
    : null;
  scanWorker?.start(800);
  const supportReplies = supportKit ? new CannedReplyStore({ settings: new MemorySettingsStore() }) : null;
  const supportAttachmentAccess = supportKit && supportAttachments && o.attachmentAccess ? new (await import("./_core/support/attachmentAccess")).AttachmentAccess({ settings: new (await import("./crm/leadNotices")).MysqlSettingsStore(crmPool), ...(supportAttachmentAntivirus ? { gate: () => supportAttachmentAntivirus.gate(), scanningActive: () => supportAttachmentAntivirus.active(), scanningReady: async () => (await supportAttachmentAntivirus.status()).canActivate } : {}) }) : undefined;
  const cpApp = createControlPlaneApp({
    ...(supportKit ? { supportAttachments, ...(supportAttachmentAccess ? { supportAttachmentAccess } : {}), ...(supportAttachmentAntivirus ? { supportAttachmentAntivirus } : {}), supportReplies, supportScanStatus: scanWorker ? () => scanWorker.status() : null, supportDirectory: new (await import("./_core/support/directory")).SupportDirectory({ settings: new (await import("./crm/leadNotices")).MemorySettingsStore(), agents: async () => [{ id: "sara", name: "Sara Admin" }, { id: "root", name: "Raíz" }] }) } : {}),
    ...(supportKit ? { tickets: supportKit.tickets, mail: { platform: supportKit.mailer, ledger: supportKit.mailStore } } : {}),
    ...(humanOps ? { operators: humanOps, allowedOrigins: [HUMAN_ORIGIN] } : {}),
    ...(humanOps
      ? { internalCapabilities: new (await import("./internalTenants/capabilities")).MysqlCorporateCapabilityStore(regPool), internalBudgets: new (await import("./internalTenants/budgets")).MysqlBudgetStore(regPool) }
      : {}),
    ...(internalAlertsKit ? { internalAlerts: internalAlertsKit } : {}),
    ...(o.telephony ? { telephony: { store: new (await import("./controlPlane/telephonyStore")).MysqlTelephonyStore(regPool), ring: () => ring } } : {}),
    ...(o.corporateSecret ? { corporateSecret: o.corporateSecret } : {}),
    ...(o.corporateOrigin ? { corporateOrigin: o.corporateOrigin } : {}),
    tokens: [
      { id: "admin", sha256: hashToken(ADMIN), scopes: [...scopes] },
      { id: "reader", sha256: hashToken(READER), scopes: ["tenants:read"] },
      { id: "op-admin", sha256: hashToken(OPERATOR.admin), scopes: [...ROLE_SCOPES.admin], actorType: "operator" as const },
      { id: "op-sales", sha256: hashToken(OPERATOR.sales), scopes: [...ROLE_SCOPES.sales], actorType: "operator" as const },
      { id: "op-support", sha256: hashToken(OPERATOR.support), scopes: [...ROLE_SCOPES.support], actorType: "operator" as const },
      { id: "op-super", sha256: hashToken(OPERATOR.superadmin), scopes: [...ROLE_SCOPES.superadmin], actorType: "operator" as const },
    ],
    ...(o.opsAccessSecret
      ? { tenantAccess: { client: { call: (c: Parameters<ReturnType<typeof coreAccessClient>["call"]>[0]) => coreAccessClient({ baseUrl: coreBase, secret: o.opsAccessSecret!, fetch: realFetch }).call(c) } } }
      : {}),
    registry,
    reader: store,
    entitlements: new EntitlementAdmin(regPool),
    quotas: new QuotaAdmin(regPool),
    platformTarget: "edge.example.com",
    provisioning,
    platformDomain: PLATFORM,
    perMinute: o.perMinute,
    perIpMinute: o.perMinute,
    // Solo en el stack de pruebas: la IP del cliente sale de X-Forwarded-For (ver cp()), para que el limitador de 20/hora
    // por IP del registro público (que sigue activo y sin tocar) no se agote entre tantas altas hechas desde 127.0.0.1
    trustProxy: 1,
    // Como el arranque real (controlPlane/main.ts): el CRM activa contratos con el aprovisionamiento
    crm: { service: new CrmService({ store: crmStore, activation: createContractActivation({ provisioning, platformDomain: PLATFORM, actor: { type: "crm", id: "crm-contracts" } }), internal: internalTenants, now: () => clock.now }), store: crmStore },
    web: { store: webStore },
    subscriptions: { store: new MysqlSubscriptionStore(crmPool), now: () => clock.now },
    capabilities: new MysqlCapabilityStore(regPool),
    limits: new MysqlTenantLimitStore(regPool),
    courtesy: new MysqlCourtesyStore(regPool),
    dataSources: new (await import("./dataSources/store")).MysqlDataGrantStore(regPool),
    dataSourceDescriptors: (await import("./dataSources/descriptors.fixture")).FICTITIOUS_SOURCES,
    internalTenants,
    ...(o.usage ? { usage: new (await import("./_core/erm/usage")).MysqlUsageStore(regPool) } : {}),
    organization: new MysqlOrganizationStore(regPool),
    quotaExceptions: new MysqlQuotaExceptionStore(regPool),
    trials: {
      store: new MysqlTrialStore(crmPool),
      publicEnabled: true,
      autoProvision: true,
      limits: { perIp24h: 1000, perDomain30d: 1000, concurrentProvisioning: 20 },
      notify: createEmailTrialNotifier({ mode: "live", port, verifyUrl: `${WEB}/prueba/verificar`, pricingUrl: `${WEB}/precios`, log: () => undefined }),
    },
    orders: { store: new MysqlOrderStore(crmPool), payments: provider },
    publicIntake: { origins: [WEB], secret: `secreto-formulario-${crypto.randomBytes(16).toString("hex")}`, now: () => clock.now, perIp: 1000 },
  });
  const cpServer = http.createServer(cpApp);
  await new Promise<void>((r) => cpServer.listen(0, "127.0.0.1", r));
  const cpPort = (cpServer.address() as AddressInfo).port;

  // ── Aplicación multiempresa (composición del arranque real) ──────────────
  const { installTenantResolution, installTenantBinding } = await import("./_core/tenantRegistry/install");
  const { createLocalAuthRouter, createCorporateRouter } = await import("./localAuth");
  const { createPasswordResetRouter } = await import("./passwordReset");
  const { createAuthGuardMiddleware } = await import("./authGuard");
  const { createExpressMiddleware } = await import("@trpc/server/adapters/express");
  const { appRouter } = await import("./routers");
  const { createLocalContext } = await import("./_core/context.local");
  const { closeAllDatabases } = await import("./_core/dbRegistry");
  const { getModuleAccess } = await import("./_core/modules/runtime");
  const { registerBuiltinModules } = await import("./_core/modules/builtin");
  const { moduleRouteGuard } = await import("./_core/modules/routeGuard");
  const { configureCapabilityAccess, getCapabilityAccess } = await import("./_core/capabilities/access");
  const { capabilityRouteGuard } = await import("./_core/capabilities/routeGuard");
  const invoicePreviewRouter = (await import("./invoicePreviewRouter")).default;
  const redsysRouter = (await import("./redsysRoutes")).default;
  const a = express();
  const rt = installTenantResolution(a, process.env)!;
  // Mismo lector del registro, sin caché y con el reloj de la prueba (vencimientos sin esperar)
  configureCapabilityAccess(withCourtesyCapabilities(rt.capabilities, rt.courtesy, () => clock.now), { now: () => clock.now, ttlMs: 0 });
  configureLimitAccess(withCourtesyLimits(rt.limits, rt.courtesy, () => clock.now), { now: () => clock.now, ttlMs: 0 });
  a.use(express.json({ limit: "5mb" }));
  installTenantBinding(a);
  a.use(createLocalAuthRouter());
  a.use(createCorporateRouter());
  a.use(createPasswordResetRouter());
  registerBuiltinModules();
  a.use("/api/trpc", moduleRouteGuard(getModuleAccess));
  a.use("/api/trpc", capabilityRouteGuard(getCapabilityAccess));
  a.use("/api/trpc", createAuthGuardMiddleware(true));
  a.use(redsysRouter);
  a.use(invoicePreviewRouter);
  a.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext: createLocalContext, onError: () => undefined }));
  const appServer = http.createServer(a);
  await new Promise<void>((r) => appServer.listen(0, "127.0.0.1", r));
  const appPort = (appServer.address() as AddressInfo).port;
  coreBase = `http://127.0.0.1:${appPort}`;
  if (supportKit) {
    process.env.CP_COMMERCE_URL = `http://127.0.0.1:${cpPort}`;
    process.env.CP_COMMERCE_TOKEN = ADMIN;
    allowedPrefixes.push(`http://127.0.0.1:${cpPort}/`);
  }

  const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });
  const request = (p0: number, method: string, p: string, ro: ReqOpts = {}) =>
    new Promise<Res>((resolve, reject) => {
      const body = ro.raw ?? (ro.body === undefined ? undefined : JSON.stringify(ro.body));
      const req = http.request(
        {
          host: "127.0.0.1",
          port: p0,
          path: p,
          method,
          agent,
          headers: {
            ...(ro.host ? { host: ro.host } : {}),
            ...(ro.token ? { authorization: `Bearer ${ro.token}` } : {}),
            ...(ro.cookie ? { cookie: ro.cookie } : {}),
            ...(body ? { "content-type": "application/json", "content-length": Buffer.byteLength(body) } : {}),
            ...(ro.headers ?? {}),
          },
        },
        (res) => {
          let b = "";
          res.on("data", (c) => (b += c));
          res.on("end", () => {
            let json: any = null;
            try {
              json = JSON.parse(b);
            } catch {
              /* texto */
            }
            resolve({ status: res.statusCode ?? 0, json, raw: b, cookie: res.headers["set-cookie"]?.[0]?.split(";")[0], headers: res.headers });
          });
        },
      );
      req.on("error", reject);
      if (body) req.write(body);
      req.end();
    });
  const hostOf = (tenantId: string) => `${tenantId}.${PLATFORM}`;
  const outbox = port.sent as ElephantStack["trialOutbox"];
  const tenants: string[] = [];
  const linkOf = (text: string, re: RegExp) => new URL(text.match(re)![0]);

  return {
    run,
    clock,
    admin,
    regPool,
    crmPool,
    trialOutbox: outbox,
    blockedFetches,
    adminToken: ADMIN,
    readerToken: READER,
    operatorTokens: OPERATOR,
    resourceAlerts,
    cpPort,
    operatorSession: async (username) => {
      if (!humanOps) throw new Error("Arranca el stack con humanOperators");
      const r = await request(cpPort, "POST", "/cp/v1/auth/login", { body: { username, password: HUMAN_PW[username] }, headers: { origin: HUMAN_ORIGIN } });
      if (r.status !== 200) throw new Error(`Login de operador ${r.status} ${r.raw.slice(0, 200)}`);
      return { headers: { cookie: String(r.cookie), "x-csrf-token": r.json.csrfToken, origin: HUMAN_ORIGIN }, email: String(r.json.operator?.email ?? `${username}-${run}@big.example`) };
    },
    appPort,
    request,
    cp: (method, p, ro = {}) => request(cpPort, method, `/cp/v1${p}`, p.startsWith("/public/trial") ? { ...ro, headers: { "x-forwarded-for": trialClientIp(ro.body), ...(ro.headers ?? {}) } } : ro),
    hostOf,
    q: (t, proc, input, cookie) => request(appPort, "GET", `/api/trpc/${proc}${input === undefined ? "" : `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`}`, { host: hostOf(t), cookie }),
    m: (t, proc, input, cookie) => request(appPort, "POST", `/api/trpc/${proc}`, { host: hostOf(t), cookie, body: { json: input ?? null } }),
    app: (t, method, p, ro = {}) => request(appPort, method, p, { ...ro, host: ro.host ?? hostOf(t) }),
    signPayment: (body) => provider.sign(body, Math.floor(clock.now / 1000)),
    tenantConn: (tenantId) => {
      const x = new URL(url);
      x.pathname = `/es_${tenantId.replace(/-/g, "_")}`;
      return mysql.createConnection({ uri: x.toString() });
    },
    verificationLink: (to) => {
      const mail = outbox.filter((x) => x.tag === "trial_verification" && x.to === to).at(-1);
      if (!mail) throw new Error(`Sin correo de verificación para ${to}`);
      const l = linkOf(mail.text, /https:\/\/web\.example\/prueba\/verificar\?\S+/);
      return { id: Number(l.searchParams.get("id")), token: l.searchParams.get("token")! };
    },
    welcomeLink: (to) => {
      const mail = outbox.filter((x) => x.tag === "trial_welcome" && x.to === to).at(-1);
      if (!mail) return null;
      const l = linkOf(mail.text, /https:\/\/\S+\/establecer-contrasena\?token=\S+/);
      return { host: l.host, token: l.searchParams.get("token")! };
    },
    tenants,
    ...(supportKit ? { support: supportKit } : {}),
    async close() {
      av.hold = false; // si una prueba falló con el veredicto retenido, no dejar el análisis colgado
      scanWorker?.stop();
      agent.destroy();
      appServer.closeAllConnections();
      await new Promise<void>((r) => appServer.close(() => r()));
      cpServer.closeAllConnections();
      await new Promise<void>((r) => cpServer.close(() => r()));
      await closeAllDatabases();
      await rt.close();
      for (const t of tenants) await databases.dropDatabase(t).catch(() => undefined);
      await regPool.end();
      await crmPool.end();
      for (const db of [REG_DB, CRM_DB]) await admin.query(`DROP DATABASE IF EXISTS \`${db}\``).catch(() => undefined);
      await admin.end();
      globalThis.fetch = realFetch;
      delete process.env.TENANT_MODE;
      delete process.env.CAPABILITY_ENFORCEMENT;
    },
  };
}

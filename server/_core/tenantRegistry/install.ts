/**
 * Puntos de montaje del registro en Express (dos líneas en `_core/index.ts`).
 *
 *   const tenantRuntime = installTenantResolution(app);   // antes de los parsers de cuerpo
 *   installTenantBinding(app);                             // después de los parsers
 *
 *  - single (defecto): no hace nada.
 *  - shadow: observa y compara; NUNCA bloquea ni cambia de BD (ver shadow.ts).
 *  - multi: resuelve el tenant por host y entra en su contexto; lo no servible se rechaza.
 */
import type { Express } from "express";
import mysql from "mysql2/promise";
import { getTenantMode, isMultiTenant } from "../tenant";
import { getErm, installErmFromEnv } from "../erm/runtime";
import { withAiCreditPlan } from "../../ai/credits";
import { configureModuleAccess } from "../modules/runtime";
import { configureSiteDirectory } from "../../sdk/context";
import { companySiteDirectory } from "../../sitesDb";
import { configureCapabilityAccess } from "../capabilities/access";
import { configureLimitAccess } from "../limits/access";
import { configureCourtesyAccess } from "../courtesy/access";
import { configureLicenseClassAccess } from "../licenseClass/access";
import { withCourtesyCapabilities, withCourtesyLimits } from "../courtesy/store";
import { configureTpvSeedMarker } from "../../tpvSeedMarker";
import { configureQuotaExceptions } from "../erm/exceptionAccess";
import { withQuotaExceptions } from "../erm/quota";
import { warmConfigCache } from "../../config";
import { warmEmailVocabulary } from "../../emailVocabulary";
import { warmIntegrationCreds } from "../credentials/runtime";
import { configureTenantIdentity, warmTenantIdentity } from "../tenantIdentity";
import { configureSupport, createSupportRouter, supportReadOnlyGuard } from "../support/session";
import { adminTenantLister, writableTenantLister } from "./jobs";
import { createTenantRuntime, type TenantRuntime } from "./runtime";
import { jobHealth, setJobAdminTenantLister, setJobLockProvider, setJobPrelude, setJobTenantLister } from "./scheduler";
import { mysqlJobLockProvider } from "./jobLocks";
import { shadowMiddleware } from "./shadow";
import { configureHealthChecks } from "../health";
import { capConnectionBudget, getTenantDatabase, leaseTenantDatabase, setServerPressure } from "../dbRegistry";
import { startDbCapacityWatch } from "../dbCapacity";
import { tenantPoolPolicyFromEnv } from "../dbPoolConfig";
import { sql } from "drizzle-orm";
import { bindTenantMiddleware, resolveTenantMiddleware } from "./tenantMiddleware";
import { apexRedirectMiddleware } from "./apexRedirect";
import { suspendedPublicReadGuard } from "./suspendedReadGuard";
import { centralLoginHost, createCentralAuthRouter, tenantUserFinder } from "../centralAuth";
import { metaSignupCentralFromEnv } from "../../whatsappCloud/metaSignupPage";
import { runWithTenant } from "../tenant";
import { passwordFingerprint } from "../../localAuth";
import { requestPasswordReset } from "../../passwordReset";
import { createOpsAccessRouter } from "../opsAccess/router";
import { runIntegrationAction } from "../opsAccess/integrations";
import { modulesTechnicalReport } from "../modules/technical";
import { runAccessAction } from "../opsAccess/actions";
import { createDomainCheckRouter } from "./domainCheck";
import { createRealConnectWebhookRouter } from "../../paymentsConnect/runtime";

export function installTenantResolution(app: Express, env: NodeJS.ProcessEnv = process.env): TenantRuntime | null {
  const mode = getTenantMode();
  if (mode === "single") return null;

  let rt: TenantRuntime | null = null;
  try {
    rt = createTenantRuntime(env);
  } catch (e) {
    // multi sin registro configurado: el arranque falla (nunca se sirve sin tenant)
    if (mode === "multi") throw e;
    console.warn(JSON.stringify({ ctx: "TenantRuntime", event: "shadow_disabled" }));
  }
  if (!rt) return null;

  if (mode === "shadow") {
    app.use(shadowMiddleware(rt.resolver, { currentTenantId: env.TENANT_SHADOW_CURRENT_ID || "nayade" }));
  } else {
    // Acceso centralizado (p. ej. app.bigelephant.es): su host no es de ninguna empresa, se atiende antes de resolverla
    const central = centralLoginHost(env);
    if (central) {
      const reader = rt.reader;
      app.use(
        createCentralAuthRouter({
          host: central,
          listTenants: () => reader.listTenants(),
          listDomains: (id) => reader.listDomains(id),
          findUser: tenantUserFinder(getTenantDatabase),
          passwordFingerprint,
          // Recuperación con el flujo, la URL y el remitente de cada empresa (en su contexto)
          requestReset: (id, email) =>
            runWithTenant(id, async () => {
              await Promise.all([warmConfigCache(), warmIntegrationCreds(), warmTenantIdentity()]);
              await requestPasswordReset(email);
            }),
        }),
      );
      console.log(JSON.stringify({ ctx: "CentralAuth", event: "enabled", host: central }));
    }
    // Origen central de «Conectar con Meta» (p. ej. connect.bigelephant.es): su host no es de ninguna empresa
    {
      const signup = metaSignupCentralFromEnv(env);
      if (signup) {
        app.use(signup.router);
        console.log(JSON.stringify({ ctx: "WhatsappSignup", event: "central_origin_enabled", host: signup.host }));
      }
    }
    // Accesos de una empresa desde el plano de control (red privada, token firmado de un solo uso): antes de resolver
    // la empresa por el host; la empresa sale del token y la acción corre en su contexto
    {
      const reader = rt.reader;
      app.use(
        createOpsAccessRouter({
          secret: env.SUPPORT_JWT_SECRET,
          tenantAllowed: async (id) => {
            const t = await reader.getTenant(id);
            return !!t && t.status !== "deleted" && t.status !== "deleting";
          },
          run: (id, act, uid, confirm, ctx) =>
            runWithTenant(id, async () => {
              await Promise.all([warmConfigCache(), warmIntegrationCreds(), warmTenantIdentity()]);
              // Integraciones (estado y comprobación de solo lectura) o accesos, según la acción firmada
              if (act === "integrations" || act === "integration_check") return runIntegrationAction(act, ctx.provider, ctx.operator);
              // Estado técnico de los módulos (solo lectura): versiones, compatibilidad, migraciones y errores de carga;
              // también el de sus tareas en segundo plano en esta réplica (cortocircuitos, últimas ejecuciones, colgadas)
              if (act === "modules") {
                const lease = await leaseTenantDatabase().catch(() => null);
                try {
                  const whatsapp = await import("../../whatsappCloud/runtime").then((m) => m.whatsappHealthSnapshot()).catch(() => null);
                  return { ok: true as const, action: act, modules: await modulesTechnicalReport(id, lease?.pool ?? null), jobs: jobHealth(id), whatsapp };
                } finally {
                  lease?.release();
                }
              }
              return runAccessAction(act, uid, confirm, { invite: ctx.invite });
            }),
        }),
      );
    }
    // Cobros de cada empresa con su cuenta Stripe: webhook central de cuentas conectadas (la empresa sale del evento y se
    // contrasta con su propia base). Inactivo (404) sin CONNECT_STRIPE_MODE.
    app.use(createRealConnectWebhookRouter(rt.reader, rt.paymentAccounts));
    // Dominios propios: consulta de la pasarela (¿se sirve sin su contraseña?) y comprobación HTTPS previa a activarlos
    app.use(createDomainCheckRouter({ resolver: rt.resolver, reader: rt.reader }));
    {
      const reader = rt.reader;
      if (reader) app.use(apexRedirectMiddleware({ resolver: rt.resolver, listDomains: (id) => reader.listDomains(id) }));
    }
    app.use(resolveTenantMiddleware(rt.resolver));
    // Salud (/readyz): BD del registro y, si el host es de una empresa servible, la BD de esa empresa
    const runtime = rt;
    configureHealthChecks({
      registryPing: () => runtime.ping(),
      tenantPing: async (req) => {
        const r = await runtime.resolver.resolveHost(req.headers.host);
        if (r.kind !== "resolved" || (!r.tenant.policy.admin && !r.tenant.policy.publicWeb)) return null;
        const tenantId = r.tenant.tenantId;
        return async () => {
          const db = await getTenantDatabase(tenantId);
          if (!db) throw new Error("sin conexión");
          await db.execute(sql`SELECT 1`);
        };
      },
    });
    // Las tareas programadas recorren los tenants con escrituras del registro
    setJobTenantLister(writableTenantLister(rt.reader));
    // …y las que lo piden expresamente (exportación de datos), también las suspendidas o en solo lectura
    setJobAdminTenantLister(adminTenantLister(rt.reader));
    // …sin duplicarse entre réplicas: bloqueos con nombre en la base del registro (JOBS_REPLICA_LOCKS=off los desactiva)
    if (env.REGISTRY_DATABASE_URL && env.JOBS_REPLICA_LOCKS !== "off") {
      const uri = env.REGISTRY_DATABASE_URL;
      setJobLockProvider(mysqlJobLockProvider(() => mysql.createConnection({ uri, connectTimeout: 5_000 })));
    }
    // Las tareas también necesitan las credenciales del tenant en curso
    setJobPrelude(() => Promise.all([warmConfigCache(), warmIntegrationCreds(), warmTenantIdentity(), warmEmailVocabulary()]).then(() => undefined));
    // Marca, URL pública y entidad fiscal de cada empresa (registro, solo lectura)
    configureTenantIdentity(rt.identity);
    // Las licencias de módulos se leen del registro (solo lectura)
    configureModuleAccess(rt.entitlements);
    // Sedes de cada empresa para los módulos del SDK por sede (sin directorio, en multi fallan cerrados)
    configureSiteDirectory(companySiteDirectory);
    // Licencias por capacidad (catálogo de Elephant Source); se aplican con CAPABILITY_ENFORCEMENT=on
    // Lo contratado más lo concedido sin cargo (registro 0020)
    configureCapabilityAccess(withCourtesyCapabilities(rt.capabilities, rt.courtesy));
    // Marca de la siembra del derecho adquirido del TPV (registro, solo lectura): sin ella, el seguro mantiene lo de siempre
    configureTpvSeedMarker((k) => runtime.meta(k));
    // Límites contratados (usuarios, almacenamiento) y uso declarado (registro 0013)
    configureLimitAccess(withCourtesyLimits(rt.limits, rt.courtesy));
    configureCourtesyAccess(rt.courtesy);
    // Clase de licencia (empresa corporativa interna: sin plan comercial en el panel)
    configureLicenseClassAccess(rt.licenseClass);
    // Excepciones comerciales de cuota con caducidad (registro 0016, solo lectura)
    configureQuotaExceptions(rt.quotaExceptions);
    // Medición + cuotas por tenant (límites del registro con sus excepciones vigentes; consumo en ERM_DATABASE_URL).
    // Las empresas en prueba gratuita usan la política de prueba en lugar de los valores de plataforma.
    installErmFromEnv(withQuotaExceptions(withAiCreditPlan(rt.quotas, withCourtesyCapabilities(rt.capabilities, rt.courtesy)), rt.quotaExceptions), env, async (tenantId) =>
      (await import("../../trialRestrictions")).trialPhaseQuotas(tenantId),
    );
    // Presupuesto de conexiones según la capacidad real del servidor MySQL compartido y las réplicas (dbCapacity.ts)
    startDbCapacityWatch({ serverConnections: () => runtime.serverConnections(), capBudget: capConnectionBudget, setPressure: setServerPressure, configured: tenantPoolPolicyFromEnv(env) }, env);
    // Acceso delegado de soporte (inactivo sin SUPPORT_JWT_SECRET)
    configureSupport(rt.support, env.SUPPORT_JWT_SECRET);
  }
  return rt;
}

export function installTenantBinding(app: Express): void {
  if (!isMultiTenant()) return;
  app.use(bindTenantMiddleware());
  // Tasa y concurrencia por tenant: ya con el contexto ligado
  const erm = getErm();
  if (erm) app.use(erm.guard);
  // Web cerrada (suspendida): las lecturas de /api/* sin sesión se cierran (503) salvo acceso y enlaces firmados; tras la tasa, antes de tocar la base
  app.use(suspendedPublicReadGuard());
  // Precarga los ajustes y la identidad del tenant (lecturas síncronas: Redsys, remitente, URL pública…)
  app.use((_req, _res, next) => {
    Promise.all([warmConfigCache(), warmIntegrationCreds(), warmTenantIdentity(), warmEmailVocabulary()]).then(() => next(), () => next());
  });
  // Soporte: lectura impuesta en el borde y puerta de entrada
  app.use(supportReadOnlyGuard());
  app.use(createSupportRouter());
}

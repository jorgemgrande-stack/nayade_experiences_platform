/**
 * Ensamblado de la integración de Zadarma en el proceso.
 *
 * ZADARMA_MODE (variable de entorno de la plataforma): ausente = integración APAGADA (no se ofrece a nadie);
 * `simulated` = recorrido de prueba con Zadarma simulado (no hay red, ni compras, ni envíos); `live` = Zadarma real con las
 * claves de la empresa en su bóveda. Las acciones reales con coste o efecto fuera (alta de cuentas, comprar números, documentos,
 * cambios de centralita, claves WebRTC, enviar SMS, llamar) exigen DOS cosas en el servidor: la barrera global ZADARMA_REAL_ACTIONS=1
 * y que la empresa figure en ZADARMA_PILOT_TENANTS (lista de identificadores separados por comas). Una empresa no puede
 * autorizarse a sí misma: la lista es de la plataforma. El acceso de distribuidor (alta de cuentas) usa ZADARMA_PARTNER_KEY y ZADARMA_PARTNER_SECRET.
 */
import { getCapabilityAccess } from "../_core/capabilities/access";
import { getVault } from "../_core/credentials/runtime";
import { ZADARMA_SIP_PROVIDER, type SipCredentials } from "./sipCredentials";
import { publicBaseUrl } from "../_core/productIdentity";
import { getTenantId, isMultiTenant } from "../_core/tenant";
import { capabilitiesFor, ZADARMA_MODULES, ZADARMA_PROVIDER, ZADARMA_WEBHOOK_PATH, type ZadarmaModule } from "../../shared/zadarma";
import { MemoryProviderAccountIndex, httpProviderIndexClient, type ProviderAccountIndex } from "./accountIndex";
import { HttpZadarmaClient, ZadarmaError, type ProviderCredentials, type ZadarmaApi, type ZadarmaFetch } from "./client";
import { httpPartnerLinkClient, simulatedPartnerLinkIssuer } from "./partnerLink";
import { readOnlyFetch } from "./pilotReadOnly";
import { contactByPhone } from "./contacts";
import { DEFAULT_ACCOUNT_TIME_ZONE } from "./calls";
import type { ZadarmaDeps } from "./deps";
import { currentCentralConfig, loadCentralConfig } from "./centralConfig";
import { LINK_MODALITIES, MAIN_MODALITIES, effectivePolicy, type EffectivePolicy, type LinkModality, type TelephonyEnvLimits } from "../../shared/zadarmaPolicy";
import { guardApi, providerGuard } from "./protection";
import { SimDirectory, SimulatedZadarmaClient, applySimScenarios } from "./simulated";
import { TenantDbZadarmaStore } from "./store";
import { TenantDbPartnerClientStore, type PartnerDeps } from "./partnerClients";
import { MemoryConnectRequestChannel, httpConnectRequestChannel, type ConnectRequestChannel } from "./connectChannel";

export type ZadarmaMode = "off" | "simulated" | "live";
const envMode = (): ZadarmaMode => {
  const m = (process.env.ZADARMA_MODE ?? "").trim().toLowerCase();
  return m === "simulated" || m === "live" ? m : "off";
};
const envList = (name: string) => (process.env[name] ?? "").split(",").map((v) => v.trim()).filter(Boolean);

/**
 * Límites del entorno. ZADARMA_ORDER_COUNTRIES: países en los que el servidor permite contratar (ninguno por defecto; España
 * está bloqueada en código). ZADARMA_MODALITIES: modalidades de vinculación permitidas; por defecto, solo la cuenta existente
 * (en simulación, las del recorrido principal; el distribuidor oficial está aplazado y solo se abre nombrándolo expresamente).
 */
export function envLimits(): TelephonyEnvLimits {
  const mode = envMode();
  const wanted = envList("ZADARMA_MODALITIES").filter((m): m is LinkModality => (LINK_MODALITIES as readonly string[]).includes(m));
  return {
    mode,
    modalities: wanted.length ? wanted : mode === "simulated" ? [...MAIN_MODALITIES] : ["existing_account"],
    orderingCountries: envList("ZADARMA_ORDER_COUNTRIES").map((c) => c.toUpperCase()),
    realActions: globalRealActionsOpen(),
    pilotTenants: Array.from(pilotTenants()),
    partnerCredentials: !!partnerCredentials(),
  };
}
/** Política vigente con la última configuración central leída. */
export const currentPolicy = (): EffectivePolicy => effectivePolicy(envLimits(), currentCentralConfig());
export const loadPolicy = async (): Promise<EffectivePolicy> => effectivePolicy(envLimits(), await loadCentralConfig());
/**
 * Autorización del modo REAL por empresa. ZADARMA_MODE=live es una variable global del entorno, pero NO abre el modo real a todas
 * las empresas: solo a las de ZADARMA_PILOT_TENANTS (lista de la plataforma; una empresa no puede autorizarse a sí misma) y, si el
 * operador central guardó configuración, solo a las que también figuren en su lista `pilotTenants` (apagada por defecto: vacía).
 * Para autorizar una empresa: añadir su identificador a ZADARMA_PILOT_TENANTS y a la lista del panel central de telefonía.
 * Si la configuración central existe pero no se puede leer, no se autoriza a nadie.
 */
export const liveAuthorized = (tenant: string = getTenantId()): boolean => {
  const central = currentCentralConfig();
  if (central === "unavailable" || (central && !central.pilotTenants.includes(tenant.toLowerCase()))) return false;
  return pilotTenants().has(tenant.toLowerCase());
};
/**
 * El modo de ESTA empresa: el del entorno (que la configuración central solo puede rebajar) y, si es «live», solo con autorización
 * expresa de la empresa; sin ella, «off» (ni simulado con datos ficticios, ni claves de su bóveda, ni red).
 */
export const zadarmaMode = (tenant: string = getTenantId()): ZadarmaMode => {
  if (envMode() === "off") return "off";
  const m = currentPolicy().mode;
  return m === "live" && !liveAuthorized(tenant) ? "off" : m;
};
/** Empresas autorizadas para el piloto con efectos reales (variable de la plataforma, no editable por la empresa). */
export const pilotTenants = (): Set<string> => new Set((process.env.ZADARMA_PILOT_TENANTS ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean));
export const globalRealActionsOpen = () => process.env.ZADARMA_REAL_ACTIONS === "1";
/** Barrera global + autorización explícita de la empresa. */
export const realActionsOpen = (tenant: string = getTenantId()) => globalRealActionsOpen() && liveAuthorized(tenant);
export const smsEnabled = () => process.env.ZADARMA_SMS_ENABLED === "1";

/** Estado simulado por empresa (en memoria del proceso: se pierde al reiniciar; solo para el recorrido de prueba). */
const simulated = new Map<string, { client: SimulatedZadarmaClient; creds: ProviderCredentials | null; sip: SipCredentials | null }>();
/** Distribuidor simulado e índice global: UNO para todo el proceso (como el distribuidor y el registro reales), no uno por empresa. */
const simDirectory = new SimDirectory();
const simIndex = new MemoryProviderAccountIndex();
const simFor = (tenant: string) => {
  let s = simulated.get(tenant);
  if (!s) {
    s = { client: new SimulatedZadarmaClient(undefined, simDirectory), creds: null, sip: null };
    applySimScenarios(s.client, process.env.ZADARMA_SIM_SCENARIO ?? "");
    simulated.set(tenant, s);
  }
  return s;
};
const livePartnerLink = httpPartnerLinkClient({ url: process.env.PARTNER_LINK_URL || undefined, secret: process.env.SUPPORT_JWT_SECRET });
const liveIndex: ProviderAccountIndex = httpProviderIndexClient({ url: process.env.PROVIDER_ACCOUNT_CLAIM_URL || undefined, secret: process.env.SUPPORT_JWT_SECRET });
export const simulatedScenario = (tenant = getTenantId()) => simFor(tenant).client;

const store = new TenantDbZadarmaStore();

async function vaultCreds(): Promise<ProviderCredentials | null> {
  try {
    const v = await getVault().resolve(ZADARMA_PROVIDER);
    return v.userKey && v.userSecret ? { userKey: v.userKey, userSecret: v.userSecret } : null;
  } catch {
    return null;
  }
}

/** Claves de CONSULTA de la plataforma (solo lecturas del catálogo; opcionales). Distintas de las de distribuidor y de las de cada empresa. */
export function catalogCredentials(): ProviderCredentials | null {
  const userKey = (process.env.ZADARMA_CATALOG_KEY ?? "").trim();
  const userSecret = (process.env.ZADARMA_CATALOG_SECRET ?? "").trim();
  return userKey && userSecret ? { userKey, userSecret } : null;
}

export function partnerCredentials(): ProviderCredentials | null {
  const userKey = (process.env.ZADARMA_PARTNER_KEY ?? "").trim();
  const userSecret = (process.env.ZADARMA_PARTNER_SECRET ?? "").trim();
  return userKey && userSecret ? { userKey, userSecret } : null;
}

/** Zona de la cuenta de Zadarma (ZADARMA_ACCOUNT_TIMEZONE, zona IANA); si falta o no es válida, la por defecto. */
const accountTimeZone = (): string => {
  const z = (process.env.ZADARMA_ACCOUNT_TIMEZONE ?? "").trim();
  try { if (z) { new Intl.DateTimeFormat("en", { timeZone: z }); return z; } } catch { /* zona no válida: la de siempre */ }
  return DEFAULT_ACCOUNT_TIME_ZONE;
};

export function zadarmaDeps(): ZadarmaDeps {
  const tenant = getTenantId();
  const mode = zadarmaMode(tenant);
  // Empresa sin autorización con ZADARMA_MODE=live (o integración apagada): todo cerrado, sin tocar bóveda ni red.
  const off = mode === "off";
  const closed = () => new ZadarmaError("no_credentials", "La telefonía no está activada para esta empresa.");
  // El simulado pasa por los mismos límites y reintentos que el real.
  const sim = () => guardApi(simFor(tenant).client, `sim:${tenant}`);
  const http = (credentials: ProviderCredentials) => new HttpZadarmaClient({ credentials, guard: providerGuard });
  return {
    store,
    mode: () => (mode === "live" ? "live" : "simulated"),
    policy: async () => { const p = await loadPolicy(); return p.mode === "live" && off ? { ...p, mode: "off" } : p; },
    realActionsOpen: () => !off && realActionsOpen(tenant),
    accountIndex: mode === "live" ? liveIndex : simIndex,
    tenantId: () => tenant,
    api: async (): Promise<ZadarmaApi> => {
      if (off) throw closed();
      if (mode === "simulated") {
        const s = simFor(tenant);
        if (!s.creds) throw new ZadarmaError("no_credentials", "La empresa aún no tiene cuenta de telefonía activa.");
        return sim();
      }
      const c = await vaultCreds();
      if (!c) throw new ZadarmaError("no_credentials", "La empresa aún no tiene cuenta de telefonía activa.");
      return http(c);
    },
    partnerApi: async () => {
      if (off) return null;
      if (mode === "simulated") return sim();
      const c = partnerCredentials();
      return c ? http(c) : null;
    },
    catalogApi: async () => {
      if (off) return null;
      if (mode === "simulated") return { api: sim(), source: "simulated" as const };
      const own = await vaultCreds();
      if (own) return { api: http(own), source: "account" as const };
      const cat = catalogCredentials();
      if (!cat) return null;
      // Las claves de consulta solo pueden hacer las lecturas de la lista cerrada del piloto
      const plain: ZadarmaFetch = (url, init) => globalThis.fetch(url, init as RequestInit) as unknown as ReturnType<ZadarmaFetch>;
      return { api: new HttpZadarmaClient({ credentials: cat, guard: providerGuard, fetch: readOnlyFetch(plain) }), source: "platform" as const };
    },
    partnerLink: off ? { issue: async () => { throw closed(); } } : mode === "simulated" ? simulatedPartnerLinkIssuer : livePartnerLink,
    apiWith: (c) => (off ? (() => { throw closed(); })() : mode === "simulated" ? guardApi(simFor(tenant).client.withCredentials(c), `sim:${tenant}:${c.userKey}:${c.userSecret.length}`) : http(c)),
    saveCredentials: async (c, actor) => {
      if (off) throw closed();
      if (mode === "simulated") { simFor(tenant).creds = c; return; }
      await getVault().save(ZADARMA_PROVIDER, { userKey: c.userKey, userSecret: c.userSecret }, actor);
    },
    clearCredentials: async () => {
      if (off) throw closed();
      // Desconectar la cuenta también retira las credenciales SIP de esa cuenta (son de la misma cuenta del proveedor)
      if (mode === "simulated") { simFor(tenant).creds = null; simFor(tenant).sip = null; return; }
      await getVault().clear(ZADARMA_PROVIDER);
      await getVault().clear(ZADARMA_SIP_PROVIDER);
    },
    sip: {
      get: async () => {
        if (off) return null;
        if (mode === "simulated") return simFor(tenant).sip;
        try {
          const v = await getVault().resolve(ZADARMA_SIP_PROVIDER);
          return v.pbxId && v.extension && v.password ? { pbxId: v.pbxId, extension: v.extension, password: v.password } : null;
        } catch {
          return null;
        }
      },
      save: async (c, actor) => {
        if (off) throw closed();
        if (mode === "simulated") { simFor(tenant).sip = c; return; }
        await getVault().save(ZADARMA_SIP_PROVIDER, { pbxId: c.pbxId, extension: c.extension, password: c.password }, actor);
      },
      clear: async () => {
        if (off) throw closed();
        if (mode === "simulated") { simFor(tenant).sip = null; return; }
        await getVault().clear(ZADARMA_SIP_PROVIDER);
      },
    },
    hasCredentials: async () => (off ? false : mode === "simulated" ? !!simFor(tenant).creds : !!(await vaultCreds())),
    webhookUrl: () => {
      const base = publicBaseUrl().replace(/\/+$/, "");
      return /^https:\/\/[^\s/]+$/.test(base) ? `${base}${ZADARMA_WEBHOOK_PATH}` : "";
    },
    webhookSecret: async () => (off ? undefined : mode === "simulated" ? simFor(tenant).creds?.userSecret : (await vaultCreds())?.userSecret),
    contactLookup: contactByPhone,
    now: () => new Date(),
    accountTimeZone: accountTimeZone,
    // Solo lectura y tolerante a fallos: sin Reception AI o con error, ninguna llamada consta como vinculada a una conversación de IA.
    aiLinkedCalls: async (keys) => {
      if (!keys.length) return new Set<string>();
      try { return await (await import("../voiceCallLinkDb")).linkedPbxCallIds(keys); } catch { return new Set<string>(); }
    },
    aiInferredCalls: async (keys) => {
      if (!keys.length) return new Set<string>();
      try { return await (await import("../voiceCallLinkDb")).inferredPbxCallIds(keys); } catch { return new Set<string>(); }
    },
  };
}

export interface ModuleAccess { module: ZadarmaModule; allowed: boolean; reason: string | null }

/**
 * ¿Qué módulos tiene abiertos la empresa en curso? (licencia + interruptor técnico + instalación multiempresa).
 * `setup`: con la licencia contratada y pendiente de configurar (`pending_setup`) se abre solo lo que sirve para configurarla
 * (conectar la cuenta, consultar el catálogo); operar con ella (asignar números, centralita, SMS, llamadas) sigue exigiendo la licencia activa.
 */
export async function moduleAccess(write: boolean, o: { setup?: boolean } = {}): Promise<Record<ZadarmaModule, ModuleAccess>> {
  const out = {} as Record<ZadarmaModule, ModuleAccess>;
  await loadCentralConfig();
  const off = zadarmaMode() === "off" || !isMultiTenant();
  for (const m of ZADARMA_MODULES) {
    if (off) { out[m] = { module: m, allowed: false, reason: "La telefonía no está disponible en esta instalación." }; continue; }
    if (m === "sms" && !smsEnabled()) { out[m] = { module: m, allowed: false, reason: "Elephant SMS aún no está abierto: su producto comercial está pendiente de decisión." }; continue; }
    try {
      // Una licencia basta: la propia del módulo o la de telefonía convencional (`phone`)
      // `exact` en las licencias alternativas: Reception AI abre la voz con IA, pero NO la centralita ni los SMS
      let d = await getCapabilityAccess().check(capabilitiesFor(m)[0], { write, setup: o.setup });
      for (const alt of capabilitiesFor(m).slice(1)) {
        if (d.allowed) break;
        const a = await getCapabilityAccess().check(alt, { write, setup: o.setup, exact: true });
        if (a.allowed) d = a;
      }
      out[m] = { module: m, allowed: d.allowed, reason: d.allowed ? null : d.reason || "No está incluido en tu plan." };
    } catch {
      out[m] = { module: m, allowed: false, reason: "No se pudo comprobar la licencia." };
    }
  }
  return out;
}

// ── Programa de socios ───────────────────────────────────────────────────────────

/** Empresa que opera el programa de socios (la de Big Elephant). Solo ella ve los clientes asociados y puede vincularlos. */
export const partnerOperatorTenant = (): string => (process.env.ZADARMA_PARTNER_TENANT ?? "big-elephant").trim().toLowerCase();
export const isPartnerOperator = (tenant: string = getTenantId()): boolean => zadarmaMode() !== "off" && tenant.toLowerCase() === partnerOperatorTenant();
/** Interruptor del registro REAL de clientes asociados: apagado salvo ZADARMA_PARTNER_REGISTRATION=1. */
export const partnerRegistrationOpen = (): boolean => process.env.ZADARMA_PARTNER_REGISTRATION === "1";
const partnerStore = new TenantDbPartnerClientStore();
/**
 * Canal con el registro central de solicitudes de Connect (plano de control). Simulado: en memoria del proceso (no sale ninguna
 * petición). Real: petición firmada con el secreto compartido; sin plano de control alcanzable, la solicitud no se da por registrada.
 */
const simConnectChannel = new MemoryConnectRequestChannel();
const liveConnectChannel = httpConnectRequestChannel({ url: process.env.CONNECT_REQUEST_URL || undefined, secret: process.env.SUPPORT_JWT_SECRET });
export const connectChannel = (): ConnectRequestChannel => (zadarmaMode() === "live" ? liveConnectChannel : simConnectChannel);
export function partnerDeps(): PartnerDeps {
  const d = zadarmaDeps();
  return {
    store: partnerStore, partnerApi: d.partnerApi, mode: d.mode, realActionsOpen: d.realActionsOpen, registrationSwitch: partnerRegistrationOpen, now: d.now,
    // Lo leído del proveedor se comunica al registro central (solo hechos true/false/null). Nunca rompe la lectura.
    report: (tenantId, facts) => connectChannel().sync({ tenantId, service: "telephony", by: partnerOperatorTenant(), facts }).then(() => undefined, () => undefined),
  };
}

/** Dependencias inyectables de los servicios de Zadarma (cada servicio se prueba sin red ni base de datos). */
import type { ZadarmaApi, ProviderCredentials } from "./client";
import type { ProviderAccountIndex } from "./accountIndex";
import type { ZadarmaStore } from "./store";
import type { EffectivePolicy } from "../../shared/zadarmaPolicy";
import type { CatalogSource } from "../../shared/zadarmaCatalog";
import type { PartnerLinkIssuer } from "./partnerLink";
import type { SipVault } from "./sipCredentials";

/** API de SOLO LECTURA para consultar el catálogo y de dónde salen sus datos. */
export interface CatalogHandle { api: ZadarmaApi; source: CatalogSource }

export class ZadarmaServiceError extends Error {
  constructor(
    readonly code: "invalid_input" | "not_found" | "precondition" | "forbidden" | "conflict" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "ZadarmaServiceError";
  }
}

export interface ZadarmaDeps {
  store: ZadarmaStore;
  /** API de la cuenta de la empresa (sus claves, de la bóveda). Lanza `no_credentials` si aún no tiene cuenta. */
  api: () => Promise<ZadarmaApi>;
  /** API del distribuidor de la plataforma (solo alta de cuentas y claves). null si no hay acceso de distribuidor. */
  partnerApi: () => Promise<ZadarmaApi | null>;
  /** API con unas claves concretas, aún sin guardar (para comprobar una cuenta de Zadarma que la empresa ya tenía). */
  apiWith: (c: ProviderCredentials) => ZadarmaApi;
  /** Catálogo de numeración y tarifas (solo lectura): claves de la empresa si ya está vinculada; si no, las de consulta de la plataforma. null = no hay catálogo. */
  catalogApi: () => Promise<CatalogHandle | null>;
  /** Entrega el enlace de socio para registrarse en el proveedor (el valor vive cifrado en el plano de control). */
  partnerLink: PartnerLinkIssuer;
  /** Claves de la cuenta de la empresa en su bóveda. */
  saveCredentials: (c: ProviderCredentials, actor: string) => Promise<void>;
  /** Borra las claves de la cuenta de la empresa de su bóveda (no toca la cuenta de Zadarma ni sus números). Idempotente. */
  clearCredentials: (actor: string) => Promise<void>;
  hasCredentials: () => Promise<boolean>;
  /** Credenciales SIP de la extensión para el motor de voz: bóveda propia de la empresa, separada de las claves de la API. */
  sip: SipVault;
  /** Modo de la integración: simulado (sin credenciales de distribuidor o forzado) o real. */
  mode: () => "simulated" | "live";
  /**
   * Acciones reales con coste o efecto fuera de Elephant (alta de cuentas, compra y renovación de números, documentos del titular,
   * cambios de centralita, llamadas, claves de teléfono web y SMS). Exige la barrera global (ZADARMA_REAL_ACTIONS=1) Y la
   * autorización explícita de ESTA empresa en el servidor (ZADARMA_PILOT_TENANTS). En modo simulado no aplica.
   */
  realActionsOpen: () => boolean;
  /** Qué países, modalidades y modo están abiertos (entorno ∩ configuración central). */
  policy: () => Promise<EffectivePolicy>;
  /** Índice global de cuentas: una cuenta de Zadarma (y un correo de titular) pertenece a una sola empresa. */
  accountIndex: ProviderAccountIndex;
  /** Identificador de la empresa en curso (para reservar su cuenta en el índice global). */
  tenantId: () => string;
  /** Dirección pública de avisos de la empresa (`<dominio>/api/zadarma/webhook`); "" si no hay dominio. */
  webhookUrl: () => string;
  /** Secreto con el que se verifican los avisos de la empresa (el de su cuenta). */
  webhookSecret: () => Promise<string | undefined>;
  /** Resuelve el cliente de la ficha de contactos por teléfono (null si no existe). */
  contactLookup: (phone: string) => Promise<{ ref: string; name: string } | null>;
  now: () => Date;
  /** Zona IANA de la cuenta de Zadarma, en la que llegan las horas sin zona de los avisos (por defecto Europe/Madrid). */
  accountTimeZone?: () => string;
  /** De esas llamadas de empresa, las que tienen una conversación de Reception AI con vínculo FIRME (identificador o confirmación manual). Ausente = sin Reception AI. */
  aiLinkedCalls?: (callKeys: string[]) => Promise<Set<string>>;
  /** Subconjunto de los vinculados cuyo vínculo es inferido por evidencias (no por identificador común). */
  aiInferredCalls?: (callKeys: string[]) => Promise<Set<string>>;
}

/**
 * Acciones con efecto real que puede abrir ZADARMA_REAL_ACTIONS. ZADARMA_REAL_ALLOW (lista separada por comas) restringe las
 * permitidas aunque la barrera global esté abierta: sin definir, se abren todas (comportamiento anterior); definida, solo las
 * listadas, y vacía o con valores desconocidos, ninguna. Piloto de big-elephant: connect,webphone_key,pbx_apply (nunca calls, sms,
 * numbers, documents, account_signup ni credentials).
 */
export const REAL_SCOPES = ["connect", "webphone_key", "pbx_apply", "credentials", "account_signup", "documents", "numbers", "calls", "sms"] as const;
export type RealScope = (typeof REAL_SCOPES)[number];
export const realScopeAllowed = (scope: RealScope, env: NodeJS.ProcessEnv = process.env): boolean => {
  const raw = env.ZADARMA_REAL_ALLOW;
  if (raw === undefined) return true;
  return raw.split(",").map((s) => s.trim()).filter(Boolean).includes(scope);
};

/** Corta cualquier operación con efecto real si el modo es real y la empresa no está autorizada para el piloto, o si la acción no figura en ZADARMA_REAL_ALLOW. Simulado: nunca corta. */
export function assertRealActions(d: Pick<ZadarmaDeps, "mode" | "realActionsOpen">, what: string, scope?: RealScope): void {
  if (d.mode() !== "live") return;
  if (!d.realActionsOpen()) throw new ZadarmaServiceError("forbidden", `${what} está cerrado: falta la autorización de esta empresa para el piloto de telefonía.`);
  if (scope && !realScopeAllowed(scope)) throw new ZadarmaServiceError("forbidden", `${what} no está permitido en este piloto: la plataforma solo abre las acciones autorizadas.`);
}

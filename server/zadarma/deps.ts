/** Dependencias inyectables de los servicios de Zadarma (cada servicio se prueba sin red ni base de datos). */
import type { ZadarmaApi, ProviderCredentials } from "./client";
import type { ZadarmaStore } from "./store";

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
  /** Claves de la cuenta de la empresa en su bóveda. */
  saveCredentials: (c: ProviderCredentials, actor: string) => Promise<void>;
  hasCredentials: () => Promise<boolean>;
  /** Modo de la integración: simulado (sin credenciales de distribuidor o forzado) o real. */
  mode: () => "simulated" | "live";
  /** Acciones reales con coste o efecto fuera (comprar números, recargar saldo, enviar SMS, llamar): cerradas salvo orden expresa. En modo simulado no aplica. */
  realActionsOpen: () => boolean;
  /** Dirección pública de avisos de la empresa (`<dominio>/api/zadarma/webhook`); "" si no hay dominio. */
  webhookUrl: () => string;
  /** Secreto con el que se verifican los avisos de la empresa (el de su cuenta). */
  webhookSecret: () => Promise<string | undefined>;
  /** Resuelve el cliente de la ficha de contactos por teléfono (null si no existe). */
  contactLookup: (phone: string) => Promise<{ ref: string; name: string } | null>;
  now: () => Date;
}

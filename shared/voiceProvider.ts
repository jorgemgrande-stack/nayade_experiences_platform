/**
 * voiceProvider.ts — separación conceptual del producto Elephant Reception AI y de su proveedor de voz.
 *
 * Producto comercial (capacidad `reception-ai`) ≠ proveedor tecnológico (hoy Vapi) ≠ modalidad de aprovisionamiento ≠ titularidad
 * de la cuenta. Hoy SOLO existe la modalidad `customer_owned` (el cliente contrata su cuenta del proveedor y es su titular);
 * `managed` (Big Elephant gestiona el aprovisionamiento) está preparada como concepto, DESACTIVADA y sin exposición comercial:
 * no hay ningún endpoint ni capacidad del proveedor que se presuponga. Módulo puro.
 */
export const VOICE_PROVIDERS = ["vapi"] as const;
export type VoiceProviderId = (typeof VOICE_PROVIDERS)[number];

export const PROVISIONING_MODES = ["customer_owned", "managed"] as const;
export type VoiceProvisioningMode = (typeof PROVISIONING_MODES)[number];

/** Interruptor de código: la modalidad managed no se ofrece ni se acepta hasta que exista confirmación contractual del proveedor. */
export const MANAGED_PROVISIONING_ENABLED = false as const;

export interface VoiceConnectionInfo {
  provider: VoiceProviderId;
  mode: VoiceProvisioningMode;
  /** Quién es titular de la cuenta del proveedor y asume sus consumos. */
  accountOwner: "customer" | "big_elephant";
  /** ¿Se ofrece la modalidad managed? (hoy nunca) */
  managedAvailable: boolean;
}

/** Conexión de voz de la empresa: hoy siempre el proveedor actual con cuenta propia del cliente. */
export function voiceConnectionInfo(requested?: string | null): VoiceConnectionInfo {
  const mode: VoiceProvisioningMode = requested === "managed" && MANAGED_PROVISIONING_ENABLED ? "managed" : "customer_owned";
  return { provider: "vapi", mode, accountOwner: mode === "managed" ? "big_elephant" : "customer", managedAvailable: MANAGED_PROVISIONING_ENABLED };
}

/**
 * Activos empresariales que controla Elephant (se conservan al cambiar de modalidad o de proveedor) frente a los que dependen
 * del proveedor externo (se recrean o revalidan: no se presupone que sean transferibles entre cuentas).
 */
export const ELEPHANT_ASSETS = ["identity", "personality", "languages", "instructions", "commercialConfig", "knowledge", "history", "results", "crmLinks", "stats"] as const;
export const PROVIDER_ASSETS = ["assistantIds", "voices", "numbers", "credentials", "sipDestinations", "externalConfig", "limits", "rates", "providerBilling"] as const;

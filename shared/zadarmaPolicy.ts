/**
 * Qué se puede hacer con la telefonía según DOS fuentes: los límites del entorno del servidor (variables de la plataforma) y la
 * configuración central (plano de control). La central solo puede RESTRINGIR o elegir dentro de lo que el entorno permite:
 * nunca ampliarlo. Funciones puras, compartidas por el servidor, el panel y el plano de control.
 *
 * España (+34): el proveedor comunica (12/2026) que solo el usuario final puede solicitar y contratar su numeración. Mientras no
 * haya confirmación expresa, Elephant no contrata números +34 ni recoge documentación para hacerlo, tampoco con las claves de la
 * propia empresa. Es un bloqueo de código: ninguna configuración lo abre.
 */

export const TELEPHONY_MODES = ["off", "simulated", "live"] as const;
export type TelephonyMode = (typeof TELEPHONY_MODES)[number];

/** Modalidades de vinculación de una empresa con su cuenta del proveedor. No comparten condiciones ni permisos. */
export const LINK_MODALITIES = ["existing_account", "reseller_api", "partner_link"] as const;
export type LinkModality = (typeof LINK_MODALITIES)[number];

export const MODALITY_LABELS: Record<LinkModality, string> = {
  existing_account: "Conectar una cuenta que ya tienes",
  reseller_api: "Distribuidor oficial (aplazado)",
  partner_link: "Programa de socios: registro con enlace y contratación directa",
};

export const MODALITY_STATUS_NOTE: Record<LinkModality, string> = {
  existing_account: "Para quien ya tiene cuenta: se conecta con sus claves de API.",
  reseller_api: "Aplazada y desactivada: exige acreditación y condiciones del proveedor que no están acordadas. No forma parte del recorrido principal.",
  partner_link: "Para clientes nuevos: te registras tú con el enlace de socio de Big Elephant y contratas directamente con el proveedor.",
};

/** Las modalidades del recorrido principal frente a las que están aplazadas (conservadas, desactivadas y separadas). */
export const MAIN_MODALITIES: readonly LinkModality[] = ["existing_account", "partner_link"];
export const DEFERRED_MODALITIES: readonly LinkModality[] = ["reseller_api"];

/** Países cuya contratación desde Elephant está bloqueada en el código, con el motivo que ve la persona. */
export const LOCKED_COUNTRIES: Readonly<Record<string, string>> = {
  ES: "En España el número lo contrata la propia empresa en Zadarma y queda a su nombre. Elephant lo detecta y lo configura después.",
};

/** Prefijo telefónico de los países que se pueden habilitar. Un país sin prefijo conocido no se puede habilitar. */
export const DIAL_PREFIX: Readonly<Record<string, string>> = {
  ES: "34", PT: "351", FR: "33", IT: "39", DE: "49", GB: "44", AD: "376", NL: "31", BE: "32", AT: "43", CH: "41", IE: "353", PL: "48", US: "1",
};

export const COUNTRY_NAMES: Readonly<Record<string, string>> = {
  ES: "España", PT: "Portugal", FR: "Francia", IT: "Italia", DE: "Alemania", GB: "Reino Unido", AD: "Andorra", NL: "Países Bajos", BE: "Bélgica", AT: "Austria", CH: "Suiza", IE: "Irlanda", PL: "Polonia", US: "Estados Unidos",
};

/** Lo que guarda la configuración central. */
export interface CentralTelephonyConfig {
  mode: TelephonyMode;
  modalities: LinkModality[];
  /** Países habilitados para contratar desde Elephant (nunca los bloqueados en código). */
  orderingCountries: string[];
  /** Página PÚBLICA del proveedor para el registro con enlace de socio. Nunca el área privada. */
  partnerPublicUrl: string | null;
  pilotTenants: string[];
}

export const DEFAULT_CENTRAL_CONFIG: CentralTelephonyConfig = { mode: "off", modalities: ["existing_account"], orderingCountries: [], partnerPublicUrl: null, pilotTenants: [] };

/** Lo que permite el entorno del servidor. */
export interface TelephonyEnvLimits {
  mode: TelephonyMode;
  /** Modalidades que el entorno permite (en simulación, todas). */
  modalities: LinkModality[];
  orderingCountries: string[];
  realActions: boolean;
  pilotTenants: string[];
  partnerCredentials: boolean;
}

export interface EffectivePolicy {
  mode: TelephonyMode;
  modalities: LinkModality[];
  orderingCountries: string[];
  lockedCountries: Readonly<Record<string, string>>;
  partnerPublicUrl: string | null;
  /** La configuración central se pudo leer (si no, se aplican los valores cerrados). */
  centralAvailable: boolean;
}

const rank = (m: TelephonyMode) => TELEPHONY_MODES.indexOf(m);
export const minMode = (a: TelephonyMode, b: TelephonyMode): TelephonyMode => (rank(a) <= rank(b) ? a : b);

/** Solo https y solo la web pública del proveedor (no `my.zadarma.com`, que es el área privada). */
export function validPartnerUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (u.hostname === "zadarma.com" || u.hostname === "www.zadarma.com") && !u.username && !u.password;
  } catch {
    return false;
  }
}

/**
 * `central`: la configuración del panel; `null` = aún no hay ninguna guardada (manda el entorno, con lo mínimo abierto);
 * `"unavailable"` = no se pudo leer (se cierra: solo cuenta existente, ningún país).
 */
export function effectivePolicy(env: TelephonyEnvLimits, central: CentralTelephonyConfig | null | "unavailable"): EffectivePolicy {
  const c = central && central !== "unavailable" ? central : null;
  const mode = c ? minMode(env.mode, c.mode) : env.mode;
  const wanted: LinkModality[] = c ? c.modalities : central === "unavailable" ? ["existing_account"] : env.mode === "simulated" ? env.modalities : ["existing_account"];
  const modalities = LINK_MODALITIES.filter((m) => wanted.includes(m) && env.modalities.includes(m) && (m !== "reseller_api" || mode !== "live" || env.partnerCredentials));
  const orderingCountries = (c?.orderingCountries ?? []).map((x) => x.toUpperCase()).filter((x) => env.orderingCountries.includes(x) && !(x in LOCKED_COUNTRIES) && x in DIAL_PREFIX);
  const partnerPublicUrl = c?.partnerPublicUrl && validPartnerUrl(c.partnerPublicUrl) ? c.partnerPublicUrl : null;
  return { mode, modalities, orderingCountries, lockedCountries: LOCKED_COUNTRIES, partnerPublicUrl, centralAvailable: central !== "unavailable" };
}

export interface CountryRule { orderable: boolean; documents: boolean; reason: string | null }

/** Contratar y recoger documentación van juntos: sin contratación desde Elephant no se piden documentos. */
export function countryRule(p: Pick<EffectivePolicy, "orderingCountries" | "lockedCountries">, country: string): CountryRule {
  const c = country.toUpperCase();
  const locked = p.lockedCountries[c];
  if (locked) return { orderable: false, documents: false, reason: locked };
  if (p.orderingCountries.includes(c)) return { orderable: true, documents: true, reason: null };
  return { orderable: false, documents: false, reason: "La contratación desde Elephant no está habilitada para este país." };
}

/**
 * Regla para un número concreto: manda tanto el país declarado como el prefijo del propio número, así que declarar otro país no
 * sirve para pedir un +34.
 */
export function orderRule(p: Pick<EffectivePolicy, "orderingCountries" | "lockedCountries">, country: string, e164: string): CountryRule {
  const digits = e164.replace(/\D/g, "");
  for (const [locked, reason] of Object.entries(p.lockedCountries)) {
    const prefix = DIAL_PREFIX[locked];
    if (prefix && digits.startsWith(prefix)) return { orderable: false, documents: false, reason };
  }
  const rule = countryRule(p, country);
  if (!rule.orderable) return rule;
  const prefix = DIAL_PREFIX[country.toUpperCase()];
  if (!prefix || !digits.startsWith(prefix)) return { orderable: false, documents: false, reason: "El número no corresponde al país indicado." };
  return rule;
}

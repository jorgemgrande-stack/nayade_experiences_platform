/**
 * Vista y validación de la configuración del proveedor de telefonía en el plano de control.
 *
 * Lo que manda en cada empresa lo decide el Core (entorno del Core ∩ configuración central). El plano de control es otro proceso:
 * el «valor efectivo» se calcula con las variables que tenga declaradas AQUÍ (mismos nombres). Sin ZADARMA_MODE declarada no se
 * puede confirmar y se indica. Los secretos nunca salen: solo si están configurados.
 */
import { z } from "zod";
import {
  COUNTRY_NAMES, DEFAULT_CENTRAL_CONFIG, DIAL_PREFIX, LINK_MODALITIES, MAIN_MODALITIES, LOCKED_COUNTRIES, MODALITY_LABELS, MODALITY_STATUS_NOTE, TELEPHONY_MODES,
  effectivePolicy, validPartnerUrl, type CentralTelephonyConfig, type LinkModality, type TelephonyEnvLimits, type TelephonyMode,
} from "../../shared/zadarmaPolicy";
import { TelephonyError, type StoredConfig } from "./telephonyStore";

/** Relación de colaboración con el proveedor (informativa: no abre ni cierra nada). */
export const COLLABORATIONS = ["undetermined", "referral", "reseller", "technology_partner"] as const;
export type Collaboration = (typeof COLLABORATIONS)[number];
export const COLLABORATION_LABELS: Record<Collaboration, string> = {
  undetermined: "Sin acordar",
  referral: "Recomendación (enlace de socio)",
  reseller: "Distribuidor",
  technology_partner: "Socio tecnológico",
};

export type TelephonyConfigDoc = CentralTelephonyConfig & { collaboration: Collaboration };

export const configInput = z
  .object({
    mode: z.enum(TELEPHONY_MODES),
    collaboration: z.enum(COLLABORATIONS),
    modalities: z.array(z.enum(LINK_MODALITIES)).max(LINK_MODALITIES.length),
    orderingCountries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(40),
    partnerPublicUrl: z.string().trim().max(300).nullable(),
    pilotTenants: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/)).max(100),
    /** Versión que se está editando; null si aún no había ninguna guardada. */
    expectedUpdatedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();

const uniq = <T>(a: T[]) => Array.from(new Set(a));

export function normalizeConfig(input: z.infer<typeof configInput>): TelephonyConfigDoc {
  const countries = uniq(input.orderingCountries);
  const locked = countries.find((c) => c in LOCKED_COUNTRIES);
  if (locked) throw new TelephonyError("invalid_input", `${COUNTRY_NAMES[locked] ?? locked} está bloqueado: ${LOCKED_COUNTRIES[locked]}`);
  const unknown = countries.find((c) => !(c in DIAL_PREFIX));
  if (unknown) throw new TelephonyError("invalid_input", `No se puede habilitar ${unknown}: no está en la lista de países admitidos.`);
  const url = input.partnerPublicUrl || null;
  if (url && !validPartnerUrl(url)) throw new TelephonyError("invalid_input", "La página de socio debe ser https y de la web pública del proveedor (no el área privada).");
  return {
    mode: input.mode,
    collaboration: input.collaboration,
    modalities: LINK_MODALITIES.filter((m) => input.modalities.includes(m)),
    orderingCountries: countries.sort(),
    partnerPublicUrl: url,
    pilotTenants: uniq(input.pilotTenants).sort(),
  };
}

const list = (v: string | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const envMode = (v: string | undefined): TelephonyMode => {
  const m = (v ?? "").trim().toLowerCase();
  return m === "simulated" || m === "live" ? m : "off";
};

/** Mismas reglas que server/zadarma/runtime.ts (envLimits), sobre las variables de este proceso. */
export function envLimitsFrom(env: NodeJS.ProcessEnv): TelephonyEnvLimits {
  const mode = envMode(env.ZADARMA_MODE);
  const wanted = list(env.ZADARMA_MODALITIES).filter((m): m is LinkModality => (LINK_MODALITIES as readonly string[]).includes(m));
  return {
    mode,
    modalities: wanted.length ? wanted : mode === "simulated" ? [...MAIN_MODALITIES] : ["existing_account"],
    orderingCountries: list(env.ZADARMA_ORDER_COUNTRIES).map((c) => c.toUpperCase()),
    realActions: env.ZADARMA_REAL_ACTIONS === "1",
    pilotTenants: list(env.ZADARMA_PILOT_TENANTS).map((t) => t.toLowerCase()),
    partnerCredentials: !!(env.ZADARMA_PARTNER_KEY ?? "").trim() && !!(env.ZADARMA_PARTNER_SECRET ?? "").trim(),
  };
}

/** Lee lo guardado con la misma tolerancia que el Core: lo desconocido se descarta. */
export function readDoc(stored: StoredConfig | null): TelephonyConfigDoc {
  const o = (stored?.config ?? DEFAULT_CENTRAL_CONFIG) as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    mode: (TELEPHONY_MODES as readonly string[]).includes(String(o.mode)) ? (o.mode as TelephonyMode) : "off",
    collaboration: (COLLABORATIONS as readonly string[]).includes(String(o.collaboration)) ? (o.collaboration as Collaboration) : "undetermined",
    modalities: strings(o.modalities).filter((m): m is LinkModality => (LINK_MODALITIES as readonly string[]).includes(m)),
    orderingCountries: strings(o.orderingCountries),
    partnerPublicUrl: typeof o.partnerPublicUrl === "string" && o.partnerPublicUrl ? o.partnerPublicUrl : null,
    pilotTenants: strings(o.pilotTenants),
  };
}

export function providerView(env: NodeJS.ProcessEnv, stored: StoredConfig | null | "unavailable") {
  const limits = envLimitsFrom(env);
  const saved = stored === "unavailable" ? null : stored;
  const chosen = readDoc(saved);
  const effective = effectivePolicy(limits, stored === "unavailable" ? "unavailable" : saved ? chosen : null);
  const envDeclared = !!(env.ZADARMA_MODE ?? "").trim();
  const realActionTenants = !limits.realActions || effective.mode !== "live" || stored === "unavailable"
    ? []
    : limits.pilotTenants.filter((t) => !saved || chosen.pilotTenants.includes(t));
  return {
    provider: "zadarma" as const,
    state: stored === "unavailable" ? "unavailable" : effective.mode,
    saved: !!saved,
    updatedAt: saved?.updatedAt ?? null,
    updatedBy: saved?.updatedBy ?? null,
    envDeclared,
    chosen,
    effective: { mode: effective.mode, modalities: effective.modalities, orderingCountries: effective.orderingCountries, partnerPublicUrl: effective.partnerPublicUrl, realActions: limits.realActions && effective.mode === "live", realActionTenants },
    limits: { mode: limits.mode, modalities: limits.modalities, orderingCountries: limits.orderingCountries, realActions: limits.realActions, pilotTenants: limits.pilotTenants },
    modalities: LINK_MODALITIES.map((id) => ({ id, label: MODALITY_LABELS[id], note: MODALITY_STATUS_NOTE[id], envAllows: limits.modalities.includes(id), chosen: chosen.modalities.includes(id), effective: effective.modalities.includes(id) })),
    collaborations: COLLABORATIONS.map((id) => ({ id, label: COLLABORATION_LABELS[id] })),
    countries: Object.keys(DIAL_PREFIX).map((code) => ({
      code,
      name: COUNTRY_NAMES[code] ?? code,
      lockedReason: LOCKED_COUNTRIES[code] ?? null,
      envAllows: !(code in LOCKED_COUNTRIES) && limits.orderingCountries.includes(code),
      chosen: chosen.orderingCountries.includes(code),
      effective: effective.orderingCountries.includes(code),
    })),
    capabilities: [
      { id: "voice", label: "Voz", available: limits.mode !== "off", note: "Según la licencia de cada empresa." },
      { id: "whatsapp", label: "WhatsApp AI", available: limits.mode !== "off", note: "Según la licencia de cada empresa." },
      { id: "pbx", label: "Centralita", available: limits.mode !== "off", note: "Según la licencia de cada empresa." },
      { id: "sms", label: "SMS", available: limits.mode !== "off" && env.ZADARMA_SMS_ENABLED === "1", note: "Cerrado mientras no se active en el entorno (ZADARMA_SMS_ENABLED)." },
      { id: "reseller", label: "Alta de cuentas (distribuidor)", available: limits.partnerCredentials, note: "Necesita las credenciales de distribuidor en el entorno." },
    ],
    // Solo «configurado sí/no»: los valores viven en las variables del servidor o en la bóveda de cada empresa
    credentials: [
      { id: "partner", label: "Credenciales de distribuidor", configured: limits.partnerCredentials, where: "Variables del servidor" },
      { id: "claim_channel", label: "Canal firmado para reservar cuentas", configured: (env.SUPPORT_JWT_SECRET ?? "").length >= 32, where: "Variables del servidor" },
      { id: "tenant_keys", label: "Claves de la cuenta de cada empresa", configured: null, where: "Bóveda de cada empresa (no se consultan desde aquí)" },
    ],
  };
}

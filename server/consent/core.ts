/**
 * CAP-07 · Registro de consentimientos de formularios (núcleo puro, sin base de datos ni red).
 *
 * Reglas:
 *  - Cada casilla MOSTRADA genera un hecho independiente (dada o no): finalidad, versión exacta del texto, fecha, origen,
 *    idioma y huella de IP. La prueba no depende del texto actual del formulario.
 *  - Los textos se versionan (`consent_texts`): al cambiar el texto nace una versión nueva; las anteriores no se editan
 *    ni se borran.
 *  - Retirar un consentimiento no borra nada: marca la fecha, el canal y quién (historial inmutable en `consent_events`).
 *  - Puede usarse un consentimiento solo si hay un registro DADO sin retirada Y la empresa abrió ese destino
 *    (política): todos los destinos están cerrados de serie.
 *  - La conservación de la prueba es una política configurable. Sin duración decidida (`retentionMonths = null`) no se
 *    calcula ninguna fecha límite y NADA se purga: la duración la valida Dirección, no se impone aquí.
 */
import crypto from "node:crypto";

export const CONSENT_PURPOSES = ["privacy", "marketing_email", "analytics"] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];
export const PURPOSE_LABEL_ES: Record<ConsentPurpose, string> = {
  privacy: "Tratamiento de la solicitud (privacidad)",
  marketing_email: "Novedades comerciales por correo",
  analytics: "Medición y analítica",
};

/** Destinos que pueden leer un consentimiento. Todos cerrados por defecto. */
export const CONSENT_DESTINATIONS = ["newsletter", "analytics"] as const;
export type ConsentDestination = (typeof CONSENT_DESTINATIONS)[number];
/** Qué finalidad autoriza cada destino. */
export const DESTINATION_PURPOSE: Record<ConsentDestination, ConsentPurpose> = { newsletter: "marketing_email", analytics: "analytics" };

export type WithdrawChannel = "email_link" | "ficha" | "api";
export type ConsentAction = "given" | "not_given" | "withdrawn";

export interface ConsentText {
  id: number;
  purpose: ConsentPurpose;
  locale: string;
  version: number;
  text: string;
  hash: string;
  createdAt: number;
  createdBy: string;
}

export interface ConsentRecord {
  id: number;
  tenantId: string;
  /** Huella del correo normalizado + empresa: permite cruzar sin exponer el correo en exportaciones. */
  subjectHash: string;
  email: string;
  leadId: number | null;
  purpose: ConsentPurpose;
  textId: number;
  textVersion: number;
  given: boolean;
  givenAt: number | null;
  withdrawnAt: number | null;
  withdrawnChannel: WithdrawChannel | null;
  withdrawnBy: string | null;
  /** `form:<página>:<bloque>` */
  source: string;
  locale: string;
  ipHash: string | null;
  createdAt: number;
  /** Fecha límite de conservación según la política vigente al registrar; null = sin plazo decidido. */
  retainUntil: number | null;
}

export interface ConsentEvent {
  id: number;
  recordId: number;
  action: ConsentAction;
  channel: string;
  actor: string;
  at: number;
}

export interface ConsentPolicy {
  /** Meses de conservación de la prueba; null = pendiente de validación de Dirección (no se calcula plazo ni se purga). */
  retentionMonths: number | null;
  /** Destinos abiertos por la empresa. Vacío de serie. */
  destinations: Record<ConsentDestination, boolean>;
}
export const DEFAULT_POLICY: ConsentPolicy = { retentionMonths: null, destinations: { newsletter: false, analytics: false } };
export const POLICY_SETTING_KEY = "consent_registry_policy";
export const RETENTION_MAX_MONTHS = 240;

/** Lee la política guardada; cualquier valor raro vuelve al valor cerrado por defecto (nunca abre un destino por error). */
export function parsePolicy(raw: unknown): ConsentPolicy {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      return structuredClone(DEFAULT_POLICY);
    }
  }
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const m = o.retentionMonths;
  const retentionMonths = typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= RETENTION_MAX_MONTHS ? m : null;
  const d = (o.destinations && typeof o.destinations === "object" ? o.destinations : {}) as Record<string, unknown>;
  return { retentionMonths, destinations: { newsletter: d.newsletter === true, analytics: d.analytics === true } };
}

export class ConsentInputError extends Error {}

/** Valida una política que envía un operador (estricta: rechaza lo desconocido en vez de ignorarlo). */
export function validatePolicyInput(raw: unknown): ConsentPolicy {
  if (!raw || typeof raw !== "object") throw new ConsentInputError("Política no válida");
  const o = raw as Record<string, unknown>;
  const m = o.retentionMonths;
  if (m !== null && m !== undefined && !(typeof m === "number" && Number.isInteger(m) && m >= 1 && m <= RETENTION_MAX_MONTHS))
    throw new ConsentInputError(`La conservación debe estar entre 1 y ${RETENTION_MAX_MONTHS} meses, o quedar sin decidir`);
  const d = (o.destinations ?? {}) as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!(CONSENT_DESTINATIONS as readonly string[]).includes(k)) throw new ConsentInputError(`Destino desconocido: ${k.slice(0, 40)}`);
  for (const k of CONSENT_DESTINATIONS) if (d[k] !== undefined && typeof d[k] !== "boolean") throw new ConsentInputError(`El destino ${k} debe ser sí o no`);
  return { retentionMonths: (m as number | null | undefined) ?? null, destinations: { newsletter: d.newsletter === true, analytics: d.analytics === true } };
}

/** Fecha límite de conservación (UTC, meses naturales) o null si Dirección aún no fijó la duración. */
export function retainUntil(policy: ConsentPolicy, at: number): number | null {
  if (policy.retentionMonths === null) return null;
  const d = new Date(at);
  d.setUTCMonth(d.getUTCMonth() + policy.retentionMonths);
  return d.getTime();
}

export const normalizeEmail = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const e = raw.trim().toLowerCase();
  return e.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) ? e : null;
};
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
export const subjectHash = (tenantId: string, email: string) => sha256(`consent-subject:${tenantId}:${email}`);
/** Texto tal como se guarda: sin caracteres de control, recortado. */
export const cleanConsentText = (t: string) => t.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 600);

/** ¿Hay consentimiento vigente de esa finalidad? Un registro dado y sin retirada; un «no» posterior NO revoca uno anterior, solo la retirada lo hace. */
export function hasValidConsent(records: readonly ConsentRecord[], purpose: ConsentPurpose): boolean {
  return records.some((r) => r.purpose === purpose && r.given && r.withdrawnAt === null);
}

/** Lo que pueden leer la newsletter o la medición: consentimiento vigente Y destino abierto por la empresa. */
export function consentAllowsDestination(records: readonly ConsentRecord[], destination: ConsentDestination, policy: ConsentPolicy): boolean {
  if (policy.destinations[destination] !== true) return false;
  return hasValidConsent(records, DESTINATION_PURPOSE[destination]);
}

// ─── Enlace de baja por correo ────────────────────────────────────────────────
// `<id del registro>.<firma>`; la firma incluye la empresa: un enlace de otra empresa no vale. No caduca (una baja debe funcionar siempre).
const TOKEN_RE = /^(\d{1,12})\.([A-Za-z0-9_-]{32})$/;
const mac = (secret: string, tenantId: string, id: number) => crypto.createHmac("sha256", secret).update(`consent-withdraw:${tenantId}:${id}`).digest("base64url").slice(0, 32);
export function withdrawToken(recordId: number, tenantId: string, secret: string): string {
  if (!Number.isSafeInteger(recordId) || recordId <= 0) throw new Error("Registro no válido");
  if (secret.length < 32) throw new Error("Secreto demasiado corto");
  return `${recordId}.${mac(secret, tenantId, recordId)}`;
}
export function verifyWithdrawToken(token: unknown, tenantId: string, secrets: readonly string[]): number | null {
  if (typeof token !== "string") return null;
  const m = TOKEN_RE.exec(token.trim());
  if (!m) return null;
  const id = Number(m[1]);
  for (const s of secrets) {
    if (s.length < 32) continue;
    const want = Buffer.from(mac(s, tenantId, id));
    const got = Buffer.from(m[2]);
    if (want.length === got.length && crypto.timingSafeEqual(want, got)) return id;
  }
  return null;
}

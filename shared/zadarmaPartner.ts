/**
 * Programa de socios del proveedor de telefonía (modelo principal desde 15/12/2026): la empresa se registra ella misma con el
 * enlace de socio de Big Elephant y contrata directamente con el proveedor. Este fichero define SOLO la forma de la configuración
 * y reglas puras. Ningún valor comercial vive aquí (el repositorio es público): el enlace, el porcentaje, las condiciones de
 * liquidación, los umbrales de retirada y el estado del contrato se guardan cifrados en el registro (plano de control).
 *
 * Reglas que no se saltan:
 *  - El enlace de socio NO da permisos de API de distribuidor: solo atribuye el registro.
 *  - Una cuenta que ya existía no genera comisión sin confirmación expresa (ver shared/zadarmaEconomics.ts, atribución).
 *  - Nunca se automatizan retiradas de saldo: aquí solo se informa de si se alcanza un umbral.
 *  - El distribuidor oficial está APLAZADO: `official_reseller` solo documenta los requisitos; no abre ninguna función.
 */
import { CURRENCIES, isCurrency, isDate, type Currency } from "./zadarmaEconomics";

export const PARTNER_MODELS = ["partner_program", "official_reseller"] as const;
export type PartnerModel = (typeof PARTNER_MODELS)[number];
export const PARTNER_MODEL_LABELS: Record<PartnerModel, string> = {
  partner_program: "Programa de socios (enlace personalizado y contratación directa del cliente)",
  official_reseller: "Distribuidor oficial (aplazado)",
};

export const CONTRACT_STATES = ["none", "negotiating", "signed", "active", "suspended", "ended"] as const;
export type ContractState = (typeof CONTRACT_STATES)[number];
export const CONTRACT_STATE_LABELS: Record<ContractState, string> = {
  none: "Sin contrato",
  negotiating: "En negociación",
  signed: "Firmado",
  active: "Vigente",
  suspended: "Suspendido",
  ended: "Terminado",
};

export const RECONCILIATION_STATES = ["not_started", "in_progress", "reconciled", "discrepancy"] as const;
export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];
export const RECONCILIATION_LABELS: Record<ReconciliationState, string> = {
  not_started: "Sin empezar",
  in_progress: "En curso",
  reconciled: "Conciliado",
  discrepancy: "Con diferencias",
};

export const WITHDRAWAL_METHODS = ["paypal", "transfer"] as const;
export type WithdrawalMethod = (typeof WITHDRAWAL_METHODS)[number];
export const WITHDRAWAL_LABELS: Record<WithdrawalMethod, string> = { paypal: "PayPal", transfer: "Transferencia" };

/** Lo que se guarda cifrado. Todo es opcional hasta que Dirección lo confirme con el proveedor. */
export interface PartnerProgramDoc {
  model: PartnerModel;
  /** Enlace personalizado de registro de socio. NUNCA se muestra completo en pantallas de lectura. */
  referralUrl: string | null;
  /** Día en que una persona de Dirección comprobó en el panel del proveedor que ese enlace es el propio y registra con atribución. Sin esta fecha el enlace NO se entrega. Cambiar el enlace la borra. */
  referralVerifiedOn: string | null;
  /** Porcentaje contractual en puntos básicos (100 = 1 %). */
  commissionBps: number | null;
  /** La comisión se paga mientras el cliente siga recargando. */
  commissionLifetime: boolean | null;
  /** Condiciones de liquidación tal como las confirme el proveedor (texto libre). */
  settlementTerms: string | null;
  currency: Currency;
  /** Umbral mínimo de retirada por método, en unidades menores. */
  withdrawalMinMinor: Record<WithdrawalMethod, number | null>;
  contract: { state: ContractState; reference: string | null; signedOn: string | null };
  /** Requisitos del distribuidor oficial (aplazado): solo informativos. */
  resellerRequirements: { cnmcRegistered: boolean | null; minMonthlyMinor: number | null };
  reconciliation: { state: ReconciliationState; checkedOn: string | null; note: string | null };
}

export const emptyPartnerDoc = (): PartnerProgramDoc => ({
  model: "partner_program",
  referralUrl: null,
  referralVerifiedOn: null,
  commissionBps: null,
  commissionLifetime: null,
  settlementTerms: null,
  currency: "EUR",
  withdrawalMinMinor: { paypal: null, transfer: null },
  contract: { state: "none", reference: null, signedOn: null },
  resellerRequirements: { cnmcRegistered: null, minMonthlyMinor: null },
  reconciliation: { state: "not_started", checkedOn: null, note: null },
});

const REFERRAL_HOSTS = ["zadarma.com", "www.zadarma.com", "my.zadarma.com"];

/** Solo https, solo el dominio del proveedor, sin credenciales y sin espacios. */
export function validReferralUrl(url: string): boolean {
  if (!url || url.length > 500 || /\s/.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && REFERRAL_HOSTS.includes(u.hostname) && !u.username && !u.password && !u.hash;
  } catch {
    return false;
  }
}

/** Para pantallas de lectura: dominio y los 4 últimos caracteres. Nunca el enlace entero. */
export function maskReferral(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.hostname}/…${url.slice(-4)}`;
  } catch {
    return "…";
  }
}

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const minor = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000_000 ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const day = (v: unknown): string | null => (typeof v === "string" && isDate(v) ? v : null);
const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T => ((list as readonly string[]).includes(String(v)) ? (v as T) : fallback);

/** Lectura tolerante: lo desconocido se descarta, nunca se confía en lo guardado. */
export function parsePartnerDoc(raw: unknown): PartnerProgramDoc {
  const o = (typeof raw === "string" ? JSON.parse(raw) : (raw ?? {})) as Record<string, any>;
  const d = emptyPartnerDoc();
  const url = typeof o.referralUrl === "string" && validReferralUrl(o.referralUrl) ? o.referralUrl : null;
  return {
    model: oneOf(PARTNER_MODELS, o.model, d.model),
    referralUrl: url,
    referralVerifiedOn: url ? day(o.referralVerifiedOn) : null,
    commissionBps: typeof o.commissionBps === "number" && Number.isInteger(o.commissionBps) && o.commissionBps >= 0 && o.commissionBps <= 10_000 ? o.commissionBps : null,
    commissionLifetime: bool(o.commissionLifetime),
    settlementTerms: str(o.settlementTerms, 2000),
    currency: typeof o.currency === "string" && isCurrency(o.currency) ? o.currency : d.currency,
    withdrawalMinMinor: { paypal: minor(o.withdrawalMinMinor?.paypal), transfer: minor(o.withdrawalMinMinor?.transfer) },
    contract: { state: oneOf(CONTRACT_STATES, o.contract?.state, "none"), reference: str(o.contract?.reference, 120), signedOn: day(o.contract?.signedOn) },
    resellerRequirements: { cnmcRegistered: bool(o.resellerRequirements?.cnmcRegistered), minMonthlyMinor: minor(o.resellerRequirements?.minMonthlyMinor) },
    reconciliation: { state: oneOf(RECONCILIATION_STATES, o.reconciliation?.state, "not_started"), checkedOn: day(o.reconciliation?.checkedOn), note: str(o.reconciliation?.note, 300) },
  };
}

export interface ReadinessItem { id: string; label: string; ok: boolean; hint: string | null }
export interface PartnerReadiness {
  items: ReadinessItem[];
  /** Se puede entregar el enlace de registro a una empresa. */
  linkIssuable: boolean;
  /** Se puede estimar y liquidar comisión: contrato vigente y porcentaje declarado. */
  settlementReady: boolean;
}

const contractLive = (s: ContractState) => s === "signed" || s === "active";

export function partnerReadiness(doc: PartnerProgramDoc, currentRateBps: number | null): PartnerReadiness {
  const hasLink = doc.model === "partner_program" && !!doc.referralUrl && validReferralUrl(doc.referralUrl);
  const link = hasLink && !!doc.referralVerifiedOn;
  const items: ReadinessItem[] = [
    { id: "model", label: "Modelo: programa de socios", ok: doc.model === "partner_program", hint: doc.model === "official_reseller" ? "El distribuidor oficial está aplazado: no abre ninguna función." : null },
    { id: "referral", label: "Enlace de socio configurado", ok: hasLink, hint: hasLink ? null : "Sin enlace válido no se puede enviar a las empresas al registro." },
    { id: "referral_verified", label: "Enlace comprobado en el panel del proveedor", ok: link, hint: link ? null : "Comprueba en el panel del proveedor que es tu enlace propio y anota el día: sin comprobación no se entrega a ninguna empresa." },
    { id: "contract", label: "Contrato firmado o vigente", ok: contractLive(doc.contract.state), hint: contractLive(doc.contract.state) ? null : "La liquidación exige contrato: sin él no se debe esperar comisión." },
    { id: "commission", label: "Porcentaje contractual declarado", ok: doc.commissionBps !== null, hint: null },
    { id: "rate", label: "El porcentaje de cálculo coincide con el contractual", ok: doc.commissionBps !== null && currentRateBps !== null && doc.commissionBps === currentRateBps, hint: currentRateBps === null ? "No hay porcentaje de cálculo vigente en Comisiones." : null },
    { id: "terms", label: "Condiciones de liquidación anotadas", ok: !!doc.settlementTerms, hint: null },
    { id: "withdrawal", label: "Umbrales de retirada anotados", ok: doc.withdrawalMinMinor.paypal !== null || doc.withdrawalMinMinor.transfer !== null, hint: null },
  ];
  return { items, linkIssuable: link, settlementReady: contractLive(doc.contract.state) && doc.commissionBps !== null };
}

export interface WithdrawalOption { method: WithdrawalMethod; label: string; minMinor: number | null; reached: boolean | null }

/** Informativo: ¿el saldo pendiente de cobro alcanza el umbral de cada método? Nunca dispara ninguna retirada. */
export function withdrawalOptions(pendingMinor: number, doc: PartnerProgramDoc): WithdrawalOption[] {
  return WITHDRAWAL_METHODS.map((method) => {
    const min = doc.withdrawalMinMinor[method];
    return { method, label: WITHDRAWAL_LABELS[method], minMinor: min, reached: min === null ? null : pendingMinor >= min };
  });
}

/** Cambios entre dos versiones: solo los NOMBRES de los campos (la traza no guarda valores comerciales). */
export function changedFields(before: PartnerProgramDoc, after: PartnerProgramDoc): string[] {
  const keys = Object.keys(after) as Array<keyof PartnerProgramDoc>;
  return keys.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
}

export { CURRENCIES };

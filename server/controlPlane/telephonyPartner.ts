/**
 * Programa de socios del proveedor de telefonía en el plano de control: configuración PRIVADA cifrada (registro 0023), su vista
 * de lectura (el enlace nunca sale entero), la guardia de cambios y la entrega del enlace a una empresa.
 *
 * Los valores comerciales (enlace, porcentaje, condiciones, umbrales, contrato) solo existen cifrados en la base del registro y
 * en la memoria de este proceso. La traza (`telephony_audit`) guarda los NOMBRES de los campos cambiados, nunca los valores.
 */
import { z } from "zod";
import { decryptDsn, encryptDsn, type Keyring } from "../_core/tenantRegistry/crypto";
import { CURRENCIES, isDate, rateOn, summarize, type Attribution, type CommissionRate, type Entry } from "../../shared/zadarmaEconomics";
import {
  CONTRACT_STATES, PARTNER_MODELS, RECONCILIATION_STATES, changedFields, emptyPartnerDoc, maskReferral, parsePartnerDoc, partnerReadiness, validReferralUrl, withdrawalOptions,
  type PartnerProgramDoc,
} from "../../shared/zadarmaPartner";
import { TelephonyError, type AuditInput, type TelephonyStore } from "./telephonyStore";
import { readDoc } from "./telephonyProvider";

/** Datos autenticados adicionales del cifrado: un valor cifrado para otra cosa no descifra como esto. */
export const PARTNER_AAD = "telephony-partner:zadarma";

const date = z.string().refine(isDate, "fecha AAAA-MM-DD");
const minor = z.number().int().min(0).max(1_000_000_000).nullable();
export const partnerInput = z
  .object({
    model: z.enum(PARTNER_MODELS),
    /** `undefined` = conservar el actual; `null` = quitarlo; texto = sustituirlo. */
    referralUrl: z.string().trim().max(500).nullable().optional(),
    /** `undefined` = conservar (se borra si cambia el enlace); fecha = comprobado ese día en el panel del proveedor. */
    referralVerifiedOn: date.nullable().optional(),
    commissionBps: z.number().int().min(0).max(10_000).nullable(),
    commissionLifetime: z.boolean().nullable(),
    settlementTerms: z.string().trim().max(2000).nullable(),
    currency: z.enum(CURRENCIES),
    withdrawalMinMinor: z.object({ paypal: minor, transfer: minor }).strict(),
    contract: z.object({ state: z.enum(CONTRACT_STATES), reference: z.string().trim().max(120).nullable(), signedOn: date.nullable() }).strict(),
    resellerRequirements: z.object({ cnmcRegistered: z.boolean().nullable(), minMonthlyMinor: minor }).strict(),
    reconciliation: z.object({ state: z.enum(RECONCILIATION_STATES), checkedOn: date.nullable(), note: z.string().trim().max(300).nullable() }).strict(),
    expectedUpdatedAt: z.number().int().nonnegative().nullable(),
  })
  .strict();
export type PartnerInput = z.infer<typeof partnerInput>;

export interface LoadedPartner { doc: PartnerProgramDoc; updatedAt: number | null; updatedBy: string | null; unreadable: boolean }

export async function loadPartner(store: TelephonyStore, ring: Keyring): Promise<LoadedPartner> {
  const stored = await store.getPartnerCipher();
  if (!stored) return { doc: emptyPartnerDoc(), updatedAt: null, updatedBy: null, unreadable: false };
  try {
    return { doc: parsePartnerDoc(decryptDsn(stored.cipher, stored.keyId, PARTNER_AAD, ring)), updatedAt: stored.updatedAt, updatedBy: stored.updatedBy, unreadable: false };
  } catch {
    // Clave rotada o valor manipulado: no se inventa nada. Se puede volver a escribir la configuración completa.
    return { doc: emptyPartnerDoc(), updatedAt: stored.updatedAt, updatedBy: stored.updatedBy, unreadable: true };
  }
}

/** Valida y fusiona lo recibido con lo guardado (el enlace se conserva si no llega). */
export function mergePartner(current: PartnerProgramDoc, input: PartnerInput): PartnerProgramDoc {
  let referralUrl = current.referralUrl;
  if (input.referralUrl === null || input.referralUrl === "") referralUrl = null;
  else if (input.referralUrl !== undefined) {
    if (!validReferralUrl(input.referralUrl)) throw new TelephonyError("invalid_input", "El enlace de socio debe ser https y del dominio del proveedor, sin credenciales ni fragmentos.");
    referralUrl = input.referralUrl;
  }
  if ((input.contract.state === "signed" || input.contract.state === "active") && !input.contract.signedOn)
    throw new TelephonyError("invalid_input", "Un contrato firmado o vigente necesita la fecha de firma.");
  // Un enlace nuevo hay que volver a comprobarlo: la comprobación anterior no vale. Sin enlace no hay comprobación.
  const changed = referralUrl !== current.referralUrl;
  const referralVerifiedOn = !referralUrl ? null : input.referralVerifiedOn !== undefined ? input.referralVerifiedOn : changed ? null : current.referralVerifiedOn;
  return parsePartnerDoc({
    model: input.model, referralUrl, referralVerifiedOn, commissionBps: input.commissionBps, commissionLifetime: input.commissionLifetime, settlementTerms: input.settlementTerms || null,
    currency: input.currency, withdrawalMinMinor: input.withdrawalMinMinor,
    contract: { ...input.contract, reference: input.contract.reference || null }, resellerRequirements: input.resellerRequirements,
    reconciliation: { ...input.reconciliation, note: input.reconciliation.note || null },
  });
}

export async function savePartner(store: TelephonyStore, ring: Keyring, input: PartnerInput, actor: string): Promise<LoadedPartner> {
  const current = await loadPartner(store, ring);
  const next = mergePartner(current.doc, input);
  const changed = current.unreadable ? ["(reescritura completa)"] : changedFields(current.doc, next);
  const { cipher, keyId } = encryptDsn(JSON.stringify(next), PARTNER_AAD, ring);
  const saved = await store.savePartnerCipher({ cipher, keyId }, input.expectedUpdatedAt, { actor, action: "telephony.partner.update", details: { changed } });
  return { doc: next, updatedAt: saved.updatedAt, updatedBy: saved.updatedBy, unreadable: false };
}

export interface PartnerViewInput { loaded: LoadedPartner; entries: Entry[]; rates: CommissionRate[]; attributions: Attribution[]; history: unknown[]; today: string }

/** Lo que ve un operador con permiso: nunca el enlace entero. */
export function partnerView(i: PartnerViewInput) {
  const { doc } = i.loaded;
  const { totals } = summarize(i.entries, i.rates, i.attributions);
  const figures = totals.find((t) => t.currency === doc.currency) ?? null;
  const currentRate = rateOn(i.rates, i.today);
  const settlements = i.entries.filter((e) => e.kind === "settlement" && !e.voidedAt && e.currency === doc.currency).slice(0, 50);
  const { referralUrl, ...rest } = doc;
  return {
    provider: "zadarma" as const,
    saved: i.loaded.updatedAt !== null,
    unreadable: i.loaded.unreadable,
    updatedAt: i.loaded.updatedAt,
    updatedBy: i.loaded.updatedBy,
    program: { ...rest, referralConfigured: !!referralUrl, referralMasked: maskReferral(referralUrl) },
    readiness: partnerReadiness(doc, currentRate?.rateBps ?? null),
    figures,
    withdrawal: withdrawalOptions(Math.max(0, figures?.pendingMinor ?? 0), doc),
    settlements,
    history: i.history,
  };
}

/** Quien pide el enlace es el Core, en nombre de una empresa. Cierra ante cualquier duda. */
export async function issuePartnerLink(store: TelephonyStore, ring: Keyring, tenantId: string): Promise<{ url: string }> {
  const stored = await store.getConfig();
  const central = readDoc(stored);
  if (!stored || central.mode === "off" || !central.modalities.includes("partner_link"))
    throw new TelephonyError("conflict", "El registro con enlace de socio no está abierto.");
  const { doc, unreadable } = await loadPartner(store, ring);
  if (unreadable || doc.model !== "partner_program" || !doc.referralUrl || !doc.referralVerifiedOn || !validReferralUrl(doc.referralUrl))
    throw new TelephonyError("conflict", "El registro con enlace de socio no está abierto.");
  await store.appendAudit({ actor: "core:telephony", action: "telephony.partner.link_issued", tenantId, details: {} });
  return { url: doc.referralUrl };
}

/**
 * Datos de facturación de la primera compra suelta de módulos (cortesía o autorización expresa): solo empresas y
 * profesionales. El servidor valida de nuevo todo; aquí solo se decide si se puede confirmar.
 */
export interface ModuleBillingForm {
  legalName: string;
  taxId: string;
  line1: string;
  postalCode: string;
  city: string;
  country: string;
  billingEmail: string;
  terms: boolean;
  privacy: boolean;
}

export const emptyModuleBilling: ModuleBillingForm = { legalName: "", taxId: "", line1: "", postalCode: "", city: "", country: "ES", billingEmail: "", terms: false, privacy: false };

export interface ModuleBillingRequirements {
  termsVersion: string | null;
  privacyVersion: string | null;
}

/** Lo que se envía con la compra, o null si falta algo (sin condiciones publicadas no se puede aceptar nada). */
export function moduleBillingPayload(f: ModuleBillingForm, req: ModuleBillingRequirements) {
  const v = (x: string) => x.trim();
  if (!req.termsVersion || !f.terms || (req.privacyVersion && !f.privacy)) return null;
  if (v(f.legalName).length < 2 || v(f.taxId).length < 4 || v(f.line1).length < 3 || !v(f.city) || !/^[A-Za-z]{2}$/.test(v(f.country))) return null;
  const country = v(f.country).toUpperCase();
  if (country === "ES" && !/^\d{5}$/.test(v(f.postalCode))) return null;
  return {
    billing: { type: "business" as const, legalName: v(f.legalName), taxId: v(f.taxId), line1: v(f.line1), city: v(f.city), country, ...(v(f.postalCode) ? { postalCode: v(f.postalCode) } : {}), ...(v(f.billingEmail) ? { billingEmail: v(f.billingEmail) } : {}) },
    consents: { terms: true as const, termsVersion: req.termsVersion, ...(req.privacyVersion ? { privacy: true as const, privacyVersion: req.privacyVersion } : {}) },
  };
}

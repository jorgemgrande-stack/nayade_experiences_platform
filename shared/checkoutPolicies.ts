/**
 * Textos legales que se aceptan al pagar, en el idioma de quien compra (03/12/2026). La empresa configura UNA dirección
 * por texto (la del idioma principal); aquí se decide qué dirección se enlaza y se guarda. Puro.
 */
import type { CheckoutConfig } from "./checkoutExtras";

export const POLICY_KINDS = ["terms", "privacy", "cancellation"] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

/** Lo que vio el comprador de un texto: dirección enlazada, huella de la versión publicada y su idioma. */
export interface ShownPolicy {
  url: string;
  version: string;
  locale: string;
}

export const policyUrlOf = (cfg: CheckoutConfig, kind: PolicyKind): string =>
  kind === "terms" ? cfg.termsUrl : kind === "privacy" ? cfg.privacyUrl : cfg.cancellationUrl;

/** Ruta de la propia web de una dirección configurada; `null` si es de otro sitio (no se traduce ni se versiona). */
export function ownPolicyPath(url: string, origin: string): string | null {
  if (!url) return null;
  if (url.startsWith("/")) return url.split(/[?#]/)[0];
  try {
    const u = new URL(url);
    return u.host === new URL(origin).host ? u.pathname : null;
  } catch {
    return null;
  }
}

/** La dirección localizada con la misma forma que la configurada (absoluta o ruta). */
export function localizedPolicyUrl(configured: string, path: string): string {
  if (configured.startsWith("/")) return path;
  try {
    return new URL(path, configured).toString();
  } catch {
    return configured;
  }
}

/** La configuración con las direcciones que se enseñan a este comprador. */
export function withShownPolicies(cfg: CheckoutConfig, shown: Partial<Record<PolicyKind, ShownPolicy>>): CheckoutConfig {
  return {
    ...cfg,
    termsUrl: shown.terms?.url ?? cfg.termsUrl,
    privacyUrl: shown.privacy?.url ?? cfg.privacyUrl,
    cancellationUrl: shown.cancellation?.url ?? cfg.cancellationUrl,
  };
}

/** ¿El comprador vio otra versión distinta de la publicada ahora? Lo que no envía (cliente antiguo) no se compara. */
export function policiesChanged(seen: Partial<Record<PolicyKind, string>> | undefined, current: Partial<Record<PolicyKind, ShownPolicy>>): boolean {
  return POLICY_KINDS.some((k) => !!seen?.[k] && seen[k] !== current[k]?.version);
}

import { trpc } from "@/lib/trpc";
import type { CheckoutConfig } from "@shared/checkoutExtras";
import { localizedPolicyUrl, ownPolicyPath, POLICY_KINDS, policyUrlOf, withShownPolicies, type PolicyKind, type ShownPolicy } from "@shared/checkoutPolicies";

/**
 * Textos legales de la casilla del pago en el idioma de quien compra: la dirección que se enlaza y la versión que se está
 * enseñando (viaja al pagar). Un texto de otro sitio, o sin resolver, se enlaza tal como está configurado.
 */
export function useShownPolicies(cfg: CheckoutConfig, locale: string) {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const paths = POLICY_KINDS.map((k) => ownPolicyPath(policyUrlOf(cfg, k), origin));
  const options = (path: string | null) => [{ path: path ?? "/", policyLocale: locale }, { enabled: !!path, staleTime: 60_000, retry: false }] as const;
  const terms = trpc.public.getPageAlternates.useQuery(...options(paths[0]));
  const privacy = trpc.public.getPageAlternates.useQuery(...options(paths[1]));
  const cancellation = trpc.public.getPageAlternates.useQuery(...options(paths[2]));
  const results = [terms, privacy, cancellation];
  const shown: Partial<Record<PolicyKind, ShownPolicy>> = {};
  const seen: Partial<Record<PolicyKind, string>> = {};
  POLICY_KINDS.forEach((kind, i) => {
    const policy = paths[i] ? (results[i].data as { policy?: ShownPolicy | null } | undefined)?.policy : null;
    if (!policy) return;
    shown[kind] = { ...policy, url: localizedPolicyUrl(policyUrlOf(cfg, kind), policy.url) };
    seen[kind] = policy.version;
  });
  return {
    cfg: withShownPolicies(cfg, shown),
    seen,
    /** Aún no se sabe qué enlace enseñar: la casilla espera. */
    loading: results.some((r, i) => !!paths[i] && r.isLoading),
  };
}

/**
 * Alta pública de una aportación voluntaria: valida el importe y los datos EN EL SERVIDOR, registra la aportación (pendiente)
 * y abre la sesión de pago en la cuenta de la empresa. El dinero se da por recibido solo con el evento firmado del webhook.
 */
import { TRPCError } from "@trpc/server";
import { getTenantIdOrDefault, isMultiTenant } from "../_core/tenant";
import { getTrustedBaseUrl } from "../_core/publicUrl";
import { getSystemSetting } from "../config";
import { attachSubscriptionSession, closeSubscriptionIntent, insertSubscription } from "../contributionSubscriptionsDb";
import { attachContributionSession, CONTRIBUTION_MAX_CENTS, CONTRIBUTION_MIN_CENTS, formatEuro, insertContribution, markContributionClosed, newContributionReference, type ContributionLocale } from "../contributionsDb";
import { connectConfigState } from "./config";
import { activeConnectConfig } from "./activeConfig";
import { realPaymentsDeps } from "./runtime";
import { startContributionCheckout } from "./service";
import { stripeAvailableForPublic, translatePaymentsError } from "./publicApi";

/** Rutas de vuelta por idioma (páginas Studio editables): alemán en la raíz, español bajo /es. */
export const CONTRIBUTION_PATHS: Record<ContributionLocale, { landing: string; thanks: string }> = {
  de: { landing: "/von-herzen", thanks: "/von-herzen-danke" },
  es: { landing: "/es/desde-el-corazon", thanks: "/es/gracias-de-corazon" },
};

export interface ContributionInput {
  amountCents: number;
  name: string;
  email: string;
  message?: string | null;
  locale: ContributionLocale;
  /** Aportación mensual (suscripción). Exige el ajuste de empresa encendido y la casilla expresa de confirmación. */
  recurring?: boolean;
  recurringConsent?: boolean;
}

/** ¿Se pueden recibir aportaciones ahora? (cuenta verificada y cobros en línea activados). Solo un sí/no. */
export async function contributionsAvailable(): Promise<boolean> {
  return stripeAvailableForPublic();
}

/** Ajuste de empresa que enciende la modalidad mensual (apagado por defecto). El servidor lo comprueba SIEMPRE al abrir un cobro mensual. */
export const CONTRIBUTIONS_MONTHLY_SETTING = "contributions_monthly_enabled";
export async function contributionsMonthlyEnabled(): Promise<boolean> {
  return (await getSystemSetting(CONTRIBUTIONS_MONTHLY_SETTING, "")).trim().toLowerCase() === "true";
}

export async function startContribution(input: ContributionInput): Promise<{ url: string }> {
  if (!isMultiTenant()) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Los cobros por empresa solo están disponibles en el modo multiempresa" });
  if (!Number.isInteger(input.amountCents) || input.amountCents < CONTRIBUTION_MIN_CENTS || input.amountCents > CONTRIBUTION_MAX_CENTS) {
    throw new TRPCError({ code: "BAD_REQUEST", message: input.locale === "de" ? "Bitte gib einen gültigen Betrag ein." : "Introduce un importe válido." });
  }
  if (input.recurring) {
    // Interruptor de empresa en el servidor: aunque el bloque muestre la opción, con el ajuste apagado se rechaza
    if (!(await contributionsMonthlyEnabled())) throw new TRPCError({ code: "PRECONDITION_FAILED", message: input.locale === "de" ? "Monatliche Beiträge sind derzeit nicht verfügbar." : "Las aportaciones mensuales no están disponibles por ahora." });
    if (input.recurringConsent !== true) throw new TRPCError({ code: "BAD_REQUEST", message: input.locale === "de" ? "Bitte bestätige den wiederkehrenden Beitrag." : "Confirma que aceptas el cobro mensual recurrente." });
  }
  const config = await activeConnectConfig();
  if (!config) throw new TRPCError({ code: "PRECONDITION_FAILED", message: connectConfigState().problem ?? "Los cobros con Stripe no están configurados" });
  const reference = newContributionReference();
  const message = input.message?.trim() ? input.message.trim() : null;
  if (input.recurring) await insertSubscription({ reference, amountCents: input.amountCents, locale: input.locale, name: input.name, email: input.email, message });
  else await insertContribution({ reference, amountCents: input.amountCents, locale: input.locale, name: input.name, email: input.email, message });
  const base = getTrustedBaseUrl();
  const paths = CONTRIBUTION_PATHS[input.locale];
  try {
    const r = await startContributionCheckout(realPaymentsDeps(getTenantIdOrDefault(), config), {
      reference,
      amountCents: input.amountCents,
      description: `${input.locale === "de" ? (input.recurring ? "Monatlicher freiwilliger Beitrag" : "Freiwilliger Beitrag") : input.recurring ? "Aportación voluntaria mensual" : "Aportación voluntaria"} · ${formatEuro(input.amountCents, input.locale)}${input.recurring ? (input.locale === "de" ? " / Monat" : " / mes") : ""}`,
      recurring: !!input.recurring,
      email: input.email,
      locale: input.locale,
      successUrl: `${base}${paths.thanks}`,
      cancelUrl: `${base}${paths.landing}?cancelado=1`,
    });
    if (input.recurring) await attachSubscriptionSession(reference, r.sessionId);
    else await attachContributionSession(reference, r.sessionId);
    return { url: r.url };
  } catch (e) {
    if (input.recurring) await closeSubscriptionIntent(reference, "failed").catch(() => undefined);
    else await markContributionClosed(reference, "failed").catch(() => undefined);
    return translatePaymentsError(e);
  }
}

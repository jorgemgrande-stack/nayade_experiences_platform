/**
 * ¿Tiene la empresa un contrato con condiciones personalizadas vigente (o programado)? Una sola regla para el catálogo
 * del panel y para la compra de complementos: la suscripción se modifica desde su acuerdo, nunca con una compra suelta.
 * Una compra suelta añadiría una partida en Stripe que el acuerdo retira en su siguiente sincronización y que la
 * suscripción interna rechaza (no concedería la licencia): por eso no se ofrece.
 */
import type { CrmStore } from "../crm/store";
import { isRecurring } from "./pricing";
import type { SubscriptionStore } from "./store";
import type { SubscriptionItem } from "./types";

/** Partidas recurrentes de un acuerdo, vigentes o programadas (las que se cierran antes de empezar no cuentan). */
export function hasLiveCustomTermItems(items: SubscriptionItem[], now: number): boolean {
  return items.some((i) => i.termsId != null && isRecurring(i.priceKind) && (i.effectiveTo === null ? true : i.effectiveTo > now && i.effectiveTo > i.effectiveFrom));
}

export interface CustomTermsDeps {
  crm: Pick<CrmStore, "list">;
  subscriptions: Pick<SubscriptionStore, "list" | "items">;
  now: () => number;
}

/** Empresa de la plataforma `tenantId` con alguna suscripción viva que tenga partidas de un acuerdo. */
export async function tenantHasCustomTerms(d: CustomTermsDeps, tenantId: string): Promise<boolean> {
  const company = (await d.crm.list("companies", { tenantId }, { limit: 2 }))[0] as { id: number } | undefined;
  if (!company) return false;
  const now = d.now();
  // Solo suscripciones de ESTA empresa y de esta plataforma (o aún sin plataforma): nunca las de otra
  const live = (await d.subscriptions.list({ companyId: company.id })).filter((s) => s.status !== "canceled" && s.companyId === company.id && (s.tenantId === tenantId || s.tenantId === null));
  for (const s of live) if (hasLiveCustomTermItems(await d.subscriptions.items(s.id), now)) return true;
  return false;
}

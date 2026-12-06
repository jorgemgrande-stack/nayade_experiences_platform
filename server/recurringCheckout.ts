/**
 * Enlace entre el pago de la tienda y los bonos en los que se elige la primera sesión (MORNING IMPULSE): traduce las comprobaciones
 * de `recurringSessionsDb` a avisos para quien compra y evita vender dos veces la última plaza.
 */
import { TRPCError } from "@trpc/server";
import { siteUiText } from "../shared/siteUiText";
import { getTenantIdOrDefault } from "./_core/tenant";
import { acquireCheckoutLock } from "./shopCheckoutRules";

type Item = { productId: number; variantId?: number; people: number; recurringStart?: number };
const linesOf = (items: Item[]) => items.map((i) => ({ productId: i.productId, variantId: i.variantId ?? null, people: i.people, start: i.recurringStart ?? null }));

async function asBuyerError(e: unknown, locale: string | undefined): Promise<never> {
  const rec = await import("./recurringSessionsDb");
  const t = siteUiText(locale ?? "es");
  if (e instanceof rec.RecurringStartRequired) throw new TRPCError({ code: "BAD_REQUEST", message: t.coRecurringPickStart });
  if (e instanceof rec.RecurringStartUnavailable) throw new TRPCError({ code: "BAD_REQUEST", message: t.coRecurringStartGone });
  if (e instanceof rec.RecurringPlanChanged) throw new TRPCError({ code: "BAD_REQUEST", message: t.coRecurringChanged });
  throw e;
}

/** Antes de crear un pedido nuevo: cada línea con calendario trae una primera sesión disponible. */
export async function assertChosenSessions(items: Item[], locale?: string): Promise<void> {
  const rec = await import("./recurringSessionsDb");
  try {
    await rec.planChosenLines(linesOf(items));
  } catch (e) {
    if (e instanceof rec.RecurringNotInstalled) return;
    await asBuyerError(e, locale);
  }
}

/**
 * Antes de abrir el pago: fija las fechas en las líneas, revalidando plazas en exclusión mutua. Si ya no están disponibles no se
 * cobra: el pedido recién creado se anula (uno reutilizado puede tener otra sesión de pago abierta y se deja como está).
 */
export async function fixSessionsOfOrder(i: { merchantOrder: string; items: Item[]; seen: Array<{ productId: number; variantId?: number | null; firstStartsAt: number }>; locale?: string; isNewOrder: boolean }): Promise<void> {
  const rec = await import("./recurringSessionsDb");
  const release = await acquireCheckoutLock(`recurring|${getTenantIdOrDefault()}`);
  try {
    await rec.snapshotRecurringPlans(i.merchantOrder, i.seen, Date.now(), linesOf(i.items));
  } catch (e) {
    if (e instanceof rec.RecurringNotInstalled) return;
    if (i.isNewOrder && (e instanceof rec.RecurringStartUnavailable || e instanceof rec.RecurringStartRequired)) {
      await (await import("./editionPurchaseDb")).cancelPendingOrder(i.merchantOrder);
    }
    await asBuyerError(e, i.locale);
  } finally {
    release();
  }
}

export async function assertNoStartChoiceNeeded(productId: number, variantId: number | null): Promise<void> {
  const rec = await import("./recurringSessionsDb");
  if (await rec.requiresStartChoice(productId, variantId).catch(() => false)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "Elige el día de tu primera sesión en la ficha del producto y paga desde el carrito." });
  }
}

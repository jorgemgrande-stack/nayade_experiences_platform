/**
 * domains.* — dominios propios de la empresa en curso (autoservicio del panel).
 *
 * Solo la administración (permiso settings.manage). La empresa sale SIEMPRE de la sesión (getTenantId) y el plano de
 * control decide todo lo demás: si el plan lo permite, si el dominio está libre, la verificación, el alta en el
 * proveedor y la activación (solo tras comprobar que la web responde por HTTPS). Fuera del modo multiempresa o sin el
 * canal con el plano de control, `status` lo indica y nada más está disponible.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { getTenantId, getTenantMode } from "../_core/tenant";
import { CommerceError, commerceClientFromEnv, type CommerceClient } from "../commerceClient";
import type { CustomDomainView, DomainsOverview } from "../../shared/customDomains";
import type { DomainSearchResult } from "../../shared/domainSearch";
import { registrantSchema, type DomainOrdersState, type DomainOrderView, type DomainQuote, type DomainRenewalView } from "../../shared/domainOrders";
import { getTrustedBaseUrl } from "../_core/publicUrl";
import { resolveSupportContact } from "../supportContact";

const TRPC_CODE: Record<number, TRPCError["code"]> = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 429: "TOO_MANY_REQUESTS", 503: "PRECONDITION_FAILED" };
const UNAVAILABLE = "La conexión de dominios propios no está disponible en este entorno";

const domainInput = z.object({ domain: z.string().trim().min(3).max(260) }).strict();

function client(): CommerceClient | null {
  if (getTenantMode() !== "multi") return null;
  const c = commerceClientFromEnv();
  return c && c.domains && c.addDomain && c.domainAction ? c : null;
}

async function reach<T>(fn: (c: Required<Pick<CommerceClient, "domains" | "addDomain" | "domainAction">>, tenantId: string) => Promise<T>): Promise<T> {
  const c = client();
  if (!c) throw new TRPCError({ code: "PRECONDITION_FAILED", message: UNAVAILABLE });
  try {
    return await fn(c as Required<Pick<CommerceClient, "domains" | "addDomain" | "domainAction">>, getTenantId());
  } catch (e) {
    if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
    throw e;
  }
}

const who = (u: { id: number | string; email?: string | null }) => `user:${u.id}`;

type OrderClient = Required<Pick<CommerceClient, "domainOrders" | "domainQuote" | "domainOrderCreate" | "domainOrderAction" | "domainRenewalAction">>;

/** Compra de dominios: la empresa sale de la sesión; el plano de control decide el precio, el cobro y el alta. */
async function orders<T>(fn: (c: OrderClient, tenantId: string) => Promise<unknown>): Promise<T> {
  const c = client();
  if (!c?.domainOrders || !c.domainQuote || !c.domainOrderCreate || !c.domainOrderAction || !c.domainRenewalAction) throw new TRPCError({ code: "PRECONDITION_FAILED", message: UNAVAILABLE });
  try {
    return (await fn(c as OrderClient, getTenantId())) as T;
  } catch (e) {
    if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
    throw e;
  }
}

const orderId = z.object({ id: z.number().int().positive() }).strict();
const orderAction = (action: "refresh" | "cancel" | "simulate-payment") =>
  adminProcedure.input(orderId).mutation(({ input }) => orders<DomainOrderView>((c, t) => c.domainOrderAction(t, input.id, action)));

export const domainsRouter = router({
  /** Estado completo (dominios, respaldo, principal y lo que permite el plan). `available:false` si no aplica aquí. */
  status: adminProcedure.query(async (): Promise<{ available: true; overview: DomainsOverview } | { available: false; reason: string }> => {
    if (!client()) return { available: false, reason: UNAVAILABLE };
    return { available: true, overview: (await reach((c, t) => c.domains(t))) as DomainsOverview };
  }),
  /** ¿Hay registrador configurado? Cualquier fallo (p. ej. plano de control anterior) cuenta como «no». */
  searchStatus: adminProcedure.query(async (): Promise<{ enabled: boolean }> => {
    const c = client();
    if (!c?.domainSearchStatus) return { enabled: false };
    const s = (await c.domainSearchStatus(getTenantId()).catch(() => null)) as { enabled?: unknown } | null;
    return { enabled: s?.enabled === true };
  }),
  /** Disponibilidad y tarifa del proveedor. Solo consulta: desde aquí no se compra nada. */
  search: adminProcedure.input(z.object({ term: z.string().trim().min(1).max(260) }).strict()).mutation(async ({ input }) => {
    const c = client();
    if (!c?.domainSearch) throw new TRPCError({ code: "PRECONDITION_FAILED", message: UNAVAILABLE });
    try {
      return (await c.domainSearch(getTenantId(), input)) as DomainSearchResult;
    } catch (e) {
      if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
      throw e;
    }
  }),
  /** Pedidos de la empresa y si la compra está abierta. Cualquier fallo (permiso, versión anterior) cuenta como «no». */
  orders: adminProcedure.query(async (): Promise<DomainOrdersState> => {
    const closed = { enabled: false, simulated: false, orders: [] };
    const c = client();
    if (!c?.domainOrders) return closed;
    const s = (await c.domainOrders(getTenantId()).catch(() => null)) as DomainOrdersState | null;
    // Con las altas apagadas siguen llegando los dominios ya registrados, para renovarlos
    if (!s || (s.enabled !== true && !s.orders?.length)) return closed;
    return { ...s, supportEmail: (await resolveSupportContact().catch(() => ({ email: null }))).email };
  }),
  quote: adminProcedure.input(domainInput).mutation(({ input }) => orders<DomainQuote>((c, t) => c.domainQuote(t, { domain: input.domain }))),
  buy: adminProcedure
    .input(
      z
        .object({
          orderKey: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
          domain: z.string().trim().min(3).max(260),
          expectedTotalCents: z.number().int().positive(),
          registrant: registrantSchema,
          acceptTerms: z.literal(true),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => orders<DomainOrderView>((c, t) => c.domainOrderCreate(t, { ...input, requestedBy: who(ctx.user), returnUrl: `${getTrustedBaseUrl()}/admin/configuracion/dominios` }))),
  /** Renovación del vencimiento vigente: la empresa paga; la renueva un operador. */
  payRenewal: adminProcedure
    .input(z.object({ id: z.number().int().positive(), expectedTotalCents: z.number().int().positive() }).strict())
    .mutation(({ ctx, input }) => orders<DomainRenewalView>((c, t) => c.domainRenewalAction(t, input.id, "pay", { expectedTotalCents: input.expectedTotalCents, requestedBy: who(ctx.user), returnUrl: `${getTrustedBaseUrl()}/admin/configuracion/dominios` }))),
  refreshRenewal: adminProcedure.input(orderId).mutation(({ input }) => orders<DomainRenewalView>((c, t) => c.domainRenewalAction(t, input.id, "refresh", {}))),
  simulateRenewalPayment: adminProcedure.input(orderId).mutation(({ input }) => orders<DomainRenewalView>((c, t) => c.domainRenewalAction(t, input.id, "simulate-payment", {}))),
  refreshOrder: orderAction("refresh"),
  cancelOrder: orderAction("cancel"),
  simulatePayment: orderAction("simulate-payment"),
  add: adminProcedure.input(domainInput).mutation(async ({ ctx, input }) => (await reach((c, t) => c.addDomain(t, { domain: input.domain, requestedBy: who(ctx.user) }))) as CustomDomainView),
  check: adminProcedure.input(domainInput).mutation(async ({ ctx, input }) => ((await reach((c, t) => c.domainAction(t, input.domain, "check", { requestedBy: who(ctx.user) }))) as { domain: CustomDomainView }).domain),
  /** Solo con la zona gestionada y tras confirmar: sustituye la web que hubiera en ese nombre. */
  replaceDns: adminProcedure.input(domainInput).mutation(async ({ ctx, input }) => ((await reach((c, t) => c.domainAction(t, input.domain, "replace-dns", { requestedBy: who(ctx.user) }))) as { domain: CustomDomainView }).domain),
  setPrimary: adminProcedure.input(domainInput).mutation(async ({ ctx, input }) => ((await reach((c, t) => c.domainAction(t, input.domain, "primary", { requestedBy: who(ctx.user) }))) as { overview: DomainsOverview }).overview),
  disconnect: adminProcedure.input(domainInput).mutation(async ({ ctx, input }) => ((await reach((c, t) => c.domainAction(t, input.domain, "disconnect", { requestedBy: who(ctx.user) }))) as { overview: DomainsOverview }).overview),
});

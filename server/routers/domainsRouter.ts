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
import type { DomainServicesState, DomainServiceView, Mailbox, MailQuote, MailRenewalView, TransferQuote } from "../../shared/domainServices";
import { MAIL_VIEWS, type MailResult } from "../../shared/mailAdmin";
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

/** Correo y traslados: la empresa sale de la sesión; todo lo decide el plano de control. */
async function service<T>(method: "GET" | "POST", path: string, body?: Record<string, unknown>): Promise<T> {
  const c = client();
  if (!c?.domainService) throw new TRPCError({ code: "PRECONDITION_FAILED", message: UNAVAILABLE });
  try {
    return (await c.domainService(getTenantId(), method, path, body)) as T;
  } catch (e) {
    if (e instanceof CommerceError) throw new TRPCError({ code: TRPC_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: e.message });
    throw e;
  }
}
const purchaseInput = { orderKey: z.string().regex(/^[A-Za-z0-9-]{8,64}$/), domain: z.string().trim().min(3).max(253), expectedTotalCents: z.number().int().positive(), acceptTerms: z.literal(true) };
const termsLocale = z.enum(["es", "de"]);
/** Correo y traslados guardan qué condiciones se aceptaron. */
const serviceInput = { ...purchaseInput, termsVersion: z.string().min(1).max(64), locale: termsLocale };
const buyBody = <T extends object>(input: T, user: { id: number | string }) => ({ ...input, requestedBy: who(user), returnUrl: `${getTrustedBaseUrl()}/admin/configuracion/dominios` });
const orderAction = (action: "refresh" | "cancel" | "simulate-payment") =>
  adminProcedure.input(orderId).mutation(({ input }) => orders<DomainOrderView>((c, t) => c.domainOrderAction(t, input.id, action)));

export const domainsRouter = router({
  /** Correo profesional y traslados. Cualquier fallo (permiso, versión anterior) cuenta como «no disponible». */
  services: adminProcedure.query(async (): Promise<DomainServicesState | null> => {
    const c = client();
    if (!c?.domainService) return null;
    return (await c.domainService(getTenantId(), "GET", "domain-services").catch(() => null)) as DomainServicesState | null;
  }),
  mailQuote: adminProcedure.input(domainInput.extend({ locale: termsLocale })).mutation(async ({ input }) => (await service<{ quote: MailQuote }>("POST", "domain-mail/quote", { domain: input.domain, locale: input.locale })).quote),
  mailBuy: adminProcedure.input(z.object(serviceInput).strict()).mutation(async ({ ctx, input }) => (await service<{ order: DomainServiceView }>("POST", "domain-mail/orders", buyBody(input, ctx.user))).order),
  transferQuote: adminProcedure.input(domainInput.extend({ locale: termsLocale })).mutation(async ({ input }) => (await service<{ quote: TransferQuote }>("POST", "domain-transfer/quote", { domain: input.domain, locale: input.locale })).quote),
  transferBuy: adminProcedure.input(z.object({ ...serviceInput, registrant: registrantSchema }).strict()).mutation(async ({ ctx, input }) => (await service<{ order: DomainServiceView }>("POST", "domain-transfer/orders", buyBody(input, ctx.user))).order),
  serviceAction: adminProcedure.input(z.object({ id: z.number().int().positive(), action: z.enum(["refresh", "cancel", "simulate-payment"]) }).strict()).mutation(async ({ input }) => (await service<{ order: DomainServiceView }>("POST", `domain-services/${input.id}/${input.action}`, {})).order),
  mailRenewal: adminProcedure
    .input(z.object({ id: z.number().int().positive(), action: z.enum(["pay", "refresh", "simulate-payment"]), expectedTotalCents: z.number().int().positive().optional() }).strict())
    .mutation(async ({ ctx, input }) => (await service<{ renewal: MailRenewalView }>("POST", `domain-services/${input.id}/renewal/${input.action}`, input.action === "pay" ? buyBody({ expectedTotalCents: input.expectedTotalCents }, ctx.user) : {})).renewal),
  transferAuthcode: adminProcedure.input(z.object({ id: z.number().int().positive(), code: z.string().min(4).max(64) }).strict()).mutation(async ({ input }) => (await service<{ order: DomainServiceView }>("POST", `domain-services/${input.id}/authcode`, { code: input.code })).order),
  mailDns: adminProcedure
    .input(z.object({ id: z.number().int().positive(), confirm: z.literal(true), records: z.array(z.object({ host: z.string().max(64), value: z.string().max(253), priority: z.number().int() }).strict()).max(10) }).strict())
    .mutation(async ({ input }) => (await service<{ order: DomainServiceView }>("POST", `domain-services/${input.id}/dns`, { confirm: true, records: input.records })).order),
  mailboxes: adminProcedure.input(z.object({ id: z.number().int().positive() }).strict()).query(({ input }) => service<{ mailboxes: Mailbox[]; limit: number }>("GET", `domain-services/${input.id}/mailboxes`)),
  createMailbox: adminProcedure.input(z.object({ id: z.number().int().positive(), account: z.string().min(1).max(40), password: z.string().min(8).max(35) }).strict()).mutation(({ input }) => service<Mailbox>("POST", `domain-services/${input.id}/mailboxes`, { account: input.account, password: input.password })),

  /** Gestión del correo contratado: la autorización por servicio y buzón la hace el plano de control. */
  mailView: adminProcedure
    .input(z.object({ id: z.number().int().positive(), view: z.enum(MAIL_VIEWS), account: z.string().max(40).optional(), date: z.string().max(19).optional() }).strict())
    .query(({ input: { id, ...body } }) => service<unknown>("POST", `domain-services/${id}/mail/view`, body)),
  mailAction: adminProcedure
    .input(z.object({ id: z.number().int().positive(), op: z.string().min(1).max(40), params: z.record(z.string(), z.unknown()), confirm: z.string().max(320).optional() }).strict())
    .mutation(({ ctx, input: { id, ...body } }) => service<{ result: MailResult }>("POST", `domain-services/${id}/mail/action`, { ...body, requestedBy: who(ctx.user) })),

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

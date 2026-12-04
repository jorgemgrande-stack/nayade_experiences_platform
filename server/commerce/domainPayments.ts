/**
 * Cobro de un pedido de dominio.
 *  - Real: cargo puntual de Big Elephant (nota de cobro → Checkout de Stripe → factura). Solo se da por pagado cuando
 *    la factura del cargo lo está, es decir, tras el webhook firmado.
 *  - Simulado: no hay Stripe; el pago se confirma con una acción marcada como simulada.
 */
import { DOMAIN_VAT_BP } from "../../shared/domainOrders";
import type { ChargeService } from "../invoicing/charges";
import type { ChargePaymentService } from "../invoicing/chargePayments";
import { customerOf, type CompanyFiscal } from "../invoicing/rules";
import { DomainOrderError, type OrderPayments } from "./domainOrders";

export const SIMULATED_PAID = "sim:paid:";

export function simulatedPayments(): OrderPayments {
  return {
    precheck: async () => undefined,
    start: async (r) => ({ ref: `sim:${r.id}`, url: null }),
    state: async (o) => (o.paymentRef?.startsWith(SIMULATED_PAID) ? "paid" : "pending"),
  };
}

export interface BillingPaymentsDeps {
  charges: Pick<ChargeService, "create" | "approve">;
  links: Pick<ChargePaymentService, "paymentLink">;
  /** Factura de un cargo (null si no existe). */
  invoiceOfCharge: (chargeId: number) => Promise<{ paymentStatus: string } | null>;
  /** La única empresa de facturación del espacio, o null. */
  companyOfTenant: (tenantId: string) => Promise<number | null>;
  company: (id: number) => Promise<CompanyFiscal | null>;
  /** Dominios activos de la empresa: solo ahí puede volver el pago. */
  tenantDomains: (tenantId: string) => Promise<string[]>;
  now?: () => number;
}

export function billingPayments(d: BillingPaymentsDeps): OrderPayments {
  async function companyId(tenantId: string): Promise<number> {
    const id = await d.companyOfTenant(tenantId);
    const company = id ? await d.company(id) : null;
    if (!id || !company || customerOf(company).problems.length) {
      throw new DomainOrderError(409, "fiscal_data", "Para comprar necesitamos los datos de facturación completos de tu empresa en España. Escríbenos y los revisamos.");
    }
    return id;
  }

  async function checkReturn(tenantId: string, returnUrl: string | null): Promise<string> {
    let back: URL | null = null;
    try {
      back = new URL(returnUrl ?? "");
    } catch {
      back = null;
    }
    const domains = (await d.tenantDomains(tenantId)).map((x) => x.toLowerCase());
    if (!back || back.protocol !== "https:" || !domains.includes(back.hostname.toLowerCase())) throw new DomainOrderError(400, "invalid_request", "La dirección de vuelta no es de esta empresa");
    return back.toString();
  }

  return {
    precheck: async (tenantId) => void (await companyId(tenantId)),
    async start(r, returnUrl) {
      const back = await checkReturn(r.tenantId, returnUrl);
      const actor = `domains:${r.requestedBy}`.slice(0, 120);
      const { charge } = await d.charges.create(
        {
          idempotencyKey: `domain:${r.tenantId}:${r.key}`.slice(0, 120),
          companyId: await companyId(r.tenantId),
          kind: "extraordinary",
          concept: r.concept,
          amountCents: r.netCents,
          taxRateBp: DOMAIN_VAT_BP,
          dueDate: new Date((d.now ?? Date.now)()).toISOString().slice(0, 10),
          method: "payment_link",
          billingRef: r.billingRef,
        },
        actor,
      );
      await d.charges.approve(charge.id, actor);
      const link = await d.links.paymentLink(charge.id, actor, { successUrl: back, cancelUrl: back, notice: r.notice });
      return { ref: `charge:${charge.id}`, url: link.url };
    },
    async state(o) {
      const m = /^charge:(\d+)$/.exec(o.paymentRef ?? "");
      const invoice = m ? await d.invoiceOfCharge(Number(m[1])) : null;
      return invoice?.paymentStatus === "paid" ? "paid" : "pending";
    },
  };
}

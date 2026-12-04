/**
 * Renovación del correo profesional. NO depende de que las ventas estén abiertas: lo ya contratado se avisa, se cobra
 * y se renueva aunque no se pueda contratar más.
 *  - avisos a la empresa 30 y 15 días antes del vencimiento;
 *  - pago desde el panel hasta las 23:59 (Madrid) de 3 días antes; pasado, soporte y solo un operador lo reabre;
 *  - confirmado el pago, la renovación se envía al proveedor UNA vez. Rechazada → devolución; sin respuesta clara →
 *    revisión (la resuelve un operador, nunca se reenvía sola). Un registro por vencimiento.
 */
import { withVat } from "../../shared/domainOrders";
import type { MailRenewalStatus, MailRenewalView } from "../../shared/domainServices";
import type { RegistrationOutcome } from "../controlPlane/dinahostingOutcome";
import { ATTEMPT_TIMEOUT_MS, DomainOrderError, oneYearAfter, providerDebit, type OrderPayments } from "./domainOrders";
import { DAY_MS, deadlineOf, NOTICE_DAYS, validUntil } from "./domainRenewals";
import type { DomainService, DomainServiceStore, ServicesProvider } from "./domainServices";

export interface MailRenewal {
  id: number;
  serviceId: number;
  tenantId: string;
  domain: string;
  simulated: boolean;
  expiresAt: number;
  netCents: number;
  status: MailRenewalStatus;
  notice30At: number | null;
  notice15At: number | null;
  paymentRef: string | null;
  paymentUrl: string | null;
  paidAt: number | null;
  attemptedAt: number | null;
  newExpiresAt: number | null;
  resolvedBy: string | null;
  reopenedAt: number | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export type NewMailRenewal = Pick<MailRenewal, "serviceId" | "tenantId" | "domain" | "simulated" | "expiresAt" | "netCents" | "createdAt">;
export type MailRenewalPatch = Partial<Pick<MailRenewal, "status" | "notice30At" | "notice15At" | "paymentRef" | "paymentUrl" | "paidAt" | "attemptedAt" | "newExpiresAt" | "resolvedBy" | "reopenedAt">>;

export interface MailRenewalStore {
  /** El registro de ese vencimiento; lo crea si no existe. */
  open(r: NewMailRenewal): Promise<MailRenewal>;
  get(id: number): Promise<MailRenewal | null>;
  list(f?: { tenantId?: string; serviceId?: number; statuses?: MailRenewalStatus[] }): Promise<MailRenewal[]>;
  update(id: number, expectedVersion: number, patch: MailRenewalPatch, now: number): Promise<MailRenewal | null>;
}

export class MemoryMailRenewalStore implements MailRenewalStore {
  rows: MailRenewal[] = [];
  async open(r: NewMailRenewal) {
    let row = this.rows.find((x) => x.serviceId === r.serviceId && x.expiresAt === r.expiresAt);
    if (!row) {
      row = { ...r, id: this.rows.length + 1, status: "upcoming", notice30At: null, notice15At: null, paymentRef: null, paymentUrl: null, paidAt: null, attemptedAt: null, newExpiresAt: null, resolvedBy: null, reopenedAt: null, updatedAt: r.createdAt, version: 1 };
      this.rows.push(row);
    }
    return structuredClone(row);
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }
  async list(f: { tenantId?: string; serviceId?: number; statuses?: MailRenewalStatus[] } = {}) {
    return this.rows.filter((r) => (!f.tenantId || r.tenantId === f.tenantId) && (!f.serviceId || r.serviceId === f.serviceId) && (!f.statuses || f.statuses.includes(r.status))).sort((a, b) => b.id - a.id).map((r) => structuredClone(r));
  }
  async update(id: number, expectedVersion: number, patch: MailRenewalPatch, now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.version !== expectedVersion) return null;
    Object.assign(r, patch, { updatedAt: now, version: r.version + 1 });
    return structuredClone(r);
  }
}

export interface MailRenewalNotice {
  tenantId: string;
  renewalId: number;
  domain: string;
  days: (typeof NOTICE_DAYS)[number];
  expiresAt: number;
  deadline: number;
  totalCents: number;
  simulated: boolean;
}

export type MailRenewalAlert = "paid_not_renewed" | "renewed" | "review" | "refund_required" | "lapsed" | "no_notice";

export interface MailRenewalDeps {
  services: DomainServiceStore;
  renewals: MailRenewalStore;
  payments: (simulated: boolean) => OrderPayments;
  /** El proveedor de lo ya contratado, con independencia de que las ventas estén abiertas. `null`: no disponible. */
  provider: (simulated: boolean) => ServicesProvider | null;
  notify: (n: MailRenewalNotice) => Promise<boolean>;
  alert: (kind: MailRenewalAlert, r: MailRenewal) => Promise<void>;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

export function createMailRenewals(d: MailRenewalDeps) {
  const now = d.now ?? Date.now;
  const open = (r: MailRenewal) => r.status === "upcoming" || r.status === "awaiting_payment";
  const canPay = (r: MailRenewal) => open(r) && now() <= (r.reopenedAt ? validUntil(r.expiresAt) : deadlineOf(r.expiresAt));
  const alert = (kind: MailRenewalAlert, r: MailRenewal) => d.alert(kind, r).catch(() => d.log?.("domain_alert_failed", { mailRenewal: r.id }));

  const view = (r: MailRenewal): MailRenewalView => ({
    id: r.id,
    status: r.status,
    expiresAt: r.expiresAt,
    deadline: r.reopenedAt ? validUntil(r.expiresAt) : deadlineOf(r.expiresAt),
    amount: withVat(r.netCents),
    paymentUrl: r.status === "awaiting_payment" && canPay(r) ? r.paymentUrl : null,
    canPay: canPay(r),
    contactSupport: open(r) && !canPay(r) && now() <= validUntil(r.expiresAt),
  });

  async function change(r: MailRenewal, patch: MailRenewalPatch): Promise<MailRenewal> {
    return (await d.renewals.update(r.id, r.version, patch, now())) ?? (await d.renewals.get(r.id))!;
  }

  /** Renovación hecha: la nueva caducidad pasa al servicio. */
  async function done(r: MailRenewal, newExpiresAt: number, by: string): Promise<MailRenewal> {
    const next = await d.renewals.update(r.id, r.version, { status: "renewed", newExpiresAt, resolvedBy: by }, now());
    if (!next) return (await d.renewals.get(r.id))!;
    const s = await d.services.get(r.serviceId);
    if (s && s.expiresAt === r.expiresAt) await d.services.update(s.id, s.version, { expiresAt: newExpiresAt }, now());
    await alert("renewed", next);
    return next;
  }

  /** Pagada: se envía la renovación una sola vez. */
  async function renew(r: MailRenewal): Promise<MailRenewal> {
    const provider = d.provider(r.simulated);
    if (!provider) {
      await alert("paid_not_renewed", r);
      return r;
    }
    // El cambio de estado es el cerrojo: solo quien lo consigue envía la orden
    const locked = await d.renewals.update(r.id, r.version, { status: "renewing", attemptedAt: now() }, now());
    if (!locked) return (await d.renewals.get(r.id))!;
    const outcome = await provider.renewMail(locked.domain).catch((): RegistrationOutcome => "uncertain");
    d.log?.("mail_renewal_outcome", { renewal: locked.id, outcome });
    if (outcome === "success") return done(locked, oneYearAfter(locked.expiresAt), "proveedor");
    const next = await change(locked, { status: outcome === "rejected" ? "refund_required" : "review" });
    await alert(next.status === "refund_required" ? "refund_required" : "review", next);
    return next;
  }

  async function advance(r: MailRenewal): Promise<MailRenewal> {
    if (r.status === "awaiting_payment" || (r.status === "lapsed" && r.paymentRef)) {
      if ((await d.payments(r.simulated).state(r)) !== "paid") return r;
      const paid = await d.renewals.update(r.id, r.version, { status: "paid", paidAt: now() }, now());
      return paid ? renew(paid) : (await d.renewals.get(r.id))!;
    }
    // Pagada sin enviar (proveedor no disponible entonces)
    if (r.status === "paid") return renew(r);
    if (r.status === "renewing" && now() - (r.attemptedAt ?? r.updatedAt) > ATTEMPT_TIMEOUT_MS) {
      const next = await change(r, { status: "review" });
      await alert("review", next);
      return next;
    }
    return r;
  }

  async function notices(r: MailRenewal): Promise<void> {
    if (!open(r) || now() > deadlineOf(r.expiresAt)) return;
    const left = (r.expiresAt - now()) / DAY_MS;
    const days = left <= 15 ? 15 : left <= 30 ? 30 : null;
    if (days === null || (days === 15 ? r.notice15At : r.notice30At)) return;
    const sent = await d.notify({ tenantId: r.tenantId, renewalId: r.id, domain: r.domain, days, expiresAt: r.expiresAt, deadline: deadlineOf(r.expiresAt), totalCents: withVat(r.netCents).totalCents, simulated: r.simulated }).catch(() => false);
    if (!sent) return void (await alert("no_notice", r));
    await change(r, days === 15 ? { notice15At: now() } : { notice30At: now() });
  }

  async function cycle(s: DomainService): Promise<void> {
    for (const r of await d.renewals.list({ serviceId: s.id })) await advance(r);
    const fresh = await d.services.get(s.id);
    if (!fresh || fresh.expiresAt === null || fresh.expiresAt - now() > NOTICE_DAYS[0] * DAY_MS) return;
    const r = await d.renewals.open({ serviceId: fresh.id, tenantId: fresh.tenantId, domain: fresh.domain, simulated: fresh.simulated, expiresAt: fresh.expiresAt, netCents: fresh.renewalNetCents, createdAt: now() });
    if (open(r) && now() > validUntil(r.expiresAt)) {
      const next = await d.renewals.update(r.id, r.version, { status: "lapsed" }, now());
      if (next) await alert("lapsed", next);
      return;
    }
    await notices(r);
  }

  async function current(tenantId: string, serviceId: number): Promise<MailRenewal> {
    const s = await d.services.get(serviceId);
    if (!s || s.tenantId !== tenantId || s.kind !== "mail" || s.expiresAt === null) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
    const r = (await d.renewals.list({ serviceId })).find((x) => x.expiresAt === s.expiresAt);
    if (!r) throw new DomainOrderError(409, "invalid_state", "Todavía no toca renovar el correo.");
    return r;
  }

  async function operatorRenewal(id: number, status: MailRenewalStatus) {
    const r = await d.renewals.get(id);
    if (!r) throw new DomainOrderError(404, "not_found", "Renovación no encontrada");
    if (r.status !== status) throw new DomainOrderError(409, "invalid_state", "La renovación no está en ese estado");
    return r;
  }

  return {
    /** Vista de la renovación vigente de cada servicio de una empresa. */
    async currentFor(services: DomainService[], tenantId: string): Promise<Map<number, MailRenewalView>> {
      const rows = await d.renewals.list({ tenantId });
      const out = new Map<number, MailRenewalView>();
      for (const s of services) {
        // La del vencimiento vigente o, si se renovó hace poco o quedó sin resolver, la última
        const r = rows.find((x) => x.serviceId === s.id && x.expiresAt === s.expiresAt) ?? rows.find((x) => x.serviceId === s.id && x.status !== "renewed");
        if (r) out.set(s.id, view(r));
      }
      return out;
    },
    async sweep(): Promise<void> {
      for (const s of await d.services.list({ statuses: ["active"] })) {
        if (s.kind !== "mail") continue;
        try {
          await cycle(s);
        } catch (e) {
          d.log?.("mail_renewal_failed", { service: s.id, error: e instanceof Error ? e.name : "error" });
        }
      }
    },
    async pay(tenantId: string, serviceId: number, i: { expectedTotalCents: number; requestedBy: string; returnUrl: string | null }): Promise<MailRenewalView> {
      const r = await advance(await current(tenantId, serviceId));
      if (!open(r)) return view(r);
      if (!canPay(r)) throw new DomainOrderError(409, "renewal_closed", "El plazo para pagar la renovación ha terminado. Contacta con soporte.");
      if (withVat(r.netCents).totalCents !== i.expectedTotalCents) throw new DomainOrderError(409, "price_changed", "El precio ha cambiado. Vuelve a consultarlo antes de confirmar.");
      const provider = d.provider(r.simulated);
      if (!provider) throw new DomainOrderError(503, "provider_unavailable", "Ahora mismo no se puede renovar. Contacta con soporte.");
      // No se cobra una renovación que hoy no se podría pagar al proveedor
      const cost = await provider.mailPriceCents("renew").catch(() => null);
      if (cost === null || (await provider.balanceCents().catch(() => 0)) < providerDebit(cost)) throw new DomainOrderError(503, "provider_unavailable", "Ahora mismo no se puede renovar. Hemos avisado al equipo.");
      const payments = d.payments(r.simulated);
      await payments.precheck(tenantId);
      // Siempre la misma clave por vencimiento: repetir no crea otro cargo
      const pay = await payments.start(
        { id: r.id, tenantId, key: `mail-renew:${r.serviceId}:${r.expiresAt}`, concept: `Renovación del correo profesional de ${r.domain} (12 meses)`, netCents: r.netCents, billingRef: `domain:mail-renewal:${r.id}`, notice: `Renovación del correo de ${r.domain} durante 12 meses. Importe con IVA incluido. Se tramita al confirmarse el pago.`, requestedBy: i.requestedBy },
        i.returnUrl,
      );
      return view(await change(r, { status: "awaiting_payment", paymentRef: pay.ref, paymentUrl: pay.url }));
    },
    async refresh(tenantId: string, serviceId: number) {
      return view(await advance(await current(tenantId, serviceId)));
    },
    /** Solo en registros simulados. */
    async simulatePayment(tenantId: string, serviceId: number) {
      let r = await current(tenantId, serviceId);
      if (!r.simulated) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
      if (r.status !== "awaiting_payment") return view(r);
      r = await change(r, { paymentRef: `sim:paid:${r.id}` });
      return view(await advance(r));
    },
    operatorList: () => d.renewals.list(),
    /** El operador permite pagar de nuevo un plazo cerrado (sin garantizar la renovación). */
    async reopen(id: number, actor: string) {
      const r = await d.renewals.get(id);
      if (!r) throw new DomainOrderError(404, "not_found", "Renovación no encontrada");
      if (!open(r) || canPay(r) || now() > validUntil(r.expiresAt)) throw new DomainOrderError(409, "invalid_state", "Esta renovación no se puede reabrir");
      return change(r, { reopenedAt: now(), resolvedBy: actor.slice(0, 120) });
    },
    /** Revisión resuelta: el operador vio en el proveedor que SÍ se renovó. */
    async confirmRenewed(id: number, newExpiresAt: number, actor: string) {
      const r = await operatorRenewal(id, "review");
      if (newExpiresAt < r.expiresAt + 300 * DAY_MS) throw new DomainOrderError(400, "invalid_date", "La nueva caducidad debe ser al menos un año posterior a la anterior");
      return done(r, newExpiresAt, actor.slice(0, 120));
    },
    /** Revisión resuelta: NO se renovó; hay que devolver el importe. */
    async confirmNotRenewed(id: number, actor: string) {
      return change(await operatorRenewal(id, "review"), { status: "refund_required", resolvedBy: actor.slice(0, 120) });
    },
  };
}

export type MailRenewals = ReturnType<typeof createMailRenewals>;

/**
 * Renovación de los dominios registrados. NO depende de que las altas estén abiertas: un dominio ya registrado se avisa,
 * se cobra y se gestiona aunque la compra esté apagada. La renovación en el registrador la hace SIEMPRE un operador; aquí:
 *  - avisos a la empresa 30 y 15 días antes del vencimiento;
 *  - pago desde «Mi dominio» hasta las 23:59 (Madrid) de `RENEWAL_MARGIN_DAYS` días antes; pagado → «pendiente de
 *    renovación». Pasado el plazo y mientras el dominio siga vigente: soporte, y solo un operador puede reabrir el pago;
 *  - el operador renueva y anota la nueva fecha. Un registro por vencimiento: no se cobra ni se renueva dos veces.
 *  - tras cada alta real se desactiva la autorrenovación del registrador y se verifica; mientras no conste, se reintenta
 *    y queda pendiente del operador.
 */
import { withVat, type DomainRenewalStatus, type DomainRenewalView } from "../../shared/domainOrders";
import type { DomainAutorenew } from "../controlPlane/dinahostingAutorenew";
import { DomainOrderError, type DomainOrder, type DomainOrderStore, type OrderPayments } from "./domainOrders";

export const DAY_MS = 86_400_000;
export const NOTICE_DAYS = [30, 15] as const;
/** Días antes del vencimiento en que se cierra el pago, para que el operador llegue a renovar. */
export const RENEWAL_MARGIN_DAYS = 3;
/** Sin verificar, la autorrenovación se vuelve a intentar como mucho cada 15 minutos (el registrador limita el ritmo). */
export const AUTORENEW_RETRY_MS = 15 * 60_000;
export const AUTORENEW_ACTOR = "Big Elephant (API de Dinahosting)";

export interface DomainRenewal {
  id: number;
  orderId: number;
  tenantId: string;
  domain: string;
  simulated: boolean;
  /** Vencimiento que se renueva. */
  expiresAt: number;
  netCents: number;
  status: DomainRenewalStatus;
  notice30At: number | null;
  notice15At: number | null;
  paymentRef: string | null;
  paymentUrl: string | null;
  paidAt: number | null;
  newExpiresAt: number | null;
  renewedBy: string | null;
  reopenedAt: number | null;
  reopenedBy: string | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export type NewDomainRenewal = Pick<DomainRenewal, "orderId" | "tenantId" | "domain" | "simulated" | "expiresAt" | "netCents" | "createdAt">;
export type DomainRenewalPatch = Partial<Pick<DomainRenewal, "status" | "notice30At" | "notice15At" | "paymentRef" | "paymentUrl" | "paidAt" | "newExpiresAt" | "renewedBy" | "reopenedAt" | "reopenedBy">>;

export interface DomainRenewalStore {
  /** El registro de ese vencimiento; lo crea si no existe. */
  open(r: NewDomainRenewal): Promise<DomainRenewal>;
  get(id: number): Promise<DomainRenewal | null>;
  list(f?: { tenantId?: string; orderId?: number }): Promise<DomainRenewal[]>;
  update(id: number, expectedVersion: number, patch: DomainRenewalPatch, now: number): Promise<DomainRenewal | null>;
}

export class MemoryDomainRenewalStore implements DomainRenewalStore {
  rows: DomainRenewal[] = [];
  async open(r: NewDomainRenewal) {
    let row = this.rows.find((x) => x.orderId === r.orderId && x.expiresAt === r.expiresAt);
    if (!row) {
      row = { ...r, id: this.rows.length + 1, status: "upcoming", notice30At: null, notice15At: null, paymentRef: null, paymentUrl: null, paidAt: null, newExpiresAt: null, renewedBy: null, reopenedAt: null, reopenedBy: null, updatedAt: r.createdAt, version: 1 };
      this.rows.push(row);
    }
    return structuredClone(row);
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }
  async list(f: { tenantId?: string; orderId?: number } = {}) {
    return this.rows
      .filter((r) => (!f.tenantId || r.tenantId === f.tenantId) && (!f.orderId || r.orderId === f.orderId))
      .sort((a, b) => b.id - a.id)
      .map((r) => structuredClone(r));
  }
  async update(id: number, expectedVersion: number, patch: DomainRenewalPatch, now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.version !== expectedVersion) return null;
    Object.assign(r, patch, { updatedAt: now, version: r.version + 1 });
    return structuredClone(r);
  }
}

export interface RenewalNotice {
  tenantId: string;
  renewalId: number;
  domain: string;
  days: (typeof NOTICE_DAYS)[number];
  expiresAt: number;
  deadline: number;
  totalCents: number;
  simulated: boolean;
}

export type RenewalAlert = "renewal_paid" | "renewal_lapsed" | "renewal_no_notice";

export interface DomainRenewalDeps {
  orders: DomainOrderStore;
  renewals: DomainRenewalStore;
  /** El cobro lo decide cada registro: un dominio simulado nunca llega a Stripe. */
  payments: (simulated: boolean) => OrderPayments;
  /** Devuelve true si el aviso quedó entregado a la bandeja de salida. */
  notify: (n: RenewalNotice) => Promise<boolean>;
  alert: (kind: RenewalAlert, r: DomainRenewal) => Promise<void>;
  /** Sin él, la desactivación la comprueba y anota un operador. */
  autorenew?: DomainAutorenew | null;
  /** No se ha podido desactivar y verificar: tarea del operador. */
  autorenewPending?: (o: DomainOrder) => Promise<void>;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

const MADRID = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const wall = (ms: number) => {
  const p = Object.fromEntries(MADRID.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
};
/** Las 23:59:59 de Madrid del día de calendario de `ms`, desplazado `days` días. */
function endOfMadridDay(ms: number, days = 0): number {
  const local = new Date(wall(ms));
  const target = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + days, 23, 59, 59);
  return target - (wall(target) - target);
}

/** Último momento para pagar: las 23:59 de Madrid, 3 días de calendario antes del vencimiento. */
export const deadlineOf = (expiresAt: number) => endOfMadridDay(expiresAt, -RENEWAL_MARGIN_DAYS);
/** El dominio se da por vigente hasta el final de su día de vencimiento. */
export const validUntil = (expiresAt: number) => endOfMadridDay(expiresAt);

export function createDomainRenewals(d: DomainRenewalDeps) {
  const now = d.now ?? Date.now;

  const open = (r: DomainRenewal) => r.status === "upcoming" || r.status === "awaiting_payment";
  const canPay = (r: DomainRenewal) => open(r) && now() <= (r.reopenedAt ? validUntil(r.expiresAt) : deadlineOf(r.expiresAt));

  const view = (r: DomainRenewal): DomainRenewalView => {
    const late = r.status === "paid" && !r.reopenedAt && r.paidAt !== null && r.paidAt > deadlineOf(r.expiresAt);
    return {
      id: r.id,
      status: r.status,
      expiresAt: r.expiresAt,
      deadline: r.reopenedAt ? validUntil(r.expiresAt) : deadlineOf(r.expiresAt),
      amount: withVat(r.netCents),
      paymentUrl: r.status === "awaiting_payment" && canPay(r) ? r.paymentUrl : null,
      canPay: canPay(r),
      contactSupport: (open(r) && !canPay(r) && now() <= validUntil(r.expiresAt)) || late,
      late,
    };
  };
  const alert = (kind: RenewalAlert, r: DomainRenewal) => d.alert(kind, r).catch(() => d.log?.("domain_alert_failed", { renewal: r.id }));

  async function change(r: DomainRenewal, patch: DomainRenewalPatch): Promise<DomainRenewal> {
    return (await d.renewals.update(r.id, r.version, patch, now())) ?? (await d.renewals.get(r.id))!;
  }

  /** Pago confirmado → pendiente de renovación manual, avisando al operador una sola vez. */
  async function checkPayment(r: DomainRenewal): Promise<DomainRenewal> {
    if (!r.paymentRef || (r.status !== "awaiting_payment" && r.status !== "lapsed")) return r;
    if ((await d.payments(r.simulated).state({ paymentRef: r.paymentRef })) !== "paid") return r;
    const next = await d.renewals.update(r.id, r.version, { status: "paid", paidAt: now() }, now());
    if (!next) return (await d.renewals.get(r.id))!;
    await alert("renewal_paid", next);
    return next;
  }

  async function notices(r: DomainRenewal): Promise<void> {
    // Con el plazo cerrado no se manda un aviso para pagar
    if (!open(r) || now() > deadlineOf(r.expiresAt)) return;
    const left = (r.expiresAt - now()) / DAY_MS;
    // Si la primera pasada llega con 15 días o menos, solo el aviso de 15
    const days = left <= 15 ? 15 : left <= 30 ? 30 : null;
    if (days === null || (days === 15 ? r.notice15At : r.notice30At)) return;
    const sent = await d
      .notify({ tenantId: r.tenantId, renewalId: r.id, domain: r.domain, days, expiresAt: r.expiresAt, deadline: deadlineOf(r.expiresAt), totalCents: withVat(r.netCents).totalCents, simulated: r.simulated })
      .catch(() => false);
    if (!sent) return void (await alert("renewal_no_notice", r));
    await change(r, days === 15 ? { notice15At: now() } : { notice30At: now() });
  }

  const attempts = new Map<number, number>();
  /** Alta real sin la autorrenovación verificada: desactivarla, releer y anotarlo. Devuelve si consta desactivada. */
  async function secureAutorenew(order: DomainOrder): Promise<boolean> {
    if (order.simulated || order.status !== "registered") return false;
    if (order.autorenewOffAt !== null) return true;
    if (!d.autorenew || now() - (attempts.get(order.id) ?? -Infinity) < AUTORENEW_RETRY_MS) return false;
    attempts.set(order.id, now());
    if ((await d.autorenew.ensureOff(order.domain)) !== "off") {
      await d.autorenewPending?.(order).catch(() => d.log?.("domain_alert_failed", { order: order.id }));
      return false;
    }
    const fresh = await d.orders.get(order.id);
    if (!fresh) return false;
    if (fresh.autorenewOffAt !== null) return true;
    return Boolean(await d.orders.update(fresh.id, fresh.version, { autorenewOffAt: now(), autorenewOffBy: AUTORENEW_ACTOR }, now()));
  }

  async function advance(order: DomainOrder): Promise<void> {
    if (order.status !== "registered") return;
    await secureAutorenew(order);
    if (order.expiresAt === null) return;
    // Pagos de vencimientos anteriores (p. ej. confirmados tarde) que sigan abiertos
    for (const r of await d.renewals.list({ orderId: order.id })) await checkPayment(r);
    if (order.expiresAt - now() > NOTICE_DAYS[0] * DAY_MS) return;
    const r = await d.renewals.open({ orderId: order.id, tenantId: order.tenantId, domain: order.domain, simulated: order.simulated, expiresAt: order.expiresAt, netCents: order.renewalNetCents, createdAt: now() });
    if (open(r) && now() > validUntil(r.expiresAt)) {
      const next = await d.renewals.update(r.id, r.version, { status: "lapsed" }, now());
      if (next) await alert("renewal_lapsed", next);
      return;
    }
    await notices(r);
  }

  /** El registro del vencimiento vigente de un pedido de esa empresa. */
  async function current(tenantId: string, orderId: number): Promise<DomainRenewal> {
    const order = await d.orders.get(orderId);
    if (!order || order.tenantId !== tenantId || order.expiresAt === null) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
    const r = (await d.renewals.list({ orderId })).find((x) => x.expiresAt === order.expiresAt);
    if (!r) throw new DomainOrderError(409, "invalid_state", "Todavía no toca renovar este dominio.");
    return checkPayment(r);
  }

  async function registeredOrder(orderId: number): Promise<DomainOrder> {
    const o = await d.orders.get(orderId);
    if (!o || o.status !== "registered") throw new DomainOrderError(409, "invalid_state", "El dominio no consta como registrado");
    return o;
  }

  return {
    secureAutorenew,
    /** Vista de la renovación vigente de cada pedido de una empresa. */
    async currentFor(orders: DomainOrder[], tenantId: string): Promise<Map<number, DomainRenewalView>> {
      const rows = await d.renewals.list({ tenantId });
      const out = new Map<number, DomainRenewalView>();
      for (const o of orders) {
        const r = rows.find((x) => x.orderId === o.id && x.expiresAt === o.expiresAt);
        if (r) out.set(o.id, view(r));
      }
      return out;
    },
    async sweep(): Promise<void> {
      for (const order of await d.orders.list({ statuses: ["registered"] })) {
        try {
          await advance(order);
        } catch (e) {
          d.log?.("domain_renewal_failed", { order: order.id, error: e instanceof Error ? e.name : "error" });
        }
      }
    },
    /** La empresa paga la renovación: abre (o reutiliza) el cargo de ese vencimiento. */
    async pay(tenantId: string, orderId: number, i: { expectedTotalCents: number; requestedBy: string; returnUrl: string | null }): Promise<DomainRenewalView> {
      const r = await current(tenantId, orderId);
      if (r.status === "paid" || r.status === "renewed") return view(r);
      if (!canPay(r)) throw new DomainOrderError(409, "renewal_closed", "El plazo para pagar la renovación ha terminado. Contacta con soporte.");
      if (withVat(r.netCents).totalCents !== i.expectedTotalCents) throw new DomainOrderError(409, "price_changed", "El precio ha cambiado. Vuelve a consultarlo antes de confirmar.");
      const payments = d.payments(r.simulated);
      await payments.precheck(tenantId);
      // Siempre la misma clave por vencimiento: repetir no crea otro cargo
      const pay = await payments.start(
        {
          id: r.id,
          tenantId,
          key: `renew:${r.orderId}:${r.expiresAt}`,
          concept: `Renovación del dominio ${r.domain} (1 año)`,
          netCents: r.netCents,
          billingRef: `domain:renewal:${r.id}`,
          notice: `Renovación de ${r.domain} durante 1 año. Importe con IVA incluido. La renovación se tramita tras el pago.`,
          requestedBy: i.requestedBy,
        },
        i.returnUrl,
      );
      return view(await change(r, { status: "awaiting_payment", paymentRef: pay.ref, paymentUrl: pay.url }));
    },
    async refresh(tenantId: string, orderId: number) {
      return view(await current(tenantId, orderId));
    },
    /** Solo en modo simulado (lo comprueba quien llama): confirma el pago sin cobrar. */
    async simulatePayment(tenantId: string, orderId: number) {
      let r = await current(tenantId, orderId);
      if (!r.simulated) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
      if (r.status !== "awaiting_payment") return view(r);
      r = await change(r, { paymentRef: `sim:paid:${r.id}` });
      return view(await checkPayment(r));
    },
    operatorList: async () => (await d.renewals.list()).map((r) => ({ ...r, deadline: deadlineOf(r.expiresAt), closed: open(r) && !canPay(r) && now() <= validUntil(r.expiresAt), late: view(r).late })),
    /** El operador comprobó que aún está a tiempo y vuelve a permitir el pago. No promete la renovación. */
    async reopen(id: number, actor: string) {
      const r = await d.renewals.get(id);
      if (!r) throw new DomainOrderError(404, "not_found", "Renovación no encontrada");
      if (!open(r) || canPay(r)) throw new DomainOrderError(409, "invalid_state", "Esta renovación no tiene el plazo cerrado");
      if (now() > validUntil(r.expiresAt)) throw new DomainOrderError(409, "invalid_state", "El dominio ya ha vencido");
      const next = await d.renewals.update(r.id, r.version, { reopenedAt: now(), reopenedBy: actor.slice(0, 120) }, now());
      if (!next) throw new DomainOrderError(409, "conflict", "La renovación ha cambiado: vuelve a cargarla");
      return next;
    },
    /** El operador ya renovó en el registrador y anota la nueva caducidad. */
    async markRenewed(id: number, newExpiresAt: number, actor: string) {
      const r = await d.renewals.get(id);
      if (!r) throw new DomainOrderError(404, "not_found", "Renovación no encontrada");
      if (r.status !== "paid") throw new DomainOrderError(409, "invalid_state", r.status === "renewed" ? "Este vencimiento ya consta como renovado" : "El cliente no ha pagado esta renovación");
      if (newExpiresAt < r.expiresAt + 300 * DAY_MS) throw new DomainOrderError(400, "invalid_date", "La nueva caducidad debe ser al menos un año posterior a la anterior");
      // Primero el registro (cerrojo optimista); después la fecha del dominio
      const done = await d.renewals.update(r.id, r.version, { status: "renewed", newExpiresAt, renewedBy: actor.slice(0, 120) }, now());
      if (!done) throw new DomainOrderError(409, "conflict", "La renovación ha cambiado: vuelve a cargarla");
      const order = await d.orders.get(r.orderId);
      if (order && order.expiresAt === r.expiresAt) await d.orders.update(order.id, order.version, { expiresAt: newExpiresAt, expiryConfirmedAt: now() }, now());
      return done;
    },
    /** Fecha de caducidad vista por el operador en el registrador. */
    async confirmExpiry(orderId: number, expiresAt: number) {
      const o = await registeredOrder(orderId);
      if ((await d.renewals.list({ orderId })).some((r) => r.expiresAt === o.expiresAt && (r.status === "paid" || r.status === "awaiting_payment")))
        throw new DomainOrderError(409, "invalid_state", "Hay un pago de renovación en curso para la fecha actual");
      return d.orders.update(o.id, o.version, { expiresAt, expiryConfirmedAt: now() }, now());
    },
    /** El operador comprobó en el registrador que la autorrenovación está desactivada. */
    async confirmAutorenewOff(orderId: number, actor: string) {
      const o = await registeredOrder(orderId);
      return d.orders.update(o.id, o.version, { autorenewOffAt: now(), autorenewOffBy: actor.slice(0, 120) }, now());
    },
  };
}

export type DomainRenewals = ReturnType<typeof createDomainRenewals>;

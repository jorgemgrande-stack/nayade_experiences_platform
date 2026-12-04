/**
 * Centro de dominios: calcula las vistas y la cola «Requiere atención» a partir de los pedidos y servicios originales,
 * la facturación, el registro de dominios conectados y la última foto válida del proveedor. No copia datos y no ejecuta
 * ninguna orden en el proveedor: solo consulta. Lo único que guarda es quién resolvió cada incidencia, el umbral de
 * saldo y la foto del proveedor.
 */
import { registrableDomain } from "../../shared/customDomains";
import { withVat } from "../../shared/domainOrders";
import type { CenterBalance, CenterCompany, CenterConnection, CenterFilters, CenterHistoryEntry, CenterIncident, CenterItem, CenterPayment, CenterSummary, IncidentReason } from "../../shared/domainCenter";
import type { DomainOrder, DomainOrderStore } from "../commerce/domainOrders";
import { deadlineOf, type DomainRenewal, type DomainRenewalStore } from "../commerce/domainRenewals";
import type { DomainService, DomainServiceStore } from "../commerce/domainServices";
import type { MailRenewal, MailRenewalStore } from "../commerce/mailRenewals";

export const DAY_MS = 86_400_000;
export const DEFAULT_BALANCE_THRESHOLD_CENTS = 3000;
/** Cobrado y sin alta pasado este plazo: incidencia. */
export const PAID_NOT_REGISTERED_MS = 15 * 60_000;
/** Sin verificar la autorrenovación pasado este plazo desde el alta. */
export const AUTORENEW_GRACE_MS = 60 * 60_000;

export interface PaymentFacts {
  chargeId: number | null;
  invoiceId: number | null;
  paid: boolean;
  paidAt: number | null;
  totalCents: number | null;
}

/** Foto del registrador (solo lectura). */
export interface ProviderSnapshot {
  at: number;
  domains: Array<{ domain: string; expiresAt: number | null; autorenew: boolean | null }>;
}

/** Quién resolvió una incidencia y cómo era: se conserva aunque su causa desaparezca. */
export interface Resolution {
  at: number;
  by: string;
  note: string | null;
  incident: CenterIncident | null;
}

export interface CenterStateStore {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, now: number): Promise<void>;
  resolutions(): Promise<Map<string, Resolution>>;
  resolve(key: string, by: string, note: string | null, now: number, incident: CenterIncident | null): Promise<void>;
}

export class MemoryCenterStateStore implements CenterStateStore {
  values = new Map<string, unknown>();
  done = new Map<string, Resolution>();
  async get<T>(key: string) {
    return (structuredClone(this.values.get(key)) as T) ?? null;
  }
  async set(key: string, value: unknown) {
    this.values.set(key, structuredClone(value));
  }
  async resolutions() {
    return new Map(this.done);
  }
  async resolve(key: string, by: string, note: string | null, now: number, incident: CenterIncident | null) {
    if (!this.done.has(key)) this.done.set(key, { at: now, by, note, incident: structuredClone(incident) });
  }
}

export interface ProviderReader {
  balance(): Promise<{ totalCents: number; creditCents: number | null; vouchersCents: number | null }>;
  domains(): Promise<ProviderSnapshot["domains"]>;
}

export interface DomainCenterDeps {
  orders: DomainOrderStore | null;
  renewals: DomainRenewalStore | null;
  services: DomainServiceStore | null;
  mailRenewals: MailRenewalStore | null;
  state: CenterStateStore;
  provider: ProviderReader | null;
  payment: (paymentRef: string | null) => Promise<PaymentFacts | null>;
  company: (tenantId: string) => Promise<{ id: number; name: string } | null>;
  tenants: () => Promise<string[]>;
  /** Dominios propios conectados o conectándose (registro de empresas). */
  connections: (tenantId: string) => Promise<Array<{ domain: string; status: string; createdAt: number; activatedAt: number | null }>>;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

const INCIDENT_TEXT: Record<IncidentReason, { title: string; action: string; severity: CenterIncident["severity"] }> = {
  paid_not_registered: { title: "Cobrado y sin alta", action: "Comprueba el pedido y el registrador. No vuelvas a cobrar.", severity: "critical" },
  provider_rejected: { title: "El proveedor rechazó la operación", action: "Devuelve el importe en Stripe y anótalo en el pedido.", severity: "critical" },
  provider_uncertain: { title: "Resultado sin confirmar", action: "Consulta el estado en Dinahosting antes de repetir nada.", severity: "critical" },
  refund_pending: { title: "Devolución pendiente", action: "Devuelve el importe en Stripe, expide la rectificativa y anótalo.", severity: "critical" },
  renewal_paid_pending: { title: "Renovación pagada sin tramitar", action: "Renueva en Dinahosting y anota la nueva caducidad.", severity: "critical" },
  renewal_review: { title: "Renovación sin resultado confirmado", action: "Compruébala en Dinahosting y márcala como renovada o no renovada.", severity: "critical" },
  autorenew_unverified: { title: "Autorrenovación sin verificar", action: "Desactívala en Dinahosting y confírmalo.", severity: "important" },
  insufficient_balance: { title: "Saldo insuficiente para un pedido pagado", action: "Recarga el saldo en Dinahosting; el pedido se tramitará sin volver a cobrar.", severity: "critical" },
  low_balance: { title: "Saldo reseller bajo", action: "Recarga el saldo en Dinahosting.", severity: "important" },
  amount_mismatch: { title: "Importe incoherente", action: "Compara el pedido con la factura y el cobro de Stripe.", severity: "important" },
  expiry_mismatch: { title: "La caducidad no coincide", action: "Revisa la fecha en Dinahosting y anótala.", severity: "important" },
  missing_in_provider: { title: "El dominio no figura en Dinahosting", action: "Comprueba la cuenta reseller.", severity: "critical" },
  provider_without_company: { title: "Servicio en Dinahosting sin empresa asociada", action: "Identifica a quién pertenece.", severity: "important" },
};

export function createDomainCenter(d: DomainCenterDeps) {
  const now = d.now ?? Date.now;
  const log = d.log ?? (() => undefined);

  async function balance(): Promise<CenterBalance> {
    const saved = (await d.state.get<{ totalCents: number; creditCents: number | null; vouchersCents: number | null; checkedAt: number; failedAt: number | null }>("balance")) ?? null;
    const thresholdCents = (await d.state.get<number>("balance_threshold")) ?? DEFAULT_BALANCE_THRESHOLD_CENTS;
    return {
      totalCents: saved?.totalCents ?? null,
      creditCents: saved?.creditCents ?? null,
      vouchersCents: saved?.vouchersCents ?? null,
      checkedAt: saved?.checkedAt ?? null,
      failedAt: saved?.failedAt ?? null,
      thresholdCents,
      low: saved?.totalCents !== undefined && saved?.totalCents !== null && saved.totalCents < thresholdCents,
    };
  }

  /** Solo lectura. Si el proveedor no responde se conserva el último dato y se anota el fallo. */
  async function refreshProvider(): Promise<{ balance: boolean; domains: boolean }> {
    if (!d.provider) return { balance: false, domains: false };
    const result = { balance: false, domains: false };
    try {
      const b = await d.provider.balance();
      await d.state.set("balance", { ...b, checkedAt: now(), failedAt: null }, now());
      result.balance = true;
    } catch (e) {
      const saved = await d.state.get<Record<string, unknown>>("balance");
      await d.state.set("balance", { ...(saved ?? {}), failedAt: now() }, now());
      log("domain_center_balance_failed", { error: e instanceof Error ? e.name : "error" });
    }
    try {
      const domains = await d.provider.domains();
      await d.state.set("provider_domains", { at: now(), domains } satisfies ProviderSnapshot, now());
      result.domains = true;
      await confirmExpiries(domains);
    } catch (e) {
      log("domain_center_domains_failed", { error: e instanceof Error ? e.name : "error" });
    }
    return result;
  }

  /** La fecha del registrador pasa al pedido si aún era estimada y coincide (diferencias mayores van a la cola). */
  async function confirmExpiries(domains: ProviderSnapshot["domains"]): Promise<void> {
    if (!d.orders) return;
    for (const o of await d.orders.list({ statuses: ["registered"] })) {
      const real = domains.find((x) => x.domain === o.domain)?.expiresAt;
      if (o.simulated || !real || o.expiryConfirmedAt !== null || o.expiresAt === null || Math.abs(real - o.expiresAt) > 2 * DAY_MS) continue;
      await d.orders.update(o.id, o.version, { expiresAt: real, expiryConfirmedAt: now() }, now());
    }
  }

  const paymentState = (status: string, simulated: boolean, facts: PaymentFacts | null): CenterPayment => {
    if (simulated) return "simulated";
    if (status === "refunded") return "refunded";
    if (status === "refund_required") return "refund_pending";
    if (facts?.paid) return "paid";
    return status === "cancelled" ? "cancelled" : "pending";
  };
  const economy = (netCents: number, costCents: number) => {
    const sale = withVat(netCents);
    return { saleNetCents: netCents, vatCents: sale.vatCents, chargedCents: sale.totalCents, resellerCostCents: costCents, marginCents: netCents - costCents };
  };
  const connectionOf = (root: string, list: Array<{ domain: string; status: string }>): CenterConnection => {
    const mine = list.filter((c) => registrableDomain(c.domain) === root && c.status !== "removed" && c.status !== "disabled");
    return mine.some((c) => c.status === "active") ? "connected" : mine.length ? "connecting" : "pending";
  };

  /** Todo, calculado de las fuentes originales. */
  async function build(): Promise<{ items: CenterItem[]; incidents: CenterIncident[] }> {
    const [orders, renewals, services, mailRenewals, snapshot, resolved, bal] = await Promise.all([
      d.orders ? d.orders.list() : Promise.resolve([] as DomainOrder[]),
      d.renewals ? d.renewals.list() : Promise.resolve([] as DomainRenewal[]),
      d.services ? d.services.list() : Promise.resolve([] as DomainService[]),
      d.mailRenewals ? d.mailRenewals.list() : Promise.resolve([] as MailRenewal[]),
      d.state.get<ProviderSnapshot>("provider_domains"),
      d.state.resolutions(),
      balance(),
    ]);
    const companies = new Map<string, { id: number; name: string } | null>();
    const companyOf = async (t: string) => {
      if (!companies.has(t)) companies.set(t, await d.company(t));
      return companies.get(t)!;
    };
    const connections = new Map<string, Awaited<ReturnType<DomainCenterDeps["connections"]>>>();
    const connectionsOf = async (t: string) => {
      if (!connections.has(t)) connections.set(t, await d.connections(t).catch(() => []));
      return connections.get(t)!;
    };
    const inProvider = new Map((snapshot?.domains ?? []).map((x) => [x.domain.toLowerCase(), x]));

    const items: CenterItem[] = [];
    const incidents: CenterIncident[] = [];
    const raise = (reason: IncidentReason, key: string, i: Partial<CenterIncident> & { item?: CenterItem }) => {
      const full = `${reason}:${key}`;
      const done = resolved.get(full);
      const item = i.item;
      incidents.push({
        key: full,
        reason,
        ...INCIDENT_TEXT[reason],
        responsible: "Administración",
        dueAt: i.dueAt ?? null,
        since: i.since ?? item?.createdAt ?? now(),
        domain: i.domain ?? item?.domain ?? null,
        tenantId: item?.tenantId ?? null,
        companyId: item?.companyId ?? null,
        company: item?.company ?? null,
        itemKey: item?.key ?? null,
        amountCents: i.amountCents ?? item?.economy?.chargedCents ?? null,
        resolvedAt: done?.at ?? null,
        resolvedBy: done?.by ?? null,
        note: done?.note ?? null,
      });
      if (item && !done) item.incidents.push(full);
    };

    for (const o of orders) {
      const company = await companyOf(o.tenantId);
      const facts = o.simulated ? null : await d.payment(o.paymentRef).catch(() => null);
      const root = registrableDomain(o.domain);
      const cycle = renewals.find((r) => r.orderId === o.id && r.expiresAt === o.expiresAt) ?? null;
      const real = inProvider.get(o.domain);
      const transferred = o.orderKey.startsWith("transfer-");
      const item: CenterItem = {
        key: `order:${o.id}`,
        kind: transferred ? "transfer" : "registration",
        domain: o.domain,
        rootDomain: root,
        tenantId: o.tenantId,
        companyId: company?.id ?? null,
        company: company?.name ?? null,
        orderId: o.id,
        serviceId: transferred ? Number(o.orderKey.slice("transfer-".length)) : null,
        status: o.status,
        simulated: o.simulated,
        payment: paymentState(o.status, o.simulated, facts),
        chargeId: facts?.chargeId ?? null,
        invoiceId: facts?.invoiceId ?? null,
        connection: o.status === "registered" ? connectionOf(root, await connectionsOf(o.tenantId)) : "not_applicable",
        createdAt: o.createdAt,
        paidAt: facts?.paidAt ?? null,
        completedAt: o.registeredAt,
        expiresAt: real?.expiresAt ?? o.expiresAt,
        expiryVerifiedAt: real?.expiresAt ? snapshot!.at : o.expiryConfirmedAt,
        paymentDeadline: o.status === "registered" && o.expiresAt ? (cycle?.reopenedAt ? o.expiresAt : deadlineOf(o.expiresAt)) : null,
        renewalStatus: cycle?.status ?? null,
        autorenewVerified: o.status === "registered" ? (real?.autorenew === true ? false : o.autorenewOffAt !== null) : null,
        economy: economy(o.netCents, o.providerCostCents),
        incidents: [],
      };
      items.push(item);
      if (o.simulated) continue;
      if (item.payment === "paid" && (o.status === "awaiting_payment" || o.status === "registering") && now() - (facts?.paidAt ?? o.updatedAt) > PAID_NOT_REGISTERED_MS) {
        raise(o.detail === "insufficient_balance" ? "insufficient_balance" : "paid_not_registered", `order:${o.id}`, { item, since: facts?.paidAt ?? o.updatedAt });
      }
      if (o.status === "review") raise("provider_uncertain", `order:${o.id}`, { item, since: o.updatedAt });
      if (o.status === "refund_required") raise(o.detail === "registrar_rejected" ? "provider_rejected" : "refund_pending", `order:${o.id}`, { item, since: o.updatedAt });
      if (o.status === "registered") {
        if (item.autorenewVerified === false && now() - (o.registeredAt ?? o.updatedAt) > AUTORENEW_GRACE_MS) raise("autorenew_unverified", `order:${o.id}`, { item, since: o.registeredAt ?? o.updatedAt });
        if (facts?.totalCents !== null && facts?.totalCents !== undefined && !transferred && facts.totalCents !== item.economy!.chargedCents) raise("amount_mismatch", `order:${o.id}`, { item, amountCents: facts.totalCents });
        if (snapshot && !real && now() - (o.registeredAt ?? 0) > DAY_MS) raise("missing_in_provider", `order:${o.id}`, { item, since: snapshot.at });
        // La fecha del registrador y la nuestra difieren en más de dos días (una renovación sin anotar, por ejemplo)
        if (real?.expiresAt && o.expiresAt && Math.abs(real.expiresAt - o.expiresAt) > 2 * DAY_MS) raise("expiry_mismatch", `order:${o.id}:${real.expiresAt}`, { item, since: snapshot!.at, dueAt: Math.min(real.expiresAt, o.expiresAt) });
      }
    }
    for (const r of renewals) {
      if (r.simulated || r.status !== "paid") continue;
      const item = items.find((x) => x.orderId === r.orderId);
      raise("renewal_paid_pending", `renewal:${r.id}`, { item, domain: r.domain, since: r.paidAt ?? r.updatedAt, dueAt: r.expiresAt, amountCents: withVat(r.netCents).totalCents });
    }

    for (const s of services) {
      if (s.kind === "transfer" && s.status === "active") continue; // ya figura como pedido de dominio
      const company = await companyOf(s.tenantId);
      const facts = s.simulated ? null : await d.payment(s.paymentRef).catch(() => null);
      const cycle = mailRenewals.find((r) => r.serviceId === s.id && r.expiresAt === s.expiresAt) ?? null;
      const item: CenterItem = {
        key: `service:${s.id}`,
        kind: s.kind,
        domain: s.domain,
        rootDomain: registrableDomain(s.domain),
        tenantId: s.tenantId,
        companyId: company?.id ?? null,
        company: company?.name ?? null,
        orderId: null,
        serviceId: s.id,
        status: s.status,
        simulated: s.simulated,
        payment: paymentState(s.status, s.simulated, facts),
        chargeId: facts?.chargeId ?? null,
        invoiceId: facts?.invoiceId ?? null,
        connection: "not_applicable",
        createdAt: s.createdAt,
        paidAt: facts?.paidAt ?? null,
        completedAt: s.status === "active" ? s.updatedAt : null,
        expiresAt: s.expiresAt,
        expiryVerifiedAt: null,
        paymentDeadline: s.status === "active" && s.expiresAt ? deadlineOf(s.expiresAt) : null,
        renewalStatus: cycle?.status ?? null,
        autorenewVerified: s.status === "active" ? s.autorenewOffAt !== null : null,
        economy: economy(s.netCents, s.providerCostCents),
        incidents: [],
      };
      items.push(item);
      if (s.simulated) continue;
      if (item.payment === "paid" && (s.status === "awaiting_payment" || s.status === "submitting") && now() - (facts?.paidAt ?? s.updatedAt) > PAID_NOT_REGISTERED_MS) raise(s.detail === "insufficient_balance" ? "insufficient_balance" : "paid_not_registered", `service:${s.id}`, { item, since: facts?.paidAt ?? s.updatedAt });
      if (s.status === "review") raise("provider_uncertain", `service:${s.id}`, { item, since: s.updatedAt });
      if (s.status === "refund_required") raise(s.detail === "provider_rejected" ? "provider_rejected" : "refund_pending", `service:${s.id}`, { item, since: s.updatedAt });
      if (s.status === "active" && s.autorenewOffAt === null) raise("autorenew_unverified", `service:${s.id}`, { item, since: s.updatedAt });
    }
    for (const r of mailRenewals) {
      if (r.simulated) continue;
      const item = items.find((x) => x.key === `service:${r.serviceId}`);
      if (r.status === "paid") raise("renewal_paid_pending", `mail-renewal:${r.id}`, { item, domain: r.domain, since: r.paidAt ?? r.updatedAt, dueAt: r.expiresAt });
      if (r.status === "review") raise("renewal_review", `mail-renewal:${r.id}`, { item, domain: r.domain, since: r.updatedAt, dueAt: r.expiresAt });
      if (r.status === "refund_required") raise("refund_pending", `mail-renewal:${r.id}`, { item, domain: r.domain, since: r.updatedAt });
    }

    // Conexiones de dominios que no se compraron aquí: una fila por dominio raíz (la raíz y su www cuentan una vez)
    const roots = new Set(items.map((x) => `${x.tenantId}|${x.rootDomain}`));
    for (const tenantId of await d.tenants()) {
      const live = (await connectionsOf(tenantId)).filter((c) => c.status !== "removed" && c.status !== "disabled");
      for (const c of live.sort((a, b) => Number(b.status === "active") - Number(a.status === "active"))) {
        const root = registrableDomain(c.domain);
        if (roots.has(`${tenantId}|${root}`)) continue;
        roots.add(`${tenantId}|${root}`);
        const company = await companyOf(tenantId);
        items.push({ key: `connection:${c.domain}`, kind: "connection", domain: c.domain, rootDomain: root, tenantId, companyId: company?.id ?? null, company: company?.name ?? null, orderId: null, serviceId: null, status: c.status, simulated: false, payment: "none", chargeId: null, invoiceId: null, connection: c.status === "active" ? "connected" : "connecting", createdAt: c.createdAt, paidAt: null, completedAt: c.activatedAt, expiresAt: null, expiryVerifiedAt: null, paymentDeadline: null, renewalStatus: null, autorenewVerified: null, economy: null, incidents: [] });
      }
    }

    // Dominios de la cuenta sin pedido ni empresa
    const known = new Set([...orders.filter((o) => !o.simulated).map((o) => o.domain), ...services.filter((s) => !s.simulated).map((s) => s.domain)]);
    for (const x of snapshot?.domains ?? []) if (!known.has(x.domain.toLowerCase())) raise("provider_without_company", `domain:${x.domain}`, { domain: x.domain, since: snapshot!.at });
    if (bal.low) raise("low_balance", `balance:${bal.thresholdCents}`, { since: bal.checkedAt ?? now(), amountCents: bal.totalCents });

    // Las resueltas cuya causa ya no existe siguen constando, tal como estaban
    const present = new Set(incidents.map((i) => i.key));
    for (const [key, done] of Array.from(resolved.entries())) if (!present.has(key) && done.incident) incidents.push({ ...done.incident, resolvedAt: done.at, resolvedBy: done.by, note: done.note });
    const order: Record<string, number> = { critical: 0, important: 1 };
    incidents.sort((a, b) => order[a.severity]! - order[b.severity]! || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || a.since - b.since);
    return { items: items.sort((a, b) => b.createdAt - a.createdAt), incidents };
  }

  const monthStart = () => {
    const t = new Date(now());
    return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1);
  };
  const live = (x: CenterItem) => !x.simulated;
  const isNew = (x: CenterItem) => live(x) && (x.kind === "registration" || x.kind === "transfer") && x.status === "registered" && (x.completedAt ?? 0) >= monthStart();
  const expiring = (x: CenterItem, days: number) => live(x) && x.expiresAt !== null && (x.status === "registered" || x.status === "active") && x.expiresAt - now() <= days * DAY_MS;

  function filter(items: CenterItem[], f: CenterFilters): CenterItem[] {
    const q = f.search?.trim().toLowerCase();
    return items.filter(
      (x) =>
        (!q || x.domain.includes(q) || (x.company ?? "").toLowerCase().includes(q) || (x.tenantId ?? "").includes(q)) &&
        (!f.kind || x.kind === f.kind) &&
        (!f.status || x.status === f.status) &&
        (!f.companyId || x.companyId === f.companyId) &&
        (f.expiringDays === undefined || expiring(x, f.expiringDays)) &&
        (!f.withIncidents || x.incidents.length > 0) &&
        (!f.thisMonth || isNew(x)),
    );
  }

  const KIND_LABEL: Record<CenterItem["kind"], string> = { registration: "del dominio", transfer: "del traslado de", mail: "del correo de", connection: "de la conexión de" };
  /** Historial comercial y actividad de una empresa, con las fechas originales. */
  function history(items: CenterItem[], incidents: CenterIncident[], connections: Array<{ domain: string; status: string; activatedAt: number | null }>): CenterHistoryEntry[] {
    const out: CenterHistoryEntry[] = [];
    for (const x of items.filter(live)) {
      if (x.kind === "connection") continue;
      const what = `${KIND_LABEL[x.kind]} ${x.domain}`;
      const total = x.economy?.chargedCents ?? null;
      out.push({ at: x.createdAt, stream: "commercial", text: `Compra ${what}`, itemKey: x.key, amountCents: total });
      if (x.paidAt) out.push({ at: x.paidAt, stream: "commercial", text: `Pago ${what}`, itemKey: x.key, amountCents: total });
      if (x.payment === "refunded") out.push({ at: x.completedAt ?? x.createdAt, stream: "commercial", text: `Devolución ${what}`, itemKey: x.key, amountCents: total });
      if (x.completedAt && (x.status === "registered" || x.status === "active")) out.push({ at: x.completedAt, stream: "activity", text: x.kind === "mail" ? `Correo de ${x.domain} activado` : x.kind === "transfer" ? `Traslado de ${x.domain} confirmado` : `Registro de ${x.domain} confirmado`, itemKey: x.key, amountCents: null });
    }
    for (const c of connections) if (c.status === "active" && c.activatedAt) out.push({ at: c.activatedAt, stream: "activity", text: `${c.domain} conectado por HTTPS`, itemKey: `connection:${c.domain}`, amountCents: null });
    for (const i of incidents) {
      out.push({ at: i.since, stream: "activity", text: `Incidencia: ${i.title}${i.domain ? ` (${i.domain})` : ""}`, itemKey: i.itemKey ?? i.key, amountCents: null });
      if (i.resolvedAt) out.push({ at: i.resolvedAt, stream: "activity", text: `Incidencia resuelta por ${i.resolvedBy}: ${i.title}`, itemKey: i.itemKey ?? i.key, amountCents: null });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  return {
    build,
    balance,
    refreshProvider,
    async summary(): Promise<CenterSummary> {
      const { items, incidents } = await build();
      return { registrationsThisMonth: items.filter(isNew).length, expiringIn30Days: items.filter((x) => expiring(x, 30)).length, incidentsOpen: incidents.filter((i) => !i.resolvedAt).length };
    },
    async items(f: CenterFilters = {}) {
      return filter((await build()).items, f);
    },
    async attention(includeResolved = false) {
      return (await build()).incidents.filter((i) => includeResolved || !i.resolvedAt);
    },
    async company(companyId: number): Promise<CenterCompany> {
      const all = await build();
      const items = all.items.filter((x) => x.companyId === companyId);
      const tenants = Array.from(new Set(items.map((x) => x.tenantId).filter((x): x is string => !!x)));
      const connections = (await Promise.all(tenants.map((t) => d.connections(t).catch(() => [])))).flat();
      const incidents = all.incidents.filter((i) => i.companyId === companyId);
      // La pestaña existe si hay dominios comprados, trasladados, conectados o una operación en curso
      const visible = items.filter((x) => x.kind !== "mail" && x.status !== "cancelled" && x.status !== "refunded" && x.status !== "removed");
      return { companyId, domainCount: new Set(visible.map((x) => x.rootDomain)).size, items, history: history(items, incidents, connections) };
    },
    async resolve(key: string, by: string, note: string | null) {
      const found = (await build()).incidents.find((i) => i.key === key);
      if (!found) return false;
      await d.state.resolve(key, by.slice(0, 120), note?.slice(0, 500) ?? null, now(), found);
      return true;
    },
    async setThreshold(cents: number) {
      await d.state.set("balance_threshold", Math.max(0, Math.round(cents)), now());
      return balance();
    },
  };
}

export type DomainCenter = ReturnType<typeof createDomainCenter>;

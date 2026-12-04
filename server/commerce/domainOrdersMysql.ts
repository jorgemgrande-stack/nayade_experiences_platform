/** Pedidos de dominio en la BD del CRM (migración 0054). */
import type mysql from "mysql2/promise";
import type { DomainOrderStatus, DomainRenewalStatus, Registrant } from "../../shared/domainOrders";
import type { DomainRenewal, DomainRenewalPatch, DomainRenewalStore, NewDomainRenewal } from "./domainRenewals";
import { DomainOrderError, HOLDS_DOMAIN, type DomainOrder, type DomainOrderPatch, type DomainOrderStore, type NewDomainOrder } from "./domainOrders";

type Row = mysql.RowDataPacket & Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const COLUMN: Record<keyof DomainOrderPatch, string> = { status: "status", paymentRef: "payment_ref", paymentUrl: "payment_url", attemptedAt: "attempted_at", detail: "detail", resolutionRef: "resolution_ref", registeredAt: "registered_at", expiresAt: "expires_at", expiryConfirmedAt: "expiry_confirmed_at", autorenewOffAt: "autorenew_off_at", autorenewOffBy: "autorenew_off_by" };

const rowOf = (r: Row): DomainOrder => ({
  id: Number(r.id),
  tenantId: String(r.tenant_id),
  orderKey: String(r.order_key),
  domain: String(r.domain),
  tld: String(r.tld) as DomainOrder["tld"],
  status: String(r.status) as DomainOrderStatus,
  simulated: Number(r.simulated) === 1,
  registrant: (typeof r.registrant_json === "string" ? JSON.parse(r.registrant_json) : r.registrant_json) as Registrant,
  netCents: Number(r.net_cents),
  renewalNetCents: Number(r.renewal_net_cents),
  providerCostCents: Number(r.provider_cost_cents),
  paymentRef: str(r.payment_ref),
  paymentUrl: str(r.payment_url),
  attemptedAt: num(r.attempted_at),
  detail: str(r.detail),
  resolutionRef: str(r.resolution_ref),
  requestedBy: String(r.requested_by),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  registeredAt: num(r.registered_at),
  expiresAt: num(r.expires_at),
  expiryConfirmedAt: num(r.expiry_confirmed_at),
  autorenewOffAt: num(r.autorenew_off_at),
  autorenewOffBy: str(r.autorenew_off_by),
  version: Number(r.version),
});

export class MysqlDomainOrderStore implements DomainOrderStore {
  private lm: number;
  constructor(
    private pool: mysql.Pool,
    mode: "test" | "live",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }

  private async byKey(tenantId: string, orderKey: string) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_orders WHERE livemode = ? AND tenant_id = ? AND order_key = ?", [this.lm, tenantId, orderKey]);
    return rows[0] ? rowOf(rows[0]) : null;
  }

  async insert(o: NewDomainOrder) {
    try {
      const [r] = await this.pool.query<mysql.ResultSetHeader>(
        `INSERT INTO domain_orders (livemode, tenant_id, order_key, domain, tld, status, simulated, held_domain, registrant_json, net_cents, renewal_net_cents, provider_cost_cents, requested_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'awaiting_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [this.lm, o.tenantId, o.orderKey, o.domain, o.tld, o.simulated ? 1 : 0, o.domain, JSON.stringify(o.registrant), o.netCents, o.renewalNetCents, o.providerCostCents, o.requestedBy, o.createdAt, o.createdAt],
      );
      return { order: (await this.get(r.insertId))!, created: true };
    } catch (e) {
      if ((e as { code?: string }).code !== "ER_DUP_ENTRY") throw e;
      const same = await this.byKey(o.tenantId, o.orderKey);
      if (same) return { order: same, created: false };
      throw new DomainOrderError(409, "domain_taken", "Ese dominio ya tiene un pedido en curso.");
    }
  }

  async get(id: number) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_orders WHERE id = ? AND livemode = ?", [id, this.lm]);
    return rows[0] ? rowOf(rows[0]) : null;
  }

  async list(f: { tenantId?: string; statuses?: DomainOrderStatus[]; updatedSince?: number } = {}) {
    const where = ["livemode = ?"];
    const args: unknown[] = [this.lm];
    if (f.tenantId) (where.push("tenant_id = ?"), args.push(f.tenantId));
    if (f.statuses) (where.push("status IN (?)"), args.push(f.statuses));
    if (f.updatedSince !== undefined) (where.push("updated_at >= ?"), args.push(f.updatedSince));
    const [rows] = await this.pool.query<Row[]>(`SELECT * FROM domain_orders WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`, args);
    return rows.map(rowOf);
  }

  async update(id: number, expectedVersion: number, patch: DomainOrderPatch, now: number) {
    const keys = Object.keys(patch) as Array<keyof DomainOrderPatch>;
    const sets = keys.map((k) => `${COLUMN[k]} = ?`);
    const args: unknown[] = keys.map((k) => patch[k] ?? null);
    // El dominio deja de estar retenido cuando el pedido termina sin registrarlo
    if (patch.status) sets.push(HOLDS_DOMAIN.has(patch.status) ? "held_domain = domain" : "held_domain = NULL");
    const [r] = await this.pool.query<mysql.ResultSetHeader>(
      `UPDATE domain_orders SET ${sets.join(", ")}${sets.length ? ", " : ""}updated_at = ?, version = version + 1 WHERE id = ? AND livemode = ? AND version = ?`,
      [...args, now, id, this.lm, expectedVersion],
    );
    return r.affectedRows ? this.get(id) : null;
  }
}

const RENEWAL_COLUMN: Record<keyof DomainRenewalPatch, string> = { status: "status", notice30At: "notice30_at", notice15At: "notice15_at", paymentRef: "payment_ref", paymentUrl: "payment_url", paidAt: "paid_at", newExpiresAt: "new_expires_at", renewedBy: "renewed_by", reopenedAt: "reopened_at", reopenedBy: "reopened_by" };

const renewalOf = (r: Row): DomainRenewal => ({
  id: Number(r.id),
  orderId: Number(r.order_id),
  tenantId: String(r.tenant_id),
  domain: String(r.domain),
  simulated: Number(r.simulated) === 1,
  expiresAt: Number(r.expires_at),
  netCents: Number(r.net_cents),
  status: String(r.status) as DomainRenewalStatus,
  notice30At: num(r.notice30_at),
  notice15At: num(r.notice15_at),
  paymentRef: str(r.payment_ref),
  paymentUrl: str(r.payment_url),
  paidAt: num(r.paid_at),
  newExpiresAt: num(r.new_expires_at),
  renewedBy: str(r.renewed_by),
  reopenedAt: num(r.reopened_at),
  reopenedBy: str(r.reopened_by),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  version: Number(r.version),
});

export class MysqlDomainRenewalStore implements DomainRenewalStore {
  private lm: number;
  constructor(
    private pool: mysql.Pool,
    mode: "test" | "live",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }

  async open(r: NewDomainRenewal) {
    // La clave única por vencimiento hace que repetirlo no cree otro registro
    await this.pool.query(
      `INSERT INTO domain_renewals (livemode, order_id, tenant_id, domain, simulated, expires_at, net_cents, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?) ON DUPLICATE KEY UPDATE id = id`,
      [this.lm, r.orderId, r.tenantId, r.domain, r.simulated ? 1 : 0, r.expiresAt, r.netCents, r.createdAt, r.createdAt],
    );
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_renewals WHERE livemode = ? AND order_id = ? AND expires_at = ?", [this.lm, r.orderId, r.expiresAt]);
    return renewalOf(rows[0]!);
  }

  async get(id: number) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_renewals WHERE id = ? AND livemode = ?", [id, this.lm]);
    return rows[0] ? renewalOf(rows[0]) : null;
  }

  async list(f: { tenantId?: string; orderId?: number } = {}) {
    const where = ["livemode = ?"];
    const args: unknown[] = [this.lm];
    if (f.tenantId) (where.push("tenant_id = ?"), args.push(f.tenantId));
    if (f.orderId) (where.push("order_id = ?"), args.push(f.orderId));
    const [rows] = await this.pool.query<Row[]>(`SELECT * FROM domain_renewals WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`, args);
    return rows.map(renewalOf);
  }

  async update(id: number, expectedVersion: number, patch: DomainRenewalPatch, now: number) {
    const keys = Object.keys(patch) as Array<keyof DomainRenewalPatch>;
    const sets = keys.map((k) => `${RENEWAL_COLUMN[k]} = ?`);
    const [r] = await this.pool.query<mysql.ResultSetHeader>(
      `UPDATE domain_renewals SET ${sets.join(", ")}${sets.length ? ", " : ""}updated_at = ?, version = version + 1 WHERE id = ? AND livemode = ? AND version = ?`,
      [...keys.map((k) => patch[k] ?? null), now, id, this.lm, expectedVersion],
    );
    return r.affectedRows ? this.get(id) : null;
  }
}

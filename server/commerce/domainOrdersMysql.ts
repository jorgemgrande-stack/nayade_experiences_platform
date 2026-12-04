/** Pedidos de dominio en la BD del CRM (migración 0054). */
import type mysql from "mysql2/promise";
import type { DomainOrderStatus, Registrant } from "../../shared/domainOrders";
import { DomainOrderError, HOLDS_DOMAIN, type DomainOrder, type DomainOrderPatch, type DomainOrderStore, type NewDomainOrder } from "./domainOrders";

type Row = mysql.RowDataPacket & Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const COLUMN: Record<keyof DomainOrderPatch, string> = { status: "status", paymentRef: "payment_ref", paymentUrl: "payment_url", attemptedAt: "attempted_at", detail: "detail", resolutionRef: "resolution_ref", registeredAt: "registered_at" };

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

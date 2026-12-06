/** Correo y traslados en la BD del CRM (migraciones 0056 y 0058). */
import type mysql from "mysql2/promise";
import { DomainOrderError } from "./domainOrders";
import type { MailRenewal, MailRenewalPatch, MailRenewalStore, NewMailRenewal } from "./mailRenewals";
import { HOLDS_SERVICE, type DomainService, type DomainServicePatch, type DomainServiceStore, type NewDomainService } from "./domainServices";
import type { MailEvent } from "../../shared/mailAdmin";
import type { MailAuditStore, NewMailEvent } from "./mailAdmin";

type Row = mysql.RowDataPacket & Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
const json = <T>(v: unknown): T | null => (v === null || v === undefined ? null : ((typeof v === "string" ? JSON.parse(v) : v) as T));
const COLUMN: Record<keyof DomainServicePatch, string> = { status: "status", paymentRef: "payment_ref", paymentUrl: "payment_url", attemptedAt: "attempted_at", detail: "detail", transferState: "transfer_state", dns: "dns_json", expiresAt: "expires_at", autorenewOffAt: "autorenew_off_at" };

const rowOf = (r: Row): DomainService => ({
  id: Number(r.id),
  tenantId: String(r.tenant_id),
  orderKey: String(r.order_key),
  kind: String(r.kind) as DomainService["kind"],
  domain: String(r.domain),
  tld: String(r.tld),
  status: String(r.status) as DomainService["status"],
  simulated: Number(r.simulated) === 1,
  registrant: json(r.registrant_json),
  netCents: Number(r.net_cents),
  renewalNetCents: Number(r.renewal_net_cents),
  providerCostCents: Number(r.provider_cost_cents),
  paymentRef: str(r.payment_ref),
  paymentUrl: str(r.payment_url),
  attemptedAt: num(r.attempted_at),
  detail: str(r.detail),
  transferState: str(r.transfer_state) as DomainService["transferState"],
  nameservers: json<string[]>(r.nameservers_json) ?? [],
  dns: json(r.dns_json),
  expiresAt: num(r.expires_at),
  autorenewOffAt: num(r.autorenew_off_at),
  requestedBy: String(r.requested_by),
  acceptance: json(r.terms_json),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  version: Number(r.version),
});

export class MysqlDomainServiceStore implements DomainServiceStore {
  private lm: number;
  constructor(
    private pool: mysql.Pool,
    mode: "test" | "live",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }

  async insert(s: NewDomainService) {
    try {
      const [r] = await this.pool.query<mysql.ResultSetHeader>(
        `INSERT INTO domain_services (livemode, tenant_id, order_key, kind, domain, tld, status, simulated, held_domain, registrant_json, net_cents, renewal_net_cents, provider_cost_cents, nameservers_json, requested_by, terms_version, terms_accepted_at, terms_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'awaiting_payment', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [this.lm, s.tenantId, s.orderKey, s.kind, s.domain, s.tld, s.simulated ? 1 : 0, s.domain, s.registrant ? JSON.stringify(s.registrant) : null, s.netCents, s.renewalNetCents, s.providerCostCents, JSON.stringify(s.nameservers), s.requestedBy, s.acceptance?.version ?? null, s.acceptance?.acceptedAt ?? null, s.acceptance ? JSON.stringify(s.acceptance) : null, s.createdAt, s.createdAt],
      );
      return { service: (await this.get(r.insertId))!, created: true };
    } catch (e) {
      if ((e as { code?: string }).code !== "ER_DUP_ENTRY") throw e;
      const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_services WHERE livemode = ? AND tenant_id = ? AND order_key = ?", [this.lm, s.tenantId, s.orderKey]);
      if (rows[0]) return { service: rowOf(rows[0]), created: false };
      throw new DomainOrderError(409, "domain_taken", "Ya hay un pedido en curso para ese dominio.");
    }
  }

  async get(id: number) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_services WHERE id = ? AND livemode = ?", [id, this.lm]);
    return rows[0] ? rowOf(rows[0]) : null;
  }

  async list(f: { tenantId?: string; statuses?: DomainService["status"][] } = {}) {
    const where = ["livemode = ?"];
    const args: unknown[] = [this.lm];
    if (f.tenantId) (where.push("tenant_id = ?"), args.push(f.tenantId));
    if (f.statuses) (where.push("status IN (?)"), args.push(f.statuses));
    const [rows] = await this.pool.query<Row[]>(`SELECT * FROM domain_services WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`, args);
    return rows.map(rowOf);
  }

  async update(id: number, expectedVersion: number, patch: DomainServicePatch, now: number) {
    const keys = Object.keys(patch) as Array<keyof DomainServicePatch>;
    const sets = keys.map((k) => `${COLUMN[k]} = ?`);
    const args: unknown[] = keys.map((k) => (k === "dns" && patch.dns ? JSON.stringify(patch.dns) : (patch[k] ?? null)));
    if (patch.status) sets.push(HOLDS_SERVICE.has(patch.status) ? "held_domain = domain" : "held_domain = NULL");
    const [r] = await this.pool.query<mysql.ResultSetHeader>(
      `UPDATE domain_services SET ${sets.join(", ")}${sets.length ? ", " : ""}updated_at = ?, version = version + 1 WHERE id = ? AND livemode = ? AND version = ?`,
      [...args, now, id, this.lm, expectedVersion],
    );
    return r.affectedRows ? this.get(id) : null;
  }
}

const RENEWAL_COLUMN: Record<keyof MailRenewalPatch, string> = { status: "status", notice30At: "notice30_at", notice15At: "notice15_at", paymentRef: "payment_ref", paymentUrl: "payment_url", paidAt: "paid_at", attemptedAt: "attempted_at", newExpiresAt: "new_expires_at", resolvedBy: "resolved_by", reopenedAt: "reopened_at" };

const renewalOf = (r: Row): MailRenewal => ({
  id: Number(r.id),
  serviceId: Number(r.service_id),
  tenantId: String(r.tenant_id),
  domain: String(r.domain),
  simulated: Number(r.simulated) === 1,
  expiresAt: Number(r.expires_at),
  netCents: Number(r.net_cents),
  status: String(r.status) as MailRenewal["status"],
  notice30At: num(r.notice30_at),
  notice15At: num(r.notice15_at),
  paymentRef: str(r.payment_ref),
  paymentUrl: str(r.payment_url),
  paidAt: num(r.paid_at),
  attemptedAt: num(r.attempted_at),
  newExpiresAt: num(r.new_expires_at),
  resolvedBy: str(r.resolved_by),
  reopenedAt: num(r.reopened_at),
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  version: Number(r.version),
});

export class MysqlMailRenewalStore implements MailRenewalStore {
  private lm: number;
  constructor(
    private pool: mysql.Pool,
    mode: "test" | "live",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }

  async open(r: NewMailRenewal) {
    // La clave única por vencimiento hace que repetirlo no cree otro registro
    await this.pool.query(
      `INSERT INTO domain_service_renewals (livemode, service_id, tenant_id, domain, simulated, expires_at, net_cents, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'upcoming', ?, ?) ON DUPLICATE KEY UPDATE id = id`,
      [this.lm, r.serviceId, r.tenantId, r.domain, r.simulated ? 1 : 0, r.expiresAt, r.netCents, r.createdAt, r.createdAt],
    );
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_service_renewals WHERE livemode = ? AND service_id = ? AND expires_at = ?", [this.lm, r.serviceId, r.expiresAt]);
    return renewalOf(rows[0]!);
  }

  async get(id: number) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM domain_service_renewals WHERE id = ? AND livemode = ?", [id, this.lm]);
    return rows[0] ? renewalOf(rows[0]) : null;
  }

  async list(f: { tenantId?: string; serviceId?: number; statuses?: MailRenewal["status"][] } = {}) {
    const where = ["livemode = ?"];
    const args: unknown[] = [this.lm];
    if (f.tenantId) (where.push("tenant_id = ?"), args.push(f.tenantId));
    if (f.serviceId) (where.push("service_id = ?"), args.push(f.serviceId));
    if (f.statuses) (where.push("status IN (?)"), args.push(f.statuses));
    const [rows] = await this.pool.query<Row[]>(`SELECT * FROM domain_service_renewals WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT 500`, args);
    return rows.map(renewalOf);
  }

  async update(id: number, expectedVersion: number, patch: MailRenewalPatch, now: number) {
    const keys = Object.keys(patch) as Array<keyof MailRenewalPatch>;
    const sets = keys.map((k) => `${RENEWAL_COLUMN[k]} = ?`);
    const [r] = await this.pool.query<mysql.ResultSetHeader>(
      `UPDATE domain_service_renewals SET ${sets.join(", ")}${sets.length ? ", " : ""}updated_at = ?, version = version + 1 WHERE id = ? AND livemode = ? AND version = ?`,
      [...keys.map((k) => patch[k] ?? null), now, id, this.lm, expectedVersion],
    );
    return r.affectedRows ? this.get(id) : null;
  }
}

/** Historial de la gestión del correo (CRM 0059). */
export class MysqlMailAudit implements MailAuditStore {
  private lm: number;
  constructor(
    private pool: mysql.Pool,
    mode: "test" | "live" | null,
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }
  async start(e: NewMailEvent) {
    const [r] = await this.pool.query<mysql.ResultSetHeader>(
      "INSERT INTO domain_mail_events (livemode, tenant_id, service_id, actor, op, scope, target, result, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'review', ?)",
      [this.lm, e.tenantId, e.serviceId, e.actor.slice(0, 80), e.op, e.scope, e.target, e.at],
    );
    return r.insertId;
  }
  async finish(id: number, result: MailEvent["result"], providerCode: number | null) {
    await this.pool.query("UPDATE domain_mail_events SET result = ?, provider_code = ? WHERE id = ? AND livemode = ?", [result, providerCode, id, this.lm]);
  }
  async list(tenantId: string, serviceId: number): Promise<MailEvent[]> {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
      "SELECT id, actor, op, scope, target, result, provider_code, created_at FROM domain_mail_events WHERE livemode = ? AND tenant_id = ? AND service_id = ? ORDER BY id DESC LIMIT 100",
      [this.lm, tenantId, serviceId],
    );
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.created_at), actor: String(r.actor), op: String(r.op), scope: r.scope as MailEvent["scope"], target: (r.target as string) ?? null, result: r.result as MailEvent["result"], providerCode: r.provider_code === null ? null : Number(r.provider_code) }));
  }
}

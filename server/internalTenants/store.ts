import type mysql from "mysql2/promise";
import { isActiveDesignation, type InternalDesignation, type InternalDesignationEvent, type InternalTenantReader, type LicenseClass } from "./model";

export interface InternalTenantStore extends InternalTenantReader {
  get(tenantId: string): Promise<InternalDesignation | null>;
  list(): Promise<InternalDesignation[]>;
  /** Alta (o reactivación) con su evento. Devuelve null si ya estaba vigente: idempotente. */
  designate(d: { tenantId: string; licenseClass: LicenseClass; reason: string; actor: string; at: number }): Promise<InternalDesignation | null>;
  /** Revoca la marca vigente. null si no había. */
  revoke(d: { tenantId: string; reason: string; actor: string; at: number }): Promise<InternalDesignation | null>;
  events(tenantId: string): Promise<InternalDesignationEvent[]>;
}

export class MemoryInternalTenantStore implements InternalTenantStore {
  private rows = new Map<string, InternalDesignation>();
  private log: InternalDesignationEvent[] = [];
  async ids() {
    return new Set(Array.from(this.rows.values()).filter(isActiveDesignation).map((d) => d.tenantId));
  }
  async get(tenantId: string) {
    const r = this.rows.get(tenantId);
    return r ? { ...r } : null;
  }
  async list() {
    return Array.from(this.rows.values()).map((r) => ({ ...r }));
  }
  async designate(d: { tenantId: string; licenseClass: LicenseClass; reason: string; actor: string; at: number }) {
    const cur = this.rows.get(d.tenantId);
    if (isActiveDesignation(cur)) return null;
    const row: InternalDesignation = { tenantId: d.tenantId, licenseClass: d.licenseClass, reason: d.reason, designatedBy: d.actor, designatedAt: d.at, revokedAt: null, revokedBy: null, revokedReason: null };
    this.rows.set(d.tenantId, row);
    this.log.push({ tenantId: d.tenantId, licenseClass: d.licenseClass, action: "designated", actor: d.actor, reason: d.reason, at: d.at });
    return { ...row };
  }
  async revoke(d: { tenantId: string; reason: string; actor: string; at: number }) {
    const cur = this.rows.get(d.tenantId);
    if (!isActiveDesignation(cur)) return null;
    Object.assign(cur, { revokedAt: d.at, revokedBy: d.actor, revokedReason: d.reason });
    this.log.push({ tenantId: d.tenantId, licenseClass: cur.licenseClass, action: "revoked", actor: d.actor, reason: d.reason, at: d.at });
    return { ...cur };
  }
  async events(tenantId: string) {
    return this.log.filter((e) => e.tenantId === tenantId).reverse();
  }
}

const row = (r: mysql.RowDataPacket): InternalDesignation => ({
  tenantId: String(r.tenant_id),
  licenseClass: r.license_class as LicenseClass,
  reason: String(r.reason),
  designatedBy: String(r.designated_by),
  designatedAt: Number(r.designated_at),
  revokedAt: r.revoked_at === null ? null : Number(r.revoked_at),
  revokedBy: (r.revoked_by as string | null) ?? null,
  revokedReason: (r.revoked_reason as string | null) ?? null,
});
const noTable = (e: unknown) => (e as { code?: string }).code === "ER_NO_SUCH_TABLE";

/** Sin la tabla (migración sin aplicar) no hay empresas internas: el resto de la plataforma no cambia. */
export class MysqlInternalTenantStore implements InternalTenantStore {
  constructor(private pool: mysql.Pool) {}
  async list() {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM tenant_license_class ORDER BY designated_at");
      return rows.map(row);
    } catch (e) {
      if (noTable(e)) return [];
      throw e;
    }
  }
  async ids() {
    return new Set((await this.list()).filter(isActiveDesignation).map((d) => d.tenantId));
  }
  async get(tenantId: string) {
    return (await this.list()).find((d) => d.tenantId === tenantId) ?? null;
  }
  private async tx<T>(tenantId: string, run: (c: mysql.PoolConnection) => Promise<T>): Promise<T> {
    const c = await this.pool.getConnection();
    try {
      await c.beginTransaction();
      await c.query("SELECT id FROM tenants WHERE id = ? FOR UPDATE", [tenantId]);
      const out = await run(c);
      await c.commit();
      return out;
    } catch (e) {
      await c.rollback().catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
  private async note(c: mysql.PoolConnection, e: InternalDesignationEvent) {
    await c.query("INSERT INTO tenant_license_class_events (tenant_id, license_class, action, actor, reason, at) VALUES (?,?,?,?,?,?)", [e.tenantId, e.licenseClass, e.action, e.actor.slice(0, 100), e.reason.slice(0, 300), e.at]);
  }
  async designate(d: { tenantId: string; licenseClass: LicenseClass; reason: string; actor: string; at: number }) {
    const done = await this.tx(d.tenantId, async (c) => {
      const [cur] = await c.query<mysql.RowDataPacket[]>("SELECT revoked_at FROM tenant_license_class WHERE tenant_id = ? FOR UPDATE", [d.tenantId]);
      if (cur.length && cur[0].revoked_at === null) return false;
      await c.query(
        `INSERT INTO tenant_license_class (tenant_id, license_class, reason, designated_by, designated_at) VALUES (?,?,?,?,?)
         ON DUPLICATE KEY UPDATE license_class = VALUES(license_class), reason = VALUES(reason), designated_by = VALUES(designated_by), designated_at = VALUES(designated_at), revoked_at = NULL, revoked_by = NULL, revoked_reason = NULL`,
        [d.tenantId, d.licenseClass, d.reason.slice(0, 300), d.actor.slice(0, 100), d.at],
      );
      await this.note(c, { tenantId: d.tenantId, licenseClass: d.licenseClass, action: "designated", actor: d.actor, reason: d.reason, at: d.at });
      return true;
    });
    return done ? this.get(d.tenantId) : null;
  }
  async revoke(d: { tenantId: string; reason: string; actor: string; at: number }) {
    const done = await this.tx(d.tenantId, async (c) => {
      const [cur] = await c.query<mysql.RowDataPacket[]>("SELECT license_class FROM tenant_license_class WHERE tenant_id = ? AND revoked_at IS NULL FOR UPDATE", [d.tenantId]);
      if (!cur.length) return false;
      await c.query("UPDATE tenant_license_class SET revoked_at = ?, revoked_by = ?, revoked_reason = ? WHERE tenant_id = ?", [d.at, d.actor.slice(0, 100), d.reason.slice(0, 300), d.tenantId]);
      await this.note(c, { tenantId: d.tenantId, licenseClass: cur[0].license_class as LicenseClass, action: "revoked", actor: d.actor, reason: d.reason, at: d.at });
      return true;
    });
    return done ? this.get(d.tenantId) : null;
  }
  async events(tenantId: string) {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM tenant_license_class_events WHERE tenant_id = ? ORDER BY id DESC", [tenantId]);
      return rows.map((r): InternalDesignationEvent => ({ tenantId: String(r.tenant_id), licenseClass: r.license_class as LicenseClass, action: r.action, actor: String(r.actor), reason: String(r.reason), at: Number(r.at) }));
    } catch (e) {
      if (noTable(e)) return [];
      throw e;
    }
  }
}

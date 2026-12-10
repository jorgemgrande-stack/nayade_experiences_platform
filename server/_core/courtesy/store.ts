/**
 * Almacén de concesiones sin cargo (registro 0020) y lectores que las superponen a las licencias y límites del Core.
 * Escribe solo el plano de control; el Core lee. Sin la tabla (migración sin aplicar), no hay concesiones.
 */
import type mysql from "mysql2/promise";
import type { CapabilityReader } from "../capabilities/store";
import type { TenantLimitStore } from "../limits/store";
import { mergeCapabilities, mergeLimits, type CourtesyEvent, type CourtesyGrant, type CourtesyLimit, type CourtesyStatus } from "./model";

export interface CourtesyReader {
  /** Todas las concesiones de la empresa, vigentes o no. */
  list(tenantId: string): Promise<CourtesyGrant[]>;
}

export type NewCourtesyGrant = Omit<CourtesyGrant, "id" | "status" | "updatedAt" | "updatedBy" | "closedReason">;
export interface CourtesyPatch {
  status?: CourtesyStatus;
  endsAt?: number | null;
  setupPending?: boolean;
  closedReason?: string | null;
}

export interface CourtesyStore extends CourtesyReader {
  byCompany(companyId: number): Promise<CourtesyGrant[]>;
  get(id: number): Promise<CourtesyGrant | null>;
  /**
   * Alta con su evento. Idempotente frente a dobles clics: si ya hay una concesión activa y no vencida del mismo
   * producto en la empresa, devuelve null y no escribe nada.
   */
  create(g: NewCourtesyGrant): Promise<CourtesyGrant | null>;
  /** Cambia una concesión que sigue en `active` y anota el evento. null si ya no lo estaba. */
  update(id: number, patch: CourtesyPatch, event: Pick<CourtesyEvent, "action" | "actor" | "reason" | "at">): Promise<CourtesyGrant | null>;
  events(tenantId: string, grantId?: number): Promise<CourtesyEvent[]>;
}

const stillRunning = (g: CourtesyGrant, now: number) => g.status === "active" && (g.endsAt === null || g.endsAt > now);

export class MemoryCourtesyStore implements CourtesyStore {
  private rows: CourtesyGrant[] = [];
  private log: CourtesyEvent[] = [];
  private copy = (g: CourtesyGrant): CourtesyGrant => ({ ...g, capabilities: [...g.capabilities], limits: g.limits.map((l) => ({ ...l })) });
  async list(tenantId: string) {
    return this.rows.filter((r) => r.tenantId === tenantId).map(this.copy);
  }
  async byCompany(companyId: number) {
    return this.rows.filter((r) => r.companyId === companyId).map(this.copy);
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? this.copy(r) : null;
  }
  async create(g: NewCourtesyGrant) {
    if (this.rows.some((r) => r.tenantId === g.tenantId && r.productKey === g.productKey && stillRunning(r, g.createdAt))) return null;
    const row: CourtesyGrant = { ...g, id: this.rows.length + 1, status: "active", updatedAt: g.createdAt, updatedBy: g.createdBy, closedReason: null };
    this.rows.push(row);
    this.log.push({ grantId: row.id, tenantId: row.tenantId, action: "granted", actor: g.createdBy, reason: g.reason, endsAt: g.endsAt, at: g.createdAt });
    return this.copy(row);
  }
  async update(id: number, patch: CourtesyPatch, event: Pick<CourtesyEvent, "action" | "actor" | "reason" | "at">) {
    const row = this.rows.find((x) => x.id === id);
    if (!row || row.status !== "active") return null;
    Object.assign(row, patch, { updatedAt: event.at, updatedBy: event.actor });
    this.log.push({ grantId: id, tenantId: row.tenantId, endsAt: row.endsAt, ...event });
    return this.copy(row);
  }
  async events(tenantId: string, grantId?: number) {
    return this.log.filter((e) => e.tenantId === tenantId && (grantId === undefined || e.grantId === grantId)).reverse();
  }
}

const parse = <T>(v: unknown): T => (typeof v === "string" ? (JSON.parse(v) as T) : (v as T));
const row = (r: mysql.RowDataPacket): CourtesyGrant => ({
  id: Number(r.id),
  tenantId: String(r.tenant_id),
  companyId: Number(r.company_id),
  productKey: String(r.product_key),
  productName: String(r.product_name),
  family: String(r.family),
  quantity: Number(r.quantity),
  status: r.status as CourtesyStatus,
  setupPending: Number(r.setup_pending) === 1,
  capabilities: parse<string[]>(r.capabilities),
  limits: parse<CourtesyLimit[]>(r.limits),
  endsAt: r.ends_at === null ? null : Number(r.ends_at),
  reason: String(r.reason),
  createdBy: String(r.created_by),
  createdAt: Number(r.created_at),
  updatedBy: String(r.updated_by),
  updatedAt: Number(r.updated_at),
  closedReason: (r.closed_reason as string | null) ?? null,
});

const noTable = (e: unknown) => (e as { code?: string }).code === "ER_NO_SUCH_TABLE";

export class MysqlCourtesyStore implements CourtesyStore {
  constructor(private pool: mysql.Pool) {}
  private async select(where: string, params: unknown[]) {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT * FROM tenant_courtesy_grants WHERE ${where} ORDER BY id`, params);
      return rows.map(row);
    } catch (e) {
      if (noTable(e)) return [];
      throw e;
    }
  }
  list(tenantId: string) {
    return this.select("tenant_id = ?", [tenantId]);
  }
  byCompany(companyId: number) {
    return this.select("company_id = ?", [companyId]);
  }
  async get(id: number) {
    return (await this.select("id = ?", [id]))[0] ?? null;
  }
  private async tx<T>(tenantId: string, run: (c: mysql.PoolConnection) => Promise<T>): Promise<T> {
    const c = await this.pool.getConnection();
    try {
      await c.beginTransaction();
      // Serializa las escrituras de la misma empresa (mismo candado que las licencias)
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
  private async note(c: mysql.PoolConnection, e: CourtesyEvent) {
    await c.query("INSERT INTO tenant_courtesy_events (grant_id, tenant_id, action, actor, reason, ends_at, at) VALUES (?,?,?,?,?,?,?)", [e.grantId, e.tenantId, e.action, e.actor.slice(0, 100), e.reason?.slice(0, 300) ?? null, e.endsAt, e.at]);
  }
  async create(g: NewCourtesyGrant) {
    const id = await this.tx(g.tenantId, async (c) => {
      const [dup] = await c.query<mysql.RowDataPacket[]>("SELECT id FROM tenant_courtesy_grants WHERE tenant_id = ? AND product_key = ? AND status = 'active' AND (ends_at IS NULL OR ends_at > ?) LIMIT 1", [g.tenantId, g.productKey, g.createdAt]);
      if (dup.length) return null;
      const [res] = await c.query<mysql.ResultSetHeader>(
        `INSERT INTO tenant_courtesy_grants (tenant_id, company_id, product_key, product_name, family, quantity, status, setup_pending, capabilities, limits, ends_at, reason, created_by, created_at, updated_by, updated_at)
         VALUES (?,?,?,?,?,?,'active',?,?,?,?,?,?,?,?,?)`,
        [g.tenantId, g.companyId, g.productKey, g.productName.slice(0, 160), g.family, g.quantity, g.setupPending ? 1 : 0, JSON.stringify(g.capabilities), JSON.stringify(g.limits), g.endsAt, g.reason.slice(0, 300), g.createdBy.slice(0, 100), g.createdAt, g.createdBy.slice(0, 100), g.createdAt],
      );
      await this.note(c, { grantId: res.insertId, tenantId: g.tenantId, action: "granted", actor: g.createdBy, reason: g.reason, endsAt: g.endsAt, at: g.createdAt });
      return res.insertId;
    });
    return id === null ? null : this.get(id);
  }
  async update(id: number, patch: CourtesyPatch, event: Pick<CourtesyEvent, "action" | "actor" | "reason" | "at">) {
    const current = await this.get(id);
    if (!current) return null;
    const changed = await this.tx(current.tenantId, async (c) => {
      const [rows] = await c.query<mysql.RowDataPacket[]>("SELECT * FROM tenant_courtesy_grants WHERE id = ? FOR UPDATE", [id]);
      const g = rows[0] ? row(rows[0]) : null;
      if (!g || g.status !== "active") return false;
      const next = { ...g, ...patch };
      await c.query("UPDATE tenant_courtesy_grants SET status = ?, ends_at = ?, setup_pending = ?, closed_reason = ?, updated_by = ?, updated_at = ? WHERE id = ?", [next.status, next.endsAt, next.setupPending ? 1 : 0, next.closedReason?.slice(0, 300) ?? null, event.actor.slice(0, 100), event.at, id]);
      await this.note(c, { grantId: id, tenantId: g.tenantId, endsAt: next.endsAt, ...event });
      return true;
    });
    return changed ? this.get(id) : null;
  }
  async events(tenantId: string, grantId?: number) {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT * FROM tenant_courtesy_events WHERE tenant_id = ?${grantId === undefined ? "" : " AND grant_id = ?"} ORDER BY id DESC LIMIT 200`, grantId === undefined ? [tenantId] : [tenantId, grantId]);
      return rows.map(
        (r): CourtesyEvent => ({ grantId: Number(r.grant_id), tenantId: String(r.tenant_id), action: r.action as CourtesyEvent["action"], actor: String(r.actor), reason: (r.reason as string | null) ?? null, endsAt: r.ends_at === null ? null : Number(r.ends_at), at: Number(r.at) }),
      );
    } catch (e) {
      if (noTable(e)) return [];
      throw e;
    }
  }
}

/** Licencias que ve la empresa: las contratadas más las concedidas. Solo para LEER (Core y vistas). */
export function withCourtesyCapabilities(base: CapabilityReader, courtesy: CourtesyReader, now: () => number = Date.now): CapabilityReader {
  return {
    async list(tenantId) {
      const [paid, free] = await Promise.all([base.list(tenantId), courtesy.list(tenantId)]);
      return mergeCapabilities(paid, free, now());
    },
  };
}

/** Límites que aplica la empresa: lo contratado más lo concedido. */
export function withCourtesyLimits<T extends Pick<TenantLimitStore, "limits" | "reportUsage">>(base: T, courtesy: CourtesyReader, now: () => number = Date.now): Pick<TenantLimitStore, "limits" | "reportUsage"> {
  return {
    async limits(tenantId) {
      const [paid, free] = await Promise.all([base.limits(tenantId), courtesy.list(tenantId)]);
      return mergeLimits(paid, free, now());
    },
    reportUsage: (tenantId, metric, used, at) => base.reportUsage(tenantId, metric, used, at),
  };
}

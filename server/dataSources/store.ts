/**
 * Almacén de concesiones de fuentes de datos (registro 0025). Escribe solo el plano de control; Studio lee.
 * Sin la tabla (migración sin aplicar) no hay concesiones: el acceso a fuentes ajenas queda cerrado.
 */
import type mysql from "mysql2/promise";
import type { DataGrant, DataGrantEvent, GrantAction, GrantLimits, GrantStatus, GranteeType } from "./model";

export interface DataGrantReader {
  listForGrantee(type: GranteeType, id: string): Promise<DataGrant[]>;
}

export type NewDataGrant = Omit<DataGrant, "id" | "status" | "updatedAt" | "updatedBy" | "closedReason">;
export interface DataGrantPatch {
  status?: GrantStatus;
  limits?: GrantLimits;
  endsAt?: number | null;
  closedReason?: string | null;
}

export interface DataGrantStore extends DataGrantReader {
  list(filter?: { sourceKey?: string; status?: GrantStatus }): Promise<DataGrant[]>;
  get(id: number): Promise<DataGrant | null>;
  /** Alta con su evento. Si ya hay una concesión activa idéntica (destinatario, fuente y colección), devuelve null. */
  create(g: NewDataGrant): Promise<DataGrant | null>;
  /** Cambia una concesión que sigue activa y anota el evento. null si ya no lo estaba. */
  update(id: number, patch: DataGrantPatch, event: Pick<DataGrantEvent, "action" | "actor" | "reason" | "detail" | "at">): Promise<DataGrant | null>;
  events(grantId: number): Promise<DataGrantEvent[]>;
}

const same = (a: NewDataGrant, r: DataGrant) => r.status === "active" && r.granteeType === a.granteeType && r.granteeId === a.granteeId && r.sourceKey === a.sourceKey && r.collection === a.collection && r.ownerTenantId === a.ownerTenantId;

export class MemoryDataGrantStore implements DataGrantStore {
  private rows: DataGrant[] = [];
  private log: DataGrantEvent[] = [];
  private copy = (g: DataGrant): DataGrant => ({ ...g, limits: { ...g.limits, ...(g.limits.fields ? { fields: [...g.limits.fields] } : {}) } });
  async listForGrantee(type: GranteeType, id: string) {
    return this.rows.filter((r) => r.granteeType === type && r.granteeId === id).map(this.copy);
  }
  async list(filter: { sourceKey?: string; status?: GrantStatus } = {}) {
    return this.rows.filter((r) => (!filter.sourceKey || r.sourceKey === filter.sourceKey) && (!filter.status || r.status === filter.status)).map(this.copy);
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? this.copy(r) : null;
  }
  async create(g: NewDataGrant) {
    if (this.rows.some((r) => same(g, r))) return null;
    const row: DataGrant = { ...g, id: this.rows.length + 1, status: "active", updatedAt: g.createdAt, updatedBy: g.createdBy, closedReason: null };
    this.rows.push(row);
    this.log.push({ grantId: row.id, action: "granted", actor: g.createdBy, reason: g.reason, detail: JSON.stringify({ limits: g.limits, endsAt: g.endsAt }), at: g.createdAt });
    return this.copy(row);
  }
  async update(id: number, patch: DataGrantPatch, event: Pick<DataGrantEvent, "action" | "actor" | "reason" | "detail" | "at">) {
    const row = this.rows.find((x) => x.id === id);
    if (!row || row.status !== "active") return null;
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.limits !== undefined) row.limits = patch.limits;
    if (patch.endsAt !== undefined) row.endsAt = patch.endsAt;
    if (patch.closedReason !== undefined) row.closedReason = patch.closedReason;
    row.updatedBy = event.actor;
    row.updatedAt = event.at;
    this.log.push({ grantId: id, ...event });
    return this.copy(row);
  }
  async events(grantId: number) {
    return this.log.filter((e) => e.grantId === grantId).map((e) => ({ ...e }));
  }
}

const parseLimits = (raw: unknown): GrantLimits => {
  try {
    const v = JSON.parse(String(raw ?? "{}")) as GrantLimits;
    return { ...(Array.isArray(v.fields) ? { fields: v.fields.filter((f) => typeof f === "string") } : {}), ...(typeof v.maxItems === "number" ? { maxItems: v.maxItems } : {}) };
  } catch {
    return {};
  }
};

export class MysqlDataGrantStore implements DataGrantStore {
  constructor(private readonly pool: mysql.Pool) {}
  private map = (r: mysql.RowDataPacket): DataGrant => ({
    id: Number(r.id),
    granteeType: r.grantee_type,
    granteeId: r.grantee_id,
    ownerTenantId: r.owner_tenant_id ?? null,
    sourceKey: r.source_key,
    collection: r.collection,
    mode: "read",
    status: r.status,
    limits: parseLimits(r.limits),
    startsAt: Number(r.starts_at),
    endsAt: r.ends_at === null ? null : Number(r.ends_at),
    reason: r.reason,
    createdBy: r.created_by,
    createdAt: Number(r.created_at),
    updatedBy: r.updated_by,
    updatedAt: Number(r.updated_at),
    closedReason: r.closed_reason ?? null,
  });
  async listForGrantee(type: GranteeType, id: string) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM data_source_grants WHERE grantee_type = ? AND grantee_id = ? ORDER BY id", [type, id]);
    return rows.map(this.map);
  }
  async list(filter: { sourceKey?: string; status?: GrantStatus } = {}) {
    const where: string[] = [];
    const args: string[] = [];
    if (filter.sourceKey) (where.push("source_key = ?"), args.push(filter.sourceKey));
    if (filter.status) (where.push("status = ?"), args.push(filter.status));
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT * FROM data_source_grants${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY id`, args);
    return rows.map(this.map);
  }
  async get(id: number) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM data_source_grants WHERE id = ?", [id]);
    return rows[0] ? this.map(rows[0]) : null;
  }
  async create(g: NewDataGrant) {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const [dup] = await conn.query<mysql.RowDataPacket[]>(
        "SELECT id FROM data_source_grants WHERE status = 'active' AND grantee_type = ? AND grantee_id = ? AND source_key = ? AND collection = ? AND (owner_tenant_id <=> ?) FOR UPDATE",
        [g.granteeType, g.granteeId, g.sourceKey, g.collection, g.ownerTenantId],
      );
      if (dup.length) {
        await conn.rollback();
        return null;
      }
      const [res] = await conn.query<mysql.ResultSetHeader>(
        "INSERT INTO data_source_grants (grantee_type, grantee_id, owner_tenant_id, source_key, collection, mode, status, limits, starts_at, ends_at, reason, created_by, created_at, updated_by, updated_at) VALUES (?,?,?,?,?,?, 'active', ?,?,?,?,?,?,?,?)",
        [g.granteeType, g.granteeId, g.ownerTenantId, g.sourceKey, g.collection, g.mode, JSON.stringify(g.limits), g.startsAt, g.endsAt, g.reason, g.createdBy, g.createdAt, g.createdBy, g.createdAt],
      );
      await conn.query("INSERT INTO data_source_grant_events (grant_id, action, actor, reason, detail, at) VALUES (?,?,?,?,?,?)", [res.insertId, "granted", g.createdBy, g.reason, JSON.stringify({ limits: g.limits, endsAt: g.endsAt }), g.createdAt]);
      await conn.commit();
      return (await this.get(res.insertId))!;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }
  async update(id: number, patch: DataGrantPatch, event: Pick<DataGrantEvent, "action" | "actor" | "reason" | "detail" | "at">) {
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      const sets: string[] = ["updated_by = ?", "updated_at = ?"];
      const args: unknown[] = [event.actor, event.at];
      if (patch.status !== undefined) (sets.push("status = ?"), args.push(patch.status));
      if (patch.limits !== undefined) (sets.push("limits = ?"), args.push(JSON.stringify(patch.limits)));
      if (patch.endsAt !== undefined) (sets.push("ends_at = ?"), args.push(patch.endsAt));
      if (patch.closedReason !== undefined) (sets.push("closed_reason = ?"), args.push(patch.closedReason));
      const [res] = await conn.query<mysql.ResultSetHeader>(`UPDATE data_source_grants SET ${sets.join(", ")} WHERE id = ? AND status = 'active'`, [...args, id]);
      if (!res.affectedRows) {
        await conn.rollback();
        return null;
      }
      await conn.query("INSERT INTO data_source_grant_events (grant_id, action, actor, reason, detail, at) VALUES (?,?,?,?,?,?)", [id, event.action, event.actor, event.reason, event.detail, event.at]);
      await conn.commit();
      return await this.get(id);
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
  }
  async events(grantId: number) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM data_source_grant_events WHERE grant_id = ? ORDER BY id", [grantId]);
    return rows.map((r) => ({ grantId: Number(r.grant_id), action: r.action as GrantAction, actor: r.actor, reason: r.reason ?? null, detail: r.detail ?? null, at: Number(r.at) }));
  }
}

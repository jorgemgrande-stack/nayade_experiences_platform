/**
 * Autorizaciones EXPRESAS para que una empresa con condiciones personalizadas compre un módulo concreto (CRM 0061).
 * El módulo va en su propia suscripción: el acuerdo no se toca y las demás empresas siguen bloqueadas.
 */
import type mysql from "mysql2/promise";
import type { RowDataPacket } from "mysql2/promise";
import type { StripeMode } from "../stripe/config";

export interface ModuleAuthorization {
  id: number;
  tenantId: string;
  productKey: string;
  reason: string;
  grantedBy: string;
  grantedAt: number;
  expiresAt: number | null;
  revokedBy: string | null;
  revokedAt: number | null;
}

export type NewModuleAuthorization = Pick<ModuleAuthorization, "tenantId" | "productKey" | "reason" | "grantedBy" | "grantedAt" | "expiresAt">;

export const isLiveAuthorization = (a: ModuleAuthorization, now: number) => a.revokedAt === null && (a.expiresAt === null || a.expiresAt > now);

export interface ModuleAuthorizationStore {
  list(tenantId: string): Promise<ModuleAuthorization[]>;
  /** Concede (o renueva) la autorización de un producto: la anterior sin revocar queda revocada por quien concede. */
  grant(a: NewModuleAuthorization): Promise<ModuleAuthorization>;
  /** null: no había autorización sin revocar. */
  revoke(tenantId: string, productKey: string, by: string, at: number): Promise<ModuleAuthorization | null>;
}

export class MemoryModuleAuthorizationStore implements ModuleAuthorizationStore {
  private rows: ModuleAuthorization[] = [];
  async list(tenantId: string) {
    return this.rows.filter((r) => r.tenantId === tenantId).map((r) => ({ ...r }));
  }
  async grant(a: NewModuleAuthorization) {
    await this.revoke(a.tenantId, a.productKey, a.grantedBy, a.grantedAt);
    const row: ModuleAuthorization = { ...a, id: this.rows.length + 1, revokedBy: null, revokedAt: null };
    this.rows.push(row);
    return { ...row };
  }
  async revoke(tenantId: string, productKey: string, by: string, at: number) {
    const r = this.rows.find((x) => x.tenantId === tenantId && x.productKey === productKey && x.revokedAt === null);
    if (!r) return null;
    Object.assign(r, { revokedBy: by, revokedAt: at });
    return { ...r };
  }
}

type Row = RowDataPacket & Record<string, unknown>;

export class MysqlModuleAuthorizationStore implements ModuleAuthorizationStore {
  private readonly lm: 0 | 1;
  constructor(
    private pool: mysql.Pool,
    mode: StripeMode = "test",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }
  private row = (r: Row): ModuleAuthorization => ({
    id: Number(r.id),
    tenantId: String(r.tenant_id),
    productKey: String(r.product_key),
    reason: String(r.reason),
    grantedBy: String(r.granted_by),
    grantedAt: Number(r.granted_at),
    expiresAt: r.expires_at == null ? null : Number(r.expires_at),
    revokedBy: (r.revoked_by as string | null) ?? null,
    revokedAt: r.revoked_at == null ? null : Number(r.revoked_at),
  });
  async list(tenantId: string) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM module_purchase_authorizations WHERE tenant_id = ? AND livemode = ? ORDER BY id", [tenantId, this.lm]);
    return rows.map(this.row);
  }
  async grant(a: NewModuleAuthorization) {
    await this.revoke(a.tenantId, a.productKey, a.grantedBy, a.grantedAt);
    await this.pool.query(
      "INSERT INTO module_purchase_authorizations (livemode, tenant_id, product_key, reason, granted_by, granted_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [this.lm, a.tenantId, a.productKey, a.reason.slice(0, 300), a.grantedBy.slice(0, 100), a.grantedAt, a.expiresAt],
    );
    return (await this.list(a.tenantId)).filter((x) => x.productKey === a.productKey && x.revokedAt === null).pop()!;
  }
  async revoke(tenantId: string, productKey: string, by: string, at: number) {
    const [r] = await this.pool.query<mysql.ResultSetHeader>("UPDATE module_purchase_authorizations SET revoked_by = ?, revoked_at = ? WHERE tenant_id = ? AND product_key = ? AND livemode = ? AND revoked_at IS NULL", [by.slice(0, 100), at, tenantId, productKey, this.lm]);
    if (!r.affectedRows) return null;
    return (await this.list(tenantId)).filter((x) => x.productKey === productKey).pop() ?? null;
  }
}

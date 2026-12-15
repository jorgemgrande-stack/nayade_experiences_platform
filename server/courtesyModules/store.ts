/**
 * Almacén de las altas de módulos de empresas con plan de cortesía (CRM 0060). Una fila por alta (sesión de Checkout
 * de Stripe) y, tras pagarla, la suscripción de módulos. Solo el plano de control escribe.
 */
import type mysql from "mysql2/promise";
import type { RowDataPacket } from "mysql2/promise";
import type { StripeMode } from "../stripe/config";

export type CourtesyPurchaseStatus = "pending" | "active" | "canceled" | "expired";

export interface CourtesyModulePurchase {
  /** Desde 1.000.000.000: no choca con ningún pedido. */
  id: number;
  tenantId: string;
  companyId: number;
  stripeCustomerId: string;
  idempotencyKey: string;
  sessionId: string | null;
  subscriptionId: string | null;
  productKeys: string[];
  status: CourtesyPurchaseStatus;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export type NewCourtesyModulePurchase = Pick<CourtesyModulePurchase, "tenantId" | "companyId" | "stripeCustomerId" | "idempotencyKey" | "productKeys" | "createdBy" | "createdAt">;

export const COURTESY_PURCHASE_ID_BASE = 1_000_000_000;
export const isCourtesyPurchaseId = (id: number) => Number.isInteger(id) && id >= COURTESY_PURCHASE_ID_BASE;

export class CourtesyPurchaseError extends Error {
  constructor(
    public code: "live_exists" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "CourtesyPurchaseError";
  }
}

export interface CourtesyModuleStore {
  /** Alta idempotente por clave. Una sola alta viva (pendiente o activa) por empresa: otra distinta falla con `live_exists`. */
  insert(p: NewCourtesyModulePurchase): Promise<{ purchase: CourtesyModulePurchase; created: boolean }>;
  byId(id: number): Promise<CourtesyModulePurchase | null>;
  byKey(key: string): Promise<CourtesyModulePurchase | null>;
  bySession(sessionId: string): Promise<CourtesyModulePurchase | null>;
  bySubscription(subscriptionId: string): Promise<CourtesyModulePurchase | null>;
  /** El alta viva (pendiente o activa) de la empresa. */
  liveOf(tenantId: string): Promise<CourtesyModulePurchase | null>;
  setSession(id: number, sessionId: string, now: number): Promise<void>;
  /** Pasa a `active` con su suscripción (idempotente). */
  activate(id: number, subscriptionId: string, now: number): Promise<void>;
  setStatus(id: number, status: "canceled" | "expired", now: number): Promise<void>;
  pending(limit: number): Promise<CourtesyModulePurchase[]>;
}

export class MemoryCourtesyModuleStore implements CourtesyModuleStore {
  private rows: CourtesyModulePurchase[] = [];
  private next = COURTESY_PURCHASE_ID_BASE;
  async insert(p: NewCourtesyModulePurchase) {
    const prev = this.rows.find((r) => r.idempotencyKey === p.idempotencyKey);
    if (prev) return { purchase: { ...prev }, created: false };
    if (this.rows.some((r) => r.tenantId === p.tenantId && (r.status === "pending" || r.status === "active"))) throw new CourtesyPurchaseError("live_exists", "La empresa ya tiene un alta de módulos en curso o activa");
    const row: CourtesyModulePurchase = { ...p, productKeys: [...p.productKeys], id: this.next++, sessionId: null, subscriptionId: null, status: "pending", updatedAt: p.createdAt };
    this.rows.push(row);
    return { purchase: { ...row }, created: true };
  }
  private find = (f: (r: CourtesyModulePurchase) => boolean) => {
    const r = this.rows.find(f);
    return r ? { ...r, productKeys: [...r.productKeys] } : null;
  };
  async byId(id: number) {
    return this.find((r) => r.id === id);
  }
  async byKey(key: string) {
    return this.find((r) => r.idempotencyKey === key);
  }
  async bySession(sessionId: string) {
    return this.find((r) => r.sessionId === sessionId);
  }
  async bySubscription(subscriptionId: string) {
    return this.find((r) => r.subscriptionId === subscriptionId);
  }
  async liveOf(tenantId: string) {
    return this.find((r) => r.tenantId === tenantId && (r.status === "pending" || r.status === "active"));
  }
  async setSession(id: number, sessionId: string, now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (r) Object.assign(r, { sessionId, updatedAt: now });
  }
  async activate(id: number, subscriptionId: string, now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (r && r.status === "pending") Object.assign(r, { status: "active", subscriptionId, updatedAt: now });
  }
  async setStatus(id: number, status: "canceled" | "expired", now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (r && (r.status === "pending" || r.status === "active")) Object.assign(r, { status, updatedAt: now });
  }
  async pending(limit: number) {
    return this.rows
      .filter((r) => r.status === "pending")
      .slice(0, limit)
      .map((r) => ({ ...r, productKeys: [...r.productKeys] }));
  }
}

type Row = RowDataPacket & Record<string, unknown>;
const keys = (v: unknown): string[] => {
  const x = typeof v === "string" ? JSON.parse(v) : v;
  return Array.isArray(x) ? x.map(String) : [];
};

export class MysqlCourtesyModuleStore implements CourtesyModuleStore {
  private readonly lm: 0 | 1;
  constructor(
    private pool: mysql.Pool,
    readonly mode: StripeMode = "test",
  ) {
    this.lm = mode === "live" ? 1 : 0;
  }
  private row = (r: Row): CourtesyModulePurchase => ({
    id: Number(r.id),
    tenantId: String(r.tenant_id),
    companyId: Number(r.company_id),
    stripeCustomerId: String(r.stripe_customer_id),
    idempotencyKey: String(r.idempotency_key),
    sessionId: (r.stripe_session_id as string | null) ?? null,
    subscriptionId: (r.stripe_subscription_id as string | null) ?? null,
    productKeys: keys(r.product_keys_json),
    status: r.status as CourtesyPurchaseStatus,
    createdBy: String(r.created_by),
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  });
  private async one(where: string, args: unknown[]) {
    const [rows] = await this.pool.query<Row[]>(`SELECT * FROM courtesy_module_purchases WHERE ${where} AND livemode = ? ORDER BY id DESC LIMIT 1`, [...args, this.lm]);
    return rows[0] ? this.row(rows[0]) : null;
  }
  async insert(p: NewCourtesyModulePurchase) {
    try {
      const [r] = await this.pool.query<mysql.ResultSetHeader>(
        `INSERT INTO courtesy_module_purchases (livemode, tenant_id, company_id, stripe_customer_id, idempotency_key, product_keys_json, status, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        [this.lm, p.tenantId, p.companyId, p.stripeCustomerId, p.idempotencyKey, JSON.stringify(p.productKeys), p.createdBy.slice(0, 100), p.createdAt, p.createdAt],
      );
      return { purchase: (await this.byId(Number(r.insertId)))!, created: true };
    } catch (e) {
      if ((e as { code?: string }).code !== "ER_DUP_ENTRY") throw e;
      const prev = await this.byKey(p.idempotencyKey);
      if (prev) return { purchase: prev, created: false };
      throw new CourtesyPurchaseError("live_exists", "La empresa ya tiene un alta de módulos en curso o activa");
    }
  }
  byId(id: number) {
    return this.one("id = ?", [id]);
  }
  byKey(key: string) {
    return this.one("idempotency_key = ?", [key]);
  }
  bySession(sessionId: string) {
    return this.one("stripe_session_id = ?", [sessionId]);
  }
  bySubscription(subscriptionId: string) {
    return this.one("stripe_subscription_id = ?", [subscriptionId]);
  }
  liveOf(tenantId: string) {
    return this.one("tenant_id = ? AND status IN ('pending','active')", [tenantId]);
  }
  async setSession(id: number, sessionId: string, now: number) {
    await this.pool.query("UPDATE courtesy_module_purchases SET stripe_session_id = ?, updated_at = ? WHERE id = ? AND livemode = ?", [sessionId, now, id, this.lm]);
  }
  async activate(id: number, subscriptionId: string, now: number) {
    await this.pool.query("UPDATE courtesy_module_purchases SET status = 'active', stripe_subscription_id = ?, updated_at = ? WHERE id = ? AND livemode = ? AND status = 'pending'", [subscriptionId, now, id, this.lm]);
  }
  async setStatus(id: number, status: "canceled" | "expired", now: number) {
    await this.pool.query("UPDATE courtesy_module_purchases SET status = ?, updated_at = ? WHERE id = ? AND livemode = ? AND status IN ('pending','active')", [status, now, id, this.lm]);
  }
  async pending(limit: number) {
    const [rows] = await this.pool.query<Row[]>("SELECT * FROM courtesy_module_purchases WHERE status = 'pending' AND livemode = ? ORDER BY id LIMIT ?", [this.lm, limit]);
    return rows.map(this.row);
  }
}

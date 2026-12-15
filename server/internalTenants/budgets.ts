/**
 * Presupuestos de consumo de la empresa interna (mensuales, en céntimos de euro) y su estado. Alcance `total` o un
 * módulo/área (ver `resources.ts`). Solo informan y alertan: no cortan servicio ni mueven dinero.
 */
import type mysql from "mysql2/promise";

export interface Budget {
  tenantId: string;
  scope: string;
  monthlyCents: number;
  /** Porcentaje del presupuesto a partir del cual se avisa (1–99). */
  warnPct: number;
  updatedBy: string;
  updatedAt: number;
}

export interface BudgetStore {
  list(tenantId: string): Promise<Budget[]>;
  upsert(b: Budget): Promise<void>;
  remove(tenantId: string, scope: string): Promise<boolean>;
}

export class MemoryBudgetStore implements BudgetStore {
  private rows = new Map<string, Budget>();
  async list(tenantId: string) {
    return Array.from(this.rows.values()).filter((b) => b.tenantId === tenantId).map((b) => ({ ...b }));
  }
  async upsert(b: Budget) {
    this.rows.set(`${b.tenantId}|${b.scope}`, { ...b });
  }
  async remove(tenantId: string, scope: string) {
    return this.rows.delete(`${tenantId}|${scope}`);
  }
}

export class MysqlBudgetStore implements BudgetStore {
  constructor(private pool: mysql.Pool) {}
  async list(tenantId: string) {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM internal_budgets WHERE tenant_id = ? ORDER BY scope", [tenantId]);
      return rows.map((r) => ({ tenantId: String(r.tenant_id), scope: String(r.scope), monthlyCents: Number(r.monthly_cents), warnPct: Number(r.warn_pct), updatedBy: String(r.updated_by), updatedAt: Number(r.updated_at) }));
    } catch (e) {
      if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [];
      throw e;
    }
  }
  async upsert(b: Budget) {
    await this.pool.query(
      "INSERT INTO internal_budgets (tenant_id, scope, monthly_cents, warn_pct, updated_by, updated_at) VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE monthly_cents = VALUES(monthly_cents), warn_pct = VALUES(warn_pct), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)",
      [b.tenantId, b.scope, b.monthlyCents, b.warnPct, b.updatedBy, b.updatedAt],
    );
  }
  async remove(tenantId: string, scope: string) {
    const [r] = await this.pool.query<mysql.ResultSetHeader>("DELETE FROM internal_budgets WHERE tenant_id = ? AND scope = ?", [tenantId, scope]);
    return r.affectedRows > 0;
  }
}

export type BudgetState = "ok" | "warning" | "exceeded";
export const budgetState = (spentCents: number, b: Pick<Budget, "monthlyCents" | "warnPct">): { ratio: number; state: BudgetState } => {
  const ratio = b.monthlyCents > 0 ? spentCents / b.monthlyCents : 0;
  return { ratio: Math.round(ratio * 1000) / 1000, state: ratio >= 1 ? "exceeded" : ratio >= b.warnPct / 100 ? "warning" : "ok" };
};

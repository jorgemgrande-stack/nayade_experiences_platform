/**
 * Preferencias de aviso de «Mis recursos», guardadas en el SERVIDOR (registro, tabla `internal_resource_prefs`):
 * persisten entre dispositivos y navegadores.
 *  - Nivel de EMPRESA (`operator_id = 0`): umbral de aviso por defecto de los presupuestos nuevos (`warnPct`) y escalones de
 *    aviso de los límites (`limitThresholds`, siempre con el 100 %). Los fija quien administra presupuestos.
 *  - Nivel de PERSONA (operador del CRM): puede afinar sus propios umbrales (si no, hereda los de la empresa), pedir
 *    avisos por correo (apagados por defecto) y elegir idioma.
 */
import type mysql from "mysql2/promise";
import { isLocale, type Locale } from "./resourceCatalog";

export const DEFAULT_WARN_PCT = 80;
export const DEFAULT_LIMIT_THRESHOLDS: readonly number[] = [70, 85, 100];
export const COMPANY = 0;

/** Escalones de aviso: enteros 1–100, sin repetir y ordenados; el 100 % siempre está (el límite alcanzado no se puede dejar sin aviso). */
export function normalizeThresholds(list: unknown): number[] | null {
  if (!Array.isArray(list) || list.length === 0 || list.length > 6) return null;
  if (list.some((x) => !Number.isInteger(x) || x < 1 || x > 100)) return null;
  return Array.from(new Set([...(list as number[]), 100])).sort((a, b) => a - b);
}

export interface TenantPrefs {
  warnPct: number;
  limitThresholds: number[];
  updatedBy: string | null;
  updatedAt: number | null;
}
export interface UserPrefs {
  operatorId: number;
  /** `null` = hereda el de la empresa. */
  warnPct: number | null;
  limitThresholds: number[] | null;
  /** Avisos por correo: apagados por defecto. */
  emailAlerts: boolean;
  locale: Locale | null;
  updatedAt: number | null;
}

export const defaultTenantPrefs = (): TenantPrefs => ({ warnPct: DEFAULT_WARN_PCT, limitThresholds: [...DEFAULT_LIMIT_THRESHOLDS], updatedBy: null, updatedAt: null });
export const defaultUserPrefs = (operatorId: number): UserPrefs => ({ operatorId, warnPct: null, limitThresholds: null, emailAlerts: false, locale: null, updatedAt: null });

/** Lo que de verdad se aplica a una persona: lo suyo, y si no, lo de la empresa. */
export const effectivePrefs = (tenant: TenantPrefs, user: UserPrefs | null) => ({ warnPct: user?.warnPct ?? tenant.warnPct, limitThresholds: user?.limitThresholds ?? tenant.limitThresholds });

export interface PrefsStore {
  getTenant(tenantId: string): Promise<TenantPrefs>;
  setTenant(tenantId: string, p: { warnPct: number; limitThresholds: number[] }, by: string, at: number): Promise<TenantPrefs>;
  getUser(tenantId: string, operatorId: number): Promise<UserPrefs>;
  setUser(tenantId: string, p: Omit<UserPrefs, "updatedAt">, at: number): Promise<UserPrefs>;
  /** Personas que han pedido avisos por correo. */
  listEmailOptIns(tenantId: string): Promise<UserPrefs[]>;
}

export class MemoryPrefsStore implements PrefsStore {
  private tenants = new Map<string, TenantPrefs>();
  private users = new Map<string, UserPrefs>();
  async getTenant(tenantId: string) {
    const t = this.tenants.get(tenantId);
    return t ? { ...t, limitThresholds: [...t.limitThresholds] } : defaultTenantPrefs();
  }
  async setTenant(tenantId: string, p: { warnPct: number; limitThresholds: number[] }, by: string, at: number) {
    this.tenants.set(tenantId, { warnPct: p.warnPct, limitThresholds: [...p.limitThresholds], updatedBy: by, updatedAt: at });
    return this.getTenant(tenantId);
  }
  async getUser(tenantId: string, operatorId: number) {
    const u = this.users.get(`${tenantId}|${operatorId}`);
    return u ? { ...u, limitThresholds: u.limitThresholds ? [...u.limitThresholds] : null } : defaultUserPrefs(operatorId);
  }
  async setUser(tenantId: string, p: Omit<UserPrefs, "updatedAt">, at: number) {
    this.users.set(`${tenantId}|${p.operatorId}`, { ...p, updatedAt: at });
    return this.getUser(tenantId, p.operatorId);
  }
  async listEmailOptIns(tenantId: string) {
    return Array.from(this.users.entries()).filter(([k, u]) => k.startsWith(`${tenantId}|`) && u.emailAlerts).map(([, u]) => ({ ...u }));
  }
}

const csv = (list: number[] | null) => (list ? list.join(",") : null);
const parseCsv = (v: unknown): number[] | null => {
  if (typeof v !== "string" || !v) return null;
  return normalizeThresholds(v.split(",").map(Number));
};

export class MysqlPrefsStore implements PrefsStore {
  constructor(private pool: mysql.Pool) {}
  private async rows(tenantId: string, operatorId?: number): Promise<mysql.RowDataPacket[]> {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT * FROM internal_resource_prefs WHERE tenant_id = ?${operatorId === undefined ? "" : " AND operator_id = ?"}`, operatorId === undefined ? [tenantId] : [tenantId, operatorId]);
      return rows;
    } catch (e) {
      if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [];
      throw e;
    }
  }
  private user(r: mysql.RowDataPacket): UserPrefs {
    return { operatorId: Number(r.operator_id), warnPct: r.warn_pct === null ? null : Number(r.warn_pct), limitThresholds: parseCsv(r.limit_thresholds), emailAlerts: !!r.email_alerts, locale: isLocale(r.locale) ? r.locale : null, updatedAt: Number(r.updated_at) };
  }
  async getTenant(tenantId: string) {
    const r = (await this.rows(tenantId, COMPANY))[0];
    if (!r) return defaultTenantPrefs();
    return { warnPct: r.warn_pct === null ? DEFAULT_WARN_PCT : Number(r.warn_pct), limitThresholds: parseCsv(r.limit_thresholds) ?? [...DEFAULT_LIMIT_THRESHOLDS], updatedBy: String(r.updated_by), updatedAt: Number(r.updated_at) };
  }
  async setTenant(tenantId: string, p: { warnPct: number; limitThresholds: number[] }, by: string, at: number) {
    await this.pool.query(
      "INSERT INTO internal_resource_prefs (tenant_id, operator_id, warn_pct, limit_thresholds, email_alerts, locale, updated_by, updated_at) VALUES (?,?,?,?,0,NULL,?,?) ON DUPLICATE KEY UPDATE warn_pct = VALUES(warn_pct), limit_thresholds = VALUES(limit_thresholds), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)",
      [tenantId, COMPANY, p.warnPct, csv(p.limitThresholds), by, at],
    );
    return this.getTenant(tenantId);
  }
  async getUser(tenantId: string, operatorId: number) {
    const r = (await this.rows(tenantId, operatorId))[0];
    return r ? this.user(r) : defaultUserPrefs(operatorId);
  }
  async setUser(tenantId: string, p: Omit<UserPrefs, "updatedAt">, at: number) {
    await this.pool.query(
      "INSERT INTO internal_resource_prefs (tenant_id, operator_id, warn_pct, limit_thresholds, email_alerts, locale, updated_by, updated_at) VALUES (?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE warn_pct = VALUES(warn_pct), limit_thresholds = VALUES(limit_thresholds), email_alerts = VALUES(email_alerts), locale = VALUES(locale), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)",
      [tenantId, p.operatorId, p.warnPct, csv(p.limitThresholds), p.emailAlerts ? 1 : 0, p.locale, `operator:${p.operatorId}`, at],
    );
    return this.getUser(tenantId, p.operatorId);
  }
  async listEmailOptIns(tenantId: string) {
    return (await this.rows(tenantId)).filter((r) => Number(r.operator_id) !== COMPANY && !!r.email_alerts).map((r) => this.user(r));
  }
}

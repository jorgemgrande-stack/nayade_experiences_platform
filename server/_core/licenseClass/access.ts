/**
 * Clase de licencia de la empresa en curso (registro 0021), SOLO para que el panel se presente bien: una empresa
 * corporativa interna no está bajo ningún plan comercial. La marca la fija solo el plano de control; el Core la lee.
 * Sin la tabla (migración sin aplicar), sin registro o con error: ninguna clase (nunca se supone interna).
 */
import type mysql from "mysql2/promise";
import { getTenantId, getTenantMode } from "../tenant";
import { CORPORATE_LICENSE_CLASS, type CorporateLicenseClass } from "../../../shared/corporateNav";

export interface LicenseClassReader {
  classOf(tenantId: string): Promise<CorporateLicenseClass | null>;
}

export class MysqlLicenseClassReader implements LicenseClassReader {
  constructor(private pool: mysql.Pool) {}
  async classOf(tenantId: string): Promise<CorporateLicenseClass | null> {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT license_class FROM tenant_license_class WHERE tenant_id = ? AND revoked_at IS NULL LIMIT 1", [tenantId]);
      return rows[0]?.license_class === CORPORATE_LICENSE_CLASS ? CORPORATE_LICENSE_CLASS : null;
    } catch {
      return null;
    }
  }
}

let reader: LicenseClassReader | null = null;
const cache = new Map<string, { at: number; v: CorporateLicenseClass | null }>();
const TTL_MS = 30_000;

export function configureLicenseClassAccess(r: LicenseClassReader | null): void {
  reader = r;
  cache.clear();
}

/** Clase de licencia de la empresa en curso; null fuera de multiempresa, sin lector o si no tiene clase especial. */
export async function currentLicenseClass(now = Date.now()): Promise<CorporateLicenseClass | null> {
  if (!reader || getTenantMode() !== "multi") return null;
  const id = getTenantId();
  const hit = cache.get(id);
  if (hit && now - hit.at < TTL_MS) return hit.v;
  const v = await reader.classOf(id).catch(() => null);
  cache.set(id, { at: now, v });
  return v;
}

export const isCorporateInternal = async (): Promise<boolean> => (await currentLicenseClass()) === CORPORATE_LICENSE_CLASS;

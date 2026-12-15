/**
 * Configuración central de la telefonía (la escribe SOLO el plano de control; el Core la lee del registro). Con caché corta para
 * que el interruptor del panel surta efecto sin reiniciar. Cierra ante el error: si la tabla existe y no se puede leer, no se
 * abre ningún país ni ninguna modalidad distinta de la cuenta existente.
 */
import mysql from "mysql2/promise";
import { LINK_MODALITIES, TELEPHONY_MODES, type CentralTelephonyConfig, type LinkModality, type TelephonyMode } from "../../shared/zadarmaPolicy";

export type CentralRead = CentralTelephonyConfig | null | "unavailable";

/** Normaliza lo leído: cualquier valor desconocido se descarta. */
export function parseCentralConfig(raw: unknown): CentralTelephonyConfig {
  const o = (typeof raw === "string" ? JSON.parse(raw) : raw ?? {}) as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const mode = (TELEPHONY_MODES as readonly string[]).includes(String(o.mode)) ? (o.mode as TelephonyMode) : "off";
  return {
    mode,
    modalities: strings(o.modalities).filter((m): m is LinkModality => (LINK_MODALITIES as readonly string[]).includes(m)),
    orderingCountries: strings(o.orderingCountries).map((c) => c.toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)),
    partnerPublicUrl: typeof o.partnerPublicUrl === "string" && o.partnerPublicUrl ? o.partnerPublicUrl : null,
    pilotTenants: strings(o.pilotTenants).map((t) => t.toLowerCase()),
  };
}

export type CentralReader = () => Promise<CentralRead>;

const registryReader = (): CentralReader => {
  let pool: mysql.Pool | undefined;
  return async () => {
    const uri = process.env.REGISTRY_DATABASE_URL;
    if (!uri) return null;
    try {
      pool ??= mysql.createPool({ uri, connectionLimit: 1, connectTimeout: 3_000 });
      const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT config FROM telephony_config WHERE provider = 'zadarma' LIMIT 1");
      return rows.length ? parseCentralConfig(rows[0]!.config) : null;
    } catch (e) {
      return (e as { code?: string }).code === "ER_NO_SUCH_TABLE" ? null : "unavailable";
    }
  };
};

export const CENTRAL_TTL_MS = 30_000;
let reader: CentralReader = registryReader();
let cache: { at: number; value: CentralRead } | null = null;

/** Lo último leído (síncrono). Antes de la primera lectura: sin configuración. */
export const currentCentralConfig = (): CentralRead => cache?.value ?? null;

export async function loadCentralConfig(now = Date.now()): Promise<CentralRead> {
  if (!cache || now - cache.at >= CENTRAL_TTL_MS) cache = { at: now, value: await reader() };
  return cache.value;
}

/** Para pruebas y para el recorrido local. */
export function setCentralReader(r: CentralReader | null): void {
  reader = r ?? registryReader();
  cache = null;
}

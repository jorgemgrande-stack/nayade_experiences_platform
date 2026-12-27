/**
 * Bandeja GoHighLevel: integración HEREDADA. Elephant WhatsApp AI (licencia `whatsapp-ai`) ya no la concede a quien contrata hoy:
 * solo la conservan las empresas que de verdad trabajan con GoHighLevel (credenciales de la bandeja o de la cuenta guardadas, o
 * conversaciones ya recibidas). No se borra ni se desinstala nada: es una condición de lectura, sin migración ni cambio de licencias.
 */
export interface GhlProbePool { execute(sql: string): Promise<unknown> }

const KEYS_SQL = "SELECT `key`, `value` FROM site_settings WHERE `key` IN ('ghlInboxToken','ghlApiKey','site_ghl_api_key')";
const ROWS_SQL = "SELECT 1 AS x FROM ghl_conversations LIMIT 1";

const rows = (r: unknown): unknown[] => (Array.isArray(r) && Array.isArray(r[0]) ? (r[0] as unknown[]) : []);

export async function ghlInboxLegacyAvailable(pool: GhlProbePool, hasAccountCredentials: () => Promise<boolean>): Promise<boolean> {
  try {
    if (rows(await pool.execute(KEYS_SQL)).some((r) => !!(r as { value?: string }).value)) return true;
  } catch { /* tabla ausente: sin integración */ }
  try { if (await hasAccountCredentials()) return true; } catch { /* sin credenciales */ }
  try { if (rows(await pool.execute(ROWS_SQL)).length > 0) return true; } catch { /* sin tabla */ }
  return false;
}

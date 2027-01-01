/**
 * Ajuste por empresa de la búsqueda por significado. Reutiliza `knowledge_sources` (sin migración) con la fila
 * `consumer:semantic`: ese prefijo ya queda fuera de la lista de fuentes y de `setSource`, y no es un asistente, así que
 * `readConsumerSettings` la ignora. Sin fila = apagado.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../_core/dbRegistry";
import { isMissingTable, KnowledgeNotInstalled } from "../store";

const ROW = "consumer:semantic";
const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);

export async function readSemanticSetting(): Promise<boolean> {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  try {
    const r = rowsOf(await db.execute(sql`SELECT is_enabled FROM knowledge_sources WHERE source = ${ROW}`))[0];
    return r?.is_enabled === 1 || r?.is_enabled === true || r?.is_enabled === "1";
  } catch (e) {
    if (isMissingTable(e)) return false;
    throw e;
  }
}

export async function writeSemanticSetting(enabled: boolean, actor: number | null): Promise<void> {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  try {
    await db.execute(sql`INSERT INTO knowledge_sources (source, is_enabled, updated_by) VALUES (${ROW}, ${enabled ? 1 : 0}, ${actor})
      ON DUPLICATE KEY UPDATE is_enabled = VALUES(is_enabled), updated_by = VALUES(updated_by)`);
  } catch (e) {
    if (isMissingTable(e)) throw new KnowledgeNotInstalled(["knowledge_sources"]);
    throw e;
  }
}

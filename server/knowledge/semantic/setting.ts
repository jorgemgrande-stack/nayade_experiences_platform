/**
 * Ajuste por empresa de la búsqueda por significado. Reutiliza `knowledge_sources` (sin migración) con la fila
 * `consumer:semantic`: ese prefijo ya queda fuera de la lista de fuentes y de `setSource`, y no es un asistente, así que
 * `readConsumerSettings` la ignora. Sin fila = apagado.
 * La auditoría de cada cambio (quién, cuándo, valor anterior y nuevo; los 20 últimos) se guarda en `last_summary`, como en
 * `consumerFlags.ts`.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../_core/dbRegistry";
import { isMissingTable, KnowledgeNotInstalled } from "../store";

const ROW = "consumer:semantic";
const AUDIT_KEEP = 20;
const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);
const isOn = (v: unknown) => v === 1 || v === true || v === "1";

export interface SemanticAuditEntry { at: string; by: number | null; from: boolean; to: boolean }

const parse = (v: unknown): SemanticAuditEntry[] => {
  try {
    const j = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(j?.audit) ? j.audit.slice(-AUDIT_KEEP) : [];
  } catch {
    return [];
  }
};

async function readRow(): Promise<{ enabled: boolean; audit: SemanticAuditEntry[] } | null> {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  try {
    const r = rowsOf(await db.execute(sql`SELECT is_enabled, last_summary FROM knowledge_sources WHERE source = ${ROW}`))[0];
    return { enabled: isOn(r?.is_enabled), audit: parse(r?.last_summary) };
  } catch (e) {
    if (isMissingTable(e)) return null;
    throw e;
  }
}

export async function readSemanticSetting(): Promise<boolean> {
  return (await readRow())?.enabled ?? false;
}

export async function readSemanticAudit(): Promise<SemanticAuditEntry[]> {
  return (await readRow())?.audit ?? [];
}

export async function writeSemanticSetting(enabled: boolean, actor: number | null, now = new Date()): Promise<void> {
  const cur = await readRow();
  if (!cur) throw new KnowledgeNotInstalled(["knowledge_sources"]);
  const audit = [...cur.audit, { at: now.toISOString(), by: actor, from: cur.enabled, to: enabled }].slice(-AUDIT_KEEP);
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  await db.execute(sql`INSERT INTO knowledge_sources (source, is_enabled, updated_by, last_summary) VALUES (${ROW}, ${enabled ? 1 : 0}, ${actor}, ${JSON.stringify({ audit })})
    ON DUPLICATE KEY UPDATE is_enabled = VALUES(is_enabled), updated_by = VALUES(updated_by), last_summary = VALUES(last_summary)`);
}

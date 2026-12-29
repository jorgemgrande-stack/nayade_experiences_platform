/**
 * Ajustes por empresa de «qué asistentes usan Elephant Knowledge». Se guardan en la BD de la empresa, REUTILIZANDO la tabla
 * `knowledge_sources` (migración 0111) con filas `consumer:<nombre>`: sin migración nueva. `is_enabled=0` (o sin fila) = apagado.
 * La auditoría de cada cambio (quién, cuándo, valor anterior y nuevo; los 20 últimos) se guarda en `last_summary`.
 * Las filas `consumer:*` no son fuentes de contenido: no aparecen en la lista de fuentes ni se pueden tocar con `setSource`.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { isMissingTable, KnowledgeNotInstalled } from "./store";
import { KNOWLEDGE_CONSUMERS, KNOWLEDGE_ENV_NAME, emergencyOff, type KnowledgeConsumer } from "./flags";

export const CONSUMER_ROW_PREFIX = "consumer:";
export const isConsumerRow = (source: string) => source.startsWith(CONSUMER_ROW_PREFIX);
const AUDIT_KEEP = 20;

export interface ConsumerAuditEntry { at: string; by: number | null; from: boolean; to: boolean }
/**
 * ¿El asistente consulta de verdad el conocimiento común en el código desplegado? Se actualiza SOLO cuando el cableado esté
 * fusionado: la pantalla lo muestra tal cual y no promete lo que no existe. (reception: promptFor, tras bandera por empresa.)
 */
export const CONSUMER_WIRED: Readonly<Record<KnowledgeConsumer, boolean>> = { whatsapp: true, reception: true, elea: true, copilot: false, voice_tool: false };

export interface ConsumerFlagView { connected: boolean; consumer: KnowledgeConsumer; enabled: boolean; emergencyOff: boolean; effective: boolean; updatedAt: string | null; updatedBy: number | null; audit: ConsumerAuditEntry[] }

const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);
const isOn = (v: unknown) => v === 1 || v === true || v === "1";
const parse = (v: unknown): ConsumerAuditEntry[] => {
  try {
    const j = typeof v === "string" ? JSON.parse(v) : v;
    return Array.isArray(j?.audit) ? j.audit.slice(-AUDIT_KEEP) : [];
  } catch {
    return [];
  }
};

/** Ajustes crudos de la empresa en curso. Lanza si la BD no responde (el llamante decide: `knowledgeFlags` ⇒ apagado). */
export async function readConsumerSettings(): Promise<Partial<Record<KnowledgeConsumer, boolean>>> {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  const out: Partial<Record<KnowledgeConsumer, boolean>> = {};
  let rows: any[];
  try {
    rows = rowsOf(await db.execute(sql`SELECT source, is_enabled FROM knowledge_sources WHERE source LIKE 'consumer:%'`));
  } catch (e) {
    if (isMissingTable(e)) return {}; // sin tablas: todo apagado
    throw e;
  }
  for (const r of rows) {
    const name = String(r.source).slice(CONSUMER_ROW_PREFIX.length) as KnowledgeConsumer;
    if ((KNOWLEDGE_CONSUMERS as readonly string[]).includes(name)) out[name] = isOn(r.is_enabled);
  }
  return out;
}

export async function listConsumerFlags(env: Record<string, string | undefined> = process.env): Promise<ConsumerFlagView[]> {
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  let rows: any[];
  try {
    rows = rowsOf(await db.execute(sql`SELECT source, is_enabled, updated_by, updated_at, last_summary FROM knowledge_sources WHERE source LIKE 'consumer:%'`));
  } catch (e) {
    if (isMissingTable(e)) throw new KnowledgeNotInstalled(["knowledge_sources"]); // la pantalla dice que la empresa no está preparada
    throw e;
  }
  return KNOWLEDGE_CONSUMERS.map((c) => {
    const r = rows.find((x) => x.source === CONSUMER_ROW_PREFIX + c);
    const enabled = r ? isOn(r.is_enabled) : false;
    const kill = emergencyOff(c, env);
    return { consumer: c, connected: CONSUMER_WIRED[c], enabled, emergencyOff: kill, effective: enabled && !kill, updatedAt: r?.updated_at ? new Date(r.updated_at).toISOString() : null, updatedBy: r?.updated_by == null ? null : Number(r.updated_by), audit: parse(r?.last_summary) };
  });
}

/** Cambia el ajuste de UN consumidor en la empresa en curso y anota la auditoría. Solo lo llama un administrador. */
export async function setConsumerFlag(consumer: KnowledgeConsumer, enabled: boolean, actor: number | null, now = new Date()): Promise<ConsumerFlagView> {
  if (!(KNOWLEDGE_CONSUMERS as readonly string[]).includes(consumer)) throw new Error("Asistente no válido");
  const db = await getTenantDatabase();
  if (!db) throw new Error("Base de datos no disponible");
  const name = CONSUMER_ROW_PREFIX + consumer;
  let cur: any;
  try {
    cur = rowsOf(await db.execute(sql`SELECT is_enabled, last_summary FROM knowledge_sources WHERE source = ${name}`))[0];
  } catch (e) {
    if (isMissingTable(e)) throw new KnowledgeNotInstalled(["knowledge_sources"]);
    throw e;
  }
  const from = cur ? isOn(cur.is_enabled) : false;
  const audit = [...parse(cur?.last_summary), { at: now.toISOString(), by: actor, from, to: enabled }].slice(-AUDIT_KEEP);
  await db.execute(sql`INSERT INTO knowledge_sources (source, is_enabled, updated_by, last_summary) VALUES (${name}, ${enabled ? 1 : 0}, ${actor}, ${JSON.stringify({ audit })})
    ON DUPLICATE KEY UPDATE is_enabled = VALUES(is_enabled), updated_by = VALUES(updated_by), last_summary = VALUES(last_summary)`);
  return (await listConsumerFlags()).find((v) => v.consumer === consumer)!;
}

export const consumerEnvName = (c: KnowledgeConsumer) => KNOWLEDGE_ENV_NAME[c];

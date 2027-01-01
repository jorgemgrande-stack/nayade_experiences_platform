/**
 * Persistencia de Elephant Knowledge en la BD de la empresa en curso (migración 0111). SQL parametrizado, tablas fuera de
 * drizzle/schema.ts (mismo patrón que Reception AI). Sin las tablas → `KnowledgeNotInstalled` (incidencia de preparación
 * específica, nunca una respuesta desinformada). Las entradas históricas de `reception_knowledge` se LEEN en vivo, sin copiarlas.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { readWhatsappExcluded } from "./whatsappExclusions";
import {
  KNOWLEDGE_CHANNELS, KNOWLEDGE_KINDS, KNOWLEDGE_LEVELS, KNOWLEDGE_ORIGINS, KNOWLEDGE_STATUSES, KNOWLEDGE_USES, channelModeOf,
  type KnowledgeChannel, type KnowledgeEntry, type KnowledgeKind, type KnowledgeUse,
} from "../../shared/knowledge";

export class KnowledgeNotInstalled extends Error {
  constructor(public readonly missing: string[] = ["knowledge_entries"]) {
    // El mensaje llega a la pantalla: sin nombres de tablas ni de migraciones (`missing` queda para diagnóstico).
    super("El conocimiento de esta empresa todavía no está preparado. Contacta con el soporte de Big Elephant.");
    this.name = "KnowledgeNotInstalled";
  }
}

export interface EntryInput {
  /** Sin indicar: no se cambia lo guardado. */
  usage?: KnowledgeUse;
  kind: KnowledgeKind;
  title: string;
  question: string | null;
  answer: string | null;
  content: string | null;
  category: string | null;
  lang: string | null;
  tags: string[];
  level: KnowledgeEntry["level"];
  channels: KnowledgeChannel[];
  channelMode?: KnowledgeEntry["channelMode"];
  status: KnowledgeEntry["status"];
  origin: KnowledgeEntry["origin"];
  source: string;
  sourceRef: string | null;
  url: string | null;
  priority: number;
  validFrom: number | null;
  validUntil: number | null;
  conflictKey: string | null;
  manualOverride: boolean;
  dynamic: boolean;
  hash: string;
}

export interface SourceRow {
  source: string;
  enabled: boolean;
  lastSyncAt: string | null;
  lastStatus: string | null;
}

export interface SchemaStatus {
  /** null = no se pudo comprobar (BD no disponible). */
  ready: boolean | null;
  missing: string[];
  /** Tablas históricas de Reception (primera fuente de lectura). */
  legacyReady: boolean | null;
}

export interface KnowledgeStore {
  schema(): Promise<SchemaStatus>;
  /** ¿Se puede guardar entrenamiento y confidencial? (migración 0121). Los almacenes en memoria no lo implementan: sí. */
  supportsUsage?(): Promise<boolean>;
  /** Solo las entradas de una fuente. Sin él, se filtra sobre `list()`. */
  bySource?(source: string): Promise<KnowledgeEntry[]>;
  list(): Promise<KnowledgeEntry[]>;
  legacy(): Promise<KnowledgeEntry[]>;
  /** Identificadores («r:<n>») que la empresa no quiere usar en WhatsApp. */
  whatsappExcluded?(): Promise<string[]>;
  get(id: number): Promise<KnowledgeEntry | null>;
  create(i: EntryInput, actor: number | null): Promise<number>;
  /** Guarda una nueva versión (la anterior queda en knowledge_versions). */
  update(id: number, i: EntryInput, actor: number | null): Promise<boolean>;
  versions(id: number): Promise<Array<{ version: number; snapshot: unknown; changedBy: number | null; createdAt: string }>>;
  sources(): Promise<SourceRow[]>;
  setSourceEnabled(source: string, enabled: boolean, actor: number | null): Promise<void>;
  /** Anota el resultado de la última sincronización de una fuente (opcional: los almacenes de prueba pueden no tenerlo). */
  markSourceSynced?(source: string, status: string): Promise<void>;
}

type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const json = <T>(v: unknown, fallback: T): T => {
  if (v == null) return fallback;
  if (typeof v !== "string") return v as T;
  try { return JSON.parse(v) as T; } catch { return fallback; }
};
const pick = <T extends string>(v: unknown, list: readonly T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb);
const ms = (v: unknown) => (v instanceof Date ? v.getTime() : v ? new Date(String(v)).getTime() : 0);

/** Almacenamiento sin migración: JSON de canales; el marcador `"none"` significa «ningún asistente» (decisión expresa). */
export function parseChannels(raw: unknown): { channels: KnowledgeChannel[]; channelMode: NonNullable<KnowledgeEntry["channelMode"]> } {
  const list = json<string[]>(raw, []);
  const channels = list.filter((c): c is KnowledgeChannel => (KNOWLEDGE_CHANNELS as readonly string[]).includes(c));
  if (list.includes("none")) return { channels: [], channelMode: "none" };
  return { channels, channelMode: channels.length ? "selected" : "unset" };
}
export function serializeChannels(i: { channels: readonly KnowledgeChannel[]; channelMode?: KnowledgeEntry["channelMode"] }): string {
  return JSON.stringify(channelModeOf(i) === "none" ? ["none"] : i.channels);
}

export function toEntry(r: Row): KnowledgeEntry {
  const level = KNOWLEDGE_LEVELS.includes(r.level) ? r.level : null;
  return {
    id: `k:${r.id}`,
    // Sin la columna (antes de 0121) todo es información; un valor que no se conoce se trata como confidencial
    usage: r.usage_class == null ? "information" : pick(r.usage_class, KNOWLEDGE_USES, "confidential"),
    kind: pick(r.kind, KNOWLEDGE_KINDS, "info"),
    title: String(r.title ?? ""),
    question: r.question ?? null,
    answer: r.answer ?? null,
    content: r.content ?? null,
    category: r.category ?? null,
    lang: r.lang ? String(r.lang) : null,
    tags: json<string[]>(r.tags, []).filter((t) => typeof t === "string"),
    level,
    ...parseChannels(r.channels),
    status: pick(r.status, KNOWLEDGE_STATUSES, "draft"),
    origin: pick(r.origin, KNOWLEDGE_ORIGINS, "manual"),
    source: String(r.source ?? "manual"),
    sourceRef: r.source_ref ?? null,
    url: r.url ?? null,
    priority: Number(r.priority ?? 0),
    validFrom: r.valid_from == null ? null : Number(r.valid_from),
    validUntil: r.valid_until == null ? null : Number(r.valid_until),
    updatedAt: ms(r.updated_at),
    hash: String(r.hash ?? ""),
    version: Number(r.version ?? 1),
    conflictKey: r.conflict_key ?? null,
    manualOverride: r.manual_override === 1 || r.manual_override === true,
    dynamic: r.is_dynamic === 1 || r.is_dynamic === true,
  };
}

/**
 * Compatibilidad con el conocimiento histórico (reception_knowledge): hoy ya alimenta a WhatsApp AI y a Reception AI, así que
 * se mantiene exactamente ese comportamiento: nivel «comercial» autorizado a los canales externos. Lo nuevo nace SIN clasificar.
 * Las entradas archivadas no se leen. No se copia ni se reescribe ningún dato.
 */
export function legacyToEntry(r: Row): KnowledgeEntry {
  const kind = r.kind === "service" ? "service" : r.kind === "faq" ? "faq" : "info";
  const question = String(r.question ?? "");
  return {
    id: `r:${r.id}`, kind, title: question, question, answer: String(r.answer ?? ""), content: null, category: null, lang: null, tags: [],
    level: "commercial", channels: ["whatsapp", "voice", "web_chat"], status: "published", origin: "manual", source: "reception_legacy",
    sourceRef: String(r.id), url: null, priority: 0, validFrom: null, validUntil: null, updatedAt: ms(r.updated_at), hash: "", version: 1,
    conflictKey: null, manualOverride: true, dynamic: false,
  };
}

const MISSING = /ER_NO_SUCH_TABLE|doesn't exist|1146/i;
export const isMissingTable = (e: unknown) => MISSING.test(String((e as any)?.code ?? "") + " " + String((e as any)?.message ?? "") + " " + String((e as any)?.cause?.message ?? "") + " " + String((e as any)?.cause?.code ?? ""));

const isMissingColumn = (e: unknown) => /ER_BAD_FIELD_ERROR|Unknown column|1054/i.test(`${(e as any)?.code ?? ""} ${(e as any)?.message ?? ""} ${(e as any)?.cause?.message ?? ""} ${(e as any)?.cause?.code ?? ""}`);

const NEW_TABLES = ["knowledge_entries", "knowledge_versions", "knowledge_sources"] as const;

export class TenantDbKnowledgeStore implements KnowledgeStore {
  private async exec<T>(fn: (db: NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>) => Promise<T>): Promise<T> {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    try { return await fn(db); } catch (e) { if (isMissingTable(e)) throw new KnowledgeNotInstalled(); throw e; }
  }

  async schema(): Promise<SchemaStatus> {
    const db = await getTenantDatabase();
    if (!db) return { ready: null, missing: [], legacyReady: null };
    const probe = async (t: string) => { try { await db.execute(sql.raw(`SELECT 1 FROM ${t} LIMIT 0`)); return true; } catch (e) { if (isMissingTable(e)) return false; throw e; } };
    const missing: string[] = [];
    for (const t of NEW_TABLES) if (!(await probe(t))) missing.push(t);
    return { ready: missing.length === 0, missing, legacyReady: await probe("reception_knowledge") };
  }

  async supportsUsage() {
    const db = await getTenantDatabase();
    if (!db) return false;
    // Sin recordar el resultado: la columna puede llegar o retirarse (0121 y su reversión) sin reiniciar el proceso
    try { await db.execute(sql.raw("SELECT usage_class FROM knowledge_entries LIMIT 0")); }
    catch (e) { if (isMissingColumn(e) || isMissingTable(e)) return false; throw e; }
    return true;
  }

  /** ¿Hay que escribir la columna? Sin ella, jamás se guarda como información algo que no lo es. */
  private async writesUsage(i: EntryInput): Promise<boolean> {
    if (i.usage === undefined) return false;
    if (await this.supportsUsage()) return true;
    if (i.usage !== "information") throw new Error("El entrenamiento de asistentes todavía no está preparado en esta empresa");
    return false;
  }

  bySource(source: string) { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM knowledge_entries WHERE source = ${source}`)).map(toEntry)); }

  list() { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM knowledge_entries ORDER BY priority DESC, id`)).map(toEntry)); }

  async whatsappExcluded() {
    return (await readWhatsappExcluded()).map((n) => `r:${n}`);
  }
  async legacy() {
    const db = await getTenantDatabase();
    if (!db) return [];
    try { return rowsOf(await db.execute(sql`SELECT id, kind, question, answer, updated_at FROM reception_knowledge WHERE is_archived = 0 ORDER BY sort_order, id`)).map(legacyToEntry); }
    catch (e) { if (isMissingTable(e)) return []; throw e; }
  }

  get(id: number) { return this.exec(async (db) => { const r = rowsOf(await db.execute(sql`SELECT * FROM knowledge_entries WHERE id = ${id}`))[0]; return r ? toEntry(r) : null; }); }

  /** Entrada + copia de versión 1 en UNA transacción: si falla la copia, no queda una entrada sin historial. */
  async create(i: EntryInput, actor: number | null) {
    const usage = await this.writesUsage(i);
    return this.exec((db) => db.transaction(async (tx) => {
      const res: any = await tx.execute(sql`
        INSERT INTO knowledge_entries (kind, title, question, answer, content, category, lang, tags, level, channels, status, origin, source, source_ref, url, priority,
          valid_from, valid_until, hash, conflict_key, manual_override, is_dynamic, created_by, updated_by)
        VALUES (${i.kind}, ${i.title}, ${i.question}, ${i.answer}, ${i.content}, ${i.category}, ${i.lang ?? ""}, ${JSON.stringify(i.tags)}, ${i.level}, ${serializeChannels(i)},
          ${i.status}, ${i.origin}, ${i.source}, ${i.sourceRef}, ${i.url}, ${i.priority}, ${i.validFrom}, ${i.validUntil}, ${i.hash}, ${i.conflictKey},
          ${i.manualOverride ? 1 : 0}, ${i.dynamic ? 1 : 0}, ${actor}, ${actor})`);
      const id = Number(res[0]?.insertId);
      if (usage) await tx.execute(sql`UPDATE knowledge_entries SET usage_class = ${i.usage} WHERE id = ${id}`);
      await tx.execute(sql`INSERT INTO knowledge_versions (entry_id, version, snapshot, changed_by) VALUES (${id}, 1, ${JSON.stringify(i)}, ${actor})`);
      return id;
    }));
  }

  /** Bloqueo de fila + UPDATE + copia de versión en UNA transacción: dos escrituras simultáneas se serializan (versiones consecutivas, sin choque con uq_knowledge_version). */
  async update(id: number, i: EntryInput, actor: number | null) {
    const usage = await this.writesUsage(i);
    return this.exec((db) => db.transaction(async (tx) => {
      const cur = rowsOf(await tx.execute(sql`SELECT version FROM knowledge_entries WHERE id = ${id} FOR UPDATE`))[0];
      if (!cur) return false;
      const v = Number(cur.version) + 1;
      await tx.execute(sql`
        UPDATE knowledge_entries SET kind=${i.kind}, title=${i.title}, question=${i.question}, answer=${i.answer}, content=${i.content}, category=${i.category}, lang=${i.lang ?? ""},
          tags=${JSON.stringify(i.tags)}, level=${i.level}, channels=${serializeChannels(i)}, status=${i.status}, origin=${i.origin}, url=${i.url}, priority=${i.priority},
          valid_from=${i.validFrom}, valid_until=${i.validUntil}, hash=${i.hash}, conflict_key=${i.conflictKey}, manual_override=${i.manualOverride ? 1 : 0},
          is_dynamic=${i.dynamic ? 1 : 0}, version=${v}, updated_by=${actor} WHERE id = ${id}`);
      if (usage) await tx.execute(sql`UPDATE knowledge_entries SET usage_class = ${i.usage} WHERE id = ${id}`);
      await tx.execute(sql`INSERT INTO knowledge_versions (entry_id, version, snapshot, changed_by) VALUES (${id}, ${v}, ${JSON.stringify(i)}, ${actor})`);
      return true;
    }));
  }

  versions(id: number) {
    return this.exec(async (db) =>
      rowsOf(await db.execute(sql`SELECT version, snapshot, changed_by, created_at FROM knowledge_versions WHERE entry_id = ${id} ORDER BY version DESC LIMIT 50`)).map((r) => ({
        version: Number(r.version), snapshot: json(r.snapshot, null), changedBy: r.changed_by == null ? null : Number(r.changed_by), createdAt: new Date(ms(r.created_at)).toISOString(),
      })));
  }

  sources() {
    return this.exec(async (db) =>
      rowsOf(await db.execute(sql`SELECT source, is_enabled, last_sync_at, last_status FROM knowledge_sources WHERE source NOT LIKE 'consumer:%' ORDER BY source`)).map((r) => ({
        source: String(r.source), enabled: r.is_enabled === 1 || r.is_enabled === true, lastSyncAt: r.last_sync_at ? new Date(ms(r.last_sync_at)).toISOString() : null, lastStatus: r.last_status ?? null,
      })));
  }

  markSourceSynced(source: string, status: string) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT INTO knowledge_sources (source, is_enabled, last_sync_at, last_status) VALUES (${source}, 0, NOW(3), ${status.slice(0, 16)}) ON DUPLICATE KEY UPDATE last_sync_at = NOW(3), last_status = VALUES(last_status)`);
    });
  }

  setSourceEnabled(source: string, enabled: boolean, actor: number | null) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT INTO knowledge_sources (source, is_enabled, updated_by) VALUES (${source}, ${enabled ? 1 : 0}, ${actor}) ON DUPLICATE KEY UPDATE is_enabled = VALUES(is_enabled), updated_by = VALUES(updated_by)`);
    });
  }
}

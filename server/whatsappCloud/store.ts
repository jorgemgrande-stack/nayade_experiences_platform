/**
 * Persistencia de Elephant WhatsApp AI en la BD de la empresa en curso (migración
 * `db/migrations/0061_connect_whatsapp_ai.sql`). Tablas fuera de drizzle/schema.ts y SQL parametrizado (patrón de
 * server/receptionAi/store.ts). Sin las tablas → `WhatsappNotInstalled`. Nada se borra: es el registro de la empresa.
 *
 * Idempotencia: cada mensaje de Meta tiene un id único (`wamid`, clave única): el mismo webhook repetido no duplica
 * mensajes ni vuelve a disparar la IA.
 */
import { sql, type SQL } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { parseHours } from "../../shared/receptionAi";
import {
  DEFAULT_WHATSAPP_SETTINGS,
  nextStatus,
  MESSAGE_STATUSES,
  WHATSAPP_AI_MODES,
  type AiLogMode,
  type AiLogOutcome,
  isKnowledgeTechnicalReason,
  type KnowledgeSkipReason,
  type MessageDirection,
  type MessageOrigin,
  type MessageStatus,
  type WhatsappSettings,
  type WhatsappSettingsInput,
} from "../../shared/whatsappCloud";
import type { MediaKind } from "../../shared/whatsappMedia";

export class WhatsappNotInstalled extends Error {
  constructor() {
    super("WhatsApp Business aún no está preparado en tu empresa: falta aplicar la actualización 0061_connect_whatsapp_ai de su base de datos.");
    this.name = "WhatsappNotInstalled";
  }
}

export interface WaConversation {
  id: number;
  phoneNumberId: string;
  waId: string;
  customerName: string | null;
  status: "open" | "closed";
  needsHuman: boolean;
  /** Solo en el listado: pasó a una persona y nadie del equipo ha respondido desde el último mensaje del cliente. */
  awaitingHuman?: boolean;
  unreadCount: number;
  lastPreview: string | null;
  lastInboundAt: string | null;
  lastMessageAt: string;
  aiAutoReplies: number;
  createdAt: string;
}

export interface WaMessage {
  id: number;
  conversationId: number;
  wamid: string | null;
  direction: MessageDirection;
  kind: string;
  body: string;
  templateName: string | null;
  origin: MessageOrigin;
  status: MessageStatus;
  errorCode: string | null;
  errorTitle: string | null;
  sentBy: number | null;
  createdAt: string;
  statusAt: string | null;
}

export interface WaAiLogEntry {
  id: number;
  conversationId: number;
  messageId: number | null;
  mode: AiLogMode;
  outcome: AiLogOutcome;
  /** Solo en `skipped_knowledge`: por qué no se usó el conocimiento (código, sin datos del cliente). */
  reason: KnowledgeSkipReason | null;
  reply: string | null;
  actor: number | null;
  createdAt: string;
}

export interface InboundInput {
  wamid: string;
  kind: string;
  body: string;
  at: string;
  /** Aviso de WhatsApp o tipo no admitido: se guarda, sin contar como no leído ni tocar la ventana ni la vista previa. */
  quiet?: boolean;
}
export interface OutboundInput {
  wamid: string | null;
  kind: "text" | "template" | MediaKind;
  body: string;
  templateName: string | null;
  origin: MessageOrigin;
  status: MessageStatus;
  sentBy: number | null;
  errorCode?: string | null;
  errorTitle?: string | null;
}

/** Última actividad real de un número (para el asistente de conexión). */
export interface WhatsappActivity {
  lastInboundAt: string | null;
  lastDeliveredAt: string | null;
  lastReadAt: string | null;
}

export interface ConversationListFilter {
  limit: number;
  offset: number;
  search?: string;
  needsHuman?: boolean;
}

export interface WhatsappStore {
  settings(): Promise<WhatsappSettings>;
  saveSettings(s: WhatsappSettingsInput, actor: number | null): Promise<void>;
  /** Crea la conversación del cliente si no existe (idempotente por número de la empresa y cliente) y la devuelve. */
  ensureConversation(phoneNumberId: string, waId: string, name: string | null): Promise<WaConversation>;
  conversation(id: number): Promise<WaConversation | null>;
  conversations(f: ConversationListFilter): Promise<{ rows: WaConversation[]; total: number }>;
  /** Mensaje entrante; null si ya estaba (mismo wamid): no se cuenta dos veces. */
  addInbound(conversationId: number, m: InboundInput): Promise<number | null>;
  addOutbound(conversationId: number, m: OutboundInput): Promise<number>;
  message(id: number): Promise<WaMessage | null>;
  messageByWamid(wamid: string): Promise<WaMessage | null>;
  /**
   * Estado de entrega: SOLO avanza (nextStatus, también en SQL de forma atómica): un estado más avanzado que ya llegó
   * por el webhook nunca se pisa (p. ej. «leído» no vuelve a «enviado»). El wamid, si se da, se guarda siempre; los
   * datos del error, solo si el estado cambia. Devuelve si el estado cambió.
   */
  updateMessageStatus(id: number, p: { status: MessageStatus; at: string | null; errorCode?: string | null; errorTitle?: string | null; wamid?: string | null }): Promise<boolean>;
  /**
   * Reclama un mensaje «No entregado» para reintentarlo: UPDATE condicional (solo si sigue «failed») que lo pasa a «pending».
   * Solo una petición lo consigue; la otra recibe false y no envía. El llamador lo devuelve a «failed» al terminar.
   */
  claimFailedForRetry(id: number, at: string): Promise<boolean>;
  messages(conversationId: number, limit: number): Promise<WaMessage[]>;
  /** Anota en un mensaje ENTRANTE por qué su adjunto no se ha podido guardar (código y, si se puede reintentar, el id del archivo en Meta). */
  noteMessage(id: number, note: { code: string | null; title: string | null }): Promise<void>;
  markRead(conversationId: number): Promise<void>;
  activity(phoneNumberId: string): Promise<WhatsappActivity>;
  /**
   * Pone o quita el control humano (la IA en pausa); al quitarlo (devolver a la IA) reinicia el contador de respuestas
   * automáticas. true solo si la marca ha cambiado (de dos traspasos simultáneos, uno solo recibe true).
   */
  setNeedsHuman(conversationId: number, value: boolean): Promise<boolean>;
  /**
   * Reserva atómica de una respuesta automática en la conversación: suma 1 solo si quedan (`< max`) y no espera a una
   * persona. Dos mensajes a la vez de la misma conversación nunca superan el máximo. true si se reservó.
   */
  reserveAutoReply(conversationId: number, max: number): Promise<boolean>;
  /** Devuelve la reserva si la respuesta no llegó a enviarse. */
  releaseAutoReply(conversationId: number): Promise<void>;
  addAiLog(e: { conversationId: number; messageId: number | null; mode: AiLogMode; outcome: AiLogOutcome; reason?: KnowledgeSkipReason | null; reply: string | null; actor: number | null }): Promise<void>;
  aiLog(f: { conversationId?: number; limit: number }): Promise<WaAiLogEntry[]>;
  /** Privacidad: elimina la conversación, sus mensajes y su registro de IA. */
  deleteConversation(id: number): Promise<{ deleted: boolean; messages: number; aiLog: number }>;
  /** Privacidad: conversaciones cuyo último mensaje es anterior a la fecha (las más antiguas primero). */
  expiredConversationIds(beforeIso: string, limit: number): Promise<number[]>;
}

// ── Conversión de filas ──────────────────────────────────────────────────────────

type Row = Record<string, any>;
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const str = (v: unknown) => (v == null || v === "" ? null : String(v));
const bool = (v: unknown) => v === true || v === 1 || v === "1";
const num = (v: unknown) => (v == null ? null : Number(v));
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
/** Fechas a la BD como Date (mysql2 las escribe y las lee con la misma zona: ida y vuelta exacta). */
export const toDbTime = (isoString: string) => new Date(isoString);

function toSettings(r: Row | undefined): WhatsappSettings {
  if (!r) return { ...DEFAULT_WHATSAPP_SETTINGS, autoHours: [] };
  return {
    aiMode: pick(r.ai_mode, WHATSAPP_AI_MODES, "off"),
    autoHours: parseHours(r.auto_hours),
    autoDailyLimit: Number(r.auto_daily_limit ?? DEFAULT_WHATSAPP_SETTINGS.autoDailyLimit),
    handoffKeywords: str(r.handoff_keywords),
    extraRules: str(r.extra_rules),
    timezone: String(r.timezone ?? DEFAULT_WHATSAPP_SETTINGS.timezone),
    updatedAt: iso(r.updated_at),
  };
}
function toConversation(r: Row): WaConversation {
  return {
    id: Number(r.id),
    phoneNumberId: String(r.phone_number_id),
    waId: String(r.wa_id),
    customerName: str(r.customer_name),
    status: r.status === "closed" ? "closed" : "open",
    needsHuman: bool(r.needs_human),
    ...(r.awaiting_human === undefined ? {} : { awaitingHuman: bool(r.awaiting_human) }),
    unreadCount: Number(r.unread_count ?? 0),
    lastPreview: str(r.last_preview),
    lastInboundAt: iso(r.last_inbound_at),
    lastMessageAt: iso(r.last_message_at)!,
    aiAutoReplies: Number(r.ai_auto_replies ?? 0),
    createdAt: iso(r.created_at)!,
  };
}
function toMessage(r: Row): WaMessage {
  return {
    id: Number(r.id),
    conversationId: Number(r.conversation_id),
    wamid: str(r.wamid),
    direction: r.direction === "out" ? "out" : "in",
    kind: String(r.kind ?? "text"),
    body: String(r.body ?? ""),
    templateName: str(r.template_name),
    origin: pick(r.origin, ["customer", "agent", "ai_suggested", "ai_auto"] as const, "customer"),
    status: pick(r.status, MESSAGE_STATUSES, "received"),
    errorCode: str(r.error_code),
    errorTitle: str(r.error_title),
    sentBy: num(r.sent_by),
    createdAt: iso(r.created_at)!,
    statusAt: iso(r.status_at),
  };
}
function toLog(r: Row): WaAiLogEntry {
  return {
    id: Number(r.id),
    conversationId: Number(r.conversation_id),
    messageId: num(r.message_id),
    mode: r.mode === "auto" ? "auto" : "suggest",
    outcome: outcomeFromDb(String(r.outcome)) as AiLogOutcome,
    reason: r.reason == null ? null : (String(r.reason) as KnowledgeSkipReason),
    reply: str(r.reply),
    actor: num(r.actor),
    createdAt: iso(r.created_at)!,
  };
}
const preview = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 200);

// ── Memoria (pruebas puras) ──────────────────────────────────────────────────────

export class MemoryWhatsappStore implements WhatsappStore {
  s: WhatsappSettings = { ...DEFAULT_WHATSAPP_SETTINGS, autoHours: [] };
  convs: WaConversation[] = [];
  msgs: WaMessage[] = [];
  logs: WaAiLogEntry[] = [];
  constructor(private readonly clock: () => number = () => Date.now()) {}
  private nowIso = () => new Date(this.clock()).toISOString();

  async settings() {
    return { ...this.s, autoHours: [...this.s.autoHours] };
  }
  async saveSettings(s: WhatsappSettingsInput) {
    this.s = { ...s, autoHours: [...s.autoHours], updatedAt: this.nowIso() };
  }
  async ensureConversation(phoneNumberId: string, waId: string, name: string | null) {
    let c = this.convs.find((x) => x.phoneNumberId === phoneNumberId && x.waId === waId);
    if (!c) {
      c = { id: this.convs.length + 1, phoneNumberId, waId, customerName: name, status: "open", needsHuman: false, unreadCount: 0, lastPreview: null, lastInboundAt: null, lastMessageAt: this.nowIso(), aiAutoReplies: 0, createdAt: this.nowIso() };
      this.convs.push(c);
    } else if (name && c.customerName !== name) c.customerName = name;
    return { ...c };
  }
  async conversation(id: number) {
    const c = this.convs.find((x) => x.id === id);
    return c ? { ...c } : null;
  }
  async conversations(f: ConversationListFilter) {
    let rows = [...this.convs].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt) || b.id - a.id);
    if (f.needsHuman) rows = rows.filter((c) => c.needsHuman);
    if (f.search) rows = rows.filter((c) => `${c.customerName ?? ""} ${c.waId}`.toLowerCase().includes(f.search!.toLowerCase()));
    const awaiting = (c: WaConversation) => c.needsHuman && !this.msgs.some((m) => m.conversationId === c.id && m.direction === "out" && (m.origin === "agent" || m.origin === "ai_suggested") && (!c.lastInboundAt || m.createdAt >= c.lastInboundAt));
    return { rows: rows.slice(f.offset, f.offset + f.limit).map((c) => ({ ...c, awaitingHuman: awaiting(c) })), total: rows.length };
  }
  async addInbound(conversationId: number, m: InboundInput) {
    if (this.msgs.some((x) => x.wamid === m.wamid)) return null;
    const id = this.msgs.length + 1;
    this.msgs.push({ id, conversationId, wamid: m.wamid, direction: "in", kind: m.kind, body: m.body, templateName: null, origin: "customer", status: "received", errorCode: null, errorTitle: null, sentBy: null, createdAt: this.nowIso(), statusAt: null });
    if (m.quiet) return id;
    const c = this.convs.find((x) => x.id === conversationId)!;
    if (!c.lastInboundAt || m.at > c.lastInboundAt) c.lastInboundAt = m.at;
    c.lastMessageAt = this.nowIso();
    c.lastPreview = preview(m.body);
    c.unreadCount++;
    c.status = "open";
    return id;
  }
  async addOutbound(conversationId: number, m: OutboundInput) {
    const id = this.msgs.length + 1;
    this.msgs.push({ id, conversationId, wamid: m.wamid, direction: "out", kind: m.kind, body: m.body, templateName: m.templateName, origin: m.origin, status: m.status, errorCode: m.errorCode ?? null, errorTitle: m.errorTitle ?? null, sentBy: m.sentBy, createdAt: this.nowIso(), statusAt: null });
    const c = this.convs.find((x) => x.id === conversationId)!;
    c.lastMessageAt = this.nowIso();
    c.lastPreview = preview(m.body);
    return id;
  }
  async message(id: number) {
    const m = this.msgs.find((x) => x.id === id);
    return m ? { ...m } : null;
  }
  async messageByWamid(wamid: string) {
    const m = this.msgs.find((x) => x.wamid === wamid);
    return m ? { ...m } : null;
  }
  async updateMessageStatus(id: number, p: { status: MessageStatus; at: string | null; errorCode?: string | null; errorTitle?: string | null; wamid?: string | null }) {
    const m = this.msgs.find((x) => x.id === id)!;
    if (p.wamid !== undefined) m.wamid = p.wamid;
    const next = nextStatus(m.status, p.status);
    if (next === m.status) return false;
    m.status = next;
    m.statusAt = p.at;
    if (p.errorCode !== undefined) m.errorCode = p.errorCode;
    if (p.errorTitle !== undefined) m.errorTitle = p.errorTitle;
    return true;
  }
  async claimFailedForRetry(id: number, at: string) {
    const m = this.msgs.find((x) => x.id === id);
    if (!m || m.direction !== "out" || m.status !== "failed") return false;
    m.status = "pending";
    m.statusAt = at;
    return true;
  }
  async messages(conversationId: number, limit: number) {
    return this.msgs.filter((m) => m.conversationId === conversationId).slice(-limit).map((m) => ({ ...m }));
  }
  async noteMessage(id: number, note: { code: string | null; title: string | null }) {
    const m = this.msgs.find((x) => x.id === id && x.direction === "in");
    if (m) {
      m.errorCode = note.code;
      m.errorTitle = note.title;
    }
  }
  async markRead(conversationId: number) {
    const c = this.convs.find((x) => x.id === conversationId);
    if (c) c.unreadCount = 0;
  }
  async activity(phoneNumberId: string) {
    const convs = this.convs.filter((c) => c.phoneNumberId === phoneNumberId);
    const ids = new Set(convs.map((c) => c.id));
    const out = this.msgs.filter((m) => ids.has(m.conversationId) && m.direction === "out");
    const latest = (v: Array<string | null>) => v.filter((x): x is string => !!x).sort().at(-1) ?? null;
    return {
      lastInboundAt: latest(convs.map((c) => c.lastInboundAt)),
      lastDeliveredAt: latest(out.filter((m) => m.status === "delivered" || m.status === "read").map((m) => m.statusAt ?? m.createdAt)),
      lastReadAt: latest(out.filter((m) => m.status === "read").map((m) => m.statusAt ?? m.createdAt)),
    };
  }
  async setNeedsHuman(conversationId: number, value: boolean) {
    const c = this.convs.find((x) => x.id === conversationId);
    if (!c) return false;
    const changed = c.needsHuman !== value;
    c.needsHuman = value;
    // Devolver la conversación a la IA reinicia su contador de respuestas automáticas
    if (!value) c.aiAutoReplies = 0;
    return changed;
  }
  async reserveAutoReply(conversationId: number, max: number) {
    const c = this.convs.find((x) => x.id === conversationId);
    if (!c || c.needsHuman || c.aiAutoReplies >= max) return false;
    c.aiAutoReplies++;
    return true;
  }
  async releaseAutoReply(conversationId: number) {
    const c = this.convs.find((x) => x.id === conversationId);
    if (c) c.aiAutoReplies = Math.max(0, c.aiAutoReplies - 1);
  }
  async addAiLog(e: { conversationId: number; messageId: number | null; mode: AiLogMode; outcome: AiLogOutcome; reason?: KnowledgeSkipReason | null; reply: string | null; actor: number | null }) {
    this.logs.push({ id: this.logs.length + 1, ...e, reason: e.reason ?? null, createdAt: this.nowIso() });
  }
  async aiLog(f: { conversationId?: number; limit: number }) {
    return this.logs.filter((l) => f.conversationId == null || l.conversationId === f.conversationId).slice(-f.limit).reverse();
  }
  async deleteConversation(id: number) {
    const had = this.convs.some((c) => c.id === id);
    const m = this.msgs.filter((x) => x.conversationId === id).length;
    const l = this.logs.filter((x) => x.conversationId === id).length;
    this.convs = this.convs.filter((c) => c.id !== id);
    this.msgs = this.msgs.filter((x) => x.conversationId !== id);
    this.logs = this.logs.filter((x) => x.conversationId !== id);
    return { deleted: had, messages: m, aiLog: l };
  }
  async expiredConversationIds(beforeIso: string, limit: number) {
    return this.convs
      .filter((c) => c.lastMessageAt < beforeIso)
      .sort((a, b) => a.lastMessageAt.localeCompare(b.lastMessageAt))
      .slice(0, limit)
      .map((c) => c.id);
  }
}

// ── BD de la empresa ─────────────────────────────────────────────────────────────

type Db = NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const affected = (res: unknown) => Number((res as [{ affectedRows: number }])[0].affectedRows ?? 0);
const insertId = (res: unknown) => Number((res as [{ insertId: number }])[0].insertId ?? 0);

export function isMissingWhatsappTable(err: unknown): boolean {
  for (let e: any = err, depth = 0; e && depth < 6; e = e.cause, depth++) {
    if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) return /whatsapp_/.test(String(e.sqlMessage ?? e.message ?? ""));
  }
  return false;
}

/**
 * Código físico de `skipped_knowledge` en la columna `outcome` (VARCHAR(16) de la 0061): 14 caracteres, así la migración de
 * conocimiento solo necesita AÑADIR la columna `reason` (aditiva) y no ensanchar `outcome`. El nombre lógico no cambia.
 */
const SKIP_KNOWLEDGE_DB = "skip_knowledge";
const outcomeToDb = (o: string) => (o === "skipped_knowledge" ? SKIP_KNOWLEDGE_DB : o);
const outcomeFromDb = (o: string) => (o === SKIP_KNOWLEDGE_DB ? "skipped_knowledge" : o);

const LOG_WIDE = new WeakMap<object, { ok: boolean; at: number }>();

export class TenantDbWhatsappStore implements WhatsappStore {
  private async exec<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    try {
      return await fn(db);
    } catch (e) {
      if (isMissingWhatsappTable(e)) throw new WhatsappNotInstalled();
      throw e;
    }
  }

  settings() {
    return this.exec(async (db) => toSettings(rowsOf(await db.execute(sql`SELECT * FROM whatsapp_settings WHERE id = 1`))[0]));
  }
  saveSettings(s: WhatsappSettingsInput, actor: number | null) {
    return this.exec(async (db) => {
      const hours = JSON.stringify(s.autoHours);
      await db.execute(sql`
        INSERT INTO whatsapp_settings (id, ai_mode, auto_hours, auto_daily_limit, handoff_keywords, extra_rules, timezone, updated_by)
        VALUES (1, ${s.aiMode}, ${hours}, ${s.autoDailyLimit}, ${s.handoffKeywords}, ${s.extraRules}, ${s.timezone}, ${actor})
        ON DUPLICATE KEY UPDATE ai_mode = VALUES(ai_mode), auto_hours = VALUES(auto_hours), auto_daily_limit = VALUES(auto_daily_limit),
          handoff_keywords = VALUES(handoff_keywords), extra_rules = VALUES(extra_rules), timezone = VALUES(timezone), updated_by = VALUES(updated_by)`);
    });
  }
  ensureConversation(phoneNumberId: string, waId: string, name: string | null) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT IGNORE INTO whatsapp_conversations (phone_number_id, wa_id, customer_name) VALUES (${phoneNumberId}, ${waId}, ${name})`);
      if (name) await db.execute(sql`UPDATE whatsapp_conversations SET customer_name = ${name} WHERE phone_number_id = ${phoneNumberId} AND wa_id = ${waId} AND (customer_name IS NULL OR customer_name <> ${name})`);
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM whatsapp_conversations WHERE phone_number_id = ${phoneNumberId} AND wa_id = ${waId}`));
      return toConversation(r);
    });
  }
  conversation(id: number) {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM whatsapp_conversations WHERE id = ${id}`));
      return r ? toConversation(r) : null;
    });
  }
  conversations(f: ConversationListFilter) {
    return this.exec(async (db) => {
      const where: SQL[] = [sql`1 = 1`];
      if (f.needsHuman) where.push(sql`needs_human = 1`);
      if (f.search) {
        const s = `%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        where.push(sql`(customer_name LIKE ${s} OR wa_id LIKE ${s} OR last_preview LIKE ${s})`);
      }
      const w = sql.join(where, sql` AND `);
      const awaiting = sql`(c.needs_human = 1 AND NOT EXISTS (SELECT 1 FROM whatsapp_messages m WHERE m.conversation_id = c.id AND m.direction = 'out' AND m.origin IN ('agent', 'ai_suggested') AND m.created_at >= COALESCE(c.last_inbound_at, '1970-01-02')))`;
      const rows = rowsOf(await db.execute(sql`SELECT c.*, ${awaiting} AS awaiting_human FROM whatsapp_conversations c WHERE ${w} ORDER BY c.last_message_at DESC, c.id DESC LIMIT ${f.limit} OFFSET ${f.offset}`)).map(toConversation);
      const total = Number(rowsOf(await db.execute(sql`SELECT COUNT(*) AS n FROM whatsapp_conversations WHERE ${w}`))[0]?.n ?? 0);
      return { rows, total };
    });
  }
  addInbound(conversationId: number, m: InboundInput) {
    return this.exec(async (db) => {
      const at = toDbTime(m.at);
      const res = await db.execute(sql`
        INSERT IGNORE INTO whatsapp_messages (conversation_id, wamid, direction, kind, body, origin, status, wa_timestamp)
        VALUES (${conversationId}, ${m.wamid}, 'in', ${m.kind}, ${m.body.slice(0, 4096)}, 'customer', 'received', ${at})`);
      if (affected(res) !== 1) return null;
      if (m.quiet) return insertId(res);
      await db.execute(sql`
        UPDATE whatsapp_conversations
           SET last_inbound_at = IF(last_inbound_at IS NULL OR last_inbound_at < ${at}, ${at}, last_inbound_at),
               last_message_at = CURRENT_TIMESTAMP(3), last_preview = ${preview(m.body)}, unread_count = unread_count + 1, status = 'open'
         WHERE id = ${conversationId}`);
      return insertId(res);
    });
  }
  addOutbound(conversationId: number, m: OutboundInput) {
    return this.exec(async (db) => {
      const res = await db.execute(sql`
        INSERT INTO whatsapp_messages (conversation_id, wamid, direction, kind, body, template_name, origin, status, error_code, error_title, sent_by)
        VALUES (${conversationId}, ${m.wamid}, 'out', ${m.kind}, ${m.body.slice(0, 4096)}, ${m.templateName}, ${m.origin}, ${m.status}, ${m.errorCode ?? null}, ${m.errorTitle ?? null}, ${m.sentBy})`);
      await db.execute(sql`UPDATE whatsapp_conversations SET last_message_at = CURRENT_TIMESTAMP(3), last_preview = ${preview(m.body)} WHERE id = ${conversationId}`);
      return insertId(res);
    });
  }
  message(id: number) {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM whatsapp_messages WHERE id = ${id}`));
      return r ? toMessage(r) : null;
    });
  }
  messageByWamid(wamid: string) {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM whatsapp_messages WHERE wamid = ${wamid}`));
      return r ? toMessage(r) : null;
    });
  }
  updateMessageStatus(id: number, p: { status: MessageStatus; at: string | null; errorCode?: string | null; errorTitle?: string | null; wamid?: string | null }) {
    return this.exec(async (db) => {
      // nextStatus en SQL: solo avanza, y nunca desde «leído» ni «no entregado». MySQL asigna de izquierda a derecha con
      // los valores ya cambiados, así que `status` va la última y las demás columnas miran el estado anterior
      const rank = (v: SQL) => sql`FIELD(${v}, 'received', 'pending', 'sent', 'delivered', 'read', 'failed')`;
      const adv = sql`(status NOT IN ('read', 'failed') AND ${rank(sql`status`)} < ${rank(sql`${p.status}`)})`;
      const sets: SQL[] = [];
      if (p.wamid !== undefined) sets.push(sql`wamid = ${p.wamid}`);
      sets.push(sql`status_at = IF(${adv}, ${p.at ? toDbTime(p.at) : null}, status_at)`);
      if (p.errorCode !== undefined) sets.push(sql`error_code = IF(${adv}, ${p.errorCode}, error_code)`);
      if (p.errorTitle !== undefined) sets.push(sql`error_title = IF(${adv}, ${p.errorTitle}, error_title)`);
      sets.push(sql`status = IF(${adv}, ${p.status}, status)`);
      const before = rowsOf(await db.execute(sql`SELECT status FROM whatsapp_messages WHERE id = ${id}`))[0]?.status;
      await db.execute(sql`UPDATE whatsapp_messages SET ${sql.join(sets, sql`, `)} WHERE id = ${id}`);
      const after = rowsOf(await db.execute(sql`SELECT status FROM whatsapp_messages WHERE id = ${id}`))[0]?.status;
      return before !== after;
    });
  }
  claimFailedForRetry(id: number, at: string) {
    return this.exec(async (db) =>
      affected(await db.execute(sql`UPDATE whatsapp_messages SET status = 'pending', status_at = ${toDbTime(at)} WHERE id = ${id} AND direction = 'out' AND status = 'failed'`)) === 1,
    );
  }
  messages(conversationId: number, limit: number) {
    return this.exec(async (db) =>
      rowsOf(await db.execute(sql`SELECT * FROM (SELECT * FROM whatsapp_messages WHERE conversation_id = ${conversationId} ORDER BY id DESC LIMIT ${limit}) m ORDER BY id`)).map(toMessage),
    );
  }
  activity(phoneNumberId: string) {
    return this.exec(async (db) => {
      const [i] = rowsOf(await db.execute(sql`SELECT MAX(last_inbound_at) AS at FROM whatsapp_conversations WHERE phone_number_id = ${phoneNumberId}`));
      const [o] = rowsOf(
        await db.execute(sql`
          SELECT MAX(IF(m.status IN ('delivered', 'read'), COALESCE(m.status_at, m.created_at), NULL)) AS delivered,
                 MAX(IF(m.status = 'read', COALESCE(m.status_at, m.created_at), NULL)) AS seen
            FROM whatsapp_messages m JOIN whatsapp_conversations c ON c.id = m.conversation_id
           WHERE c.phone_number_id = ${phoneNumberId} AND m.direction = 'out'`),
      );
      return { lastInboundAt: iso(i?.at), lastDeliveredAt: iso(o?.delivered), lastReadAt: iso(o?.seen) };
    });
  }
  noteMessage(id: number, note: { code: string | null; title: string | null }) {
    return this.exec(async (db) => void (await db.execute(sql`UPDATE whatsapp_messages SET error_code = ${note.code}, error_title = ${note.title} WHERE id = ${id} AND direction = 'in'`)));
  }
  markRead(conversationId: number) {
    return this.exec(async (db) => void (await db.execute(sql`UPDATE whatsapp_conversations SET unread_count = 0 WHERE id = ${conversationId}`)));
  }
  setNeedsHuman(conversationId: number, value: boolean) {
    // Devolver la conversación a la IA (false) reinicia su contador de respuestas automáticas
    return this.exec(async (db) => {
      if (value) return affected(await db.execute(sql`UPDATE whatsapp_conversations SET needs_human = 1 WHERE id = ${conversationId} AND needs_human = 0`)) === 1;
      const before = rowsOf(await db.execute(sql`SELECT needs_human FROM whatsapp_conversations WHERE id = ${conversationId}`))[0];
      await db.execute(sql`UPDATE whatsapp_conversations SET needs_human = 0, ai_auto_replies = 0 WHERE id = ${conversationId}`);
      return bool(before?.needs_human);
    });
  }
  reserveAutoReply(conversationId: number, max: number) {
    // El bloqueo de fila de InnoDB serializa las peticiones simultáneas: nunca se supera el máximo por conversación
    return this.exec(async (db) => affected(await db.execute(sql`UPDATE whatsapp_conversations SET ai_auto_replies = ai_auto_replies + 1 WHERE id = ${conversationId} AND ai_auto_replies < ${max} AND needs_human = 0`)) === 1);
  }
  releaseAutoReply(conversationId: number) {
    return this.exec(async (db) => void (await db.execute(sql`UPDATE whatsapp_conversations SET ai_auto_replies = ai_auto_replies - 1 WHERE id = ${conversationId} AND ai_auto_replies > 0`)));
  }
  /** ¿Está aplicada la 0112 (outcome ancho + columna reason) en la base de ESTA empresa? Caché de 60 s por conexión (no por proceso: cada empresa tiene la suya). */
  private async logWide(db: Db): Promise<boolean> {
    const hit = LOG_WIDE.get(db);
    if (hit && Date.now() - hit.at < 60_000) return hit.ok;
    let ok = false;
    try {
      ok = rowsOf(await db.execute(sql`SELECT COLUMN_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'whatsapp_ai_log' AND COLUMN_NAME = 'reason'`)).length > 0;
    } catch {
      ok = false;
    }
    LOG_WIDE.set(db, { ok, at: Date.now() });
    return ok;
  }
  addAiLog(e: { conversationId: number; messageId: number | null; mode: AiLogMode; outcome: AiLogOutcome; reason?: KnowledgeSkipReason | null; reply: string | null; actor: number | null }) {
    return this.exec(async (db) => {
      const reply = e.reply ? e.reply.slice(0, 4096) : null;
      // `skipped_knowledge` y `reason` exigen la columna `reason` (0112). Sin ella NUNCA se escribe en la columna antigua: se registra con
      // un resultado histórico equivalente (error técnico → error; resto → discarded) y la atención sigue sin interrupción.
      let outcome: AiLogOutcome = e.outcome;
      let reason = e.reason ?? null;
      if (outcome === "skipped_knowledge" || reason) {
        if (!(await this.logWide(db))) {
          outcome = reason && isKnowledgeTechnicalReason(reason) ? "error" : "discarded";
          reason = null;
        }
      }
      if (reason) await db.execute(sql`INSERT INTO whatsapp_ai_log (conversation_id, message_id, mode, outcome, reason, reply, actor) VALUES (${e.conversationId}, ${e.messageId}, ${e.mode}, ${outcomeToDb(outcome)}, ${reason}, ${reply}, ${e.actor})`);
      else await db.execute(sql`INSERT INTO whatsapp_ai_log (conversation_id, message_id, mode, outcome, reply, actor) VALUES (${e.conversationId}, ${e.messageId}, ${e.mode}, ${outcomeToDb(outcome)}, ${reply}, ${e.actor})`);
    });
  }
  deleteConversation(id: number) {
    // Una sola transacción: si cualquiera de los tres DELETE falla, se revierte todo (nunca un borrado parcial).
    return this.exec((db) =>
      db.transaction(async (tx) => {
        const aiLog = affected(await tx.execute(sql`DELETE FROM whatsapp_ai_log WHERE conversation_id = ${id}`));
        const messages = affected(await tx.execute(sql`DELETE FROM whatsapp_messages WHERE conversation_id = ${id}`));
        const deleted = affected(await tx.execute(sql`DELETE FROM whatsapp_conversations WHERE id = ${id}`)) > 0;
        return { deleted, messages, aiLog };
      }),
    );
  }
  expiredConversationIds(beforeIso: string, limit: number) {
    return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT id FROM whatsapp_conversations WHERE last_message_at < ${toDbTime(beforeIso)} ORDER BY last_message_at ASC LIMIT ${limit}`)).map((r) => Number(r.id)));
  }
  aiLog(f: { conversationId?: number; limit: number }) {
    return this.exec(async (db) =>
      rowsOf(
        await db.execute(
          f.conversationId != null
            ? sql`SELECT * FROM whatsapp_ai_log WHERE conversation_id = ${f.conversationId} ORDER BY id DESC LIMIT ${f.limit}`
            : sql`SELECT * FROM whatsapp_ai_log ORDER BY id DESC LIMIT ${f.limit}`,
        ),
      ).map(toLog),
    );
  }
}

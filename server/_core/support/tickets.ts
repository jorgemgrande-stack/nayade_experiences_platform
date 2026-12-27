/**
 * Tickets de soporte de clientes (plano comercial).
 *
 *  - Cada ticket pertenece a un único tenant; nunca se mezclan datos entre empresas.
 *  - Ciclo: open → in_progress ⇄ waiting_customer → resolved → closed (resolved puede reabrirse).
 *  - Todo cambio (estado, prioridad, asignación, comentario) queda en el historial con su actor.
 */
import type mysql from "mysql2/promise";

export const TICKET_STATUSES = ["open", "in_progress", "waiting_customer", "resolved", "closed"] as const;
export const TICKET_PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];
export type TicketEventKind = "created" | "status" | "priority" | "assignee" | "comment";

export interface Ticket {
  id: number;
  tenantId: string;
  title: string;
  description: string;
  category: string;
  priority: TicketPriority;
  status: TicketStatus;
  requester: string | null;
  assignee: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  resolvedAt: number | null;
}

export interface TicketEvent {
  id: number;
  ticketId: number;
  at: number;
  actor: string;
  kind: TicketEventKind;
  fromValue: string | null;
  toValue: string | null;
  comment: string | null;
  internal: boolean;
}

export interface TicketFilter {
  tenantId?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assignee?: string;
  /** Asignados a cualquiera de estos responsables (una persona y sus equipos: «Mis tickets»). */
  assigneeIn?: string[];
  /** Solo los que no tienen responsable (cola «Sin asignar»). Prevalece sobre . */
  unassigned?: boolean;
  /** Solo los que siguen en curso (abierto, en curso o esperando al cliente). */
  active?: boolean;
  /** Texto en título/descripción. */
  q?: string;
  limit?: number;
  offset?: number;
  /** Ordenación opcional; sin `sort`, por última actualización descendente. */
  sort?: TicketSortKey;
  dir?: "asc" | "desc";
}

export const TICKET_SORT_KEYS = ["updatedAt", "createdAt", "priority", "status"] as const;
export type TicketSortKey = (typeof TICKET_SORT_KEYS)[number];

/** Expresiones SQL fijas por clave (nunca se interpola el texto del cliente). Prioridad y estado, en su orden lógico. */
const TICKET_SORT_SQL: Record<TicketSortKey, string> = {
  updatedAt: "updated_at",
  createdAt: "created_at",
  priority: `FIELD(priority, ${TICKET_PRIORITIES.map((p) => `'${p}'`).join(", ")})`,
  status: `FIELD(status, ${TICKET_STATUSES.map((s) => `'${s}'`).join(", ")})`,
};

/** Cláusula ORDER BY del listado, con desempate estable por `id`. */
export function ticketOrderBy(f: Pick<TicketFilter, "sort" | "dir">): string {
  if (!f.sort || !Object.prototype.hasOwnProperty.call(TICKET_SORT_SQL, f.sort)) return "updated_at DESC, id DESC";
  const d = f.dir === "asc" ? "ASC" : "DESC";
  return `${TICKET_SORT_SQL[f.sort]} ${d}, id ${d}`;
}

/** Comparador equivalente a `ticketOrderBy` para el almacén en memoria. */
export function ticketComparator(f: Pick<TicketFilter, "sort" | "dir">): (a: Ticket, b: Ticket) => number {
  if (!f.sort || !Object.prototype.hasOwnProperty.call(TICKET_SORT_SQL, f.sort)) return (a, b) => b.updatedAt - a.updatedAt || b.id - a.id;
  const sign = f.dir === "asc" ? 1 : -1;
  const key = (t: Ticket): number =>
    f.sort === "priority" ? TICKET_PRIORITIES.indexOf(t.priority) : f.sort === "status" ? TICKET_STATUSES.indexOf(t.status) : f.sort === "createdAt" ? t.createdAt : t.updatedAt;
  return (a, b) => sign * (key(a) - key(b) || a.id - b.id);
}

export interface TicketStore {
  insert(t: Omit<Ticket, "id">): Promise<Ticket>;
  update(id: number, patch: Partial<Omit<Ticket, "id" | "tenantId">>): Promise<Ticket>;
  get(id: number): Promise<Ticket | null>;
  list(f: TicketFilter): Promise<{ items: Ticket[]; total: number }>;
  /** Devuelve el id del evento creado (identifica la respuesta para su aviso y su reintento). */
  addEvent(e: Omit<TicketEvent, "id">): Promise<number>;
  /** Marcas de tiempo de la conversación pública por ticket (una consulta para toda la página). */
  activity(ticketIds: number[]): Promise<Map<number, TicketActivityRaw>>;
  events(ticketId: number): Promise<TicketEvent[]>;
  /**
   * Añade un marcador de cierre (confirmación o valoración) SOLO si no hay ya uno con ese prefijo en el ciclo de resolución vigente
   * (tras el último paso a «resuelta» o «cerrada»). Devuelve `null` si ya existía: la comprobación y la inserción son una sola operación.
   */
  addMarkerOnce(e: Omit<TicketEvent, "id">, prefix: string): Promise<number | null>;
}

export class TicketError extends Error {
  constructor(
    public readonly code: "not_found" | "invalid_input" | "invalid_transition",
    message: string,
  ) {
    super(message);
    this.name = "TicketError";
  }
}

const TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ["in_progress", "waiting_customer", "resolved", "closed"],
  in_progress: ["open", "waiting_customer", "resolved", "closed"],
  waiting_customer: ["in_progress", "resolved", "closed"],
  resolved: ["open", "closed"],
  closed: [],
};

/** Marcas en bruto: último mensaje público del equipo y de la empresa (alta incluida) y último recibo de lectura de la empresa. */
export interface TicketActivityRaw {
  lastTeamAt: number | null;
  lastCustomerAt: number | null;
  lastReadAt: number | null;
}

/**
 * Estado de la conversación pública, derivado de los eventos (sin columnas nuevas, así que no hay migración):
 *  - `unread`: la empresa tiene una respuesta pública del equipo que aún no ha abierto.
 *  - `awaitingTeam`: el último mensaje público es de la empresa y el ticket sigue activo (le toca al equipo).
 * Las notas internas y los recibos de lectura nunca cuentan como respuesta.
 */
export interface TicketActivity extends TicketActivityRaw {
  unread: boolean;
  awaitingTeam: boolean;
  lastPublicBy: "customer" | "team" | null;
}

const ACTIVE_STATUSES: readonly TicketStatus[] = ["open", "in_progress", "waiting_customer"];

export function deriveActivity(status: TicketStatus, raw: TicketActivityRaw | undefined): TicketActivity {
  const r = raw ?? { lastTeamAt: null, lastCustomerAt: null, lastReadAt: null };
  const teamLast = r.lastTeamAt !== null && (r.lastCustomerAt === null || r.lastTeamAt >= r.lastCustomerAt);
  const customerLast = r.lastCustomerAt !== null && !teamLast;
  return {
    ...r,
    unread: r.lastTeamAt !== null && r.lastTeamAt > (r.lastReadAt ?? 0),
    awaitingTeam: customerLast && ACTIVE_STATUSES.includes(status),
    lastPublicBy: teamLast ? "team" : customerLast ? "customer" : null,
  };
}

/** Recibo de lectura de la empresa: evento interno sin texto (`to_value = 'read'`). Invisible para la empresa y fuera de toda métrica de respuesta. */
export const READ_RECEIPT = "read";
export const isReadReceipt = (e: Pick<TicketEvent, "kind" | "internal" | "comment" | "toValue">): boolean => e.kind === "comment" && e.internal && !e.comment && e.toValue === READ_RECEIPT;

/**
 * Confirmación de la resolución y valoración del servicio por la empresa. Se guardan como eventos INTERNOS del hilo (como el recibo
 * de lectura): persistentes, sin columnas nuevas, invisibles en el historial público y fuera de toda métrica de respuesta.
 * Pertenecen al ciclo de resolución vigente: si la incidencia se reabre y vuelve a resolverse, empieza un ciclo nuevo.
 */
export const CONFIRM_MARK = "confirmed";
export const RATING_MARK = "rating:";
export interface ResolutionState {
  confirmedAt: number | null;
  confirmedBy: string | null;
  rating: { score: number; comment: string | null; at: number } | null;
}
/** Estado de confirmación y valoración del ciclo vigente, a partir del historial completo. */
export function resolutionState(events: TicketEvent[]): ResolutionState {
  // El ciclo empieza al ENTRAR en resuelta/cerrada desde otro estado (resuelta → cerrada no lo reinicia); una reapertura posterior lo termina
  let start = -1;
  for (const e of events) if (e.kind === "status" && (e.toValue === "resolved" || e.toValue === "closed") && e.fromValue !== "resolved" && e.fromValue !== "closed") start = Math.max(start, e.id);
  const out: ResolutionState = { confirmedAt: null, confirmedBy: null, rating: null };
  if (events.some((e) => e.id > start && e.kind === "status" && e.toValue !== "resolved" && e.toValue !== "closed")) return out;
  for (const e of events) {
    if (e.id <= start || e.kind !== "comment" || !e.internal || !e.toValue) continue;
    if (e.toValue === CONFIRM_MARK && out.confirmedAt === null) Object.assign(out, { confirmedAt: e.at, confirmedBy: e.actor });
    else if (e.toValue.startsWith(RATING_MARK) && out.rating === null) {
      const score = Number(e.toValue.slice(RATING_MARK.length));
      if (Number.isInteger(score) && score >= 1 && score <= 5) out.rating = { score, comment: e.comment?.includes(": ") ? e.comment.slice(e.comment.indexOf(": ") + 2) : null, at: e.at };
    }
  }
  return out;
}

/** Cálculo común a los dos almacenes: un evento público del equipo, de la empresa o un recibo. */
function foldActivity(into: TicketActivityRaw, e: Pick<TicketEvent, "kind" | "internal" | "comment" | "toValue" | "actor" | "at">): void {
  const mine = customerIdentity(e.actor) !== null;
  if (isReadReceipt(e)) {
    if (mine) into.lastReadAt = Math.max(into.lastReadAt ?? 0, e.at);
  } else if (!e.internal && (e.kind === "comment" || e.kind === "created")) {
    if (mine) into.lastCustomerAt = Math.max(into.lastCustomerAt ?? 0, e.at);
    else if (e.kind === "comment") into.lastTeamAt = Math.max(into.lastTeamAt ?? 0, e.at);
  }
}

// ── Memoria (pruebas) ─────────────────────────────────────────────────────────

export class MemoryTicketStore implements TicketStore {
  private rows: Ticket[] = [];
  private evs: TicketEvent[] = [];
  private seq = 0;
  private evSeq = 0;
  async insert(t: Omit<Ticket, "id">) {
    const r = { ...t, id: ++this.seq };
    this.rows.push(r);
    return { ...r };
  }
  async update(id: number, patch: Partial<Omit<Ticket, "id" | "tenantId">>) {
    const r = this.rows.find((x) => x.id === id)!;
    Object.assign(r, patch);
    return { ...r };
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async list(f: TicketFilter) {
    const q = f.q?.toLowerCase();
    const all = this.rows
      .filter(
        (r) =>
          (!f.tenantId || r.tenantId === f.tenantId) &&
          (!f.status || r.status === f.status) &&
          (!f.active || ACTIVE_STATUSES.includes(r.status)) &&
          (!f.priority || r.priority === f.priority) &&
          (f.unassigned ? !r.assignee : f.assigneeIn?.length ? !!r.assignee && f.assigneeIn.includes(r.assignee) : !f.assignee || r.assignee === f.assignee) &&
          (!q || r.title.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)),
      )
      .sort(ticketComparator(f));
    const off = f.offset ?? 0;
    return { items: all.slice(off, off + (f.limit ?? 50)).map((r) => ({ ...r })), total: all.length };
  }
  async addEvent(e: Omit<TicketEvent, "id">) {
    const id = ++this.evSeq;
    this.evs.push({ ...e, id });
    return id;
  }
  async addMarkerOnce(e: Omit<TicketEvent, "id">, prefix: string) {
    const mine = this.evs.filter((x) => x.ticketId === e.ticketId);
    const start = Math.max(0, ...mine.filter((x) => x.kind === "status" && (x.toValue === "resolved" || x.toValue === "closed") && x.fromValue !== "resolved" && x.fromValue !== "closed").map((x) => x.id));
    if (mine.some((x) => x.id > start && x.kind === "comment" && x.internal && (x.toValue ?? "").startsWith(prefix))) return null;
    return this.addEvent(e);
  }
  async activity(ids: number[]) {
    const out = new Map<number, TicketActivityRaw>();
    for (const id of ids) {
      const raw: TicketActivityRaw = { lastTeamAt: null, lastCustomerAt: null, lastReadAt: null };
      for (const e of this.evs) if (e.ticketId === id) foldActivity(raw, e);
      out.set(id, raw);
    }
    return out;
  }
  async events(ticketId: number) {
    return this.evs.filter((e) => e.ticketId === ticketId).sort((a, b) => a.at - b.at || a.id - b.id).map((e) => ({ ...e }));
  }
}

// ── MySQL ─────────────────────────────────────────────────────────────────────

const mapTicket = (r: any): Ticket => ({
  id: Number(r.id),
  tenantId: r.tenant_id,
  title: r.title,
  description: r.description,
  category: r.category,
  priority: r.priority,
  status: r.status,
  requester: r.requester ?? null,
  assignee: r.assignee ?? null,
  createdBy: r.created_by,
  createdAt: Number(r.created_at),
  updatedAt: Number(r.updated_at),
  resolvedAt: r.resolved_at === null || r.resolved_at === undefined ? null : Number(r.resolved_at),
});

const TICKET_COLS: Array<[keyof Ticket, string]> = [
  ["tenantId", "tenant_id"], ["title", "title"], ["description", "description"], ["category", "category"],
  ["priority", "priority"], ["status", "status"], ["requester", "requester"], ["assignee", "assignee"],
  ["createdBy", "created_by"], ["createdAt", "created_at"], ["updatedAt", "updated_at"], ["resolvedAt", "resolved_at"],
];

export class MysqlTicketStore implements TicketStore {
  constructor(private pool: Pick<mysql.Pool, "query">) {}

  async insert(t: Omit<Ticket, "id">) {
    const cols = TICKET_COLS.map(([, c]) => c);
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      `INSERT INTO support_tickets (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
      TICKET_COLS.map(([p]) => (t as Record<string, unknown>)[p] ?? null),
    );
    return (await this.get(res.insertId))!;
  }
  async update(id: number, patch: Partial<Omit<Ticket, "id" | "tenantId">>) {
    const used = TICKET_COLS.filter(([p]) => p in patch && p !== "tenantId");
    if (used.length) {
      await this.pool.query(`UPDATE support_tickets SET ${used.map(([, c]) => `${c} = ?`).join(",")} WHERE id = ?`, [
        ...used.map(([p]) => (patch as Record<string, unknown>)[p] ?? null),
        id,
      ]);
    }
    return (await this.get(id))!;
  }
  async get(id: number) {
    const [r] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM support_tickets WHERE id = ?", [id]);
    return r[0] ? mapTicket(r[0]) : null;
  }
  async list(f: TicketFilter) {
    const where: string[] = [];
    const args: unknown[] = [];
    if (f.tenantId) (where.push("tenant_id = ?"), args.push(f.tenantId));
    if (f.status) (where.push("status = ?"), args.push(f.status));
    if (f.active) where.push("status IN ('open','in_progress','waiting_customer')");
    if (f.priority) (where.push("priority = ?"), args.push(f.priority));
    if (f.unassigned) where.push("(assignee IS NULL OR assignee = '')");
    else if (f.assigneeIn?.length) (where.push(`assignee IN (${f.assigneeIn.map(() => "?").join(",")})`), args.push(...f.assigneeIn));
    else if (f.assignee) (where.push("assignee = ?"), args.push(f.assignee));
    if (f.q) {
      const like = `%${f.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      where.push("(title LIKE ? OR description LIKE ?)");
      args.push(like, like);
    }
    const w = where.length ? ` WHERE ${where.join(" AND ")}` : "";
    const limit = Math.min(200, Math.max(1, Math.trunc(f.limit ?? 50)));
    const offset = Math.max(0, Math.trunc(f.offset ?? 0));
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM support_tickets${w} ORDER BY ${ticketOrderBy(f)} LIMIT ${limit} OFFSET ${offset}`,
      args,
    );
    const [cnt] = await this.pool.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM support_tickets${w}`, args);
    return { items: rows.map(mapTicket), total: Number(cnt[0]?.n ?? 0) };
  }
  async addEvent(e: Omit<TicketEvent, "id">) {
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      "INSERT INTO support_ticket_events (ticket_id, at, actor, kind, from_value, to_value, comment, internal) VALUES (?,?,?,?,?,?,?,?)",
      [e.ticketId, e.at, e.actor, e.kind, e.fromValue, e.toValue, e.comment, e.internal ? 1 : 0],
    );
    return Number(res.insertId);
  }
  async addMarkerOnce(e: Omit<TicketEvent, "id">, prefix: string) {
    // Una sola sentencia: inserta solo si no hay marcador del mismo tipo tras el último paso a resuelta/cerrada (sin duplicados ni con envíos simultáneos)
    const like = `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const [res] = await this.pool.query<mysql.ResultSetHeader>(
      `INSERT INTO support_ticket_events (ticket_id, at, actor, kind, from_value, to_value, comment, internal)
       SELECT ?,?,?,?,?,?,?,? FROM DUAL WHERE NOT EXISTS (
         SELECT 1 FROM support_ticket_events WHERE ticket_id = ? AND kind = 'comment' AND internal = 1 AND to_value LIKE ?
           AND id > COALESCE((SELECT MAX(id) FROM support_ticket_events WHERE ticket_id = ? AND kind = 'status' AND to_value IN ('resolved','closed') AND from_value NOT IN ('resolved','closed')), 0))`,
      [e.ticketId, e.at, e.actor, e.kind, e.fromValue, e.toValue, e.comment, e.internal ? 1 : 0, e.ticketId, like, e.ticketId],
    );
    return res.affectedRows ? Number(res.insertId) : null;
  }
  async activity(ids: number[]) {
    const out = new Map<number, TicketActivityRaw>();
    if (!ids.length) return out;
    // Solo eventos que pueden contar (comentarios y altas): una consulta agrupada para toda la página
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
      "SELECT ticket_id, at, actor, kind, internal, comment, to_value FROM support_ticket_events WHERE ticket_id IN (?) AND kind IN ('comment','created') ORDER BY id ASC",
      [ids],
    );
    for (const id of ids) out.set(id, { lastTeamAt: null, lastCustomerAt: null, lastReadAt: null });
    for (const x of rows) foldActivity(out.get(Number(x.ticket_id))!, { kind: x.kind, internal: Boolean(x.internal), comment: x.comment ?? null, toValue: x.to_value ?? null, actor: x.actor, at: Number(x.at) });
    return out;
  }
  async events(ticketId: number) {
    const [r] = await this.pool.query<mysql.RowDataPacket[]>(
      "SELECT * FROM support_ticket_events WHERE ticket_id = ? ORDER BY at ASC, id ASC",
      [ticketId],
    );
    return r.map((x) => ({
      id: Number(x.id),
      ticketId: Number(x.ticket_id),
      at: Number(x.at),
      actor: x.actor,
      kind: x.kind,
      fromValue: x.from_value ?? null,
      toValue: x.to_value ?? null,
      comment: x.comment ?? null,
      internal: Boolean(x.internal),
    }));
  }
}

// ── Servicio ──────────────────────────────────────────────────────────────────

/**
 * Avisos de un ticket (opcional): recibido, respuesta pública del equipo, resuelto o reabierto. `n` distingue
 * avisos del mismo tipo (número de eventos del ticket) para la idempotencia. Un fallo del aviso nunca rompe la operación.
 * `urgent`: el ticket pasa a prioridad urgente (solo aviso interno al equipo, nunca al cliente).
 */
export type TicketNotifier = (t: Ticket, kind: "received" | "replied" | "resolved" | "reopened" | "urgent" | "customer_reply", n: number, opts?: { retry?: boolean }) => Promise<TicketNotice | void>;

/**
 * Resultado acreditable de un aviso al solicitante, tomado del registro de envíos (no de la intención de enviar).
 * `status` es el estado del registro (pending, accepted, delivered, failed, skipped…) o, si no llegó a registrarse,
 * `no_recipient` (el ticket no tiene un correo válido de solicitante) o `not_configured` (sin correo de plataforma).
 * «accepted»/«delivered» NO prueban que la persona lo haya leído.
 */
export interface TicketNotice {
  status: string;
  reason: string | null;
  outboxId: number | null;
}

/**
 * Identidad (correo) de quien actúa desde el lado de la empresa: `customer:<tenant>/<correo>` (panel) o `user:<correo>`.
 * Los actores del equipo (`operator:…`, `agent:…`, claves de servicio) no tienen identidad de solicitante, aunque su
 * identificador coincida con el correo de un usuario de la empresa: el mismo humano como agente sigue siendo el equipo.
 */
export function customerIdentity(actor: string): string | null {
  const type = actor.split(":", 1)[0];
  if (type !== "customer" && type !== "user") return null;
  const rest = actor.slice(type.length + 1);
  const i = rest.lastIndexOf("/");
  return (i < 0 ? rest : rest.slice(i + 1)).trim().toLowerCase() || null;
}

/** El aviso al solicitante se omite solo si quien responde ES el solicitante (mismo correo exacto, como usuario de la empresa). */
export function isRequesterActor(actor: string, requester: string | null): boolean {
  const who = customerIdentity(actor);
  return !!who && !!requester && who === requester.trim().toLowerCase();
}

export class TicketService {
  constructor(
    private store: TicketStore,
    /** Comprueba que el tenant existe; un ticket nunca se crea para una empresa inexistente. */
    private tenantExists: (tenantId: string) => Promise<boolean>,
    private now: () => number = Date.now,
    private notify?: TicketNotifier,
  ) {}

  private async tell(t: Ticket, kind: Parameters<TicketNotifier>[1], n?: number, opts?: { retry?: boolean }): Promise<TicketNotice | null> {
    if (!this.notify) return null;
    const num = n ?? (await this.store.events(t.id).catch(() => [])).length;
    // Un fallo del aviso nunca rompe la operación; se informa como «error» para no darlo por enviado
    return (await this.notify(t, kind, num, opts).catch(() => ({ status: "error", reason: "notifier_error", outboxId: null }))) ?? null;
  }

  async create(
    input: { tenantId: string; title: string; description: string; category?: string; priority?: TicketPriority; requester?: string | null },
    actor: string,
  ): Promise<Ticket> {
    if (!(await this.tenantExists(input.tenantId))) throw new TicketError("not_found", "Tenant no encontrado");
    const title = input.title.trim();
    const description = input.description.trim();
    if (!title || !description) throw new TicketError("invalid_input", "Título y descripción son obligatorios");
    const t = this.now();
    const ticket = await this.store.insert({
      tenantId: input.tenantId,
      title: title.slice(0, 200),
      description: description.slice(0, 10_000),
      category: (input.category ?? "general").slice(0, 40),
      priority: input.priority ?? "normal",
      status: "open",
      requester: input.requester?.slice(0, 200) ?? null,
      assignee: null,
      createdBy: actor.slice(0, 100),
      createdAt: t,
      updatedAt: t,
      resolvedAt: null,
    });
    await this.event(ticket.id, actor, "created", null, ticket.priority, null, false);
    await this.tell(ticket, "received");
    return ticket;
  }

  list(f: TicketFilter) {
    return this.store.list(f);
  }

  async get(id: number, opts: { tenantId?: string } = {}): Promise<{ ticket: Ticket; events: TicketEvent[] }> {
    const ticket = await this.must(id, opts.tenantId);
    return { ticket, events: await this.store.events(id) };
  }

  async assign(id: number, assignee: string | null, actor: string, tenantId?: string): Promise<Ticket> {
    const tk = await this.must(id, tenantId);
    if (tk.status === "closed") throw new TicketError("invalid_transition", "El ticket está cerrado");
    const to = assignee?.trim().slice(0, 100) || null;
    if (to === tk.assignee) return tk;
    const upd = await this.store.update(id, { assignee: to, updatedAt: this.now() });
    await this.event(id, actor, "assignee", tk.assignee, to, null, false);
    return upd;
  }

  async setPriority(id: number, priority: TicketPriority, actor: string, tenantId?: string): Promise<Ticket> {
    const tk = await this.must(id, tenantId);
    if (tk.status === "closed") throw new TicketError("invalid_transition", "El ticket está cerrado");
    if (priority === tk.priority) return tk;
    const upd = await this.store.update(id, { priority, updatedAt: this.now() });
    await this.event(id, actor, "priority", tk.priority, priority, null, false);
    if (priority === "urgent") await this.tell(upd, "urgent");
    return upd;
  }

  async setStatus(id: number, status: TicketStatus, actor: string, comment?: string, tenantId?: string): Promise<Ticket> {
    const tk = await this.must(id, tenantId);
    if (status === tk.status) return tk;
    if (!TRANSITIONS[tk.status].includes(status)) {
      throw new TicketError("invalid_transition", `No se puede pasar de ${tk.status} a ${status}`);
    }
    const t = this.now();
    const upd = await this.store.update(id, {
      status,
      updatedAt: t,
      resolvedAt: status === "resolved" || status === "closed" ? (tk.resolvedAt ?? t) : null,
    });
    await this.event(id, actor, "status", tk.status, status, comment?.trim().slice(0, 5000) || null, false);
    if (status === "resolved") await this.tell(upd, "resolved");
    else if (status === "open" && (tk.status === "resolved" || tk.status === "closed")) await this.tell(upd, "reopened");
    return upd;
  }

  async comment(id: number, text: string, actor: string, opts: { internal?: boolean; tenantId?: string } = {}): Promise<TicketEvent[]> {
    return (await this.reply(id, text, actor, opts)).events;
  }

  /**
   * Como `comment`, pero devuelve también el evento creado y el resultado del aviso al solicitante (solo en respuestas
   * públicas del equipo). La respuesta queda guardada aunque el aviso falle.
   */
  async reply(
    id: number,
    text: string,
    actor: string,
    opts: { internal?: boolean; tenantId?: string; silent?: boolean } = {},
  ): Promise<{ events: TicketEvent[]; eventId: number; notice: TicketNotice | null }> {
    const tk = await this.must(id, opts.tenantId);
    const c = text.trim();
    if (!c) throw new TicketError("invalid_input", "El comentario no puede estar vacío");
    if (tk.status === "closed") throw new TicketError("invalid_transition", "El ticket está cerrado");
    // ¿Había ya un mensaje de la empresa esperando al equipo? Solo el PRIMERO avisa: los siguientes no repiten el aviso
    const fromCustomer = !opts.internal && actor.startsWith("customer:");
    const wasWaiting = fromCustomer ? deriveActivity(tk.status, (await this.store.activity([id])).get(id)).awaitingTeam : false;
    await this.store.update(id, { updatedAt: this.now() });
    const eventId = await this.event(id, actor, "comment", null, null, c.slice(0, 5000), opts.internal ?? false);
    // Respuesta de la empresa: aviso INTERNO al equipo (la empresa no recibe nada por su propio mensaje)
    if (fromCustomer && !wasWaiting && tk.status !== "resolved") await this.tell(tk, "customer_reply", eventId);
    // Respuesta PÚBLICA que no escribe el propio solicitante: aviso al solicitante (las notas internas, nunca)
    const notice = !opts.internal && !opts.silent && tk.requester && !isRequesterActor(actor, tk.requester) ? await this.tell(tk, "replied", eventId) : null;
    return { events: await this.store.events(id), eventId, notice };
  }

  /**
   * Responder y resolver: respuesta pública + «Resuelto». Se comprueba ANTES que el estado lo permite (no queda una
   * respuesta suelta si falla) y se envía un solo aviso al solicitante: el de resolución. Si ya estaba resuelto, es
   * una respuesta pública normal.
   */
  async replyAndResolve(id: number, text: string, actor: string, opts: { tenantId?: string } = {}): Promise<{ ticket: Ticket; events: TicketEvent[]; eventId: number }> {
    const tk = await this.must(id, opts.tenantId);
    if (tk.status === "resolved") {
      const r = await this.reply(id, text, actor, opts);
      return { ticket: tk, events: r.events, eventId: r.eventId };
    }
    if (!TRANSITIONS[tk.status].includes("resolved")) throw new TicketError("invalid_transition", `No se puede resolver un ticket ${tk.status === "closed" ? "cerrado" : "en este estado"}`);
    const r = await this.reply(id, text, actor, { ...opts, silent: true });
    const ticket = await this.setStatus(id, "resolved", actor, undefined, opts.tenantId);
    return { ticket, events: await this.store.events(id), eventId: r.eventId };
  }

  /** Estado de la conversación pública de varios tickets (una consulta). */
  async activityOf(tickets: Ticket[]): Promise<Map<number, TicketActivity>> {
    const raw = await this.store.activity(tickets.map((t) => t.id));
    return new Map(tickets.map((t) => [t.id, deriveActivity(t.status, raw.get(t.id))]));
  }

  /**
   * La empresa abre el hilo: deja un recibo de lectura SOLO si hay respuestas del equipo sin leer (idempotente: abrirlo
   * otra vez, o desde otra pestaña, no añade nada). No toca `updatedAt` ni cambia estados.
   */
  async markRead(id: number, actor: string, opts: { tenantId?: string } = {}): Promise<TicketActivity> {
    const tk = await this.must(id, opts.tenantId);
    const raw = (await this.store.activity([id])).get(id);
    const before = deriveActivity(tk.status, raw);
    if (!before.unread) return before;
    await this.store.addEvent({ ticketId: id, at: Math.max(this.now(), before.lastTeamAt ?? 0), actor: actor.slice(0, 100), kind: "comment", fromValue: null, toValue: READ_RECEIPT, comment: null, internal: true });
    return deriveActivity(tk.status, (await this.store.activity([id])).get(id));
  }

  /**
   * La empresa confirma que la incidencia resuelta está resuelta: queda el registro de la confirmación y la incidencia pasa a
   * «cerrada» (una cerrada no se reabre: si surge algo más, se abre otra). Idempotente: confirmar otra vez no añade nada ni
   * repite el cierre. Una incidencia cerrada por el equipo sin confirmación de la empresa no puede confirmarse. Sin avisos por correo.
   */
  async confirmResolution(id: number, actor: string, opts: { tenantId?: string } = {}): Promise<{ state: ResolutionState; created: boolean }> {
    const tk = await this.must(id, opts.tenantId);
    if (tk.status !== "resolved" && tk.status !== "closed") throw new TicketError("invalid_transition", "Solo se puede confirmar una incidencia resuelta");
    const before = resolutionState(await this.store.events(id));
    if (tk.status === "closed" && before.confirmedAt === null) throw new TicketError("invalid_transition", "La incidencia ya está cerrada");
    const made = await this.store.addMarkerOnce({ ticketId: id, at: this.now(), actor: actor.slice(0, 100), kind: "comment", fromValue: null, toValue: CONFIRM_MARK, comment: "Resolución confirmada por la empresa", internal: true }, CONFIRM_MARK);
    if (tk.status === "resolved") {
      try {
        await this.setStatus(id, "closed", actor, "Cerrada al confirmar la empresa que está resuelta", opts.tenantId);
      } catch (e) {
        if (!(e instanceof TicketError && e.code === "invalid_transition")) throw e; // otra confirmación simultánea ya la cerró
      }
    }
    return { state: resolutionState(await this.store.events(id)), created: made !== null };
  }

  /** Valoración del servicio (1 a 5, con comentario opcional) de una incidencia resuelta o cerrada. Una sola por ciclo de resolución. */
  async rateResolution(id: number, score: number, comment: string | null, actor: string, opts: { tenantId?: string } = {}): Promise<ResolutionState> {
    const tk = await this.must(id, opts.tenantId);
    if (!Number.isInteger(score) || score < 1 || score > 5) throw new TicketError("invalid_input", "La valoración va de 1 a 5");
    if (tk.status !== "resolved" && tk.status !== "closed") throw new TicketError("invalid_transition", "Solo se puede valorar una incidencia resuelta o cerrada");
    const text = comment?.trim().slice(0, 1000) || null;
    const made = await this.store.addMarkerOnce({ ticketId: id, at: this.now(), actor: actor.slice(0, 100), kind: "comment", fromValue: null, toValue: `${RATING_MARK}${score}`, comment: `Valoración ${score}/5${text ? `: ${text}` : ""}`, internal: true }, RATING_MARK);
    if (made === null) throw new TicketError("invalid_transition", "Esta incidencia ya tiene valoración");
    return resolutionState(await this.store.events(id));
  }

  /**
   * Reintenta el aviso de una respuesta pública. Si el envío anterior consta como enviado o en cola no se duplica; solo se
   * vuelve a intentar si falló o se omitió.
   */
  async resendReplyNotice(id: number, eventId: number, opts: { tenantId?: string } = {}): Promise<TicketNotice | null> {
    const tk = await this.must(id, opts.tenantId);
    const ev = (await this.store.events(id)).find((e) => e.id === eventId);
    if (!ev || ev.kind !== "comment" || ev.internal) throw new TicketError("not_found", "Respuesta pública no encontrada");
    if (customerIdentity(ev.actor)) throw new TicketError("invalid_input", "Solo se avisa de respuestas del equipo");
    if (!tk.requester) return { status: "no_recipient", reason: "no_requester", outboxId: null };
    return this.tell(tk, "replied", eventId, { retry: true });
  }

  /** Si se indica `tenantId`, un ticket de otra empresa se comporta como inexistente. */
  private async must(id: number, tenantId?: string) {
    const tk = await this.store.get(id);
    if (!tk || (tenantId && tk.tenantId !== tenantId)) throw new TicketError("not_found", "Ticket no encontrado");
    return tk;
  }

  private event(ticketId: number, actor: string, kind: TicketEventKind, from: string | null, to: string | null, comment: string | null, internal: boolean): Promise<number> {
    return this.store.addEvent({ ticketId, at: this.now(), actor: actor.slice(0, 100), kind, fromValue: from, toValue: to, comment, internal });
  }
}

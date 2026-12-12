/**
 * Persistencia de la integración de Zadarma en la BD de la empresa en curso (migración 0102_zadarma_numeracion). Tablas
 * fuera de drizzle/schema.ts y SQL parametrizado (patrón de server/whatsappCloud/store.ts). Cada empresa tiene su propia
 * base: ninguna consulta mezcla empresas. Incluye un almacén en memoria con la misma semántica para las pruebas.
 */
import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import {
  ACCOUNT_STATES, NO_CAPABILITIES, NUMBER_STATUSES, ORDER_BLOCKS_RESUBMIT, ORDER_STATES, callRank,
  type AccountState, type CallDirection, type CallState, type ConfirmationMode, type NumberStatus, type OrderState, type ZadarmaAssignment,
  type ZadarmaHolder, type ZadarmaModule, type ZadarmaNumber, type NumberCapabilities,
} from "../../shared/zadarma";

export class ZadarmaNotInstalled extends Error {
  constructor() {
    super("La telefonía aún no está preparada en tu empresa: falta aplicar la actualización 0102_zadarma_numeracion de su base de datos.");
    this.name = "ZadarmaNotInstalled";
  }
}

export interface AccountRow {
  mode: "simulated" | "live";
  state: AccountState;
  confirmation: ConfirmationMode;
  providerUserId: string | null;
  holder: ZadarmaHolder | null;
  balance: number | null;
  currency: string;
}
export const EMPTY_ACCOUNT: AccountRow = { mode: "simulated", state: "none", confirmation: "unknown", providerUserId: null, holder: null, balance: null, currency: "EUR" };

export interface NumberInput {
  e164: string;
  country: string;
  destination: string | null;
  status: NumberStatus;
  providerStatus: string | null;
  capabilities: NumberCapabilities;
  setupFee: number | null;
  monthlyFee: number | null;
  currency: string;
  paidUntil: string | null;
  autoRenew: boolean;
  documents: ZadarmaNumber["documents"];
}

export interface OrderRow {
  id: number;
  key: string;
  e164: string;
  period: "monthly" | "yearly";
  state: OrderState;
  numberId: number | null;
  providerRef: string | null;
  priceSetup: number | null;
  pricePeriod: number | null;
  error: string | null;
  requestedBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CallRow {
  id: number;
  key: string;
  direction: CallDirection;
  state: CallState;
  from: string | null;
  to: string | null;
  did: string | null;
  /** Extensiones por las que pasó la llamada, en orden. */
  extensions: string[];
  startedAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  disposition: string | null;
  recordingRef: string | null;
  contactRef: string | null;
}
export type CallPatch = Partial<Omit<CallRow, "id" | "key" | "extensions">> & { addExtension?: string };

export const SMS_STATUSES = ["queued", "sent", "delivered", "failed", "received"] as const;
export type SmsStatus = (typeof SMS_STATUSES)[number];
/** Solo avanza: «entregado» no vuelve a «enviado». «failed» es final. */
const SMS_RANK: Record<SmsStatus, number> = { queued: 0, sent: 1, failed: 2, delivered: 3, received: 3 };
export const nextSmsStatus = (cur: SmsStatus, next: SmsStatus): SmsStatus => (cur === "failed" || cur === "delivered" || cur === "received" ? cur : SMS_RANK[next] > SMS_RANK[cur] ? next : cur);

export interface SmsRow {
  id: number;
  direction: "in" | "out";
  sender: string;
  recipient: string;
  body: string;
  status: SmsStatus;
  providerRef: string | null;
  error: string | null;
  sentBy: number | null;
  createdAt: string;
  statusAt: string | null;
}
export interface SmsTemplate { id: number; name: string; body: string }

export interface ZadarmaStore {
  account(): Promise<AccountRow>;
  saveAccount(patch: Partial<AccountRow>): Promise<void>;
  numbers(): Promise<ZadarmaNumber[]>;
  number(id: number): Promise<ZadarmaNumber | null>;
  numberByE164(e164: string): Promise<ZadarmaNumber | null>;
  /** Alta o actualización por número (e164 único). Devuelve el id. */
  upsertNumber(n: NumberInput): Promise<number>;
  assign(numberId: number, module: ZadarmaModule, target: string | null, actor: number | null): Promise<void>;
  /** Quita SOLO esta asignación: el número y las demás asignaciones no se tocan. */
  unassign(numberId: number, module: ZadarmaModule): Promise<boolean>;
  /** Crea el pedido si no hay uno que bloquee repetirlo; si lo hay, lo devuelve con `created: false`. Atómico por clave. */
  beginOrder(o: { key: string; e164: string; period: "monthly" | "yearly"; priceSetup: number | null; pricePeriod: number | null; requestedBy: number | null }): Promise<{ order: OrderRow; created: boolean }>;
  order(id: number): Promise<OrderRow | null>;
  orders(): Promise<OrderRow[]>;
  updateOrder(id: number, p: Partial<Pick<OrderRow, "state" | "numberId" | "providerRef" | "error">>): Promise<void>;
  /** true si el aviso es nuevo (se aplica); false si ya se procesó. */
  recordEvent(hash: string): Promise<boolean>;
  /** Crea o completa la llamada: nunca retrocede de estado ni pisa datos ya conocidos con vacíos. */
  applyCall(key: string, direction: CallDirection, p: CallPatch): Promise<CallRow>;
  call(key: string): Promise<CallRow | null>;
  calls(f: { limit: number; missedOnly?: boolean; did?: string }): Promise<CallRow[]>;
  addSms(s: Omit<SmsRow, "id" | "createdAt" | "statusAt"> & { createdAt?: string }): Promise<SmsRow | null>;
  updateSmsStatus(id: number, status: SmsStatus, error: string | null, ref?: string | null): Promise<boolean>;
  smsByRef(direction: "in" | "out", ref: string): Promise<SmsRow | null>;
  smsList(f: { limit: number; direction?: "in" | "out" }): Promise<SmsRow[]>;
  templates(): Promise<SmsTemplate[]>;
  saveTemplate(name: string, body: string): Promise<void>;
  deleteTemplate(id: number): Promise<void>;
  pbxConfig(): Promise<{ config: unknown; appliedAt: string | null } | null>;
  savePbxConfig(config: unknown, actor: number | null): Promise<void>;
  markPbxApplied(): Promise<void>;
}

const nowIso = () => new Date().toISOString();

// ── Memoria (pruebas) ────────────────────────────────────────────────────────────

export class MemoryZadarmaStore implements ZadarmaStore {
  acc: AccountRow = { ...EMPTY_ACCOUNT };
  nums: ZadarmaNumber[] = [];
  ords: OrderRow[] = [];
  cs: CallRow[] = [];
  evs = new Set<string>();
  sms: SmsRow[] = [];
  tpl: SmsTemplate[] = [];
  pbx: { config: unknown; appliedAt: string | null } | null = null;
  constructor(private clock: () => string = nowIso) {}

  async account() { return { ...this.acc }; }
  async saveAccount(p: Partial<AccountRow>) { this.acc = { ...this.acc, ...p }; }
  async numbers() { return this.nums.map((n) => structuredClone(n)); }
  async number(id: number) { const n = this.nums.find((x) => x.id === id); return n ? structuredClone(n) : null; }
  async numberByE164(e: string) { const n = this.nums.find((x) => x.e164 === e); return n ? structuredClone(n) : null; }
  async upsertNumber(i: NumberInput) {
    const cur = this.nums.find((x) => x.e164 === i.e164);
    if (cur) { Object.assign(cur, i); return cur.id; }
    const n: ZadarmaNumber = { ...i, id: this.nums.length + 1, createdAt: this.clock(), assignments: [] };
    this.nums.push(n);
    return n.id;
  }
  async assign(numberId: number, module: ZadarmaModule, target: string | null) {
    const n = this.nums.find((x) => x.id === numberId);
    if (!n) return;
    const a = n.assignments.find((x) => x.module === module);
    if (a) a.target = target; else n.assignments.push({ module, target, createdAt: this.clock() });
  }
  async unassign(numberId: number, module: ZadarmaModule) {
    const n = this.nums.find((x) => x.id === numberId);
    if (!n) return false;
    const before = n.assignments.length;
    n.assignments = n.assignments.filter((a) => a.module !== module);
    return n.assignments.length < before;
  }
  async beginOrder(o: Parameters<ZadarmaStore["beginOrder"]>[0]) {
    const cur = this.ords.find((x) => x.key === o.key);
    if (cur && ORDER_BLOCKS_RESUBMIT.includes(cur.state)) return { order: { ...cur }, created: false };
    if (cur) {
      Object.assign(cur, { state: "submitting", error: null, priceSetup: o.priceSetup, pricePeriod: o.pricePeriod, requestedBy: o.requestedBy, updatedAt: this.clock() });
      return { order: { ...cur }, created: true };
    }
    const r: OrderRow = { id: this.ords.length + 1, key: o.key, e164: o.e164, period: o.period, state: "submitting", numberId: null, providerRef: null, priceSetup: o.priceSetup, pricePeriod: o.pricePeriod, error: null, requestedBy: o.requestedBy, createdAt: this.clock(), updatedAt: this.clock() };
    this.ords.push(r);
    return { order: { ...r }, created: true };
  }
  async order(id: number) { const o = this.ords.find((x) => x.id === id); return o ? { ...o } : null; }
  async orders() { return this.ords.map((o) => ({ ...o })); }
  async updateOrder(id: number, p: Partial<OrderRow>) { const o = this.ords.find((x) => x.id === id); if (o) Object.assign(o, p, { updatedAt: this.clock() }); }
  async recordEvent(h: string) { if (this.evs.has(h)) return false; this.evs.add(h); return true; }
  async applyCall(key: string, direction: CallDirection, p: CallPatch) {
    let c = this.cs.find((x) => x.key === key);
    if (!c) {
      c = { id: this.cs.length + 1, key, direction, state: "ringing", from: null, to: null, did: null, extensions: [], startedAt: null, answeredAt: null, endedAt: null, durationSeconds: null, disposition: null, recordingRef: null, contactRef: null };
      this.cs.push(c);
    }
    mergeCall(c, p);
    return { ...c, extensions: [...c.extensions] };
  }
  async call(key: string) { const c = this.cs.find((x) => x.key === key); return c ? { ...c, extensions: [...c.extensions] } : null; }
  async calls(f: { limit: number; missedOnly?: boolean; did?: string }) {
    return this.cs
      .filter((c) => (!f.missedOnly || (c.direction === "in" && c.state === "ended" && c.disposition != null && c.disposition !== "answered")) && (!f.did || c.did === f.did))
      .sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""))
      .slice(0, f.limit)
      .map((c) => ({ ...c, extensions: [...c.extensions] }));
  }
  async addSms(s: Omit<SmsRow, "id" | "createdAt" | "statusAt"> & { createdAt?: string }) {
    if (s.providerRef && this.sms.some((x) => x.direction === s.direction && x.providerRef === s.providerRef)) return null;
    const r: SmsRow = { ...s, id: this.sms.length + 1, createdAt: s.createdAt ?? this.clock(), statusAt: null };
    this.sms.push(r);
    return { ...r };
  }
  async updateSmsStatus(id: number, status: SmsStatus, error: string | null, ref?: string | null) {
    const m = this.sms.find((x) => x.id === id);
    if (!m) return false;
    if (ref) m.providerRef = ref;
    const next = nextSmsStatus(m.status, status);
    if (next === m.status) return false;
    m.status = next; m.error = error ?? m.error; m.statusAt = this.clock();
    return true;
  }
  async smsByRef(d: "in" | "out", ref: string) { const m = this.sms.find((x) => x.direction === d && x.providerRef === ref); return m ? { ...m } : null; }
  async smsList(f: { limit: number; direction?: "in" | "out" }) { return this.sms.filter((m) => !f.direction || m.direction === f.direction).slice(-f.limit).reverse().map((m) => ({ ...m })); }
  async templates() { return this.tpl.map((t) => ({ ...t })); }
  async saveTemplate(name: string, body: string) { const t = this.tpl.find((x) => x.name === name); if (t) t.body = body; else this.tpl.push({ id: this.tpl.length + 1, name, body }); }
  async deleteTemplate(id: number) { this.tpl = this.tpl.filter((t) => t.id !== id); }
  async pbxConfig() { return this.pbx ? { ...this.pbx } : null; }
  async savePbxConfig(config: unknown) { this.pbx = { config: structuredClone(config), appliedAt: null }; }
  async markPbxApplied() { if (this.pbx) this.pbx.appliedAt = this.clock(); }
}

/** Fusión de una llamada: el estado solo avanza; los datos ya conocidos no se borran con vacíos; la duración y la disposición del fin mandan. */
export function mergeCall(c: CallRow, p: CallPatch): void {
  // «internal» es el marcador de dirección aún desconocida (un aviso de respuesta llegó antes que el de inicio): el inicio la fija.
  if (p.direction && p.direction !== "internal" && c.direction === "internal") c.direction = p.direction;
  if (p.state && callRank(p.state) > callRank(c.state)) c.state = p.state;
  for (const k of ["from", "to", "did", "startedAt", "answeredAt", "endedAt", "durationSeconds", "disposition", "recordingRef", "contactRef"] as const) {
    const v = p[k];
    if (v !== undefined && v !== null && (c[k] == null || k === "durationSeconds" || k === "disposition" || k === "endedAt" || k === "recordingRef")) (c as any)[k] = v;
  }
  if (p.addExtension && !c.extensions.includes(p.addExtension)) c.extensions.push(p.addExtension);
}

// ── BD de la empresa ─────────────────────────────────────────────────────────────

type Row = Record<string, any>;
type Db = NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const insertId = (res: unknown) => Number((res as [{ insertId: number }])[0].insertId ?? 0);
const affected = (res: unknown) => Number((res as [{ affectedRows: number }])[0].affectedRows ?? 0);
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const str = (v: unknown) => (v == null || v === "" ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));
const bool = (v: unknown) => v === true || v === 1 || v === "1";
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const dt = (s: string | null | undefined) => (s ? new Date(s) : null);

export function isMissingZadarmaTable(err: unknown): boolean {
  for (let e: any = err, depth = 0; e && depth < 6; e = e.cause, depth++) {
    if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) return /zadarma_/.test(String(e.sqlMessage ?? e.message ?? ""));
  }
  return false;
}

const toNumber = (r: Row, assignments: ZadarmaAssignment[]): ZadarmaNumber => ({
  id: Number(r.id), e164: String(r.e164), country: String(r.country), destination: str(r.destination),
  status: pick(r.status, NUMBER_STATUSES, "requested"), providerStatus: str(r.provider_status),
  capabilities: { voiceIn: bool(r.cap_voice_in), voiceOut: bool(r.cap_voice_out), smsOut: bool(r.cap_sms_out), smsIn: bool(r.cap_sms_in) },
  setupFee: num(r.setup_fee), monthlyFee: num(r.monthly_fee), currency: String(r.currency ?? "EUR"), paidUntil: iso(r.paid_until), autoRenew: bool(r.auto_renew),
  documents: { required: bool(r.docs_required), state: pick(r.docs_state, ["not_required", "missing", "submitted", "approved", "rejected"] as const, "not_required"), note: str(r.docs_note) },
  createdAt: iso(r.created_at)!, assignments,
});
const toOrder = (r: Row): OrderRow => ({
  id: Number(r.id), key: String(r.order_key), e164: String(r.e164), period: r.period === "yearly" ? "yearly" : "monthly", state: pick(r.state, ORDER_STATES, "draft"),
  numberId: num(r.number_id), providerRef: str(r.provider_ref), priceSetup: num(r.price_setup), pricePeriod: num(r.price_period), error: str(r.error), requestedBy: num(r.requested_by),
  createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
});
const toCall = (r: Row): CallRow => ({
  id: Number(r.id), key: String(r.call_key), direction: pick(r.direction, ["in", "out", "internal"] as const, "in"), state: pick(r.state, ["ringing", "answered", "ended"] as const, "ringing"),
  from: str(r.from_number), to: str(r.to_number), did: str(r.did), extensions: str(r.extensions) ? String(r.extensions).split(",") : [],
  startedAt: iso(r.started_at), answeredAt: iso(r.answered_at), endedAt: iso(r.ended_at), durationSeconds: num(r.duration_s), disposition: str(r.disposition), recordingRef: str(r.recording_ref), contactRef: str(r.contact_ref),
});
const toSms = (r: Row): SmsRow => ({
  id: Number(r.id), direction: r.direction === "in" ? "in" : "out", sender: String(r.sender), recipient: String(r.recipient), body: String(r.body), status: pick(r.status, SMS_STATUSES, "queued"),
  providerRef: str(r.provider_ref), error: str(r.error), sentBy: num(r.sent_by), createdAt: iso(r.created_at)!, statusAt: iso(r.status_at),
});

export class TenantDbZadarmaStore implements ZadarmaStore {
  private async exec<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    try {
      return await fn(db);
    } catch (e) {
      if (isMissingZadarmaTable(e)) throw new ZadarmaNotInstalled();
      throw e;
    }
  }

  account() {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_account WHERE id = 1`));
      if (!r) return { ...EMPTY_ACCOUNT };
      let holder: ZadarmaHolder | null = null;
      try { holder = r.holder ? (JSON.parse(String(r.holder)) as ZadarmaHolder) : null; } catch { holder = null; }
      return { mode: r.mode === "live" ? "live" : "simulated", state: pick(r.state, ACCOUNT_STATES, "none"), confirmation: pick(r.confirmation, ["code", "link", "unknown"] as const, "unknown"), providerUserId: str(r.provider_user_id), holder, balance: num(r.balance), currency: String(r.currency ?? "EUR") } as AccountRow;
    });
  }
  saveAccount(p: Partial<AccountRow>) {
    return this.exec(async (db) => {
      const cur = await this.account();
      const a = { ...cur, ...p };
      await db.execute(sql`
        INSERT INTO zadarma_account (id, mode, state, confirmation, provider_user_id, holder, balance, currency)
        VALUES (1, ${a.mode}, ${a.state}, ${a.confirmation}, ${a.providerUserId}, ${a.holder ? JSON.stringify(a.holder) : null}, ${a.balance}, ${a.currency})
        ON DUPLICATE KEY UPDATE mode = VALUES(mode), state = VALUES(state), confirmation = VALUES(confirmation), provider_user_id = VALUES(provider_user_id), holder = VALUES(holder), balance = VALUES(balance), currency = VALUES(currency)`);
    });
  }
  private async withAssignments(db: Db, rows: Row[]): Promise<ZadarmaNumber[]> {
    if (!rows.length) return [];
    const all = rowsOf(await db.execute(sql`SELECT number_id, module, target, created_at FROM zadarma_assignments ORDER BY id`));
    return rows.map((r) => toNumber(r, all.filter((a) => Number(a.number_id) === Number(r.id)).map((a) => ({ module: a.module as ZadarmaModule, target: str(a.target), createdAt: iso(a.created_at)! }))));
  }
  numbers() {
    return this.exec(async (db) => this.withAssignments(db, rowsOf(await db.execute(sql`SELECT * FROM zadarma_numbers ORDER BY id`))));
  }
  number(id: number) {
    return this.exec(async (db) => (await this.withAssignments(db, rowsOf(await db.execute(sql`SELECT * FROM zadarma_numbers WHERE id = ${id}`))))[0] ?? null);
  }
  numberByE164(e164: string) {
    return this.exec(async (db) => (await this.withAssignments(db, rowsOf(await db.execute(sql`SELECT * FROM zadarma_numbers WHERE e164 = ${e164}`))))[0] ?? null);
  }
  upsertNumber(n: NumberInput) {
    return this.exec(async (db) => {
      const c = n.capabilities ?? NO_CAPABILITIES;
      await db.execute(sql`
        INSERT INTO zadarma_numbers (e164, country, destination, status, provider_status, cap_voice_in, cap_voice_out, cap_sms_out, cap_sms_in, setup_fee, monthly_fee, currency, paid_until, auto_renew, docs_required, docs_state, docs_note)
        VALUES (${n.e164}, ${n.country}, ${n.destination}, ${n.status}, ${n.providerStatus}, ${c.voiceIn ? 1 : 0}, ${c.voiceOut ? 1 : 0}, ${c.smsOut ? 1 : 0}, ${c.smsIn ? 1 : 0}, ${n.setupFee}, ${n.monthlyFee}, ${n.currency}, ${dt(n.paidUntil)}, ${n.autoRenew ? 1 : 0}, ${n.documents.required ? 1 : 0}, ${n.documents.state}, ${n.documents.note})
        ON DUPLICATE KEY UPDATE destination = VALUES(destination), status = VALUES(status), provider_status = VALUES(provider_status), cap_voice_in = VALUES(cap_voice_in), cap_voice_out = VALUES(cap_voice_out),
          cap_sms_out = VALUES(cap_sms_out), cap_sms_in = VALUES(cap_sms_in), setup_fee = VALUES(setup_fee), monthly_fee = VALUES(monthly_fee), paid_until = VALUES(paid_until), auto_renew = VALUES(auto_renew),
          docs_required = VALUES(docs_required), docs_state = VALUES(docs_state), docs_note = VALUES(docs_note)`);
      const [r] = rowsOf(await db.execute(sql`SELECT id FROM zadarma_numbers WHERE e164 = ${n.e164}`));
      return Number(r.id);
    });
  }
  assign(numberId: number, module: ZadarmaModule, target: string | null, actor: number | null) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT INTO zadarma_assignments (number_id, module, target, created_by) VALUES (${numberId}, ${module}, ${target}, ${actor}) ON DUPLICATE KEY UPDATE target = VALUES(target)`);
    });
  }
  unassign(numberId: number, module: ZadarmaModule) {
    return this.exec(async (db) => affected(await db.execute(sql`DELETE FROM zadarma_assignments WHERE number_id = ${numberId} AND module = ${module}`)) > 0);
  }
  beginOrder(o: Parameters<ZadarmaStore["beginOrder"]>[0]) {
    return this.exec(async (db) => {
      // Alta atómica por clave única; si ya existía y puede repetirse (falló o se canceló), se reabre solo desde ese estado.
      const ins = await db.execute(sql`INSERT IGNORE INTO zadarma_orders (order_key, e164, period, state, price_setup, price_period, requested_by) VALUES (${o.key}, ${o.e164}, ${o.period}, 'submitting', ${o.priceSetup}, ${o.pricePeriod}, ${o.requestedBy})`);
      let created = affected(ins) > 0;
      if (!created) {
        const re = await db.execute(sql`UPDATE zadarma_orders SET state = 'submitting', error = NULL, price_setup = ${o.priceSetup}, price_period = ${o.pricePeriod}, requested_by = ${o.requestedBy} WHERE order_key = ${o.key} AND state IN ('failed','cancelled','draft')`);
        created = affected(re) > 0;
      }
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_orders WHERE order_key = ${o.key}`));
      return { order: toOrder(r), created };
    });
  }
  order(id: number) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_orders WHERE id = ${id}`)); return r ? toOrder(r) : null; }); }
  orders() { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM zadarma_orders ORDER BY id DESC LIMIT 100`)).map(toOrder)); }
  updateOrder(id: number, p: Partial<Pick<OrderRow, "state" | "numberId" | "providerRef" | "error">>) {
    return this.exec(async (db) => {
      await db.execute(sql`UPDATE zadarma_orders SET state = COALESCE(${p.state ?? null}, state), number_id = COALESCE(${p.numberId ?? null}, number_id), provider_ref = COALESCE(${p.providerRef ?? null}, provider_ref), error = ${p.error === undefined ? sql`error` : p.error} WHERE id = ${id}`);
    });
  }
  recordEvent(hash: string) { return this.exec(async (db) => affected(await db.execute(sql`INSERT IGNORE INTO zadarma_events (event_hash) VALUES (${hash})`)) > 0); }
  applyCall(key: string, direction: CallDirection, p: CallPatch) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT IGNORE INTO zadarma_calls (call_key, direction, state) VALUES (${key}, ${direction}, 'ringing')`);
      // Lectura bloqueante de la fila y fusión en servidor: dos avisos simultáneos de la misma llamada se serializan.
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_calls WHERE call_key = ${key} FOR UPDATE`));
      const c = toCall(r);
      mergeCall(c, p);
      await db.execute(sql`UPDATE zadarma_calls SET direction = ${c.direction}, state = ${c.state}, from_number = ${c.from}, to_number = ${c.to}, did = ${c.did}, extensions = ${c.extensions.join(",") || null}, started_at = ${dt(c.startedAt)}, answered_at = ${dt(c.answeredAt)}, ended_at = ${dt(c.endedAt)}, duration_s = ${c.durationSeconds}, disposition = ${c.disposition}, recording_ref = ${c.recordingRef}, contact_ref = ${c.contactRef} WHERE call_key = ${key}`);
      return c;
    });
  }
  call(key: string) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_calls WHERE call_key = ${key}`)); return r ? toCall(r) : null; }); }
  calls(f: { limit: number; missedOnly?: boolean; did?: string }) {
    return this.exec(async (db) => {
      const missed = f.missedOnly ? sql`AND direction = 'in' AND state = 'ended' AND disposition IS NOT NULL AND disposition <> 'answered'` : sql``;
      const did = f.did ? sql`AND did = ${f.did}` : sql``;
      return rowsOf(await db.execute(sql`SELECT * FROM zadarma_calls WHERE 1 = 1 ${missed} ${did} ORDER BY COALESCE(started_at, created_at) DESC LIMIT ${f.limit}`)).map(toCall);
    });
  }
  addSms(s: Omit<SmsRow, "id" | "createdAt" | "statusAt"> & { createdAt?: string }) {
    return this.exec(async (db) => {
      const res = await db.execute(sql`INSERT IGNORE INTO zadarma_sms (direction, sender, recipient, body, status, provider_ref, error, sent_by) VALUES (${s.direction}, ${s.sender}, ${s.recipient}, ${s.body}, ${s.status}, ${s.providerRef}, ${s.error}, ${s.sentBy})`);
      if (affected(res) === 0) return null;
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_sms WHERE id = ${insertId(res)}`));
      return toSms(r);
    });
  }
  updateSmsStatus(id: number, status: SmsStatus, error: string | null, ref?: string | null) {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_sms WHERE id = ${id} FOR UPDATE`));
      if (!r) return false;
      if (ref) await db.execute(sql`UPDATE zadarma_sms SET provider_ref = ${ref} WHERE id = ${id}`);
      const cur = pick(r.status, SMS_STATUSES, "queued");
      const next = nextSmsStatus(cur, status);
      if (next === cur) return false;
      await db.execute(sql`UPDATE zadarma_sms SET status = ${next}, error = COALESCE(${error}, error), status_at = CURRENT_TIMESTAMP(3) WHERE id = ${id}`);
      return true;
    });
  }
  smsByRef(direction: "in" | "out", ref: string) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_sms WHERE direction = ${direction} AND provider_ref = ${ref}`)); return r ? toSms(r) : null; }); }
  smsList(f: { limit: number; direction?: "in" | "out" }) {
    return this.exec(async (db) => rowsOf(await db.execute(f.direction ? sql`SELECT * FROM zadarma_sms WHERE direction = ${f.direction} ORDER BY id DESC LIMIT ${f.limit}` : sql`SELECT * FROM zadarma_sms ORDER BY id DESC LIMIT ${f.limit}`)).map(toSms));
  }
  templates() { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT id, name, body FROM zadarma_sms_templates ORDER BY name`)).map((r) => ({ id: Number(r.id), name: String(r.name), body: String(r.body) }))); }
  saveTemplate(name: string, body: string) { return this.exec(async (db) => void (await db.execute(sql`INSERT INTO zadarma_sms_templates (name, body) VALUES (${name}, ${body}) ON DUPLICATE KEY UPDATE body = VALUES(body)`))); }
  deleteTemplate(id: number) { return this.exec(async (db) => void (await db.execute(sql`DELETE FROM zadarma_sms_templates WHERE id = ${id}`))); }
  pbxConfig() {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT config, applied_at FROM zadarma_pbx_config WHERE id = 1`));
      if (!r) return null;
      try { return { config: JSON.parse(String(r.config)), appliedAt: iso(r.applied_at) }; } catch { return null; }
    });
  }
  savePbxConfig(config: unknown, actor: number | null) {
    return this.exec(async (db) => void (await db.execute(sql`INSERT INTO zadarma_pbx_config (id, config, updated_by, applied_at) VALUES (1, ${JSON.stringify(config)}, ${actor}, NULL) ON DUPLICATE KEY UPDATE config = VALUES(config), updated_by = VALUES(updated_by), applied_at = NULL`)));
  }
  markPbxApplied() { return this.exec(async (db) => void (await db.execute(sql`UPDATE zadarma_pbx_config SET applied_at = CURRENT_TIMESTAMP(3) WHERE id = 1`))); }
}

export const eventHash = (parts: unknown[]): string => crypto.createHash("sha1").update(parts.map((p) => String(p ?? "")).join("|")).digest("hex");

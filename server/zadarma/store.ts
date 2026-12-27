/**
 * Persistencia de la integración de Zadarma en la BD de la empresa en curso (migración 0102_zadarma_numeracion). Tablas
 * fuera de drizzle/schema.ts y SQL parametrizado (patrón de server/whatsappCloud/store.ts). Cada empresa tiene su propia
 * base: ninguna consulta mezcla empresas. Incluye un almacén en memoria con la misma semántica para las pruebas.
 */
import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { migrationForZadarmaTable } from "../../shared/phoneSchema";
import { decideUsage, resolveUsage, type UsageDecision, type UsageObservation, type UsageOutcome, type UsageState } from "../../shared/zadarmaCallUsage";
import {
  ACCOUNT_STATES, NO_CAPABILITIES, NUMBER_STATUSES, ORDER_BLOCKS_RESUBMIT, ORDER_STATES, callRank,
  type AccountState, type CallDirection, type DocFile, type DocGroup, type DocGroupState, type DocIssue, type DocType, DOC_GROUP_STATES, type CallState, type ConfirmationMode, type NumberStatus, type OrderState, type ZadarmaAssignment,
  type ZadarmaHolder, type ZadarmaModule, type ZadarmaNumber, type NumberCapabilities,
} from "../../shared/zadarma";

export class ZadarmaNotInstalled extends Error {
  constructor(migration = "0102_zadarma_numeracion") {
    super(`La telefonía aún no está preparada en tu empresa: falta aplicar la actualización ${migration} de su base de datos.`);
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
  /** Inicio del alta en curso (state = registering). */
  registeringSince: string | null;
}
export const EMPTY_ACCOUNT: AccountRow = { mode: "simulated", state: "none", confirmation: "unknown", providerUserId: null, holder: null, balance: null, currency: "EUR", registeringSince: null };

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
  country: string;
  directionId: string | null;
  /** Módulo al que se asigna el número en cuanto exista (p. ej. whatsapp). */
  module: ZadarmaModule | null;
  docGroupId: number | null;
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
  /** Proveedor de origen de la llamada (hoy siempre «zadarma»): la llamada es del negocio, no del proveedor. */
  provider: string;
  /** Extensión que contestó, si alguna lo hizo. */
  answeredBy: string | null;
  /** Intentos de atención por extensión (timbrado): NO son llamadas distintas. Solo se rellena al leer. */
  attempts: CallAttempt[];
}
export interface CallAttempt { extension: string; outcome: string }
/** Cifra vigente de consumo de una llamada (ver shared/zadarmaCallUsage.ts). Su existencia = la llamada cuenta una vez. */
export interface UsageRow extends UsageState { callKey: string; direction: CallDirection; occurredAt: string | null; /** Cambia con cada modificación: sirve para no resolver un conflicto distinto del que se estaba viendo. */ revision: number }
/** Historial solo de añadir: cada observación y lo que se decidió. */
export interface UsageLogRow {
  id: number; callKey: string; eventHash: string | null; outcome: UsageOutcome; seconds: number; version: number | null;
  deltaSeconds: number; deltaCalls: number; source: "webhook" | "backfill" | "review"; actor: number | null; actorName: string | null; reason: string | null; createdAt: string;
}
/** Quién resuelve un conflicto de consumo (se guarda con el nombre de ese momento). */
export interface UsageReviewer { id: number | null; name: string | null }
export type UsageReviewResult = { ok: true; decision: UsageDecision } | { ok: false; reason: "not_found" | "not_in_conflict" | "stale" };
/** Una llamada cuya cifra vigente no coincide con la suma de su historial (nunca debería existir). */
export interface UsageAudit { callKey: string; rowSeconds: number; logSeconds: number; callsLogged: number }
export type CallPatch = Partial<Omit<CallRow, "id" | "key" | "extensions" | "attempts" | "provider" | "answeredBy">> & { addExtension?: string; /** Resultado de una extensión concreta (timbrado, contestó, no contestó…). */ attempt?: CallAttempt };

export interface FollowupRow {
  id: number; callKey: string; reason: "missed" | "callback" | "ai" | "manual"; state: "pending" | "resolved";
  assignedTo: number | null; attempts: number; lastAttemptAt: string | null; autoResolved: boolean; resolvedBy: number | null; resolvedAt: string | null; createdAt: string;
}
export interface CallNoteRow { id: number; callKey: string; author: number | null; body: string; createdAt: string }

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
  /** Pasa de none/rejected (o de un alta caducada) a «registering» de forma atómica. false si ya hay un alta o una cuenta en curso. */
  beginRegistration(holder: ZadarmaHolder, mode: "simulated" | "live", leaseSeconds: number): Promise<boolean>;
  numbers(): Promise<ZadarmaNumber[]>;
  number(id: number): Promise<ZadarmaNumber | null>;
  numberByE164(e164: string): Promise<ZadarmaNumber | null>;
  /** Alta o actualización por número (e164 único). Devuelve el id. */
  upsertNumber(n: NumberInput): Promise<number>;
  assign(numberId: number, module: ZadarmaModule, target: string | null, actor: number | null): Promise<void>;
  /** Quita SOLO esta asignación: el número y las demás asignaciones no se tocan. */
  unassign(numberId: number, module: ZadarmaModule): Promise<boolean>;
  /** Crea el pedido si no hay uno que bloquee repetirlo; si lo hay, lo devuelve con `created: false`. Atómico por clave. */
  beginOrder(o: { key: string; e164: string; period: "monthly" | "yearly"; country: string; directionId: string | null; module: ZadarmaModule | null; docGroupId: number | null; priceSetup: number | null; pricePeriod: number | null; requestedBy: number | null }): Promise<{ order: OrderRow; created: boolean }>;
  order(id: number): Promise<OrderRow | null>;
  orders(): Promise<OrderRow[]>;
  updateOrder(id: number, p: Partial<Pick<OrderRow, "state" | "numberId" | "providerRef" | "error">>): Promise<void>;
  /**
   * Aviso de llamada: la huella del aviso y su efecto se escriben JUNTOS (una transacción). Si el efecto falla no queda huella y el
   * reintento de Zadarma se aplica; si la huella ya consta, el aviso es un duplicado. `fresh: false` = duplicado.
   */
  processCallEvent(hash: string, key: string, direction: CallDirection, p: CallPatch, usage?: UsageObservation | null): Promise<{ fresh: boolean; call: CallRow | null; prior: CallRow | null; usage: UsageDecision | null }>;
  /** Consumo de llamadas: cifra vigente, historial, revisión de conflictos, relleno de lo anterior a esta función y comprobación de integridad. */
  callUsage(key: string): Promise<UsageRow | null>;
  usageRows(f: { from?: string; to?: string; onlyConflicts?: boolean }): Promise<UsageRow[]>;
  usageLog(key: string): Promise<UsageLogRow[]>;
  /**
   * Decisión de revisión sobre un conflicto abierto: con el motivo y quién la toma, y SOLO si el conflicto sigue siendo el que se veía
   * (`expectedRevision`). Dos personas resolviendo a la vez: la segunda recibe `not_in_conflict` (o `stale`), nunca una segunda resolución.
   */
  reviewUsage(key: string, choose: "accepted" | "candidate", by: UsageReviewer, reason: string, expectedRevision: number): Promise<UsageReviewResult>;
  /** Últimas resoluciones de conflictos (rastro de revisión), de la más reciente a la más antigua. */
  usageReviews(limit: number): Promise<UsageLogRow[]>;
  /** Crea el registro de las llamadas ya terminadas que no lo tienen (idempotente). Devuelve cuántas creó. */
  backfillUsage(): Promise<number>;
  usageAudit(): Promise<UsageAudit[]>;
  /** Crea o completa la llamada: nunca retrocede de estado ni pisa datos ya conocidos con vacíos. */
  applyCall(key: string, direction: CallDirection, p: CallPatch): Promise<CallRow>;
  call(key: string): Promise<CallRow | null>;
  calls(f: { limit: number; missedOnly?: boolean; did?: string; since?: string }): Promise<CallRow[]>;
  /** Seguimiento comercial, notas y estado de la recepción de avisos (Elephant Phone). */
  followups(f: { state?: FollowupRow["state"]; callKeys?: string[]; limit?: number }): Promise<FollowupRow[]>;
  ensureFollowup(callKey: string, reason: FollowupRow["reason"], assignedTo?: number | null): Promise<FollowupRow>;
  updateFollowup(callKey: string, p: { state?: FollowupRow["state"]; assignedTo?: number | null; addAttempt?: boolean; by?: number | null; auto?: boolean }): Promise<FollowupRow | null>;
  addCallNote(callKey: string, author: number | null, body: string): Promise<CallNoteRow>;
  callNotes(callKeys: string[]): Promise<CallNoteRow[]>;
  /** Último aviso del proveedor recibido y total (para distinguir «no hay llamadas» de «no llega nada»). */
  eventStats(): Promise<{ total: number; lastAt: string | null }>;
  addSms(s: Omit<SmsRow, "id" | "createdAt" | "statusAt"> & { createdAt?: string }): Promise<SmsRow | null>;
  updateSmsStatus(id: number, status: SmsStatus, error: string | null, ref?: string | null): Promise<boolean>;
  smsByRef(direction: "in" | "out", ref: string): Promise<SmsRow | null>;
  smsList(f: { limit: number; direction?: "in" | "out" }): Promise<SmsRow[]>;
  templates(): Promise<SmsTemplate[]>;
  saveTemplate(name: string, body: string): Promise<void>;
  deleteTemplate(id: number): Promise<void>;
  pbxConfig(): Promise<{ config: unknown; appliedAt: string | null } | null>;
  savePbxConfig(config: unknown, actor: number | null): Promise<void>;
  /** Recursos ya creados en Zadarma (menú de voz, escenarios, extensiones) y huella de lo último aplicado. */
  pbxRefs(): Promise<{ refs: unknown; appliedHash: string | null }>;
  savePbxRefs(refs: unknown): Promise<void>;
  markPbxApplied(hash: string): Promise<void>;
  // Documentación del titular
  createDocGroup(g: { providerGroupId: string | null; directionId: string; label: string; createdBy: number | null }): Promise<DocGroupRow>;
  docGroup(id: number): Promise<DocGroupRow | null>;
  docGroups(): Promise<DocGroupRow[]>;
  updateDocGroup(id: number, p: { state?: DocGroupState; issues?: DocIssue[]; orderId?: number | null }): Promise<void>;
  upsertDocFile(groupId: number, f: { type: DocType; name: string; size: number }): Promise<void>;
  setDocFilesVerified(groupId: number, verified: Partial<Record<DocType, boolean>>): Promise<void>;
  /** Ajustes y copias locales de la telefonía (asistente, umbral de saldo, última consulta al proveedor). JSON por clave. */
  getSetting<T>(key: SettingKey): Promise<T | null>;
  setSetting(key: SettingKey, value: unknown): Promise<void>;
}

export type SettingKey = "onboarding" | "alerts" | "snapshot" | "numbering" | "connectRequest" | "routingDraft";

export type DocGroupRow = DocGroup & { providerGroupId: string | null };

const nowIso = () => new Date().toISOString();

// ── Memoria (pruebas) ────────────────────────────────────────────────────────────

export class MemoryZadarmaStore implements ZadarmaStore {
  acc: AccountRow = { ...EMPTY_ACCOUNT };
  nums: ZadarmaNumber[] = [];
  ords: OrderRow[] = [];
  cs: CallRow[] = [];
  fus: FollowupRow[] = [];
  cnotes: CallNoteRow[] = [];
  evs = new Set<string>();
  sms: SmsRow[] = [];
  tpl: SmsTemplate[] = [];
  pbx: { config: unknown; appliedAt: string | null; refs: unknown; appliedHash: string | null } | null = null;
  groups: DocGroupRow[] = [];
  settings = new Map<SettingKey, unknown>();
  async getSetting<T>(key: SettingKey) { return this.settings.has(key) ? (structuredClone(this.settings.get(key)) as T) : null; }
  async setSetting(key: SettingKey, value: unknown) { this.settings.set(key, structuredClone(value)); }
  /** Prueba: el siguiente efecto de aviso falla (para comprobar que el reintento se aplica). */
  failNextEffect = false;
  /** Prueba: la siguiente escritura de consumo falla DESPUÉS de aplicar la llamada (la transacción simulada lo deshace todo). */
  failNextUsage = false;
  usage = new Map<string, UsageRow>();
  usageLogs: UsageLogRow[] = [];
  constructor(private clock: () => string = nowIso) {}

  async account() { return { ...this.acc }; }
  async saveAccount(p: Partial<AccountRow>) {
    this.acc = { ...this.acc, ...p };
    if (this.acc.state !== "registering") this.acc.registeringSince = null;
  }
  async beginRegistration(holder: ZadarmaHolder, mode: "simulated" | "live", leaseSeconds: number) {
    const a = this.acc;
    const stale = a.state === "registering" && a.registeringSince != null && Date.parse(this.clock()) - Date.parse(a.registeringSince) >= leaseSeconds * 1000;
    if (!(a.state === "none" || a.state === "rejected" || stale)) return false;
    this.acc = { ...a, state: "registering", holder, mode, confirmation: "unknown", providerUserId: null, registeringSince: this.clock() };
    return true;
  }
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
      Object.assign(cur, { state: "submitting", error: null, country: o.country, directionId: o.directionId, module: o.module, docGroupId: o.docGroupId, priceSetup: o.priceSetup, pricePeriod: o.pricePeriod, requestedBy: o.requestedBy, updatedAt: this.clock() });
      return { order: { ...cur }, created: true };
    }
    const r: OrderRow = { id: this.ords.length + 1, key: o.key, e164: o.e164, period: o.period, country: o.country, directionId: o.directionId, module: o.module, docGroupId: o.docGroupId, state: "submitting", numberId: null, providerRef: null, priceSetup: o.priceSetup, pricePeriod: o.pricePeriod, error: null, requestedBy: o.requestedBy, createdAt: this.clock(), updatedAt: this.clock() };
    this.ords.push(r);
    return { order: { ...r }, created: true };
  }
  async order(id: number) { const o = this.ords.find((x) => x.id === id); return o ? { ...o } : null; }
  async orders() { return this.ords.map((o) => ({ ...o })); }
  async updateOrder(id: number, p: Partial<OrderRow>) { const o = this.ords.find((x) => x.id === id); if (o) Object.assign(o, p, { updatedAt: this.clock() }); }
  private writeUsage(key: string, direction: CallDirection, obs: UsageObservation, hash: string | null, occurredAt: string | null, source: UsageLogRow["source"]): UsageDecision {
    const cur = this.usage.get(key) ?? null;
    const d = decideUsage(cur, obs);
    const n = d.next;
    const changed = !cur || n.seconds !== cur.seconds || n.version !== cur.version || n.status !== cur.status || n.conflictSeconds !== cur.conflictSeconds || n.conflictVersion !== cur.conflictVersion;
    this.usage.set(key, { callKey: key, direction: cur?.direction ?? direction, occurredAt: cur?.occurredAt ?? occurredAt, ...n, revision: (cur?.revision ?? 0) + (cur && changed ? 1 : 0) });
    this.usageLogs.push({ id: this.usageLogs.length + 1, callKey: key, eventHash: hash, outcome: d.outcome, seconds: obs.seconds, version: obs.version, deltaSeconds: d.deltaSeconds, deltaCalls: d.deltaCalls, source, actor: null, actorName: null, reason: null, createdAt: this.clock() });
    return d;
  }
  async callUsage(key: string) { const u = this.usage.get(key); return u ? { ...u } : null; }
  async usageRows(f: { from?: string; to?: string; onlyConflicts?: boolean }) {
    return Array.from(this.usage.values()).filter((u) => (!f.from || (u.occurredAt ?? "") >= f.from) && (!f.to || (u.occurredAt ?? "") < f.to) && (!f.onlyConflicts || u.status === "conflict")).map((u) => ({ ...u }));
  }
  async usageLog(key: string) { return this.usageLogs.filter((l) => l.callKey === key).map((l) => ({ ...l })); }
  async reviewUsage(key: string, choose: "accepted" | "candidate", by: UsageReviewer, reason: string, expectedRevision: number): Promise<UsageReviewResult> {
    const cur = this.usage.get(key);
    if (!cur) return { ok: false, reason: "not_found" };
    if (cur.status !== "conflict") return { ok: false, reason: "not_in_conflict" };
    if (cur.revision !== expectedRevision) return { ok: false, reason: "stale" };
    const d = resolveUsage(cur, choose);
    this.usage.set(key, { ...cur, ...d.next, revision: cur.revision + 1 });
    this.usageLogs.push({ id: this.usageLogs.length + 1, callKey: key, eventHash: null, outcome: d.outcome, seconds: d.next.seconds, version: d.next.version, deltaSeconds: d.deltaSeconds, deltaCalls: 0, source: "review", actor: by.id, actorName: by.name, reason, createdAt: this.clock() });
    return { ok: true, decision: d };
  }
  async usageReviews(limit: number) { return this.usageLogs.filter((l) => l.source === "review").slice(-limit).reverse().map((l) => ({ ...l })); }
  async backfillUsage() {
    let n = 0;
    for (const c of this.cs) {
      if (c.state !== "ended" || this.usage.has(c.key)) continue;
      this.writeUsage(c.key, c.direction, { seconds: c.disposition === "answered" ? c.durationSeconds ?? 0 : 0, version: null }, null, c.startedAt ?? c.endedAt ?? this.clock(), "backfill");
      n++;
    }
    return n;
  }
  async usageAudit() {
    const out: UsageAudit[] = [];
    for (const u of Array.from(this.usage.values())) {
      const logs = this.usageLogs.filter((l) => l.callKey === u.callKey);
      const logSeconds = logs.reduce((a, l) => a + l.deltaSeconds, 0);
      const callsLogged = logs.reduce((a, l) => a + l.deltaCalls, 0);
      if (logSeconds !== u.seconds || callsLogged !== 1) out.push({ callKey: u.callKey, rowSeconds: u.seconds, logSeconds, callsLogged });
    }
    return out;
  }
  async processCallEvent(hash: string, key: string, direction: CallDirection, p: CallPatch, usage?: UsageObservation | null) {
    if (this.evs.has(hash)) return { fresh: false, call: null, prior: null, usage: null };
    // Transacción simulada: la huella y el efecto quedan juntos o no queda ninguno.
    const evs = new Set(this.evs);
    const cs = structuredClone(this.cs);
    const usg = structuredClone(Array.from(this.usage.entries()));
    const logs = structuredClone(this.usageLogs);
    try {
      this.evs.add(hash);
      if (this.failNextEffect) { this.failNextEffect = false; throw new Error("fallo de escritura simulado"); }
      const prior = this.cs.find((x) => x.key === key);
      const before = prior ? cloneCall(prior) : null;
      const call = await this.applyCall(key, direction, p);
      let decided: UsageDecision | null = null;
      if (usage) {
        if (this.failNextUsage) { this.failNextUsage = false; throw new Error("fallo de escritura de consumo simulado"); }
        decided = this.writeUsage(key, call.direction, usage, hash, call.startedAt ?? this.clock(), "webhook");
      }
      return { fresh: true, call, prior: before, usage: decided };
    } catch (e) {
      this.evs = evs; this.cs = cs; this.usage = new Map(usg); this.usageLogs = logs;
      throw e;
    }
  }
  async applyCall(key: string, direction: CallDirection, p: CallPatch) {
    let c = this.cs.find((x) => x.key === key);
    if (!c) {
      c = { id: this.cs.length + 1, key, direction, state: "ringing", from: null, to: null, did: null, extensions: [], startedAt: null, answeredAt: null, endedAt: null, durationSeconds: null, disposition: null, recordingRef: null, contactRef: null, provider: "zadarma", answeredBy: null, attempts: [] };
      this.cs.push(c);
    }
    mergeCall(c, p);
    if (p.attempt) c.attempts = mergeAttempt(c.attempts, p.attempt);
    return cloneCall(c);
  }
  async call(key: string) { const c = this.cs.find((x) => x.key === key); return c ? cloneCall(c) : null; }
  async calls(f: { limit: number; missedOnly?: boolean; did?: string; since?: string }) {
    return this.cs
      .filter((c) => (!f.missedOnly || isMissedCall(c)) && (!f.did || c.did === f.did) && (!f.since || (c.startedAt ?? "") >= f.since))
      .sort((a, b) => (b.startedAt ?? "").localeCompare(a.startedAt ?? ""))
      .slice(0, f.limit)
      .map(cloneCall);
  }
  async followups(f: { state?: FollowupRow["state"]; callKeys?: string[]; limit?: number }) {
    return this.fus.filter((x) => (!f.state || x.state === f.state) && (!f.callKeys || f.callKeys.includes(x.callKey))).slice(0, f.limit ?? 500).map((x) => ({ ...x }));
  }
  async ensureFollowup(callKey: string, reason: FollowupRow["reason"], assignedTo: number | null = null) {
    let x = this.fus.find((y) => y.callKey === callKey);
    if (!x) {
      const at = this.clock();
      x = { id: this.fus.length + 1, callKey, reason, state: "pending", assignedTo, attempts: 0, lastAttemptAt: null, autoResolved: false, resolvedBy: null, resolvedAt: null, createdAt: at };
      this.fus.push(x);
    }
    return { ...x };
  }
  async updateFollowup(callKey: string, p: { state?: FollowupRow["state"]; assignedTo?: number | null; addAttempt?: boolean; by?: number | null; auto?: boolean }) {
    const x = this.fus.find((y) => y.callKey === callKey);
    if (!x) return null;
    applyFollowupPatch(x, p, this.clock());
    return { ...x };
  }
  async addCallNote(callKey: string, author: number | null, body: string) {
    const n: CallNoteRow = { id: this.cnotes.length + 1, callKey, author, body, createdAt: this.clock() };
    this.cnotes.push(n);
    return { ...n };
  }
  async callNotes(callKeys: string[]) { return this.cnotes.filter((n) => callKeys.includes(n.callKey)).map((n) => ({ ...n })); }
  async eventStats() { return { total: this.evs.size, lastAt: this.evs.size ? this.clock() : null }; }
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
  async pbxConfig() { return this.pbx && this.pbx.config != null ? { config: structuredClone(this.pbx.config), appliedAt: this.pbx.appliedAt } : null; }
  async savePbxConfig(config: unknown) { this.pbx = { config: structuredClone(config), appliedAt: null, refs: this.pbx?.refs ?? null, appliedHash: this.pbx?.appliedHash ?? null }; }
  async pbxRefs() { return { refs: this.pbx?.refs ? structuredClone(this.pbx.refs) : null, appliedHash: this.pbx?.appliedHash ?? null }; }
  async savePbxRefs(refs: unknown) { if (this.pbx) this.pbx.refs = structuredClone(refs); else this.pbx = { config: null, appliedAt: null, refs: structuredClone(refs), appliedHash: null }; }
  async markPbxApplied(hash: string) { if (this.pbx) { this.pbx.appliedAt = this.clock(); this.pbx.appliedHash = hash; } }
  async createDocGroup(g: { providerGroupId: string | null; directionId: string; label: string; createdBy: number | null }) {
    const r: DocGroupRow = { id: this.groups.length + 1, providerGroupId: g.providerGroupId, directionId: g.directionId, label: g.label, state: "draft", issues: [], files: [], orderId: null, createdAt: this.clock(), updatedAt: this.clock() };
    this.groups.push(r);
    return structuredClone(r);
  }
  async docGroup(id: number) { const g = this.groups.find((x) => x.id === id); return g ? structuredClone(g) : null; }
  async docGroups() { return structuredClone(this.groups); }
  async updateDocGroup(id: number, p: { state?: DocGroupState; issues?: DocIssue[]; orderId?: number | null }) {
    const g = this.groups.find((x) => x.id === id);
    if (!g) return;
    if (p.state) g.state = p.state;
    if (p.issues) g.issues = structuredClone(p.issues);
    if (p.orderId !== undefined) g.orderId = p.orderId;
    g.updatedAt = this.clock();
  }
  async upsertDocFile(groupId: number, f: { type: DocType; name: string; size: number }) {
    const g = this.groups.find((x) => x.id === groupId);
    if (!g) return;
    const cur = g.files.find((x) => x.type === f.type);
    if (cur) Object.assign(cur, { name: f.name, size: f.size, verified: false, uploadedAt: this.clock() });
    else g.files.push({ id: g.files.length + 1, type: f.type, name: f.name, size: f.size, verified: false, uploadedAt: this.clock() });
    g.updatedAt = this.clock();
  }
  async setDocFilesVerified(groupId: number, v: Partial<Record<DocType, boolean>>) {
    const g = this.groups.find((x) => x.id === groupId);
    if (g) for (const f of g.files) if (v[f.type] !== undefined) f.verified = !!v[f.type];
  }
}

/** Fusión de una llamada: el estado solo avanza; los datos ya conocidos no se borran con vacíos; la duración y la disposición del fin mandan. */
/** Peso del resultado de una extensión: contestar manda sobre cualquier intento sin respuesta. */
const attemptRank = (o: string): number => (o === "answered" ? 3 : o === "ringing" ? 0 : 1);
/** Resultado consolidado de una llamada con varios intentos: «contestada» prevalece sobre los intentos sin respuesta, nunca al revés. */
export function mergeCall(c: CallRow, p: CallPatch): void {
  // «internal» es el marcador de dirección aún desconocida (un aviso de respuesta llegó antes que el de inicio): el inicio la fija.
  if (p.direction && p.direction !== "internal" && c.direction === "internal") c.direction = p.direction;
  if (p.state && callRank(p.state) > callRank(c.state)) c.state = p.state;
  const wasAnswered = c.disposition === "answered";
  for (const k of ["from", "to", "did", "startedAt", "answeredAt", "recordingRef", "contactRef"] as const) {
    const v = p[k];
    if (v !== undefined && v !== null && (c[k] == null || k === "recordingRef")) (c as any)[k] = v;
  }
  // El fin de la llamada es el último instante conocido.
  if (p.endedAt && (!c.endedAt || p.endedAt > c.endedAt)) c.endedAt = p.endedAt;
  // Duración efectiva: la de la parte contestada; sin contestar, la mayor observada. Una parte sin respuesta posterior no la pisa.
  if (p.durationSeconds !== undefined && p.durationSeconds !== null) {
    // La cifra de la parte contestada es la del proveedor y la última manda (corrección de Zadarma), como antes.
    if (p.disposition === "answered") c.durationSeconds = p.durationSeconds;
    else if (!wasAnswered && (c.durationSeconds == null || p.durationSeconds > c.durationSeconds)) c.durationSeconds = p.durationSeconds;
  }
  // Resultado: contestada gana siempre; entre intentos sin respuesta se conserva el primero conocido.
  if (p.disposition) {
    if (p.disposition === "answered") c.disposition = "answered";
    else if (!c.disposition) c.disposition = p.disposition;
  }
  // Quien contesta cierra el resultado de la llamada de empresa aunque otro intento termine después.
  if (p.attempt?.outcome === "answered") { c.answeredBy = c.answeredBy ?? p.attempt.extension; c.disposition = "answered"; }
  if (p.addExtension && !c.extensions.includes(p.addExtension)) c.extensions.push(p.addExtension);
}
export const cloneCall = (c: CallRow): CallRow => ({ ...c, extensions: [...c.extensions], attempts: c.attempts.map((a) => ({ ...a })) });
/**
 * Fallo de la cuenta o de la línea (saldo, límites, número sin asignar), no una llamada comercial perdida: nadie dejó de atender, la
 * llamada no pudo establecerse por la cuenta. «failed» NO está aquí: Zadarma no documenta si es del proveedor o de un destino que no
 * responde, y ante la duda se trata como perdida (es peor ocultar un cliente que revisar uno de más).
 */
const TECHNICAL_DISPOSITIONS = new Set(["no money", "no limit", "no day limit", "line limit", "no money, no limit", "unallocated number"]);
export const isTechnicalFailure = (c: Pick<CallRow, "direction" | "state" | "disposition" | "answeredBy" | "attempts">): boolean =>
  c.direction === "in" && c.state === "ended" && c.disposition != null && TECHNICAL_DISPOSITIONS.has(c.disposition) && !c.answeredBy && !c.attempts.some((a) => a.outcome === "answered");
/** Perdida a nivel de empresa: entrante, terminada y sin que NINGUNA extensión (ni Elea) la contestara, y no por un fallo técnico de la cuenta. */
export const isMissedCall = (c: Pick<CallRow, "direction" | "state" | "disposition" | "answeredBy" | "attempts">): boolean =>
  c.direction === "in" && c.state === "ended" && c.disposition != null && c.disposition !== "answered" && !c.answeredBy && !c.attempts.some((a) => a.outcome === "answered") && !isTechnicalFailure(c);
export function applyFollowupPatch(x: FollowupRow, p: { state?: FollowupRow["state"]; assignedTo?: number | null; addAttempt?: boolean; by?: number | null; auto?: boolean }, now: string): void {
  // Cierre automático: solo sobre el pendiente que abrió el sistema y nadie ha tocado. Se reevalúa con la fila bloqueada, porque la lectura
  // previa de quien llama puede estar obsoleta (una asignación manual o un intento entre medias no deben pisarse).
  if (p.auto && p.state === "resolved" && !(x.state === "pending" && x.reason === "missed" && x.attempts === 0 && x.assignedTo == null)) return;
  if (p.assignedTo !== undefined) x.assignedTo = p.assignedTo;
  if (p.addAttempt) { x.attempts += 1; x.lastAttemptAt = now; }
  if (p.state && p.state !== x.state) {
    x.state = p.state;
    if (p.state === "resolved") { x.resolvedAt = now; x.resolvedBy = p.by ?? null; x.autoResolved = !!p.auto; }
    else { x.resolvedAt = null; x.resolvedBy = null; x.autoResolved = false; }
  }
}
/** Fusiona el intento de una extensión en la lista de intentos (el mejor resultado por extensión). */
export function mergeAttempt(list: CallAttempt[], a: CallAttempt): CallAttempt[] {
  const i = list.findIndex((x) => x.extension === a.extension);
  if (i < 0) return [...list, { ...a }];
  return list.map((x, j) => (j === i ? { extension: x.extension, outcome: attemptRank(a.outcome) > attemptRank(x.outcome) ? a.outcome : x.outcome } : x));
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
const toUsage = (r: Row): UsageRow => ({
  callKey: String(r.call_key), direction: pick(r.direction, ["in", "out", "internal"] as const, "in"), occurredAt: iso(r.occurred_at),
  seconds: Number(r.seconds), version: num(r.provider_version), status: r.status === "conflict" ? "conflict" : "ok", conflictSeconds: num(r.conflict_seconds), conflictVersion: num(r.conflict_version), revision: Number(r.revision ?? 0),
});
const toUsageLog = (r: Row): UsageLogRow => ({
  id: Number(r.id), callKey: String(r.call_key), eventHash: str(r.event_hash), outcome: String(r.outcome) as UsageOutcome, seconds: Number(r.seconds), version: num(r.provider_version),
  deltaSeconds: Number(r.delta_seconds), deltaCalls: Number(r.delta_calls), source: pick(r.source, ["webhook", "backfill", "review"] as const, "webhook"), actor: num(r.actor), actorName: str(r.actor_name), reason: str(r.reason), createdAt: iso(r.created_at) ?? "",
});
const dt = (s: string | null | undefined) => (s ? new Date(s) : null);

/** Nombre de la tabla zadarma_* que falta (null si el error es otro). */
export function missingZadarmaTableName(err: unknown): string | null {
  for (let e: any = err, depth = 0; e && depth < 6; e = e.cause, depth++) {
    if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) return /(zadarma_[a-z_]+)/.exec(String(e.sqlMessage ?? e.message ?? ""))?.[1] ?? null;
  }
  return null;
}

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
  id: Number(r.id), key: String(r.order_key), e164: String(r.e164), period: r.period === "yearly" ? "yearly" : "monthly", country: String(r.country ?? "ES"), directionId: str(r.direction_id), module: r.module ? (r.module as ZadarmaModule) : null, docGroupId: num(r.doc_group_id), state: pick(r.state, ORDER_STATES, "draft"),
  numberId: num(r.number_id), providerRef: str(r.provider_ref), priceSetup: num(r.price_setup), pricePeriod: num(r.price_period), error: str(r.error), requestedBy: num(r.requested_by),
  createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
});
const toCall = (r: Row): CallRow => ({
  id: Number(r.id), key: String(r.call_key), direction: pick(r.direction, ["in", "out", "internal"] as const, "in"), state: pick(r.state, ["ringing", "answered", "ended"] as const, "ringing"),
  from: str(r.from_number), to: str(r.to_number), did: str(r.did), extensions: str(r.extensions) ? String(r.extensions).split(",") : [],
  startedAt: iso(r.started_at), answeredAt: iso(r.answered_at), endedAt: iso(r.ended_at), durationSeconds: num(r.duration_s), disposition: str(r.disposition), recordingRef: str(r.recording_ref), contactRef: str(r.contact_ref),
  provider: str(r.provider) ?? "zadarma", answeredBy: str(r.answered_by), attempts: [],
});
const toFollowup = (r: Row): FollowupRow => ({
  id: Number(r.id), callKey: String(r.call_key), reason: pick(r.reason, ["missed", "callback", "ai", "manual"] as const, "missed"), state: r.state === "resolved" ? "resolved" : "pending",
  assignedTo: num(r.assigned_to), attempts: Number(r.attempts ?? 0), lastAttemptAt: iso(r.last_attempt_at), autoResolved: Number(r.auto_resolved ?? 0) === 1, resolvedBy: num(r.resolved_by), resolvedAt: iso(r.resolved_at), createdAt: iso(r.created_at)!,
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
      if (isMissingZadarmaTable(e)) throw new ZadarmaNotInstalled(migrationForZadarmaTable(missingZadarmaTableName(e) ?? ""));
      throw e;
    }
  }

  account() {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_account WHERE id = 1`));
      if (!r) return { ...EMPTY_ACCOUNT };
      let holder: ZadarmaHolder | null = null;
      try { holder = r.holder ? (JSON.parse(String(r.holder)) as ZadarmaHolder) : null; } catch { holder = null; }
      return { mode: r.mode === "live" ? "live" : "simulated", state: pick(r.state, ACCOUNT_STATES, "none"), confirmation: pick(r.confirmation, ["code", "link", "unknown"] as const, "unknown"), providerUserId: str(r.provider_user_id), holder, balance: num(r.balance), currency: String(r.currency ?? "EUR"), registeringSince: iso(r.registering_since) } as AccountRow;
    });
  }
  saveAccount(p: Partial<AccountRow>) {
    return this.exec(async (db) => {
      const cur = await this.account();
      const a = { ...cur, ...p };
      await db.execute(sql`
        INSERT INTO zadarma_account (id, mode, state, confirmation, provider_user_id, holder, balance, currency)
        VALUES (1, ${a.mode}, ${a.state}, ${a.confirmation}, ${a.providerUserId}, ${a.holder ? JSON.stringify(a.holder) : null}, ${a.balance}, ${a.currency})
        ON DUPLICATE KEY UPDATE mode = VALUES(mode), state = VALUES(state), confirmation = VALUES(confirmation), provider_user_id = VALUES(provider_user_id), holder = VALUES(holder), balance = VALUES(balance), currency = VALUES(currency),
          registering_since = IF(VALUES(state) = 'registering', registering_since, NULL)`);
    });
  }
  beginRegistration(holder: ZadarmaHolder, mode: "simulated" | "live", leaseSeconds: number) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT IGNORE INTO zadarma_account (id, mode, state) VALUES (1, ${mode}, 'none')`);
      // Atómico: solo una petición pasa de none/rejected (o de un alta caducada) a registering.
      const res = await db.execute(sql`UPDATE zadarma_account SET state = 'registering', mode = ${mode}, holder = ${JSON.stringify(holder)}, confirmation = 'unknown', provider_user_id = NULL, registering_since = CURRENT_TIMESTAMP(3)
        WHERE id = 1 AND (state IN ('none','rejected') OR (state = 'registering' AND registering_since < DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ${leaseSeconds} SECOND)))`);
      return affected(res) > 0;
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
      const ins = await db.execute(sql`INSERT IGNORE INTO zadarma_orders (order_key, e164, period, country, direction_id, module, doc_group_id, state, price_setup, price_period, requested_by) VALUES (${o.key}, ${o.e164}, ${o.period}, ${o.country}, ${o.directionId}, ${o.module}, ${o.docGroupId}, 'submitting', ${o.priceSetup}, ${o.pricePeriod}, ${o.requestedBy})`);
      let created = affected(ins) > 0;
      if (!created) {
        const re = await db.execute(sql`UPDATE zadarma_orders SET state = 'submitting', error = NULL, country = ${o.country}, direction_id = ${o.directionId}, module = ${o.module}, doc_group_id = ${o.docGroupId}, price_setup = ${o.priceSetup}, price_period = ${o.pricePeriod}, requested_by = ${o.requestedBy} WHERE order_key = ${o.key} AND state IN ('failed','cancelled','draft')`);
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
  private async applyUsageOn(tx: Pick<Db, "execute">, key: string, direction: CallDirection, obs: UsageObservation, hash: string | null, occurredAt: string | null): Promise<UsageDecision> {
    const [r] = rowsOf(await tx.execute(sql`SELECT * FROM zadarma_call_usage WHERE call_key = ${key} FOR UPDATE`));
    const cur = r ? toUsage(r) : null;
    const d = decideUsage(cur, obs);
    const n = d.next;
    if (!cur) {
      await tx.execute(sql`INSERT INTO zadarma_call_usage (call_key, direction, occurred_at, seconds, provider_version, status, conflict_seconds, conflict_version) VALUES (${key}, ${direction}, ${dt(occurredAt)}, ${n.seconds}, ${n.version}, ${n.status}, ${n.conflictSeconds}, ${n.conflictVersion})`);
    } else if (n.seconds !== cur.seconds || n.version !== cur.version || n.status !== cur.status || n.conflictSeconds !== cur.conflictSeconds || n.conflictVersion !== cur.conflictVersion) {
      await tx.execute(sql`UPDATE zadarma_call_usage SET seconds = ${n.seconds}, provider_version = ${n.version}, status = ${n.status}, conflict_seconds = ${n.conflictSeconds}, conflict_version = ${n.conflictVersion}, revision = revision + 1 WHERE call_key = ${key}`);
    }
    await tx.execute(sql`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, provider_version, delta_seconds, delta_calls, source) VALUES (${key}, ${hash}, ${d.outcome}, ${obs.seconds}, ${obs.version}, ${d.deltaSeconds}, ${d.deltaCalls}, 'webhook')`);
    return d;
  }
  callUsage(key: string) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_usage WHERE call_key = ${key}`)); return r ? toUsage(r) : null; }); }
  usageRows(f: { from?: string; to?: string; onlyConflicts?: boolean }) {
    return this.exec(async (db) => {
      const from = f.from ? sql`AND occurred_at >= ${dt(f.from)}` : sql``;
      const to = f.to ? sql`AND occurred_at < ${dt(f.to)}` : sql``;
      const only = f.onlyConflicts ? sql`AND status = 'conflict'` : sql``;
      return rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_usage WHERE 1 = 1 ${from} ${to} ${only} ORDER BY id`)).map(toUsage);
    });
  }
  usageLog(key: string) { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_usage_log WHERE call_key = ${key} ORDER BY id`)).map(toUsageLog)); }
  reviewUsage(key: string, choose: "accepted" | "candidate", by: UsageReviewer, reason: string, expectedRevision: number): Promise<UsageReviewResult> {
    return this.exec((db) => db.transaction(async (tx) => {
      // La fila queda bloqueada hasta el final: dos personas resolviendo a la vez se serializan y la segunda ya no encuentra el conflicto.
      const [r] = rowsOf(await tx.execute(sql`SELECT * FROM zadarma_call_usage WHERE call_key = ${key} FOR UPDATE`));
      if (!r) return { ok: false as const, reason: "not_found" as const };
      const cur = toUsage(r);
      if (cur.status !== "conflict") return { ok: false as const, reason: "not_in_conflict" as const };
      if (cur.revision !== expectedRevision) return { ok: false as const, reason: "stale" as const };
      const d = resolveUsage(cur, choose);
      const n = d.next;
      await tx.execute(sql`UPDATE zadarma_call_usage SET seconds = ${n.seconds}, provider_version = ${n.version}, status = 'ok', conflict_seconds = NULL, conflict_version = NULL, revision = revision + 1 WHERE call_key = ${key}`);
      await tx.execute(sql`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, provider_version, delta_seconds, delta_calls, source, actor, actor_name, reason) VALUES (${key}, NULL, ${d.outcome}, ${n.seconds}, ${n.version}, ${d.deltaSeconds}, 0, 'review', ${by.id}, ${by.name}, ${reason})`);
      return { ok: true as const, decision: d };
    }));
  }
  usageReviews(limit: number) { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_usage_log WHERE source = 'review' ORDER BY id DESC LIMIT ${limit}`)).map(toUsageLog)); }
  backfillUsage() {
    return this.exec((db) => db.transaction(async (tx) => {
      const made = affected(await tx.execute(sql`INSERT IGNORE INTO zadarma_call_usage (call_key, direction, occurred_at, seconds, status)
        SELECT c.call_key, c.direction, COALESCE(c.started_at, c.ended_at, c.created_at), IF(c.disposition = 'answered', COALESCE(c.duration_s, 0), 0), 'ok'
        FROM zadarma_calls c WHERE c.state = 'ended' AND NOT EXISTS (SELECT 1 FROM zadarma_call_usage u WHERE u.call_key = c.call_key)`));
      await tx.execute(sql`INSERT INTO zadarma_call_usage_log (call_key, event_hash, outcome, seconds, provider_version, delta_seconds, delta_calls, source)
        SELECT u.call_key, NULL, 'first', u.seconds, NULL, u.seconds, 1, 'backfill' FROM zadarma_call_usage u
        WHERE NOT EXISTS (SELECT 1 FROM zadarma_call_usage_log l WHERE l.call_key = u.call_key)`);
      return made;
    }));
  }
  usageAudit() {
    return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT u.call_key, u.seconds AS row_seconds, COALESCE(SUM(l.delta_seconds), 0) AS log_seconds, COALESCE(SUM(l.delta_calls), 0) AS calls_logged
      FROM zadarma_call_usage u LEFT JOIN zadarma_call_usage_log l ON l.call_key = u.call_key GROUP BY u.call_key, u.seconds
      HAVING row_seconds <> log_seconds OR calls_logged <> 1`)).map((r) => ({ callKey: String(r.call_key), rowSeconds: Number(r.row_seconds), logSeconds: Number(r.log_seconds), callsLogged: Number(r.calls_logged) })));
  }
  processCallEvent(hash: string, key: string, direction: CallDirection, p: CallPatch, usage?: UsageObservation | null) {
    // Una sola transacción: huella + efecto. Si algo falla, nada queda y el reintento se aplica.
    // Dos avisos DISTINTOS de una llamada nueva a la vez pueden provocar un interbloqueo en la base (ambos crean la fila y la bloquean):
    // MySQL deshace uno y la transacción entera es repetible sin efectos, así que se reintenta unas pocas veces antes de fallar.
    return this.withDeadlockRetry(() => this.exec((db) => db.transaction(async (tx) => {
      if (affected(await tx.execute(sql`INSERT IGNORE INTO zadarma_events (event_hash) VALUES (${hash})`)) === 0) return { fresh: false, call: null, prior: null, usage: null };
      // El estado anterior se lee DENTRO de esta transacción y con la fila bloqueada: de él sale el consumo nuevo del aviso.
      const prior: { value: CallRow | null } = { value: null };
      const call = await this.applyCallOn(tx, key, direction, p, (c) => { prior.value = c; });
      // El consumo se escribe en la MISMA transacción: confirmación de la llamada y cifra de consumo quedan juntas o no queda ninguna.
      const decided = usage ? await this.applyUsageOn(tx, key, call.direction, usage, hash, call.startedAt ?? new Date().toISOString()) : null;
      return { fresh: true, call, prior: prior.value, usage: decided };
    })));
  }
  private async withDeadlockRetry<T>(run: () => Promise<T>, attempts = 5): Promise<T> {
    for (let i = 1; ; i++) {
      try {
        return await run();
      } catch (e) {
        const code = (e as { code?: string; cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code;
        if (code !== "ER_LOCK_DEADLOCK" || i >= attempts) throw e;
        await new Promise((r) => setTimeout(r, 10 * i + Math.floor(Math.random() * 20)));
      }
    }
  }
  applyCall(key: string, direction: CallDirection, p: CallPatch) {
    return this.exec((db) => this.applyCallOn(db, key, direction, p));
  }
  private async applyCallOn(db: Pick<Db, "execute">, key: string, direction: CallDirection, p: CallPatch, onLocked?: (before: CallRow) => void): Promise<CallRow> {
    {
      await db.execute(sql`INSERT IGNORE INTO zadarma_calls (call_key, direction, state) VALUES (${key}, ${direction}, 'ringing')`);
      // Lectura bloqueante de la fila y fusión en servidor: dos avisos simultáneos de la misma llamada se serializan.
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_calls WHERE call_key = ${key} FOR UPDATE`));
      const c = toCall(r);
      onLocked?.({ ...c, extensions: [...c.extensions] });
      mergeCall(c, p);
      await db.execute(sql`UPDATE zadarma_calls SET direction = ${c.direction}, state = ${c.state}, from_number = ${c.from}, to_number = ${c.to}, did = ${c.did}, extensions = ${c.extensions.join(",") || null}, started_at = ${dt(c.startedAt)}, answered_at = ${dt(c.answeredAt)}, ended_at = ${dt(c.endedAt)}, duration_s = ${c.durationSeconds}, disposition = ${c.disposition}, recording_ref = ${c.recordingRef}, contact_ref = ${c.contactRef}, answered_by = ${c.answeredBy} WHERE call_key = ${key}`);
      if (p.attempt) {
        const rank = p.attempt.outcome === "answered" ? 3 : p.attempt.outcome === "ringing" ? 0 : 1;
        // El mejor resultado por extensión: contestar no se degrada por un aviso tardío de «no contestó».
        await db.execute(sql`INSERT INTO zadarma_call_attempts (call_key, extension, outcome) VALUES (${key}, ${p.attempt.extension}, ${p.attempt.outcome}) ON DUPLICATE KEY UPDATE outcome = CASE WHEN ${rank} > (CASE outcome WHEN 'answered' THEN 3 WHEN 'ringing' THEN 0 ELSE 1 END) THEN VALUES(outcome) ELSE outcome END`);
      }
      c.attempts = await this.attemptsOf(db, [key]).then((m) => m.get(key) ?? []);
      return c;
    }
  }
  private async attemptsOf(db: Pick<Db, "execute">, keys: string[]): Promise<Map<string, CallAttempt[]>> {
    const out = new Map<string, CallAttempt[]>();
    if (!keys.length) return out;
    for (const r of rowsOf(await db.execute(sql`SELECT call_key, extension, outcome FROM zadarma_call_attempts WHERE call_key IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)}) ORDER BY id`))) {
      const k = String(r.call_key);
      out.set(k, [...(out.get(k) ?? []), { extension: String(r.extension), outcome: String(r.outcome) }]);
    }
    return out;
  }
  call(key: string) { return this.exec(async (db) => { const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_calls WHERE call_key = ${key}`)); if (!r) return null; const c = toCall(r); c.attempts = (await this.attemptsOf(db, [key])).get(key) ?? []; return c; }); }
  calls(f: { limit: number; missedOnly?: boolean; did?: string; since?: string }) {
    return this.exec(async (db) => {
      const missed = f.missedOnly ? sql`AND direction = 'in' AND state = 'ended' AND disposition IS NOT NULL AND disposition <> 'answered' AND answered_by IS NULL AND NOT EXISTS (SELECT 1 FROM zadarma_call_attempts a WHERE a.call_key = zadarma_calls.call_key AND a.outcome = 'answered')` : sql``;
      const did = f.did ? sql`AND did = ${f.did}` : sql``;
      const since = f.since ? sql`AND COALESCE(started_at, created_at) >= ${dt(f.since)}` : sql``;
      const rows = rowsOf(await db.execute(sql`SELECT * FROM zadarma_calls WHERE 1 = 1 ${missed} ${did} ${since} ORDER BY COALESCE(started_at, created_at) DESC LIMIT ${f.limit}`)).map(toCall);
      const att = await this.attemptsOf(db, rows.map((c) => c.key));
      for (const c of rows) c.attempts = att.get(c.key) ?? [];
      return rows;
    });
  }
  followups(f: { state?: FollowupRow["state"]; callKeys?: string[]; limit?: number }) {
    return this.exec(async (db) => {
      const st = f.state ? sql`AND state = ${f.state}` : sql``;
      const ks = f.callKeys ? (f.callKeys.length ? sql`AND call_key IN (${sql.join(f.callKeys.map((k) => sql`${k}`), sql`, `)})` : sql`AND 1 = 0`) : sql``;
      return rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_followups WHERE 1 = 1 ${st} ${ks} ORDER BY created_at DESC LIMIT ${f.limit ?? 500}`)).map(toFollowup);
    });
  }
  ensureFollowup(callKey: string, reason: FollowupRow["reason"], assignedTo: number | null = null) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT IGNORE INTO zadarma_call_followups (call_key, reason, assigned_to) VALUES (${callKey}, ${reason}, ${assignedTo})`);
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_followups WHERE call_key = ${callKey}`));
      return toFollowup(r);
    });
  }
  updateFollowup(callKey: string, p: { state?: FollowupRow["state"]; assignedTo?: number | null; addAttempt?: boolean; by?: number | null; auto?: boolean }) {
    // En transacción: FOR UPDATE en autocommit no retiene el bloqueo y dos «addAttempt» simultáneos escribirían el mismo contador.
    return this.exec((root) => root.transaction(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_followups WHERE call_key = ${callKey} FOR UPDATE`));
      if (!r) return null;
      const x = toFollowup(r);
      applyFollowupPatch(x, p, new Date().toISOString());
      await db.execute(sql`UPDATE zadarma_call_followups SET state = ${x.state}, assigned_to = ${x.assignedTo}, attempts = ${x.attempts}, last_attempt_at = ${dt(x.lastAttemptAt)}, auto_resolved = ${x.autoResolved ? 1 : 0}, resolved_by = ${x.resolvedBy}, resolved_at = ${dt(x.resolvedAt)} WHERE call_key = ${callKey}`);
      return x;
    }));
  }
  addCallNote(callKey: string, author: number | null, body: string) {
    return this.exec(async (db) => {
      const res = await db.execute(sql`INSERT INTO zadarma_call_notes (call_key, author, body) VALUES (${callKey}, ${author}, ${body})`);
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_notes WHERE id = ${insertId(res)}`));
      return { id: Number(r.id), callKey, author: num(r.author), body: String(r.body), createdAt: iso(r.created_at)! };
    });
  }
  callNotes(callKeys: string[]) {
    return this.exec(async (db) => {
      if (!callKeys.length) return [];
      return rowsOf(await db.execute(sql`SELECT * FROM zadarma_call_notes WHERE call_key IN (${sql.join(callKeys.map((k) => sql`${k}`), sql`, `)}) ORDER BY id`)).map((r) => ({ id: Number(r.id), callKey: String(r.call_key), author: num(r.author), body: String(r.body), createdAt: iso(r.created_at)! }));
    });
  }
  eventStats() {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT COUNT(*) AS n, MAX(created_at) AS last_at FROM zadarma_events`));
      return { total: Number(r?.n ?? 0), lastAt: iso(r?.last_at) };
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
    return this.exec((root) => root.transaction(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT * FROM zadarma_sms WHERE id = ${id} FOR UPDATE`));
      if (!r) return false;
      if (ref) await db.execute(sql`UPDATE zadarma_sms SET provider_ref = ${ref} WHERE id = ${id}`);
      const cur = pick(r.status, SMS_STATUSES, "queued");
      const next = nextSmsStatus(cur, status);
      if (next === cur) return false;
      await db.execute(sql`UPDATE zadarma_sms SET status = ${next}, error = COALESCE(${error}, error), status_at = CURRENT_TIMESTAMP(3) WHERE id = ${id}`);
      return true;
    }));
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
  pbxRefs() {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT refs, applied_hash FROM zadarma_pbx_config WHERE id = 1`));
      let refs: unknown = null;
      try { refs = r?.refs ? JSON.parse(String(r.refs)) : null; } catch { refs = null; }
      return { refs, appliedHash: str(r?.applied_hash) };
    });
  }
  savePbxRefs(refs: unknown) { return this.exec(async (db) => void (await db.execute(sql`UPDATE zadarma_pbx_config SET refs = ${JSON.stringify(refs)} WHERE id = 1`))); }
  markPbxApplied(hash: string) { return this.exec(async (db) => void (await db.execute(sql`UPDATE zadarma_pbx_config SET applied_at = CURRENT_TIMESTAMP(3), applied_hash = ${hash} WHERE id = 1`))); }
  getSetting<T>(key: SettingKey) {
    return this.exec(async (db) => {
      const [r] = rowsOf(await db.execute(sql`SELECT data FROM zadarma_settings WHERE name = ${key}`));
      try { return r ? (JSON.parse(String(r.data)) as T) : null; } catch { return null; }
    });
  }
  setSetting(key: SettingKey, value: unknown) {
    return this.exec(async (db) => void (await db.execute(sql`INSERT INTO zadarma_settings (name, data) VALUES (${key}, ${JSON.stringify(value)}) ON DUPLICATE KEY UPDATE data = VALUES(data)`)));
  }
  private async groupsWhere(db: Db, id: number | null): Promise<DocGroupRow[]> {
    const rows = rowsOf(await db.execute(id == null ? sql`SELECT * FROM zadarma_doc_groups ORDER BY id DESC LIMIT 100` : sql`SELECT * FROM zadarma_doc_groups WHERE id = ${id}`));
    if (!rows.length) return [];
    const files = rowsOf(await db.execute(sql`SELECT * FROM zadarma_doc_files ORDER BY id`));
    return rows.map((r): DocGroupRow => {
      let issues: DocIssue[] = [];
      try { issues = r.issues ? (JSON.parse(String(r.issues)) as DocIssue[]) : []; } catch { issues = []; }
      return {
        id: Number(r.id), providerGroupId: str(r.provider_group_id), directionId: String(r.direction_id), label: String(r.label), state: pick(r.state, DOC_GROUP_STATES, "draft"), issues,
        orderId: num(r.order_id), createdAt: iso(r.created_at)!, updatedAt: iso(r.updated_at)!,
        files: files.filter((f) => Number(f.group_id) === Number(r.id)).map((f): DocFile => ({ id: Number(f.id), type: f.doc_type as DocType, name: String(f.file_name), size: Number(f.size_bytes), verified: bool(f.verified), uploadedAt: iso(f.uploaded_at)! })),
      };
    });
  }
  createDocGroup(g: { providerGroupId: string | null; directionId: string; label: string; createdBy: number | null }) {
    return this.exec(async (db) => {
      const res = await db.execute(sql`INSERT INTO zadarma_doc_groups (provider_group_id, direction_id, label, state, created_by) VALUES (${g.providerGroupId}, ${g.directionId}, ${g.label}, 'draft', ${g.createdBy})`);
      return (await this.groupsWhere(db, insertId(res)))[0];
    });
  }
  docGroup(id: number) { return this.exec(async (db) => (await this.groupsWhere(db, id))[0] ?? null); }
  docGroups() { return this.exec((db) => this.groupsWhere(db, null)); }
  updateDocGroup(id: number, p: { state?: DocGroupState; issues?: DocIssue[]; orderId?: number | null }) {
    return this.exec(async (db) => {
      await db.execute(sql`UPDATE zadarma_doc_groups SET state = COALESCE(${p.state ?? null}, state), issues = ${p.issues === undefined ? sql`issues` : JSON.stringify(p.issues)}, order_id = ${p.orderId === undefined ? sql`order_id` : p.orderId} WHERE id = ${id}`);
    });
  }
  upsertDocFile(groupId: number, f: { type: DocType; name: string; size: number }) {
    return this.exec(async (db) => {
      await db.execute(sql`INSERT INTO zadarma_doc_files (group_id, doc_type, file_name, size_bytes, verified) VALUES (${groupId}, ${f.type}, ${f.name}, ${f.size}, 0)
        ON DUPLICATE KEY UPDATE file_name = VALUES(file_name), size_bytes = VALUES(size_bytes), verified = 0, uploaded_at = CURRENT_TIMESTAMP(3)`);
    });
  }
  setDocFilesVerified(groupId: number, v: Partial<Record<DocType, boolean>>) {
    return this.exec(async (db) => {
      for (const [t, ok] of Object.entries(v)) await db.execute(sql`UPDATE zadarma_doc_files SET verified = ${ok ? 1 : 0} WHERE group_id = ${groupId} AND doc_type = ${t}`);
    });
  }
}

export const eventHash = (parts: unknown[]): string => crypto.createHash("sha1").update(parts.map((p) => String(p ?? "")).join("|")).digest("hex");

/**
 * Persistencia central de la telefonía (registro 0022). La escribe SOLO el plano de control. `telephony_config` la lee además
 * el Core (server/zadarma/centralConfig.ts): la forma de su JSON es un contrato.
 *
 * Cada escritura deja su traza en `telephony_audit` en la MISMA transacción. Los apuntes no se borran: se anulan (con motivo),
 * y al anular liberan su identidad para poder anotar el movimiento corregido.
 */
import crypto from "node:crypto";
import type { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from "mysql2/promise";
import {
  entryIdentity, ratesOverlap, sameMovement,
  type Attribution, type CommissionRate, type Entry, type EntryKind, type Currency, type NewEntry,
} from "../../shared/zadarmaEconomics";

export const PROVIDER = "zadarma";

export class TelephonyError extends Error {
  constructor(public readonly code: "invalid_input" | "not_found" | "conflict", message: string, public readonly details?: unknown) {
    super(message);
    this.name = "TelephonyError";
  }
}

export interface AuditInput { actor: string; action: string; tenantId?: string | null; details?: Record<string, unknown> }
export interface AuditRecord { id: number; at: number; actor: string; action: string; tenantId: string | null; details: Record<string, unknown> }

export interface StoredConfig { config: Record<string, unknown>; updatedAt: number; updatedBy: string }

export interface ImportOutcome {
  inserted: number;
  duplicates: number;
  /** Índices (de la lista recibida) que chocan con un apunte existente de otro importe o fecha. Con alguno, no se inserta nada. */
  conflicts: number[];
}

export interface TelephonyStore {
  /** null = no hay configuración guardada. */
  getConfig(): Promise<StoredConfig | null>;
  /** `expectedUpdatedAt` null = se espera que no exista. Si no coincide: conflicto. */
  saveConfig(config: Record<string, unknown>, expectedUpdatedAt: number | null, audit: AuditInput): Promise<StoredConfig>;
  listRates(): Promise<CommissionRate[]>;
  addRate(rate: { rateBps: number; validFrom: string; validTo: string | null; note: string | null }, audit: AuditInput): Promise<CommissionRate>;
  closeRate(id: number, validTo: string, audit: AuditInput): Promise<void>;
  voidRate(id: number, audit: AuditInput): Promise<void>;
  listAttributions(): Promise<Attribution[]>;
  setAttribution(a: Omit<Attribution, "updatedAt" | "updatedBy">, audit: AuditInput): Promise<void>;
  listEntries(): Promise<Entry[]>;
  /** Todo o nada ante conflictos; los ya anotados se cuentan como duplicados (reimportar no duplica). */
  addEntries(entries: NewEntry[], source: "manual" | "csv", audit: AuditInput, dryRun?: boolean): Promise<ImportOutcome>;
  voidEntry(id: number, reason: string, audit: AuditInput): Promise<void>;
  listAudit(prefix: string, limit: number): Promise<AuditRecord[]>;
  /** Configuración PRIVADA del programa de socios, cifrada por quien llama (este almacén solo guarda el texto cifrado). */
  getPartnerCipher(): Promise<StoredPartner | null>;
  /** `expectedUpdatedAt` null = se espera que no exista. Si no coincide: conflicto. */
  savePartnerCipher(c: { cipher: string; keyId: string }, expectedUpdatedAt: number | null, audit: AuditInput): Promise<StoredPartner>;
  /** Anota un hecho en la traza sin cambiar nada más (p. ej. «enlace entregado a una empresa»). */
  appendAudit(audit: AuditInput): Promise<void>;
}

export interface StoredPartner { cipher: string; keyId: string; updatedAt: number; updatedBy: string }

const dedupeKey = (e: NewEntry) => crypto.createHash("sha256").update(entryIdentity(e)).digest("hex");

function checkClose(r: CommissionRate | undefined, validTo: string): asserts r is CommissionRate {
  if (!r || r.voidedAt) throw new TelephonyError("not_found", "Porcentaje no encontrado.");
  if (validTo < r.validFrom) throw new TelephonyError("invalid_input", "El fin de vigencia no puede ser anterior a su inicio.");
  if (r.validTo !== null && validTo > r.validTo) throw new TelephonyError("conflict", "La vigencia solo se puede acortar.");
}
const overlapError = () => new TelephonyError("conflict", "Ya hay un porcentaje vigente en parte de ese periodo: cierra antes el anterior.");

// ─── Memoria (pruebas y recorrido local) ─────────────────────────────────────

export class MemoryTelephonyStore implements TelephonyStore {
  private config: StoredConfig | null = null;
  private rates: CommissionRate[] = [];
  private attributions = new Map<string, Attribution>();
  private entries: Entry[] = [];
  private audits: AuditRecord[] = [];
  private seq = 0;
  constructor(private readonly now: () => number = Date.now) {}

  private log(a: AuditInput) {
    this.audits.push({ id: ++this.seq, at: this.now(), actor: a.actor, action: a.action, tenantId: a.tenantId ?? null, details: a.details ?? {} });
  }
  async getConfig() { return this.config; }
  async saveConfig(config: Record<string, unknown>, expected: number | null, audit: AuditInput) {
    if ((this.config?.updatedAt ?? null) !== expected) throw new TelephonyError("conflict", "La configuración ha cambiado desde que la abriste. Recarga y repite el cambio.");
    const updatedAt = Math.max(this.now(), (this.config?.updatedAt ?? 0) + 1);
    this.config = { config: structuredClone(config), updatedAt, updatedBy: audit.actor };
    this.log(audit);
    return this.config;
  }
  async listRates() { return this.rates.map((r) => ({ ...r })).sort((a, b) => b.validFrom.localeCompare(a.validFrom)); }
  async addRate(rate: { rateBps: number; validFrom: string; validTo: string | null; note: string | null }, audit: AuditInput) {
    if (this.rates.some((r) => !r.voidedAt && ratesOverlap(r, rate))) throw overlapError();
    const r: CommissionRate = { id: ++this.seq, ...rate, createdBy: audit.actor, createdAt: this.now(), voidedAt: null };
    this.rates.push(r);
    this.log(audit);
    return { ...r };
  }
  async closeRate(id: number, validTo: string, audit: AuditInput) {
    const r = this.rates.find((x) => x.id === id);
    checkClose(r, validTo);
    r.validTo = validTo;
    this.log(audit);
  }
  async voidRate(id: number, audit: AuditInput) {
    const r = this.rates.find((x) => x.id === id && !x.voidedAt);
    if (!r) throw new TelephonyError("not_found", "Porcentaje no encontrado.");
    r.voidedAt = this.now();
    this.log(audit);
  }
  async listAttributions() { return Array.from(this.attributions.values(), (a) => ({ ...a })); }
  async setAttribution(a: Omit<Attribution, "updatedAt" | "updatedBy">, audit: AuditInput) {
    this.attributions.set(a.tenantId, { ...a, updatedBy: audit.actor, updatedAt: this.now() });
    this.log(audit);
  }
  async listEntries() { return this.entries.map((e) => ({ ...e })).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id); }
  async addEntries(list: NewEntry[], source: "manual" | "csv", audit: AuditInput, dryRun = false): Promise<ImportOutcome> {
    const fresh: NewEntry[] = [];
    const conflicts: number[] = [];
    let duplicates = 0;
    list.forEach((e, i) => {
      const prev = this.entries.find((x) => !x.voidedAt && entryIdentity(x) === entryIdentity(e));
      if (!prev) fresh.push(e);
      else if (sameMovement(prev, e)) duplicates++;
      else conflicts.push(i);
    });
    if (conflicts.length || dryRun) return { inserted: conflicts.length ? 0 : fresh.length, duplicates, conflicts };
    for (const e of fresh) this.entries.push({ ...e, id: ++this.seq, source, createdBy: audit.actor, createdAt: this.now(), voidedAt: null, voidedBy: null, voidReason: null });
    this.log({ ...audit, details: { ...audit.details, inserted: fresh.length, duplicates } });
    return { inserted: fresh.length, duplicates, conflicts };
  }
  async voidEntry(id: number, reason: string, audit: AuditInput) {
    const e = this.entries.find((x) => x.id === id && !x.voidedAt);
    if (!e) throw new TelephonyError("not_found", "Apunte no encontrado o ya anulado.");
    Object.assign(e, { voidedAt: this.now(), voidedBy: audit.actor, voidReason: reason });
    this.log(audit);
  }
  async listAudit(prefix: string, limit: number) {
    return this.audits.filter((a) => a.action.startsWith(prefix)).slice(-limit).reverse();
  }
  private partner: StoredPartner | null = null;
  async getPartnerCipher() { return this.partner ? { ...this.partner } : null; }
  async savePartnerCipher(c: { cipher: string; keyId: string }, expected: number | null, audit: AuditInput) {
    if ((this.partner?.updatedAt ?? null) !== expected) throw new TelephonyError("conflict", "La configuración del programa de socios ha cambiado desde que la abriste. Recarga y repite el cambio.");
    this.partner = { ...c, updatedAt: Math.max(this.now(), (this.partner?.updatedAt ?? 0) + 1), updatedBy: audit.actor };
    this.log(audit);
    return { ...this.partner };
  }
  async appendAudit(audit: AuditInput) { this.log(audit); }
}

// ─── MySQL (registro 0022) ───────────────────────────────────────────────────

const json = (v: unknown): Record<string, unknown> => (typeof v === "string" ? JSON.parse(v) : (v ?? {})) as Record<string, unknown>;
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export class MysqlTelephonyStore implements TelephonyStore {
  constructor(private readonly pool: Pool, private readonly now: () => number = Date.now) {}

  private async tx<T>(run: (c: PoolConnection) => Promise<T>): Promise<T> {
    const c = await this.pool.getConnection();
    let locked = false;
    try {
      // Un solo escritor a la vez: las reglas (solapes, duplicados, versión de la configuración) se leen y escriben sin carreras
      const [l] = await c.query<RowDataPacket[]>("SELECT GET_LOCK('telephony_admin', 10) AS ok");
      if (Number(l[0]?.ok) !== 1) throw new TelephonyError("conflict", "Hay otra escritura en curso. Inténtalo de nuevo.");
      locked = true;
      await c.beginTransaction();
      const out = await run(c);
      await c.commit();
      return out;
    } catch (e) {
      await c.rollback().catch(() => undefined);
      throw e;
    } finally {
      if (locked) await c.query("SELECT RELEASE_LOCK('telephony_admin')").catch(() => undefined);
      c.release();
    }
  }
  private async log(c: PoolConnection, a: AuditInput) {
    await c.query("INSERT INTO telephony_audit (at, actor, action, tenant_id, details) VALUES (?, ?, ?, ?, ?)", [this.now(), a.actor.slice(0, 120), a.action.slice(0, 60), a.tenantId ?? null, JSON.stringify(a.details ?? {})]);
  }

  async getConfig(): Promise<StoredConfig | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT config, updated_at, updated_by FROM telephony_config WHERE provider = ?", [PROVIDER]);
    return rows[0] ? { config: json(rows[0].config), updatedAt: Number(rows[0].updated_at), updatedBy: String(rows[0].updated_by) } : null;
  }

  saveConfig(config: Record<string, unknown>, expected: number | null, audit: AuditInput): Promise<StoredConfig> {
    return this.tx(async (c) => {
      const [rows] = await c.query<RowDataPacket[]>("SELECT updated_at FROM telephony_config WHERE provider = ? FOR UPDATE", [PROVIDER]);
      const current = rows[0] ? Number(rows[0].updated_at) : null;
      if (current !== expected) throw new TelephonyError("conflict", "La configuración ha cambiado desde que la abriste. Recarga y repite el cambio.");
      const updatedAt = Math.max(this.now(), (current ?? 0) + 1);
      const by = audit.actor.slice(0, 120);
      await c.query(
        "INSERT INTO telephony_config (provider, config, updated_at, updated_by) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE config = VALUES(config), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)",
        [PROVIDER, JSON.stringify(config), updatedAt, by],
      );
      await this.log(c, audit);
      return { config, updatedAt, updatedBy: by };
    });
  }

  private async rates(q: Pool | PoolConnection): Promise<CommissionRate[]> {
    const [rows] = await q.query<RowDataPacket[]>("SELECT * FROM telephony_commission_rates WHERE provider = ? ORDER BY valid_from DESC, id DESC", [PROVIDER]);
    return rows.map((r) => ({ id: Number(r.id), rateBps: Number(r.rate_bps), validFrom: String(r.valid_from), validTo: str(r.valid_to), note: str(r.note), createdBy: String(r.created_by), createdAt: Number(r.created_at), voidedAt: num(r.voided_at) }));
  }
  listRates() { return this.rates(this.pool); }

  addRate(rate: { rateBps: number; validFrom: string; validTo: string | null; note: string | null }, audit: AuditInput) {
    return this.tx(async (c) => {
      if ((await this.rates(c)).some((r) => !r.voidedAt && ratesOverlap(r, rate))) throw overlapError();
      const at = this.now();
      const [res] = await c.query<ResultSetHeader>(
        "INSERT INTO telephony_commission_rates (provider, rate_bps, valid_from, valid_to, note, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [PROVIDER, rate.rateBps, rate.validFrom, rate.validTo, rate.note, audit.actor.slice(0, 120), at],
      );
      await this.log(c, audit);
      return { id: res.insertId, ...rate, createdBy: audit.actor, createdAt: at, voidedAt: null };
    });
  }
  closeRate(id: number, validTo: string, audit: AuditInput) {
    return this.tx(async (c) => {
      checkClose((await this.rates(c)).find((r) => r.id === id), validTo);
      await c.query("UPDATE telephony_commission_rates SET valid_to = ? WHERE id = ?", [validTo, id]);
      await this.log(c, audit);
    });
  }
  voidRate(id: number, audit: AuditInput) {
    return this.tx(async (c) => {
      const [res] = await c.query<ResultSetHeader>("UPDATE telephony_commission_rates SET voided_at = ? WHERE id = ? AND provider = ? AND voided_at IS NULL", [this.now(), id, PROVIDER]);
      if (!res.affectedRows) throw new TelephonyError("not_found", "Porcentaje no encontrado.");
      await this.log(c, audit);
    });
  }

  async listAttributions(): Promise<Attribution[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM telephony_attribution WHERE provider = ?", [PROVIDER]);
    return rows.map((r) => ({ tenantId: String(r.tenant_id), state: r.state as Attribution["state"], attributedFrom: str(r.attributed_from), note: str(r.note), updatedBy: String(r.updated_by), updatedAt: Number(r.updated_at) }));
  }
  setAttribution(a: Omit<Attribution, "updatedAt" | "updatedBy">, audit: AuditInput) {
    return this.tx(async (c) => {
      await c.query(
        "INSERT INTO telephony_attribution (provider, tenant_id, state, attributed_from, note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE state = VALUES(state), attributed_from = VALUES(attributed_from), note = VALUES(note), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)",
        [PROVIDER, a.tenantId, a.state, a.attributedFrom, a.note, audit.actor.slice(0, 120), this.now()],
      );
      await this.log(c, audit);
    });
  }

  async listEntries(): Promise<Entry[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM telephony_entries WHERE provider = ? ORDER BY entry_date DESC, id DESC", [PROVIDER]);
    return rows.map((r) => ({
      id: Number(r.id), kind: r.kind as EntryKind, tenantId: str(r.tenant_id), period: String(r.period), date: String(r.entry_date), amountMinor: Number(r.amount_minor), currency: r.currency as Currency,
      reference: String(r.external_ref), note: str(r.note), source: r.source as "manual" | "csv", createdBy: String(r.created_by), createdAt: Number(r.created_at), voidedAt: num(r.voided_at), voidedBy: str(r.voided_by), voidReason: str(r.void_reason),
    }));
  }

  addEntries(list: NewEntry[], source: "manual" | "csv", audit: AuditInput, dryRun = false): Promise<ImportOutcome> {
    return this.tx(async (c) => {
      const fresh: NewEntry[] = [];
      const conflicts: number[] = [];
      let duplicates = 0;
      for (let i = 0; i < list.length; i++) {
        const e = list[i]!;
        const [rows] = await c.query<RowDataPacket[]>("SELECT amount_minor, entry_date FROM telephony_entries WHERE dedupe_key = ? FOR UPDATE", [dedupeKey(e)]);
        if (!rows[0]) fresh.push(e);
        else if (sameMovement({ amountMinor: Number(rows[0].amount_minor), date: String(rows[0].entry_date) }, e)) duplicates++;
        else conflicts.push(i);
      }
      if (conflicts.length || dryRun) return { inserted: conflicts.length ? 0 : fresh.length, duplicates, conflicts };
      for (const e of fresh) {
        await c.query(
          "INSERT INTO telephony_entries (provider, kind, tenant_id, period, entry_date, amount_minor, currency, external_ref, source, note, created_by, created_at, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [PROVIDER, e.kind, e.tenantId, e.period, e.date, e.amountMinor, e.currency, e.reference.trim(), source, e.note, audit.actor.slice(0, 120), this.now(), dedupeKey(e)],
        );
      }
      await this.log(c, { ...audit, details: { ...audit.details, inserted: fresh.length, duplicates } });
      return { inserted: fresh.length, duplicates, conflicts };
    });
  }

  voidEntry(id: number, reason: string, audit: AuditInput) {
    return this.tx(async (c) => {
      const [res] = await c.query<ResultSetHeader>(
        "UPDATE telephony_entries SET voided_at = ?, voided_by = ?, void_reason = ?, dedupe_key = NULL WHERE id = ? AND provider = ? AND voided_at IS NULL",
        [this.now(), audit.actor.slice(0, 120), reason.slice(0, 300), id, PROVIDER],
      );
      if (!res.affectedRows) throw new TelephonyError("not_found", "Apunte no encontrado o ya anulado.");
      await this.log(c, audit);
    });
  }

  async getPartnerCipher(): Promise<StoredPartner | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT cipher, key_id, updated_at, updated_by FROM telephony_partner_program WHERE provider = ?", [PROVIDER]);
    return rows[0] ? { cipher: String(rows[0].cipher), keyId: String(rows[0].key_id), updatedAt: Number(rows[0].updated_at), updatedBy: String(rows[0].updated_by) } : null;
  }
  savePartnerCipher(c: { cipher: string; keyId: string }, expected: number | null, audit: AuditInput): Promise<StoredPartner> {
    return this.tx(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>("SELECT updated_at FROM telephony_partner_program WHERE provider = ? FOR UPDATE", [PROVIDER]);
      const current = rows[0] ? Number(rows[0].updated_at) : null;
      if (current !== expected) throw new TelephonyError("conflict", "La configuración del programa de socios ha cambiado desde que la abriste. Recarga y repite el cambio.");
      const updatedAt = Math.max(this.now(), (current ?? 0) + 1);
      const by = audit.actor.slice(0, 120);
      await conn.query(
        "INSERT INTO telephony_partner_program (provider, cipher, key_id, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE cipher = VALUES(cipher), key_id = VALUES(key_id), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)",
        [PROVIDER, c.cipher, c.keyId, updatedAt, by],
      );
      await this.log(conn, audit);
      return { ...c, updatedAt, updatedBy: by };
    });
  }
  async appendAudit(audit: AuditInput): Promise<void> {
    const conn = await this.pool.getConnection();
    try { await this.log(conn, audit); } finally { conn.release(); }
  }

  async listAudit(prefix: string, limit: number): Promise<AuditRecord[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>("SELECT * FROM telephony_audit WHERE action LIKE ? ORDER BY id DESC LIMIT ?", [`${prefix}%`, limit]);
    return rows.map((r) => ({ id: Number(r.id), at: Number(r.at), actor: String(r.actor), action: String(r.action), tenantId: str(r.tenant_id), details: json(r.details) }));
  }
}

/**
 * CAP-07 · Almacenes del registro de consentimientos: en memoria (pruebas y QA local) y MySQL (BD de la empresa en curso).
 * Aislamiento multiempresa: el almacén en memoria es por empresa y el de MySQL vive en la BD de esa empresa; además todas las
 * filas llevan `tenant_id` y toda lectura lo filtra.
 */
import { sql } from "drizzle-orm";
import type { ConsentAction, ConsentEvent, ConsentPolicy, ConsentPurpose, ConsentRecord, ConsentText, WithdrawChannel } from "./core";
import { DEFAULT_POLICY, parsePolicy, POLICY_SETTING_KEY } from "./core";

export type NewRecord = Omit<ConsentRecord, "id" | "withdrawnAt" | "withdrawnChannel" | "withdrawnBy">;

export interface ConsentStore {
  /** Versión del texto con ese contenido; si no existe, crea la siguiente (las anteriores no se tocan). */
  ensureText(t: { tenantId: string; purpose: ConsentPurpose; locale: string; text: string; hash: string; now: number; by: string }): Promise<ConsentText>;
  /** `withdrawn`: oposición EXPRESA sin consentimiento previo (nace ya retirada; no es lo mismo que una casilla sin marcar). */
  insertRecord(r: NewRecord, ev: { action: ConsentAction; channel: string; actor: string }, withdrawn?: { channel: WithdrawChannel; actor: string }): Promise<ConsentRecord>;
  getRecord(tenantId: string, id: number): Promise<ConsentRecord | null>;
  listByEmail(tenantId: string, email: string): Promise<ConsentRecord[]>;
  listByLead(tenantId: string, leadId: number): Promise<ConsentRecord[]>;
  /** Marca como retirados los registros dados y vigentes de ese correo y finalidad; devuelve cuántos. Idempotente. */
  withdraw(o: { tenantId: string; email: string; purpose: ConsentPurpose; at: number; channel: WithdrawChannel; actor: string }): Promise<number>;
  events(tenantId: string, recordIds: number[]): Promise<ConsentEvent[]>;
  getPolicy(tenantId: string): Promise<ConsentPolicy>;
  setPolicy(tenantId: string, p: ConsentPolicy): Promise<void>;
}

export class MemoryConsentStore implements ConsentStore {
  texts: ConsentText[] = [];
  records: ConsentRecord[] = [];
  evs: ConsentEvent[] = [];
  policies = new Map<string, ConsentPolicy>();
  async ensureText(t: Parameters<ConsentStore["ensureText"]>[0]) {
    const same = this.texts.filter((x) => x.purpose === t.purpose && x.locale === t.locale);
    const hit = same.find((x) => x.hash === t.hash);
    if (hit) return { ...hit };
    const row: ConsentText = { id: this.texts.length + 1, purpose: t.purpose, locale: t.locale, version: same.length + 1, text: t.text, hash: t.hash, createdAt: t.now, createdBy: t.by };
    this.texts.push(row);
    return { ...row };
  }
  async insertRecord(r: NewRecord, ev: { action: ConsentAction; channel: string; actor: string }, withdrawn?: { channel: WithdrawChannel; actor: string }) {
    const row: ConsentRecord = { ...r, id: this.records.length + 1, withdrawnAt: withdrawn ? r.createdAt : null, withdrawnChannel: withdrawn?.channel ?? null, withdrawnBy: withdrawn?.actor ?? null };
    this.records.push(row);
    this.evs.push({ id: this.evs.length + 1, recordId: row.id, action: ev.action, channel: ev.channel, actor: ev.actor, at: r.createdAt });
    return { ...row };
  }
  async getRecord(tenantId: string, id: number) {
    const r = this.records.find((x) => x.id === id && x.tenantId === tenantId);
    return r ? { ...r } : null;
  }
  async listByEmail(tenantId: string, email: string) {
    return this.records.filter((x) => x.tenantId === tenantId && x.email === email).map((x) => ({ ...x }));
  }
  async listByLead(tenantId: string, leadId: number) {
    return this.records.filter((x) => x.tenantId === tenantId && x.leadId === leadId).map((x) => ({ ...x }));
  }
  async withdraw(o: Parameters<ConsentStore["withdraw"]>[0]) {
    let n = 0;
    for (const r of this.records) {
      if (r.tenantId !== o.tenantId || r.email !== o.email || r.purpose !== o.purpose || !r.given || r.withdrawnAt !== null) continue;
      r.withdrawnAt = o.at;
      r.withdrawnChannel = o.channel;
      r.withdrawnBy = o.actor;
      this.evs.push({ id: this.evs.length + 1, recordId: r.id, action: "withdrawn", channel: o.channel, actor: o.actor, at: o.at });
      n++;
    }
    return n;
  }
  async events(tenantId: string, ids: number[]) {
    const mine = new Set(this.records.filter((r) => r.tenantId === tenantId && ids.includes(r.id)).map((r) => r.id));
    return this.evs.filter((e) => mine.has(e.recordId)).map((e) => ({ ...e }));
  }
  async getPolicy(tenantId: string) {
    return structuredClone(this.policies.get(tenantId) ?? DEFAULT_POLICY);
  }
  async setPolicy(tenantId: string, p: ConsentPolicy) {
    this.policies.set(tenantId, structuredClone(p));
  }
}

// ─── MySQL ────────────────────────────────────────────────────────────────────
type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const recFrom = (r: Row): ConsentRecord => ({
  id: Number(r.id),
  tenantId: String(r.tenant_id),
  subjectHash: String(r.subject_hash),
  email: String(r.email),
  leadId: n(r.lead_id),
  purpose: String(r.purpose) as ConsentPurpose,
  textId: Number(r.text_id),
  textVersion: Number(r.text_version),
  given: Number(r.given) === 1,
  givenAt: n(r.given_at),
  withdrawnAt: n(r.withdrawn_at),
  withdrawnChannel: s(r.withdrawn_channel) as WithdrawChannel | null,
  withdrawnBy: s(r.withdrawn_by),
  source: String(r.source),
  locale: String(r.locale),
  ipHash: s(r.ip_hash),
  createdAt: Number(r.created_at),
  retainUntil: n(r.retain_until),
});

/** Tabla inexistente (errno 1146), también cuando el controlador envuelve el error original en `cause`. */
function missingTable(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 4; x = x.cause, i++) if (x.errno === 1146 || x.code === "ER_NO_SUCH_TABLE" || /doesn't exist/i.test(String(x.message ?? ""))) return true;
  return false;
}

/** BD de la empresa en curso. Sin las tablas (migración sin aplicar) lanza `ConsentNotInstalled`: el envío del formulario sigue igual. */
export class ConsentNotInstalled extends Error {}

export function mysqlConsentStore(getDb: () => Promise<{ execute: (q: ReturnType<typeof sql>) => Promise<unknown>; transaction: <T>(fn: (tx: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }) => Promise<T>) => Promise<T> } | null>): ConsentStore {
  const exec = async (q: ReturnType<typeof sql>, tx?: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }): Promise<{ rows: Row[]; insertId: number; affected: number }> => {
    const db = tx ?? (await getDb());
    if (!db) throw new Error("Base de datos no disponible");
    try {
      const [r] = (await db.execute(q)) as unknown as [unknown];
      if (Array.isArray(r)) return { rows: r as Row[], insertId: 0, affected: 0 };
      const h = r as { insertId?: number; affectedRows?: number };
      return { rows: [], insertId: Number(h?.insertId ?? 0), affected: Number(h?.affectedRows ?? 0) };
    } catch (e) {
      if (missingTable(e)) throw new ConsentNotInstalled("Registro de consentimientos sin instalar (migración 0104 sin aplicar)");
      throw e;
    }
  };
  return {
    async ensureText(t) {
      const find = async () => (await exec(sql`SELECT * FROM consent_texts WHERE tenant_id = ${t.tenantId} AND purpose = ${t.purpose} AND locale = ${t.locale} AND text_hash = ${t.hash} LIMIT 1`)).rows[0];
      const map = (r: Row): ConsentText => ({ id: Number(r.id), purpose: t.purpose, locale: t.locale, version: Number(r.version), text: String(r.text), hash: t.hash, createdAt: Number(r.created_at), createdBy: String(r.created_by) });
      const hit = await find();
      if (hit) return map(hit);
      for (let i = 0; i < 3; i++) {
        const max = (await exec(sql`SELECT COALESCE(MAX(version), 0) AS v FROM consent_texts WHERE tenant_id = ${t.tenantId} AND purpose = ${t.purpose} AND locale = ${t.locale}`)).rows[0];
        try {
          await exec(sql`INSERT INTO consent_texts (tenant_id, purpose, locale, version, text, text_hash, created_at, created_by) VALUES (${t.tenantId}, ${t.purpose}, ${t.locale}, ${Number(max?.v ?? 0) + 1}, ${t.text}, ${t.hash}, ${t.now}, ${t.by.slice(0, 120)})`);
        } catch (e) {
          if (e instanceof ConsentNotInstalled) throw e; // otro envío creó la misma versión a la vez: se vuelve a leer
        }
        const again = await find();
        if (again) return map(again);
      }
      throw new Error("No se pudo versionar el texto del consentimiento");
    },
    async insertRecord(r, ev, withdrawn) {
      const db = await getDb();
      if (!db) throw new Error("Base de datos no disponible");
      return db.transaction(async (tx) => {
        const ins = await exec(
          sql`INSERT INTO consent_records (tenant_id, subject_hash, email, lead_id, purpose, text_id, text_version, given, given_at, withdrawn_at, withdrawn_channel, withdrawn_by, source, locale, ip_hash, created_at, retain_until)
            VALUES (${r.tenantId}, ${r.subjectHash}, ${r.email}, ${r.leadId}, ${r.purpose}, ${r.textId}, ${r.textVersion}, ${r.given ? 1 : 0}, ${r.givenAt}, ${withdrawn ? r.createdAt : null}, ${withdrawn?.channel ?? null}, ${withdrawn?.actor.slice(0, 120) ?? null}, ${r.source}, ${r.locale}, ${r.ipHash}, ${r.createdAt}, ${r.retainUntil})`,
          tx,
        );
        await exec(sql`INSERT INTO consent_events (tenant_id, record_id, action, channel, actor, created_at) VALUES (${r.tenantId}, ${ins.insertId}, ${ev.action}, ${ev.channel.slice(0, 24)}, ${ev.actor.slice(0, 120)}, ${r.createdAt})`, tx);
        return { ...r, id: ins.insertId, withdrawnAt: withdrawn ? r.createdAt : null, withdrawnChannel: withdrawn?.channel ?? null, withdrawnBy: withdrawn?.actor ?? null };
      });
    },
    async getRecord(tenantId, id) {
      const r = (await exec(sql`SELECT * FROM consent_records WHERE tenant_id = ${tenantId} AND id = ${id} LIMIT 1`)).rows[0];
      return r ? recFrom(r) : null;
    },
    async listByEmail(tenantId, email) {
      return (await exec(sql`SELECT * FROM consent_records WHERE tenant_id = ${tenantId} AND email = ${email} ORDER BY id DESC LIMIT 500`)).rows.map(recFrom);
    },
    async listByLead(tenantId, leadId) {
      return (await exec(sql`SELECT * FROM consent_records WHERE tenant_id = ${tenantId} AND lead_id = ${leadId} ORDER BY id DESC LIMIT 200`)).rows.map(recFrom);
    },
    async withdraw(o) {
      const db = await getDb();
      if (!db) throw new Error("Base de datos no disponible");
      return db.transaction(async (tx) => {
        const open = (await exec(sql`SELECT id FROM consent_records WHERE tenant_id = ${o.tenantId} AND email = ${o.email} AND purpose = ${o.purpose} AND given = 1 AND withdrawn_at IS NULL FOR UPDATE`, tx)).rows;
        for (const r of open) {
          await exec(sql`UPDATE consent_records SET withdrawn_at = ${o.at}, withdrawn_channel = ${o.channel}, withdrawn_by = ${o.actor.slice(0, 120)} WHERE id = ${Number(r.id)} AND tenant_id = ${o.tenantId} AND withdrawn_at IS NULL`, tx);
          await exec(sql`INSERT INTO consent_events (tenant_id, record_id, action, channel, actor, created_at) VALUES (${o.tenantId}, ${Number(r.id)}, 'withdrawn', ${o.channel}, ${o.actor.slice(0, 120)}, ${o.at})`, tx);
        }
        return open.length;
      });
    },
    async events(tenantId, ids) {
      if (!ids.length) return [];
      const rows = (await exec(sql`SELECT * FROM consent_events WHERE tenant_id = ${tenantId} AND record_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) ORDER BY id`)).rows;
      return rows.map((e) => ({ id: Number(e.id), recordId: Number(e.record_id), action: String(e.action) as ConsentAction, channel: String(e.channel), actor: String(e.actor), at: Number(e.created_at) }));
    },
    async getPolicy() {
      const r = (await exec(sql`SELECT value FROM system_settings WHERE \`key\` = ${POLICY_SETTING_KEY} LIMIT 1`)).rows[0];
      return r ? parsePolicy(r.value) : structuredClone(DEFAULT_POLICY);
    },
    async setPolicy(_t, p) {
      await exec(sql`INSERT INTO system_settings (\`key\`, value, value_type, category, label, description, is_sensitive, is_public)
        VALUES (${POLICY_SETTING_KEY}, ${JSON.stringify(p)}, 'json', 'privacidad', 'Registro de consentimientos: política', 'Conservación de la prueba y destinos abiertos (todos cerrados de serie).', 0, 0)
        ON DUPLICATE KEY UPDATE value = VALUES(value)`);
    },
  };
}

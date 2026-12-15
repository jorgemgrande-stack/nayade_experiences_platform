/**
 * Correo de las alertas de «Mis recursos»: contrato, cola (outbox) y plantilla, con un modo SIMULADO.
 *
 * Seguridad por diseño (nada sale por accidente):
 *  - `off` (por defecto): no se registra ni se envía nada.
 *  - `simulated`: el mensaje se registra en la outbox (`internal_resource_email_outbox`, estado `simulated`) y NUNCA se
 *    llama al transporte, aunque exista.
 *  - `live`: solo si el entorno es `production` Y hay un transporte inyectado. En desarrollo y en pruebas se degrada a
 *    `simulated` aunque se pida `live`. Hoy el plano de control no inyecta ningún transporte: `live` deja el mensaje en
 *    cola (`queued`) sin enviarlo.
 * El interruptor es `MIBE_RESOURCE_EMAIL` (`off` | `simulated` | `live`).
 */
import type mysql from "mysql2/promise";
import { ALERT_TEXT, type Locale } from "./resourceCatalog";

export type EmailMode = "off" | "simulated" | "live";

export interface ResourceEmail {
  tenantId: string;
  operatorId: number;
  to: string;
  locale: Locale;
  subject: string;
  text: string;
  /** Identidad del hecho avisado (empresa, ámbito, periodo y umbral): una persona recibe un correo por hecho. */
  dedupeKey: string;
}
export type OutboxStatus = "simulated" | "queued" | "sent" | "failed";
export interface OutboxRow extends ResourceEmail {
  id: number;
  mode: "simulated" | "live";
  status: OutboxStatus;
  error: string | null;
  createdAt: number;
  sentAt: number | null;
}
/** Puerto de envío real: solo se invoca en modo `live` y entorno de producción. */
export interface EmailTransport {
  send(m: ResourceEmail): Promise<void>;
}

export function emailModeFromEnv(env: NodeJS.ProcessEnv): { mode: EmailMode; requested: string; downgraded: boolean } {
  const requested = (env.MIBE_RESOURCE_EMAIL ?? "off").trim().toLowerCase();
  if (requested === "simulated") return { mode: "simulated", requested, downgraded: false };
  if (requested === "live") {
    const prod = env.NODE_ENV === "production" && !env.VITEST;
    return prod ? { mode: "live", requested, downgraded: false } : { mode: "simulated", requested, downgraded: true };
  }
  return { mode: "off", requested, downgraded: false };
}

export interface OutboxStore {
  /** `null` si ya existía (mismo destinatario y mismo hecho): deduplicación. */
  insert(m: ResourceEmail & { mode: "simulated" | "live"; status: OutboxStatus; at: number }): Promise<number | null>;
  mark(id: number, status: OutboxStatus, error: string | null, at: number): Promise<void>;
  list(tenantId: string, o?: { operatorId?: number; limit?: number }): Promise<OutboxRow[]>;
}

export class MemoryOutboxStore implements OutboxStore {
  rows: OutboxRow[] = [];
  private seq = 0;
  async insert(m: ResourceEmail & { mode: "simulated" | "live"; status: OutboxStatus; at: number }) {
    if (this.rows.some((r) => r.tenantId === m.tenantId && r.operatorId === m.operatorId && r.dedupeKey === m.dedupeKey)) return null;
    const { at, ...rest } = m;
    this.rows.push({ ...rest, id: ++this.seq, error: null, createdAt: at, sentAt: null });
    return this.seq;
  }
  async mark(id: number, status: OutboxStatus, error: string | null, at: number) {
    const r = this.rows.find((x) => x.id === id);
    if (r) Object.assign(r, { status, error, sentAt: status === "sent" ? at : null });
  }
  async list(tenantId: string, o: { operatorId?: number; limit?: number } = {}) {
    return this.rows.filter((r) => r.tenantId === tenantId && (o.operatorId === undefined || r.operatorId === o.operatorId)).slice(-(o.limit ?? 50)).reverse().map((r) => ({ ...r }));
  }
}

export class MysqlOutboxStore implements OutboxStore {
  constructor(private pool: mysql.Pool) {}
  async insert(m: ResourceEmail & { mode: "simulated" | "live"; status: OutboxStatus; at: number }) {
    const [r] = await this.pool.query<mysql.ResultSetHeader>(
      "INSERT IGNORE INTO internal_resource_email_outbox (tenant_id, operator_id, dedupe_key, to_email, locale, subject, body_text, mode, status, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      [m.tenantId, m.operatorId, m.dedupeKey.slice(0, 190), m.to, m.locale, m.subject.slice(0, 300), m.text, m.mode, m.status, m.at],
    );
    return r.affectedRows > 0 ? r.insertId : null;
  }
  async mark(id: number, status: OutboxStatus, error: string | null, at: number) {
    await this.pool.query("UPDATE internal_resource_email_outbox SET status = ?, error = ?, sent_at = ? WHERE id = ?", [status, error?.slice(0, 200) ?? null, status === "sent" ? at : null, id]);
  }
  async list(tenantId: string, o: { operatorId?: number; limit?: number } = {}) {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>(
        `SELECT * FROM internal_resource_email_outbox WHERE tenant_id = ?${o.operatorId === undefined ? "" : " AND operator_id = ?"} ORDER BY id DESC LIMIT ?`,
        o.operatorId === undefined ? [tenantId, o.limit ?? 50] : [tenantId, o.operatorId, o.limit ?? 50],
      );
      return rows.map((r) => ({ id: Number(r.id), tenantId: String(r.tenant_id), operatorId: Number(r.operator_id), dedupeKey: String(r.dedupe_key), to: String(r.to_email), locale: (r.locale === "de" ? "de" : "es") as Locale, subject: String(r.subject), text: String(r.body_text), mode: r.mode as "simulated" | "live", status: r.status as OutboxStatus, error: r.error === null ? null : String(r.error), createdAt: Number(r.created_at), sentAt: r.sent_at === null ? null : Number(r.sent_at) }));
    } catch (e) {
      if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [];
      throw e;
    }
  }
}

export type DeliverStatus = "disabled" | "duplicate" | "simulated" | "queued" | "sent" | "failed";

export class ResourceEmailChannel {
  constructor(private d: { mode: EmailMode; outbox: OutboxStore; transport?: EmailTransport | null; now?: () => number }) {}
  get mode(): EmailMode {
    return this.d.mode;
  }
  /** Solo pruebas y administración del entorno: cambia el modo en caliente. */
  setMode(mode: EmailMode) {
    this.d.mode = mode;
  }
  /** Nunca lanza. En `off` no registra nada; en `simulated` registra y no envía; en `live` envía solo con transporte. */
  async deliver(m: ResourceEmail): Promise<{ status: DeliverStatus; id: number | null }> {
    const at = (this.d.now ?? Date.now)();
    try {
      if (this.d.mode === "off") return { status: "disabled", id: null };
      if (this.d.mode === "simulated") {
        const id = await this.d.outbox.insert({ ...m, mode: "simulated", status: "simulated", at });
        return { status: id === null ? "duplicate" : "simulated", id };
      }
      const id = await this.d.outbox.insert({ ...m, mode: "live", status: "queued", at });
      if (id === null) return { status: "duplicate", id: null };
      if (!this.d.transport) return { status: "queued", id };
      try {
        await this.d.transport.send(m);
        await this.d.outbox.mark(id, "sent", null, at);
        return { status: "sent", id };
      } catch (e) {
        await this.d.outbox.mark(id, "failed", e instanceof Error ? e.name : "error", at);
        return { status: "failed", id };
      }
    } catch {
      return { status: "failed", id: null };
    }
  }
}

export interface AlertMailFacts {
  locale: Locale;
  company: string;
  name: string;
  kind: "budget" | "limit";
  reached: boolean;
  label: string;
  pct: number;
  /** Presupuesto: gastado, presupuesto y periodo; límite: consumo y límite (ya formateados). */
  amounts: { spent?: string; budget?: string; period?: string; used?: string; limit?: string };
}

/** Plantilla (texto plano, es/de) de un aviso de consumo. No incluye datos personales ni comerciales más allá del propio consumo. */
export function resourceAlertEmail(f: AlertMailFacts): { subject: string; text: string } {
  const t = ALERT_TEXT[f.locale];
  const subject = f.kind === "budget" ? (f.reached ? t.subjectBudgetExceeded : t.subjectBudgetNear)(f.company, f.label) : f.reached ? t.subjectLimitReached(f.company, f.label) : t.subjectLimitNear(f.company, f.label);
  const body = f.kind === "budget" ? t.bodyBudget(f.label, f.amounts.spent ?? "", f.amounts.budget ?? "", f.pct, f.amounts.period ?? "") : t.bodyLimit(f.label, f.amounts.used ?? "", f.amounts.limit ?? "", f.pct);
  return { subject, text: [t.greeting(f.name || t.nobody), "", body, "", t.footer].join("\n") };
}

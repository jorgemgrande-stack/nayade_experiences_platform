/**
 * Alertas de «Mis recursos» (presupuesto o límite superado) integradas con el sistema de avisos EXISTENTE:
 *  - Aviso interno a Administración: las alertas administrativas de siempre (`admin.quota_near` / `admin.quota_reached`,
 *    server/adminAlerts), con su registro, sus reglas, sus destinatarios y la política de correo de la plataforma. Aquí
 *    no se crea ningún circuito paralelo: solo se llama a `raise` con una clave estable.
 *  - Aviso personal (opcional, apagado por defecto): correo a quien lo haya pedido, por la outbox de `resourceEmail.ts`
 *    (simulada salvo configuración expresa en producción).
 * Deduplicación: UNA alerta por umbral y periodo. La clave del hecho lleva el ámbito, el periodo (mes natural del
 * presupuesto o inicio de la ventana del límite) y el escalón alcanzado: un mismo hecho no se vuelve a avisar, y subir de
 * escalón (80 % → 100 %) sí avisa de nuevo.
 */
import type mysql from "mysql2/promise";
import { ALERT_TEXT, formatEuros, formatQuantity, type Locale } from "./resourceCatalog";
import type { PrefsStore, UserPrefs } from "./resourcePrefs";
import { effectivePrefs } from "./resourcePrefs";
import { resourceAlertEmail, type ResourceEmailChannel } from "./resourceEmail";
import type { InternalResourcesResult } from "./resources";

export interface ResourceAlertEvent {
  dedupeKey: string;
  kind: "budget" | "limit";
  scope: string;
  label: string;
  /** Escalón alcanzado (% del presupuesto o del límite). */
  level: number;
  ratio: number;
  reached: boolean;
  periodKey: string;
  detail: { spentCents?: number; budgetCents?: number; used?: number; limit?: number; unit?: string };
}

/** Alertas de presupuesto (puro): escalón de aviso propio (o el de la persona) y 100 %. */
export function budgetEvents(res: InternalResourcesResult, warnOverride: number | null): ResourceAlertEvent[] {
  const out: ResourceAlertEvent[] = [];
  for (const b of res.budgets) {
    if (b.monthlyCents <= 0) continue;
    const warn = warnOverride ?? b.warnPct;
    const reached = b.ratio >= 1;
    if (!reached && b.ratio < warn / 100) continue;
    const level = reached ? 100 : warn;
    out.push({ dedupeKey: `mibe:budget:${res.tenantId}:${b.scope}:${res.month.period}:${level}`.slice(0, 190), kind: "budget", scope: b.scope, label: b.label, level, ratio: b.ratio, reached, periodKey: res.month.period, detail: { spentCents: b.spentCents, budgetCents: b.monthlyCents } });
  }
  return out;
}

/** Alertas de límite (puro): el escalón MÁS ALTO alcanzado en el periodo en curso, con la misma clave que usa la vigilancia de consumo. */
export function limitEvents(res: InternalResourcesResult, thresholds: readonly number[]): ResourceAlertEvent[] {
  const out: ResourceAlertEvent[] = [];
  for (const r of res.limits?.rows ?? []) {
    if (r.used === null || r.limit <= 0 || r.period === "minute") continue;
    const pct = (r.used / r.limit) * 100;
    const hit = [...thresholds].filter((x) => pct >= x).pop();
    if (hit === undefined) continue;
    out.push({ dedupeKey: `erm:quota:${res.tenantId}:${r.metric}:${r.period}:${r.windowStart}:${hit}`.slice(0, 190), kind: "limit", scope: r.metric, label: r.meta.label, level: hit, ratio: r.used / r.limit, reached: hit >= 100, periodKey: `${r.period}:${r.windowStart}`, detail: { used: r.used, limit: r.limit, unit: r.meta.unit } });
  }
  return out;
}

export interface AlertClaim {
  tenantId: string;
  dedupeKey: string;
  kind: "budget" | "limit";
  scope: string;
  level: number;
  ratio: number;
  periodKey: string;
  adminStatus: string;
  createdAt: number;
}
export interface ClaimStore {
  has(tenantId: string, dedupeKey: string): Promise<boolean>;
  insert(c: AlertClaim): Promise<boolean>;
  list(tenantId: string, limit?: number): Promise<AlertClaim[]>;
}
export class MemoryClaimStore implements ClaimStore {
  rows: AlertClaim[] = [];
  async has(tenantId: string, dedupeKey: string) {
    return this.rows.some((r) => r.tenantId === tenantId && r.dedupeKey === dedupeKey);
  }
  async insert(c: AlertClaim) {
    if (await this.has(c.tenantId, c.dedupeKey)) return false;
    this.rows.push({ ...c });
    return true;
  }
  async list(tenantId: string, limit = 30) {
    return this.rows.filter((r) => r.tenantId === tenantId).slice(-limit).reverse();
  }
}
export class MysqlClaimStore implements ClaimStore {
  constructor(private pool: mysql.Pool) {}
  async has(tenantId: string, dedupeKey: string) {
    const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT 1 FROM internal_resource_alert_log WHERE tenant_id = ? AND dedupe_key = ? LIMIT 1", [tenantId, dedupeKey]);
    return rows.length > 0;
  }
  async insert(c: AlertClaim) {
    const [r] = await this.pool.query<mysql.ResultSetHeader>("INSERT IGNORE INTO internal_resource_alert_log (tenant_id, dedupe_key, kind, scope, level, ratio, period_key, admin_status, created_at) VALUES (?,?,?,?,?,?,?,?,?)", [c.tenantId, c.dedupeKey, c.kind, c.scope, c.level, c.ratio, c.periodKey, c.adminStatus, c.createdAt]);
    return r.affectedRows > 0;
  }
  async list(tenantId: string, limit = 30) {
    try {
      const [rows] = await this.pool.query<mysql.RowDataPacket[]>("SELECT * FROM internal_resource_alert_log WHERE tenant_id = ? ORDER BY created_at DESC, dedupe_key LIMIT ?", [tenantId, limit]);
      return rows.map((r) => ({ tenantId: String(r.tenant_id), dedupeKey: String(r.dedupe_key), kind: r.kind as "budget" | "limit", scope: String(r.scope), level: Number(r.level), ratio: Number(r.ratio), periodKey: String(r.period_key), adminStatus: String(r.admin_status), createdAt: Number(r.created_at) }));
    } catch (e) {
      if ((e as { code?: string }).code === "ER_NO_SUCH_TABLE") return [];
      throw e;
    }
  }
}

export interface AlertOperator {
  id: number;
  displayName: string;
  email: string | null;
  /** ¿Sigue activa y con permiso de consultar consumos? Quien lo pierde deja de recibir avisos. */
  eligible: boolean;
}

export interface ResourceAlertDeps {
  prefs: PrefsStore;
  claims: ClaimStore;
  channel: ResourceEmailChannel;
  /** Vista de recursos en un idioma (la misma que la pantalla). */
  resources: (tenantId: string, days: number, lang: Locale) => Promise<InternalResourcesResult>;
  operators: () => Promise<AlertOperator[]>;
  company: (tenantId: string) => Promise<string | null>;
  /** `AdminAlertService.raise`: el sistema de alertas administrativas existente. */
  raise?: (alertId: string, facts: Record<string, unknown> & { key: string }) => Promise<{ status?: string } | void>;
  now?: () => number;
}

export interface RunSummary {
  events: number;
  newEvents: number;
  adminRaised: number;
  emails: Record<string, number>;
}

const DEFERRED = new Set(["failed", "unavailable"]);

export class ResourceAlertService {
  constructor(private d: ResourceAlertDeps) {}

  /** Evalúa la empresa y avisa de lo nuevo. Nunca lanza: un fallo se anota y se reintenta en la siguiente pasada. */
  async run(tenantId: string): Promise<RunSummary> {
    const out: RunSummary = { events: 0, newEvents: 0, adminRaised: 0, emails: {} };
    try {
      const now = (this.d.now ?? Date.now)();
      const company = await this.d.prefs.getTenant(tenantId);
      const es = await this.d.resources(tenantId, 30, "es");
      const events = [...budgetEvents(es, null), ...limitEvents(es, company.limitThresholds)];
      out.events = events.length;
      const companyName = (await this.d.company(tenantId)) ?? tenantId;
      // 1. Aviso a Administración por el sistema existente (una vez por umbral y periodo)
      for (const e of events) {
        if (await this.d.claims.has(tenantId, e.dedupeKey)) continue;
        let adminStatus = "no_channel";
        if (this.d.raise) {
          const r = await this.d.raise(e.reached ? "admin.quota_reached" : "admin.quota_near", this.adminFacts(e, tenantId, companyName, now, es));
          adminStatus = (r && r.status) || "sent";
          if (DEFERRED.has(adminStatus)) continue; // el sistema de alertas aún no puede: se reintenta
          if (adminStatus !== "duplicate") out.adminRaised++;
        }
        if (await this.d.claims.insert({ tenantId, dedupeKey: e.dedupeKey, kind: e.kind, scope: e.scope, level: e.level, ratio: Math.round(e.ratio * 1000) / 1000, periodKey: e.periodKey, adminStatus, createdAt: now })) out.newEvents++;
      }
      // 2. Aviso personal por correo (solo con el interruptor encendido; simulado salvo producción)
      if (this.d.channel.mode !== "off") await this.emails(tenantId, companyName, company, out);
    } catch {
      /* se reintenta en la siguiente pasada */
    }
    return out;
  }

  private adminFacts(e: ResourceAlertEvent, tenantId: string, company: string, now: number, res: InternalResourcesResult) {
    const T = ALERT_TEXT.es;
    const pct = Math.round(e.ratio * 100);
    const summary = e.kind === "budget" ? (e.reached ? T.budgetExceeded(e.label, pct) : T.budgetNear(e.label, pct)) : e.reached ? T.limitReached(e.label) : T.limitNear(e.label, pct);
    const details = e.kind === "budget"
      ? [{ label: "Presupuesto mensual", value: formatEuros(e.detail.budgetCents ?? 0, "es") }, { label: "Gastado este mes", value: formatEuros(e.detail.spentCents ?? 0, "es") }, { label: "Uso", value: `${pct} %` }]
      : [{ label: "Recurso", value: e.label }, { label: "Consumo", value: `${formatQuantity((e.detail.unit as never) ?? "count", e.detail.used ?? 0, "es")} de ${formatQuantity((e.detail.unit as never) ?? "count", e.detail.limit ?? 0, "es")}` }, { label: "Uso", value: `${pct} %` }];
    return {
      key: e.dedupeKey,
      occurredAt: now,
      tenantId,
      company,
      summary: `${summary} · ${res.month.period}`,
      status: e.reached ? { label: e.kind === "budget" ? "Presupuesto superado" : "Límite alcanzado", tone: "error" } : { label: `Umbral del ${e.level} %`, tone: "warning" },
      details,
      link: "#/mi-big-elephant/recursos",
    };
  }

  private async emails(tenantId: string, company: string, tenantPrefs: Awaited<ReturnType<PrefsStore["getTenant"]>>, out: RunSummary) {
    const optIns = await this.d.prefs.listEmailOptIns(tenantId);
    if (!optIns.length) return;
    const people = new Map((await this.d.operators()).map((o) => [o.id, o] as const));
    const byLang = new Map<Locale, InternalResourcesResult>();
    const view = async (lang: Locale) => byLang.get(lang) ?? (byLang.set(lang, await this.d.resources(tenantId, 30, lang)), byLang.get(lang)!);
    for (const u of optIns) {
      const person = people.get(u.operatorId);
      if (!person || !person.eligible || !person.email) continue;
      const lang: Locale = u.locale ?? "es";
      const res = await view(lang);
      const eff = effectivePrefs(tenantPrefs, u);
      const events = [...budgetEvents(res, u.warnPct), ...limitEvents(res, eff.limitThresholds)];
      for (const e of events) {
        const { subject, text } = this.compose(e, lang, company, person.displayName, res);
        const r = await this.d.channel.deliver({ tenantId, operatorId: u.operatorId, to: person.email, locale: lang, subject, text, dedupeKey: e.dedupeKey });
        out.emails[r.status] = (out.emails[r.status] ?? 0) + 1;
      }
    }
  }

  private compose(e: ResourceAlertEvent, lang: Locale, company: string, name: string, res: InternalResourcesResult) {
    const pct = Math.round(e.ratio * 100);
    const kind = (e.detail.unit as never) ?? "count";
    return resourceAlertEmail({
      locale: lang,
      company,
      name,
      kind: e.kind,
      reached: e.reached,
      label: e.label,
      pct,
      amounts: e.kind === "budget"
        ? { spent: formatEuros(e.detail.spentCents ?? 0, lang), budget: formatEuros(e.detail.budgetCents ?? 0, lang), period: res.month.period }
        : { used: formatQuantity(kind, e.detail.used ?? 0, lang), limit: formatQuantity(kind, e.detail.limit ?? 0, lang) },
    });
  }
}

export type { UserPrefs };

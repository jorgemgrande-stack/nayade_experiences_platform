/**
 * Ejecuciones de «Comprobar cookies»: una a la vez en el proceso (Chromium pesa), separadas por empresa, con pausa
 * entre dos de la misma. Solo se conserva el último informe, en los ajustes de SU base de datos.
 */
import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import type { AuditReport } from "../../shared/cookieAudit";
import { getDb } from "../db";
import { publicBaseUrl } from "../_core/productIdentity";
import { isMultiTenant } from "../_core/tenant";
import { currentTenantOrNull } from "../_core/tenantScope";
import { warmTenantIdentity } from "../_core/tenantIdentity";
import { AUDIT_PROXY_LIMITS, launchGuardedBrowser } from "../guardedBrowser";
import { runCookieAudit, type AuditTarget } from "./runner";

const KEY = "cookie_audit_last";
const COOLDOWN_MS = 60_000;
const MAX_STORED = 60_000; // el valor de un ajuste es un TEXT

export interface Running {
  tenant: string;
  startedAt: number;
  done: number;
  total: number;
}

let running: Running | null = null;
const finishedAt = new Map<string, number>();
const failures = new Map<string, string>();

const tenantKey = () => currentTenantOrNull() ?? "single";

/** Dominios de la empresa en curso: su dirección pública y sus dominios propios verificados. Nunca los de otra. */
export async function auditTarget(): Promise<AuditTarget | null> {
  if (isMultiTenant()) {
    const identity = await warmTenantIdentity();
    if (!identity?.publicHost) return null;
    return { origin: `https://${identity.publicHost}`, allowedHosts: identity.customDomains.filter((d) => d.state === "verified").map((d) => d.domain) };
  }
  const url = publicBaseUrl();
  return url ? { origin: url, allowedHosts: [] } : null;
}

/** El informe cabe en el ajuste: si no, se recortan las peticiones de cada escenario y se avisa. */
export function fitReport(report: AuditReport): string {
  let r = report;
  for (let keep = 60; JSON.stringify(r).length > MAX_STORED && keep >= 0; keep -= 10) {
    r = { ...report, scenarios: report.scenarios.map((s) => ({ ...s, cookies: s.cookies.slice(0, Math.max(keep, 10)), requests: s.requests.slice(0, keep), notes: [...s.notes, "Se ha recortado la lista para guardar el informe."] })) };
  }
  return JSON.stringify(r);
}

async function save(report: AuditReport): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  // Sensible: no se publica ni se lista su contenido en «Ajustes del sistema»
  await db.execute(sql`INSERT INTO system_settings (${sql.raw("`key`")}, value, value_type, category, label, is_sensitive)
    VALUES (${KEY}, ${fitReport(report)}, 'json', 'diagnostico', 'Última comprobación de cookies', true)
    ON DUPLICATE KEY UPDATE value = VALUES(value)`);
}

export async function lastReport(): Promise<AuditReport | null> {
  const db = await getDb();
  if (!db) return null;
  const [rows] = (await db.execute(sql`SELECT value FROM system_settings WHERE ${sql.raw("`key`")} = ${KEY} LIMIT 1`)) as unknown as [Array<{ value: string | null }>];
  try {
    return rows[0]?.value ? (JSON.parse(rows[0].value) as AuditReport) : null;
  } catch {
    return null;
  }
}

export function auditState() {
  const tenant = tenantKey();
  return { running: running?.tenant === tenant ? { startedAt: running.startedAt, done: running.done, total: running.total } : null, error: failures.get(tenant) ?? null };
}

export async function startAudit(run: typeof runCookieAudit = runCookieAudit): Promise<void> {
  const tenant = tenantKey();
  if (running) {
    if (running.tenant === tenant) return;
    throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Hay otra comprobación en marcha. Inténtalo dentro de unos minutos." });
  }
  if (Date.now() - (finishedAt.get(tenant) ?? 0) < COOLDOWN_MS) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Acabas de comprobar las cookies. Espera un minuto antes de repetir." });
  // Se reserva el turno antes de esperar nada
  const mine: Running = { tenant, startedAt: Date.now(), done: 0, total: 5 };
  running = mine;
  let target: AuditTarget | null;
  try {
    target = await auditTarget();
  } catch (e) {
    running = null;
    throw e;
  }
  if (!target) {
    running = null;
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu web aún no tiene un dominio público verificado." });
  }
  failures.delete(tenant);
  // En segundo plano: hereda el contexto de la empresa de esta petición
  void run(target, { launch: () => launchGuardedBrowser(AUDIT_PROXY_LIMITS), onProgress: (done, total) => Object.assign(mine, { done, total }) })
    .then(save)
    .catch((e) => {
      console.warn(JSON.stringify({ ctx: "CookieAudit", event: "failed", message: e instanceof Error ? e.message.slice(0, 200) : "error" }));
      failures.set(tenant, "No se ha podido completar la comprobación. Vuelve a intentarlo.");
    })
    .finally(() => {
      running = null;
      finishedAt.set(tenant, Date.now());
    });
}

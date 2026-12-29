/**
 * ES-049: auditoría persistente de las llamadas del agente MCP (tabla `mcp_agent_audit`, migración 0120).
 *
 * - Una fila por llamada a herramienta: quién (persona), con qué (cookie / token y cliente), en qué empresa, herramienta, argumentos
 *   RESUMIDOS (sin contenido de páginas ni secretos), resultado y revisiones. Nunca se guarda un token, ni siquiera su hash.
 * - Solo inserción desde la aplicación: no hay UPDATE ni DELETE de filas individuales. La única baja es la purga por caducidad
 *   (`expires_at` = fecha + 13 meses), que registra en el log operativo cuántas filas retiró.
 * - Escribir la auditoría nunca rompe la llamada del agente (fallo = línea de log y se sigue).
 */
import { and, desc, eq, gte, lt, lte, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { isMissingTable } from "./knowledge/store";
import { opsLog, scrubText } from "./_core/ops/log";
import { getRequestId } from "./_core/ops/requestContext";
import { mcpAgentAudit } from "../drizzle/mcpOauthSchema";
import type { AgentAuditEvent } from "./studioAgentTools";

/** Retención de la auditoría: 13 meses. */
export const AUDIT_RETENTION_MS = 13 * 31 * 24 * 60 * 60 * 1000;
export const AUDIT_SUMMARY_MAX = 500;
const SENSITIVE = /pass(word|wd)?|token|secret|dsn|cookie|authorization|credential|api[-_]?key|signature|hash|base64|data|contenido|content|html|body/i;

export type AuthVia = "cookie" | "bearer";
export interface AuditSource { via: AuthVia; userId?: string; tokenId?: number | null; clientId?: string | null }

export interface AuditRow {
  companyId: string;
  userId: string | null;
  tokenId: number | null;
  clientId: string | null;
  authVia: AuthVia;
  tool: string;
  kind: "read" | "write";
  slug: string | null;
  argsSummary: string | null;
  result: string;
  revBefore: string | null;
  revAfter: string | null;
  requestId: string | null;
  createdAt: number;
  expiresAt: number;
}

/**
 * Resumen de argumentos apto para auditar: solo claves y valores cortos; descarta lo sensible o voluminoso
 * (claves tipo token/secreto/contenido/base64), recorta cadenas y convierte listas y objetos en recuentos.
 */
export function summarizeArgs(args: unknown): string | null {
  if (args === null || args === undefined || typeof args !== "object") return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args as Record<string, unknown>).slice(0, 20)) {
    if (SENSITIVE.test(k)) { out[k] = "[omitido]"; continue; }
    if (typeof v === "string") out[k] = scrubText(v).slice(0, 80);
    else if (typeof v === "number" || typeof v === "boolean") out[k] = v;
    else if (Array.isArray(v)) out[k] = `[${v.length}]`;
    else if (v && typeof v === "object") out[k] = "{…}";
    else out[k] = null;
  }
  const json = JSON.stringify(out);
  return json === "{}" ? null : json.slice(0, AUDIT_SUMMARY_MAX);
}

/** Convierte el evento de la herramienta en la fila a guardar (puro, sin acceso a la BD). */
export function toAuditRow(e: AgentAuditEvent, src: AuditSource, kind: "read" | "write", requestId?: string | null): AuditRow {
  const createdAt = Number.isFinite(Date.parse(e.at)) ? Date.parse(e.at) : Date.now();
  return {
    companyId: e.tenantId.slice(0, 64),
    userId: (src.userId ?? e.actorId ?? null)?.toString().slice(0, 64) ?? null,
    tokenId: src.tokenId ?? null,
    clientId: src.clientId ? src.clientId.slice(0, 64) : null,
    authVia: src.via,
    tool: e.tool.slice(0, 60),
    kind,
    slug: e.slug ? scrubText(e.slug).slice(0, 200) : null,
    argsSummary: summarizeArgs(e.detail),
    result: e.ok ? "ok" : String(e.code ?? "ERROR").slice(0, 40),
    revBefore: e.revBefore ? e.revBefore.slice(0, 64) : null,
    revAfter: e.revAfter ? e.revAfter.slice(0, 64) : null,
    requestId: (requestId ?? null)?.slice(0, 64) ?? null,
    createdAt,
    expiresAt: createdAt + AUDIT_RETENTION_MS,
  };
}

export interface AuditFilter { from?: number; to?: number; userId?: string; tool?: string; result?: string; limit?: number; beforeId?: number }
export interface AuditRepo {
  insert(row: AuditRow): Promise<void>;
  /** Siempre acotada a UNA empresa. */
  list(companyId: string, f: AuditFilter): Promise<Array<AuditRow & { id: number }>>;
  purgeExpired(now: number): Promise<number>;
}

/** Ventana de consulta: nunca más allá de la retención. */
export function clampWindow(f: AuditFilter, now: number): { from: number; to: number } {
  const floor = now - AUDIT_RETENTION_MS;
  return { from: Math.max(f.from ?? floor, floor), to: Math.min(f.to ?? now, now) };
}

export const sqlAuditRepo: AuditRepo = {
  async insert(row) {
    const db = await getDb();
    if (!db) return;
    await db.insert(mcpAgentAudit).values(row);
  },
  async list(companyId, f) {
    const db = await getDb();
    if (!db) return [];
    const w: SQL[] = [eq(mcpAgentAudit.companyId, companyId)];
    const { from, to } = clampWindow(f, Date.now());
    w.push(gte(mcpAgentAudit.createdAt, from), lte(mcpAgentAudit.createdAt, to));
    if (f.userId) w.push(eq(mcpAgentAudit.userId, f.userId));
    if (f.tool) w.push(eq(mcpAgentAudit.tool, f.tool));
    if (f.result) w.push(eq(mcpAgentAudit.result, f.result));
    if (f.beforeId) w.push(lt(mcpAgentAudit.id, f.beforeId));
    try {
      const rows = await db.select().from(mcpAgentAudit).where(and(...w)).orderBy(desc(mcpAgentAudit.id)).limit(Math.min(Math.max(f.limit ?? 100, 1), 500));
      return rows.map((r) => ({ ...r, authVia: r.authVia as AuthVia, kind: r.kind as "read" | "write" }));
    } catch (e) {
      if (isMissingTable(e)) return [];
      throw e;
    }
  },
  async purgeExpired(now) {
    const db = await getDb();
    if (!db) return 0;
    try {
      const res = (await db.delete(mcpAgentAudit).where(lt(mcpAgentAudit.expiresAt, now))) as unknown as [{ affectedRows?: number }];
      return Number(res?.[0]?.affectedRows ?? 0);
    } catch (e) {
      if (isMissingTable(e)) return 0;
      throw e;
    }
  },
};

let lastPurge = 0;
/** Purga oportunista (como mucho una vez por hora y proceso); registra en el log operativo lo retirado. */
export async function maybePurge(repo: AuditRepo, now: number): Promise<void> {
  if (now - lastPurge < 3_600_000) return;
  lastPurge = now;
  const n = await repo.purgeExpired(now);
  if (n > 0) opsLog("info", "McpAudit", "purged", { rows: n });
}
/** Solo para pruebas. */
export function resetPurgeClock(): void { lastPurge = 0; }

/**
 * Guarda el evento sin esperar y sin lanzar nunca. `kindOf` resuelve si la herramienta lee o escribe.
 * Devuelve la promesa solo para que las pruebas puedan esperarla.
 */
export function recordAgentAudit(e: AgentAuditEvent, src: AuditSource, kindOf: (tool: string) => "read" | "write", repo: AuditRepo = sqlAuditRepo): Promise<void> {
  return (async () => {
    try {
      await repo.insert(toAuditRow(e, src, kindOf(e.tool), getRequestId()));
      await maybePurge(repo, Date.now());
    } catch (err) {
      if (!isMissingTable(err)) opsLog("warn", "McpAudit", "insert_failed", { error: err instanceof Error ? err.name : "error" });
    }
  })();
}

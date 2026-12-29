/**
 * ES-049 F3: autenticación por TOKEN (Authorization: Bearer) del endpoint MCP, además de la cookie (que no cambia).
 *
 * El token solo LIMITA: lo que puede hacer la conexión = scopes del token ∩ permisos ACTUALES de la persona ∩ licencia ∩ interruptores,
 * recalculado en CADA llamada (el token no lleva permisos; cambiar el rol, quitar la licencia, desactivar a la persona, revocar la
 * conexión o apagar el interruptor surten efecto en la siguiente petición).
 *
 * Aislamiento: la empresa sale del servidor (tenant resuelto por el Host) y del token (`company_id`); si no coinciden, 403 y rastro de auditoría.
 * El token está ligado al recurso (audiencia) de ESA empresa: un token emitido para otra URL no vale.
 * Apagado (interruptor de empresa o MCP_OAUTH_DISABLED): el bearer se rechaza con 401 SIN anunciar metadata (que está en 404).
 */
import type { Request } from "express";
import { eq } from "drizzle-orm";
import { getTenantIdOrDefault } from "./_core/tenant";
import { opsLog } from "./_core/ops/log";
import type { TrpcContext } from "./_core/context";
import { isMcpGloballyDisabled, isMcpOauthEnabled, sqlSettingsRepo, DEFAULT_SETTINGS, type McpSettingsRepo } from "./mcpAgentConfig";
import { sha256Hex, sqlOauthStore, type McpOauthStore } from "./mcpOauthStore";
import { issuerFor, protectedResourceMetadataUrl, resourceFor } from "./mcpOauthUrls";
import { recordAgentAudit } from "./mcpAgentAudit";
import { SCOPES } from "./mcpOauthScopes";

export const BEARER_PER_TOKEN_LIMIT = 120;
export const BEARER_PER_COMPANY_LIMIT = 600;
const MAX_TOKEN_LEN = 200;

/** Ventana deslizante por clave (memoria del proceso; con varias instancias el tope efectivo es por instancia: ver documentación). */
export class SlidingWindow {
  private hits = new Map<string, number[]>();
  constructor(private readonly windowMs = 60_000, private readonly maxKeys = 5000) {}
  take(key: string, max: number, now: number): { ok: boolean; retryAfterSec: number } {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length >= max) { this.hits.set(key, list); return { ok: false, retryAfterSec: Math.max(1, Math.ceil((this.windowMs - (now - list[0])) / 1000)) }; }
    list.push(now);
    this.hits.set(key, list);
    if (this.hits.size > this.maxKeys) { const first = this.hits.keys().next().value; if (first !== undefined) this.hits.delete(first); }
    return { ok: true, retryAfterSec: 0 };
  }
}
const sharedWindow = new SlidingWindow();

export interface BearerPrincipal { user: NonNullable<TrpcContext["user"]>; corporate: TrpcContext["corporate"] }
export interface BearerDeps {
  store?: McpOauthStore;
  settings?: McpSettingsRepo;
  /** Persona del token HOY (null = ya no puede: desactivada, sesiones revocadas, sin capacidades…). */
  principal?: (userId: string, tokenCreatedAt: number) => Promise<BearerPrincipal | null>;
  companyId?: () => string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  window?: SlidingWindow;
  limits?: { perToken: number; perCompany: number };
}

export type BearerFailure = { ok: false; status: 401 | 403 | 429 | 503; error?: "invalid_token" | "insufficient_scope"; message: string; retryAfterSec?: number; advertise: boolean };
export type BearerSuccess = { ok: true; user: BearerPrincipal["user"]; corporate: BearerPrincipal["corporate"]; mcpAuth: NonNullable<TrpcContext["mcpAuth"]> };
export type BearerResult = BearerFailure | BearerSuccess;

export const bearerFrom = (req: Pick<Request, "headers">): string | null => {
  const h = String(req.headers.authorization ?? "");
  if (!/^Bearer\b/i.test(h)) return null;
  return h.replace(/^Bearer\s*/i, "").trim();
};

/** Valor de `WWW-Authenticate` (RFC 9728): apunta a la metadata del recurso de ESTA empresa. */
export function challengeHeader(req: Pick<Request, "protocol" | "get">, env: Record<string, string | undefined> = process.env, error?: "invalid_token" | "insufficient_scope"): string {
  const base = `Bearer resource_metadata="${protectedResourceMetadataUrl(issuerFor(req, env))}"`;
  return `${base}${error ? `, error="${error}"` : ""}, scope="studio:read studio:edit"`;
}

/** ¿Debe anunciarse OAuth (metadata) en un 401? Solo si está encendido para esta empresa. */
export async function oauthAdvertised(deps: BearerDeps = {}): Promise<boolean> {
  const env = deps.env ?? process.env;
  const companyId = (deps.companyId ?? getTenantIdOrDefault)();
  if (companyId === "unresolved" || isMcpGloballyDisabled(env)) return false;
  return isMcpOauthEnabled(companyId, deps.settings ?? sqlSettingsRepo, env);
}

export async function authenticateBearer(req: Pick<Request, "headers" | "protocol" | "get">, deps: BearerDeps = {}): Promise<BearerResult> {
  const env = deps.env ?? process.env;
  const now = (deps.now ?? Date.now)();
  const store = deps.store ?? sqlOauthStore;
  const settingsRepo = deps.settings ?? sqlSettingsRepo;
  const companyId = (deps.companyId ?? getTenantIdOrDefault)();
  // Apagado: 401 sin anunciar nada
  if (companyId === "unresolved" || isMcpGloballyDisabled(env) || !(await isMcpOauthEnabled(companyId, settingsRepo, env))) {
    return { ok: false, status: 401, message: "Conexión de agentes no disponible.", advertise: false };
  }
  const invalid = (message = "Token no válido, caducado o revocado."): BearerFailure => ({ ok: false, status: 401, error: "invalid_token", message, advertise: true });
  const token = bearerFrom(req);
  if (!token || token.length > MAX_TOKEN_LEN) return invalid();
  let row;
  try {
    row = await store.findToken(companyId, sha256Hex(token));
  } catch {
    return { ok: false, status: 503, message: "No se pudo comprobar el token. Reintenta.", advertise: false };
  }
  if (!row || row.kind !== "access" || row.revokedAt != null || row.expiresAt <= now) return invalid();
  if (row.companyId !== companyId) {
    opsLog("warn", "McpBearer", "cross_company_token", { tenant: companyId, actor: row.userId });
    void recordAgentAudit({ at: new Date(now).toISOString(), tenantId: companyId, actorId: row.userId, tool: "(autenticacion)", ok: false, code: "EMPRESA_CRUZADA" as never }, { via: "bearer", userId: row.userId, tokenId: row.id, clientId: row.clientId }, () => "read");
    return { ok: false, status: 403, message: "El token no pertenece a esta empresa.", advertise: true };
  }
  // Audiencia: el recurso del token debe ser el MCP de ESTA empresa (mismo host)
  if (row.resource !== resourceFor(issuerFor(req, env))) return invalid("Token emitido para otro recurso.");
  const limits = deps.limits ?? { perToken: BEARER_PER_TOKEN_LIMIT, perCompany: BEARER_PER_COMPANY_LIMIT };
  const win = deps.window ?? sharedWindow;
  for (const [key, max] of [[`t:${companyId}:${row.id}`, limits.perToken], [`c:${companyId}`, limits.perCompany]] as const) {
    const lim = win.take(key, max, now);
    if (!lim.ok) return { ok: false, status: 429, message: "Demasiadas solicitudes. Espera un momento.", retryAfterSec: lim.retryAfterSec, advertise: false };
  }
  // Cliente deshabilitado = conexión muerta
  const client = await store.getClient(companyId, row.clientId).catch(() => null);
  if (!client || client.disabledAt) return invalid();
  let principal: BearerPrincipal | null;
  try {
    // Las sesiones revocadas de la persona invalidan la conexión entera: se compara con el INICIO de la familia (la primera autorización)
    principal = await (deps.principal ?? defaultPrincipal)(row.userId, (await store.familyStart(companyId, row.familyId)) ?? row.createdAt);
  } catch {
    return { ok: false, status: 503, message: "No se pudo comprobar tu usuario. Reintenta.", advertise: false };
  }
  if (!principal) return invalid("La persona que autorizó la conexión ya no tiene acceso.");
  const cfg = (await settingsRepo.get(companyId).catch(() => null)) ?? DEFAULT_SETTINGS(companyId);
  void store.touchToken(companyId, row.id, now).catch(() => undefined);
  const scopes = row.scopes.filter((s) => (SCOPES as readonly string[]).includes(s));
  return { ok: true, user: principal.user, corporate: principal.corporate, mcpAuth: { tokenId: row.id, clientId: row.clientId, userId: row.userId, companyId, scopes, adminToolsEnabled: cfg.adminToolsEnabled } };
}

/** Producción: la persona sigue activa y no cerró sesiones DESPUÉS de iniciarse la conexión. Sin base de datos = false (fail-closed). */
export async function defaultSessionValid(userId: string, familyStart: number): Promise<boolean> {
  const [{ getDb }, { users }] = await Promise.all([import("./db"), import("../drizzle/schema")]);
  const db = await getDb();
  const id = Number(userId);
  if (!db || !Number.isInteger(id)) return false;
  const user = (await db.select().from(users).where(eq(users.id, id)).limit(1))[0];
  if (!user || !user.isActive) return false;
  return !(user.sessionsRevokedAt && user.sessionsRevokedAt.getTime() > familyStart);
}

/**
 * Persona de producción: usuario activo y con sesiones no revocadas DESPUÉS de emitir el token. En una empresa interna (corporativa)
 * las capacidades son las VIGENTES del plano de control (sin cookie): sin respuesta fiable no se publica ni se administra (fail-closed).
 */
export async function defaultPrincipal(userId: string, tokenCreatedAt: number): Promise<BearerPrincipal | null> {
  const [{ getDb }, { users }, { isCorporateInternal }, { effectiveSessionCaps }, { CORPORATE_CAPABILITIES }] = await Promise.all([
    import("./db"), import("../drizzle/schema"), import("./_core/licenseClass/access"), import("./_core/corporate/currentCaps"), import("./internalTenants/capabilities"),
  ]);
  const { controlPlaneConfigured } = await import("./_core/corporate/currentCaps");
  const db = await getDb();
  const id = Number(userId);
  if (!db || !Number.isInteger(id)) return null;
  const user = (await db.select().from(users).where(eq(users.id, id)).limit(1))[0];
  if (!user || !user.isActive) return null;
  if (user.sessionsRevokedAt && user.sessionsRevokedAt.getTime() > tokenCreatedAt) return null;
  let corporate: BearerPrincipal["corporate"] = null;
  if (await isCorporateInternal()) {
    if (!user.email) return null;
    // Sin plano de control UTILIZABLE (no configurado o URL no válida) no hay forma de comprobar capacidades vigentes: sin cookie, fail-closed
    if (!controlPlaneConfigured()) return { user, corporate: { caps: new Set(), verified: false } };
    // `issuedAtMs: 0`: no hay cookie reciente en la que confiar durante una caída del plano de control. Con él caído y SIN respuesta conocida
    // (caché), el conjunto es VACÍO (nada de leer ni editar); con una respuesta conocida y no demasiado vieja se usa esa, sin publicar ni administrar.
    corporate = await effectiveSessionCaps({ tenant: getTenantIdOrDefault(), email: user.email, cookieCaps: new Set(CORPORATE_CAPABILITIES), issuedAtMs: 0 });
  }
  return { user, corporate };
}

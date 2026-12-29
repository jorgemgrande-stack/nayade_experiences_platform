/**
 * ES-049: gestión HUMANA de la conexión de agentes de IA (principio P0: lo que hace la IA lo puede ver y revocar una persona).
 * Todo exige nivel `admin` de Studio (`studio.admin` en sesión corporativa; permiso de administración del panel en el resto):
 * ver `studioLevelFor("mcpConnections.*")`. La empresa es la del contexto del servidor; ningún procedimiento la recibe.
 * Las rutas OAuth y las herramientas MCP NO pueden llamar a estos procedimientos.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, protectedProcedure, router } from "../_core/trpc";
import { getTenantIdOrDefault } from "../_core/tenant";
import { opsLog } from "../_core/ops/log";
import { DEFAULT_SETTINGS, isMcpGloballyDisabled, McpNotInstalled, sqlSettingsRepo, type McpSettingsRepo } from "../mcpAgentConfig";
import { AUDIT_RETENTION_MS, clampWindow, sqlAuditRepo, type AuditRepo } from "../mcpAgentAudit";
import { sqlOauthStore, type McpOauthStore } from "../mcpOauthStore";
import { connectorSetupInfo, issuerFor } from "../mcpOauthUrls";
import { DEFAULT_SCOPES, SCOPES } from "../mcpOauthScopes";

export interface McpConnectionsDeps { settings: McpSettingsRepo; audit: AuditRepo; oauth?: McpOauthStore; now: () => number }
const defaults: McpConnectionsDeps = { settings: sqlSettingsRepo, audit: sqlAuditRepo, oauth: sqlOauthStore, now: () => Date.now() };

const listInput = z.object({
  from: z.number().int().optional(),
  to: z.number().int().optional(),
  userId: z.string().max(64).optional(),
  tool: z.string().max(60).optional(),
  result: z.string().max(40).optional(),
  beforeId: z.number().int().positive().optional(),
  limit: z.number().int().min(1).max(500).optional(),
}).strict();

/** Identificador de conexión = `family_id` (32 hex): no cambia cuando el refresh rota. */
const connectionId = z.string().regex(/^[0-9a-f]{32}$/);
const actorOf = (ctx: { user: { id: unknown } | null }) => String(ctx.user?.id ?? "?");

/** Lógica compartida con las pruebas (sin tRPC). */
export function buildMcpConnections(deps: McpConnectionsDeps) {
  return {
    /** `issuer` = origen del Host de la petición (el de la empresa); con él se derivan las URLs del conector. */
    async settings(companyId: string, issuer?: string) {
      const s = (await deps.settings.get(companyId)) ?? DEFAULT_SETTINGS(companyId);
      return {
        oauthEnabled: s.oauthEnabled, adminToolsEnabled: s.adminToolsEnabled, updatedAt: s.updatedAt,
        /** `true` si el corte global `MCP_OAUTH_DISABLED` está activo: aunque la empresa lo encienda, no funciona. */
        globalDisabled: isMcpGloballyDisabled(), retentionMonths: 13,
        scopes: { supported: [...SCOPES], defaults: [...DEFAULT_SCOPES] },
        connector: issuer ? connectorSetupInfo(issuer) : null,
      };
    },
    async update(companyId: string, patch: { oauthEnabled?: boolean; adminToolsEnabled?: boolean }, by: string) {
      try {
        const s = await deps.settings.upsert(companyId, patch, by, deps.now());
        opsLog("info", "McpConnections", "settings_changed", { tenant: companyId, actor: by, oauthEnabled: s.oauthEnabled, adminToolsEnabled: s.adminToolsEnabled });
        return { oauthEnabled: s.oauthEnabled, adminToolsEnabled: s.adminToolsEnabled, updatedAt: s.updatedAt };
      } catch (e) {
        if (e instanceof McpNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
        throw e;
      }
    },
    /** Conexiones vivas de la empresa (una por autorización: familia de tokens). El `id` es el de la familia: estable al rotar el refresh. Nunca devuelve tokens ni hashes. */
    async connections(companyId: string, onlyUserId?: string) {
      const oauth = deps.oauth ?? sqlOauthStore;
      const rows = await oauth.listActive(companyId, deps.now(), onlyUserId);
      const out = [];
      for (const r of rows) {
        const c = await oauth.getClient(companyId, r.clientId);
        out.push({ id: r.familyId, clientName: c?.clientName ?? null, userId: r.userId, scopes: r.scopes, createdAt: r.createdAt, lastRefreshedAt: r.lastUsedAt, expiresAt: r.expiresAt });
      }
      return out;
    },
    /** Revoca una conexión (toda su familia de tokens): el agente pierde el acceso en su siguiente llamada. */
    async revoke(companyId: string, id: string, by: string) {
      const oauth = deps.oauth ?? sqlOauthStore;
      const row = (await oauth.listActive(companyId, deps.now())).find((r) => r.familyId === id);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Conexión no encontrada o ya revocada." });
      await oauth.revokeFamily(companyId, row.familyId, "revoked_by_admin", deps.now());
      opsLog("info", "McpConnections", "revoked", { tenant: companyId, actor: by, connectionUser: row.userId, client: row.clientId });
      return { revoked: 1 };
    },
    /** Una persona revoca SU conexión (equivalencia P0): solo si la conexión es suya. Nunca revela si la de otra persona existe. */
    async revokeMine(companyId: string, id: string, userId: string) {
      const oauth = deps.oauth ?? sqlOauthStore;
      const row = (await oauth.listActive(companyId, deps.now(), userId)).find((r) => r.familyId === id && r.userId === userId);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Conexión no encontrada o ya revocada." });
      await oauth.revokeFamily(companyId, row.familyId, "revoked_by_user", deps.now());
      opsLog("info", "McpConnections", "revoked_mine", { tenant: companyId, actor: userId, client: row.clientId });
      return { revoked: 1 };
    },
    async revokeAll(companyId: string, by: string) {
      const oauth = deps.oauth ?? sqlOauthStore;
      const rows = await oauth.listActive(companyId, deps.now());
      for (const r of rows) await oauth.revokeFamily(companyId, r.familyId, "revoked_by_admin", deps.now());
      opsLog("info", "McpConnections", "revoked_all", { tenant: companyId, actor: by, count: rows.length });
      return { revoked: rows.length };
    },
    async auditList(companyId: string, f: z.infer<typeof listInput>) {
      const win = clampWindow(f, deps.now());
      const rows = await deps.audit.list(companyId, { ...f, ...win });
      return { retentionMs: AUDIT_RETENTION_MS, ...win, rows: rows.map((r) => ({ id: r.id, createdAt: r.createdAt, userId: r.userId, clientId: r.clientId, authVia: r.authVia, tool: r.tool, kind: r.kind, slug: r.slug, argsSummary: r.argsSummary, result: r.result, revBefore: r.revBefore, revAfter: r.revAfter })) };
    },
  };
}

export function createMcpConnectionsRouter(deps: McpConnectionsDeps = defaults) {
  const svc = buildMcpConnections(deps);
  return router({
    /** Estado del interruptor de la empresa y del corte global. */
    settings: adminProcedure.query(({ ctx }) => svc.settings(getTenantIdOrDefault(), ctx.req ? issuerFor(ctx.req) : undefined)),
    /** Enciende o apaga la conexión OAuth de agentes para la empresa. Apagar corta los bearer al instante (no borra conexiones). */
    setEnabled: adminProcedure.input(z.object({ enabled: z.boolean() }).strict()).mutation(({ input, ctx }) => svc.update(getTenantIdOrDefault(), { oauthEnabled: input.enabled }, actorOf(ctx))),
    /** Permite (o no) que los agentes usen herramientas de nivel «admin». Desactivado por defecto. */
    setAdminTools: adminProcedure.input(z.object({ enabled: z.boolean() }).strict()).mutation(({ input, ctx }) => svc.update(getTenantIdOrDefault(), { adminToolsEnabled: input.enabled }, actorOf(ctx))),
    /** Conexiones de agentes de IA activas de la empresa (equivalencia P0: lo que ve y puede revocar una persona). */
    connections: adminProcedure.query(() => svc.connections(getTenantIdOrDefault())),
    revoke: adminProcedure.input(z.object({ id: connectionId }).strict()).mutation(({ input, ctx }) => svc.revoke(getTenantIdOrDefault(), input.id, actorOf(ctx))),
    /** Mis conexiones: cualquier persona autenticada ve (y revoca) SOLO las suyas, sin ser administradora. La licencia la exige el guardián de ruta. */
    myConnections: protectedProcedure.query(({ ctx }) => svc.connections(getTenantIdOrDefault(), actorOf(ctx))),
    revokeMine: protectedProcedure.input(z.object({ id: connectionId }).strict()).mutation(({ input, ctx }) => svc.revokeMine(getTenantIdOrDefault(), input.id, actorOf(ctx))),
    revokeAll: adminProcedure.mutation(({ ctx }) => svc.revokeAll(getTenantIdOrDefault(), actorOf(ctx))),
    /** Registro de operaciones de agentes de la empresa (ventana máxima de 13 meses). */
    auditList: adminProcedure.input(listInput.default({})).query(({ input }) => svc.auditList(getTenantIdOrDefault(), input)),
  });
}

export const mcpConnectionsRouter = createMcpConnectionsRouter();

/**
 * Elephant Studio ES-049: herramientas para agentes de IA, expuestas por tRPC (uso interno y pruebas) y reutilizadas por el endpoint MCP
 * (`server/studioAgentRoute.ts`). Mismo cauce de autenticación y permisos que el resto de `cms.*`: sesión, rol de panel o capacidades
 * corporativas (`studioPermissions.ts`: `studioAgent.*` = edición como mínimo; publicar lo exige además cada herramienta de publicación).
 * La empresa es la del contexto del servidor: ningún procedimiento ni herramienta recibe una empresa.
 */
import { z } from "zod";
import { adminProcedure, router } from "../_core/trpc";
import { getTenantIdOrDefault } from "../_core/tenant";
import { opsLog } from "../_core/ops/log";
import { corporateAgentAllow } from "../internalTenants/studioPermissions";
import type { TrpcContext } from "../_core/context";
import { recordAgentAudit, type AuditSource } from "../mcpAgentAudit";
import { executeTool, findTool, sharedHistory, sharedLimiter, toolCatalog, type AgentAuditEvent, type AgentToolContext } from "../studioAgentTools";

/** Registro de auditoría: línea estructurada por llamada (sin contenido de páginas ni secretos; correos enmascarados por `opsLog`). */
export function auditToLog(e: AgentAuditEvent): void {
  opsLog(e.ok ? "info" : "warn", "StudioAgent", e.ok ? "tool_ok" : "tool_rejected", { tenant: e.tenantId, actor: e.actorId, tool: e.tool, slug: e.slug, code: e.code, revBefore: e.revBefore, revAfter: e.revAfter, ...(e.detail ?? {}) });
}

/** Contexto de herramientas a partir de la sesión autenticada (solo lo decide el servidor). */
/** Scope del token → nivel de herramienta. `studio:edit` no incluye publicar ni administrar; `studio:admin` además exige el ajuste de empresa. */
export function scopeAllowsLevel(auth: NonNullable<TrpcContext["mcpAuth"]>, level: "read" | "edit" | "publish" | "admin"): boolean {
  const has = (s: string) => auth.scopes.includes(s);
  if (level === "read") return has("studio:read") || has("studio:edit");
  if (level === "edit") return has("studio:edit");
  if (level === "publish") return has("studio:publish");
  return has("studio:admin") && auth.adminToolsEnabled;
}

export async function agentContextFor(ctx: TrpcContext & { user: NonNullable<TrpcContext["user"]> }, sourceIn?: AuditSource): Promise<AgentToolContext> {
  const mcp = ctx.mcpAuth ?? null;
  const source: AuditSource = sourceIn ?? (mcp ? { via: "bearer", tokenId: mcp.tokenId, clientId: mcp.clientId } : { via: "cookie" });
  const { pageBuilderPort } = await import("../studioAgentPort");
  const corp = ctx.corporate;
  return {
    tenantId: getTenantIdOrDefault(),
    actor: { id: String(ctx.user.id), name: ctx.user.name ?? ctx.user.email ?? `usuario ${ctx.user.id}` },
    // Sesión corporativa: capacidad firmada del nivel (edit / publish / admin); con el estado de permisos sin verificar solo se edita.
    // Resto: el procedimiento ya exigió el permiso de administración del panel, el mismo que usan `cms.publishPage` e `integrations.themeSave`
    allow: (level) => corporateAgentAllow(corp, level),
    port: await pageBuilderPort(),
    // Línea de log + fila persistente en `mcp_agent_audit` (sin esperar y sin romper la llamada si falla)
    ...(mcp ? { scopeAllows: (level) => scopeAllowsLevel(mcp, level) } : {}),
    audit: (e) => { auditToLog(e); void recordAgentAudit(e, { ...source, userId: String(ctx.user.id) }, (tool) => (findTool(tool)?.kind === "write" ? "write" : "read")); },
    now: () => Date.now(),
    limiter: sharedLimiter,
    history: sharedHistory,
  };
}

const call = z.object({ name: z.string().min(1).max(60), args: z.record(z.string(), z.unknown()).default({}) }).strict();

export const studioAgentRouter = router({
  /** Catálogo de herramientas (nombre, descripción, nivel, esquema de entrada). */
  tools: adminProcedure.query(({ ctx }) => ({ herramientas: ctx.mcpAuth ? toolCatalog().filter((t) => scopeAllowsLevel(ctx.mcpAuth!, t.level)) : toolCatalog() })),
  /** Ejecuta una herramienta de LECTURA (disponible también para el rol de solo lectura). */
  read: adminProcedure.input(call).query(async ({ input, ctx }) => {
    const def = findTool(input.name);
    if (def && def.kind !== "read") return { ok: false as const, error: { codigo: "ENTRADA_NO_VALIDA" as const, mensaje: `«${input.name}» modifica datos: se ejecuta con la vía de escritura.` } };
    return executeTool(await agentContextFor(ctx), input.name, input.args);
  }),
  /** Ejecuta una herramienta de ESCRITURA (el rol de solo lectura queda bloqueado por la guarda global de mutaciones). */
  write: adminProcedure.input(call).mutation(async ({ input, ctx }) => {
    const def = findTool(input.name);
    if (def && def.kind !== "write") return { ok: false as const, error: { codigo: "ENTRADA_NO_VALIDA" as const, mensaje: `«${input.name}» es de lectura: se ejecuta con la vía de lectura.` } };
    return executeTool(await agentContextFor(ctx), input.name, input.args);
  }),
});

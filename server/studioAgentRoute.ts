/**
 * Elephant Studio ES-049: endpoint MCP (Streamable HTTP, solo POST con respuesta JSON) en `POST /api/studio/agent/mcp`.
 *
 * Autenticación: la MISMA de la plataforma (la sesión de quien llama, igual que `/api/trpc` y las subidas). No hay claves ni credenciales
 * nuevas: un agente actúa con la sesión de una persona autorizada y con SUS permisos. Cada llamada atraviesa el mismo `createContext` y los
 * mismos procedimientos tRPC (`studioAgent.*`), con lo que valen la guarda corporativa, el rol de solo lectura y el control de acceso del panel.
 */
import { Router, type Request, type Response } from "express";
import { TRPCError } from "@trpc/server";
import { handleMcpMessage } from "./studioAgentMcp";
import { sameSiteRequest } from "./_core/studioFormsSubmit";
import { findTool } from "./studioAgentTools";

export const MCP_PATH = "/api/studio/agent/mcp";
const MAX_BODY_CHARS = 400_000;

const rpcError = (res: Response, status: number, code: number, message: string) => res.status(status).json({ jsonrpc: "2.0", id: null, error: { code, message } });

export function createStudioAgentRouter(): Router {
  const r = Router();
  r.all(MCP_PATH, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return rpcError(res, 405, -32000, "Solo se admite POST."); }
    if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return rpcError(res, 415, -32000, "El contenido debe ser application/json.");
    // Defensa frente a peticiones de otra web con la sesión del navegador: si llega Origin, debe ser el propio sitio
    if (!sameSiteRequest({ origin: req.headers.origin as string | undefined, referer: req.headers.referer as string | undefined, hosts: [req.headers.host, req.headers["x-forwarded-host"] as string | undefined] })) return rpcError(res, 403, -32000, "Origen no permitido.");
    if (JSON.stringify(req.body ?? null).length > MAX_BODY_CHARS) return rpcError(res, 413, -32000, "Petición demasiado grande.");
    if (Array.isArray(req.body)) return rpcError(res, 400, -32600, "No se admiten lotes JSON-RPC: envía un mensaje por petición.");
    try {
      const { createContext } = await import("./_core/context");
      const ctx = await createContext({ req, res } as never);
      if (!ctx.user) return rpcError(res, ctx.authUnavailable ? 503 : 401, -32001, ctx.authUnavailable ? "No se pudo comprobar la sesión. Reintenta." : "No autenticado: inicia sesión con una cuenta autorizada de Studio.");
      const { appRouter } = await import("./routers");
      const caller = appRouter.createCaller(ctx);
      const out = await handleMcpMessage(req.body, {
        catalog: async () => (await caller.studioAgent.tools()).herramientas,
        execute: async (name, args) => {
          try {
            const def = findTool(name);
            return def?.kind === "read" ? await caller.studioAgent.read({ name, args }) : await caller.studioAgent.write({ name, args });
          } catch (e) {
            if (e instanceof TRPCError && (e.code === "FORBIDDEN" || e.code === "UNAUTHORIZED")) return { ok: false as const, error: { codigo: "PERMISO_DENEGADO", mensaje: e.message } };
            throw e;
          }
        },
      });
      if (out === null) return res.status(202).end();
      return res.json(out);
    } catch (e) {
      console.error(JSON.stringify({ ctx: "StudioAgent", event: "mcp_failed", error: e instanceof Error ? e.name : "error" }));
      return rpcError(res, 500, -32603, "Error interno.");
    }
  });
  return r;
}

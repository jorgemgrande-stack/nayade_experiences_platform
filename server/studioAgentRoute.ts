/**
 * Elephant Studio ES-049: endpoint MCP (Streamable HTTP, solo POST con respuesta JSON) en `POST /api/studio/agent/mcp`.
 *
 * Autenticación: la MISMA de la plataforma (la sesión de quien llama, igual que `/api/trpc` y las subidas). No hay claves ni credenciales
 * nuevas: un agente actúa con la sesión de una persona autorizada y con SUS permisos. Cada llamada atraviesa el mismo `createContext` y los
 * mismos procedimientos tRPC (`studioAgent.*`), con lo que valen la guarda corporativa, el rol de solo lectura y el control de acceso del panel.
 *
 * Licencia: `createCaller` no pasa por los guardianes de `/api/trpc`, así que esta ruta ejecuta los MISMOS guardianes (`moduleRouteGuard` y
 * `capabilityRouteGuard`, con su mapa: `studioAgent` → `cms-editor`) sobre una petición equivalente: lectura = `GET /api/trpc/studioAgent.read`,
 * escritura = `POST /api/trpc/studioAgent.write`. Sin capacidad, módulo desactivado o en solo lectura no se edita ni se publica.
 * Frecuencia: tope por IP en esta ruta (además del límite por persona de las herramientas).
 *
 * ES-049 F3: además de la cookie acepta `Authorization: Bearer` (token OAuth de agente, ver `mcpBearerAuth.ts`), solo si la conexión está
 * encendida para la empresa. Con bearer, la persona y sus permisos se resuelven desde el token en CADA llamada y el token solo limita
 * (scopes). La vía de cookie es la de siempre. Transporte: Streamable HTTP sin estado (POST con respuesta JSON); GET/DELETE → 405
 * (la especificación lo permite si no se ofrece flujo SSE).
 */
import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import rateLimit from "express-rate-limit";
import { TRPCError } from "@trpc/server";
import { handleMcpMessage } from "./studioAgentMcp";
import { sameSiteRequest } from "./_core/studioFormsSubmit";
import { findTool } from "./studioAgentTools";
import { authenticateBearer, bearerFrom, challengeHeader, oauthAdvertised, type BearerDeps } from "./mcpBearerAuth";

export const MCP_PATH = "/api/studio/agent/mcp";
const MAX_BODY_CHARS = 400_000;
/** Peticiones por minuto y dirección IP en la ruta MCP. */
export const MCP_IP_LIMIT = 120;

export type GateDenial = { ok: false; status: number; codigo: "SIN_LICENCIA" | "SOLO_LECTURA" | "LICENCIA_NO_VERIFICABLE"; mensaje: string };
export type GateResult = { ok: true } | GateDenial;

/**
 * Pasa una petición equivalente a la de tRPC por los guardianes de licencia reales y devuelve su decisión. No duplica reglas: lo que
 * deniegue `/api/trpc` para `studioAgent.*` lo deniega también la vía MCP.
 */
export async function licenseGate(kind: "read" | "write", guards: RequestHandler[]): Promise<GateResult> {
  const req = { url: `/api/trpc/studioAgent.${kind}`, method: kind === "read" ? "GET" : "POST", headers: {} } as unknown as Request;
  for (const guard of guards) {
    let denial: { status: number; body: any } | null = null;
    let passed = false;
    await new Promise<void>((resolve) => {
      const res: any = {
        status(n: number) { denial = { status: n, body: null }; return res; },
        json(body: unknown) { denial = { status: denial?.status ?? 200, body }; resolve(); return res; },
      };
      Promise.resolve(guard(req, res as Response, () => { passed = true; resolve(); })).catch(() => resolve());
    });
    if (passed) continue;
    const d = denial as { status: number; body: any } | null;
    if (!d) return { ok: false, status: 503, codigo: "LICENCIA_NO_VERIFICABLE", mensaje: "No se pudo verificar la licencia." };
    const data = d?.body?.error?.json?.data ?? {};
    const message: string = d?.body?.error?.json?.message ?? "Acceso no permitido por la licencia.";
    if (d?.status === 503) return { ok: false, status: 503, codigo: "LICENCIA_NO_VERIFICABLE", mensaje: message };
    return { ok: false, status: 403, codigo: data.status === "read_only" || data.status === "expired" ? "SOLO_LECTURA" : "SIN_LICENCIA", mensaje: message };
  }
  return { ok: true };
}

const rpcError = (res: Response, status: number, code: number, message: string) => res.status(status).json({ jsonrpc: "2.0", id: null, error: { code, message } });

export interface StudioAgentRouteDeps {
  /** Contexto autenticado de la petición (por defecto, el de tRPC). */
  context?: (req: Request, res: Response) => Promise<{ user: unknown; authUnavailable?: unknown }>;
  /** Cliente tRPC del contexto (por defecto, el `appRouter` real). */
  caller?: (ctx: any) => Promise<{ studioAgent: { tools: () => Promise<{ herramientas: any[] }>; read: (i: { name: string; args: Record<string, unknown> }) => Promise<any>; write: (i: { name: string; args: Record<string, unknown> }) => Promise<any> } }>;
  /** Guardianes de licencia (por defecto, los de `/api/trpc`). */
  guards?: () => Promise<RequestHandler[]>;
  ipLimit?: number;
  /** Dependencias de la autenticación por token (pruebas); por defecto, las reales. */
  bearer?: BearerDeps;
}

async function defaultGuards(): Promise<RequestHandler[]> {
  const [{ moduleRouteGuard }, { getModuleAccess }, { capabilityRouteGuard }, { getCapabilityAccess }] = await Promise.all([
    import("./_core/modules/routeGuard"), import("./_core/modules/runtime"), import("./_core/capabilities/routeGuard"), import("./_core/capabilities/access"),
  ]);
  return [moduleRouteGuard(getModuleAccess), capabilityRouteGuard(getCapabilityAccess)];
}

export function createStudioAgentRouter(deps: StudioAgentRouteDeps = {}): Router {
  const r = Router();
  r.use(MCP_PATH, rateLimit({ windowMs: 60_000, max: deps.ipLimit ?? MCP_IP_LIMIT, standardHeaders: true, legacyHeaders: false, message: { jsonrpc: "2.0", id: null, error: { code: -32000, message: "Demasiadas solicitudes. Espera un minuto." } } }));
  r.all(MCP_PATH, async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return rpcError(res, 405, -32000, "Solo se admite POST."); }
    if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) return rpcError(res, 415, -32000, "El contenido debe ser application/json.");
    // Defensa frente a peticiones de otra web con la sesión del navegador: si llega Origin, debe ser el propio sitio
    if (!sameSiteRequest({ origin: req.headers.origin as string | undefined, referer: req.headers.referer as string | undefined, hosts: [req.headers.host, req.headers["x-forwarded-host"] as string | undefined] })) return rpcError(res, 403, -32000, "Origen no permitido.");
    if (JSON.stringify(req.body ?? null).length > MAX_BODY_CHARS) return rpcError(res, 413, -32000, "Petición demasiado grande.");
    if (Array.isArray(req.body)) return rpcError(res, 400, -32600, "No se admiten lotes JSON-RPC: envía un mensaje por petición.");
    try {
      let ctx: { user: unknown; authUnavailable?: unknown; [k: string]: unknown };
      if (bearerFrom(req) !== null) {
        // Token de agente: gana sobre cualquier cookie; la persona, su empresa y sus permisos salen del servidor y del token
        const b = await authenticateBearer(req, deps.bearer);
        if (!b.ok) {
          if (b.advertise) res.setHeader("WWW-Authenticate", challengeHeader(req, deps.bearer?.env, b.error));
          if (b.retryAfterSec) res.setHeader("Retry-After", String(b.retryAfterSec));
          return rpcError(res, b.status, -32001, b.message);
        }
        ctx = { req, res, user: b.user, authUnavailable: null, corporate: b.corporate, mcpAuth: b.mcpAuth };
      } else {
        ctx = await (deps.context ? deps.context(req, res) : import("./_core/context").then((m) => m.createContext({ req, res } as never)));
        if (!ctx.user) {
          // Sin sesión: si la conexión por token está encendida, se anuncia dónde está la metadata (RFC 9728)
          if (!ctx.authUnavailable && (await oauthAdvertised(deps.bearer).catch(() => false))) res.setHeader("WWW-Authenticate", challengeHeader(req, deps.bearer?.env));
          return rpcError(res, ctx.authUnavailable ? 503 : 401, -32001, ctx.authUnavailable ? "No se pudo comprobar la sesión. Reintenta." : "No autenticado: inicia sesión con una cuenta autorizada de Studio.");
        }
      }
      const caller = await (deps.caller ? deps.caller(ctx) : import("./routers").then((m) => m.appRouter.createCaller(ctx as never) as never));
      const guards = await (deps.guards ?? defaultGuards)();
      const method = (req.body as { method?: unknown } | null)?.method;
      // Los mensajes que tocan datos de Studio pasan por la licencia; initialize y ping no devuelven nada de la empresa
      if (method === "tools/list") {
        const gate = await licenseGate("read", guards);
        if (!gate.ok) return rpcError(res, gate.status, -32003, gate.mensaje);
      }
      const out = await handleMcpMessage(req.body, {
        catalog: async () => (await caller.studioAgent.tools()).herramientas,
        execute: async (name, args) => {
          const def = findTool(name);
          const kind = def?.kind === "write" ? "write" : "read";
          const gate = await licenseGate(kind, guards);
          if (!gate.ok) return { ok: false as const, error: { codigo: gate.codigo, mensaje: gate.codigo === "SOLO_LECTURA" ? "Elephant Studio está en solo lectura en tu plan: puedes leer, pero no editar ni publicar." : gate.mensaje } };
          try {
            return kind === "read" ? await caller.studioAgent.read({ name, args }) : await caller.studioAgent.write({ name, args });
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

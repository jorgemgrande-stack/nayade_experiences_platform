/**
 * ES-049: contexto de autenticacion de las rutas de agentes (consentimiento OAuth y vía cookie del MCP).
 * Mismo camino que `/api/trpc` (`LOCAL_AUTH=true` => createLocalContext; si no, createContext del SDK) y SIN sesiones de soporte
 * delegado: un operador de soporte (loginMethod «support») no puede autorizar ni usar conexiones de agentes de IA.
 */
import type { Request, Response } from "express";

/** `true` si el usuario del contexto es una sesión de soporte delegado. */
export const isSupportUser = (u: unknown): boolean => !!u && typeof u === "object" && (u as { loginMethod?: unknown }).loginMethod === "support";

export async function createAgentAuthContext(req: Request, res: Response, env: Record<string, string | undefined> = process.env) {
  const local = env.LOCAL_AUTH === "true";
  const ctx = local
    ? await import("./_core/context.local").then((m) => m.createLocalContext({ req, res } as never))
    : await import("./_core/context").then((m) => m.createContext({ req, res } as never));
  // Soporte delegado: tratado como «sin sesión» (no hay forma de que opere ni consienta conexiones de IA)
  if (isSupportUser(ctx.user)) return { ...ctx, user: null };
  return ctx;
}

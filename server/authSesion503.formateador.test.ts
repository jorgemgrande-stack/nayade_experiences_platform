/** Camino real tRPC (formateador de errores + responseMeta + fetchRequestHandler): lo que recibe el cliente. */
import { describe, it, expect } from "vitest";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { router, publicProcedure, protectedProcedure } from "./_core/trpc";
import { AuthUnavailableError, authResponseMeta, toAuthUnavailable } from "./_core/authAvailability";
import { AUTH_UNAVAILABLE_MSG, UNAUTHED_ERR_MSG } from "../shared/const";
import { isAuthUnavailable } from "../client/src/lib/authAvailability";
import { TRPCError } from "@trpc/server";
import superjson from "superjson";

const appRouter = router({
  me: publicProcedure.query(({ ctx }) => {
    if (!ctx.user && (ctx as any).authUnavailable) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: AUTH_UNAVAILABLE_MSG, cause: (ctx as any).authUnavailable });
    return null;
  }),
  privado: protectedProcedure.query(() => "ok"),
  otroFalloDeBd: publicProcedure.query(() => {
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "x", cause: Object.assign(new Error("Too many connections"), { code: "ER_CON_COUNT_ERROR" }) });
  }),
});

async function call(path: string, authUnavailable: AuthUnavailableError | null) {
  const res = await fetchRequestHandler({
    endpoint: "/api/trpc",
    req: new Request(`http://t/api/trpc/${path}`),
    router: appRouter,
    createContext: async () => ({ req: {} as any, res: {} as any, user: null, authUnavailable, corporate: null }),
    responseMeta: authResponseMeta as any,
  });
  const body = superjson.deserialize((await res.json() as any).error) as any;
  return { status: res.status, headers: res.headers, error: body };
}

describe.each(["ER_CON_COUNT_ERROR", "ECONNREFUSED", "ETIMEDOUT", "PROTOCOL_CONNECTION_LOST"])("cause.code %s", (code) => {
  const cause = toAuthUnavailable(Object.assign(new Error("fallo con detalles SQL secretos"), { code }), "user_lookup");

  it("auth.me: HTTP 503 con el mensaje literal que el cliente reconoce y sin detalle interno", async () => {
    const r = await call("me", cause);
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("5");
    expect(r.error.message).toBe(AUTH_UNAVAILABLE_MSG);
    expect(JSON.stringify(r.error)).not.toMatch(/SQL|secretos|ER_CON|ECONN|ETIMEDOUT|PROTOCOL_/);
    expect(r.error.data.httpStatus).toBe(503);
    expect(r.error.data.appCode).toBe("AUTH_UNAVAILABLE");
    expect(isAuthUnavailable({ message: r.error.message, data: r.error.data })).toBe(true);
  });

  it("procedimiento protegido sin poder comprobar la sesión: 503, no 401", async () => {
    const r = await call("privado", cause);
    expect(r.status).toBe(503);
    expect(r.error.message).toBe(AUTH_UNAVAILABLE_MSG);
  });
});

describe("el resto de errores no cambia", () => {
  it("sin sesión (sin fallo de verificación) → 401 con el mensaje de siempre", async () => {
    const r = await call("privado", null);
    expect(r.status).toBe(401);
    expect(r.error.message).toBe(UNAUTHED_ERR_MSG);
    expect(isAuthUnavailable({ message: r.error.message, data: r.error.data })).toBe(false);
  });
  it("un fallo de BD dentro de un procedimiento sigue saneado como «Error interno» y NO se confunde con sesión", async () => {
    const r = await call("otroFalloDeBd", null);
    expect(r.error.message).toBe("Error interno. Inténtalo más tarde.");
    expect(isAuthUnavailable({ message: r.error.message, data: r.error.data })).toBe(false);
    expect(r.status).toBe(500);
  });
});

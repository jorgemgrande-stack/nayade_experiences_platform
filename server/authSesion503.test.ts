/**
 * «No se pudo comprobar la sesión» (503) ≠ «sesión inválida» (401).
 * Ante un fallo de la base de datos: sin acceso, sin expulsar al usuario y con registro sin datos sensibles.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { TRPCError } from "@trpc/server";
import { AUTH_UNAVAILABLE_MSG, UNAUTHED_ERR_MSG } from "../shared/const";
import {
  AuthUnavailableError, authUnavailableBody, authUnavailableTrpcError, isAuthRejection, isAuthUnavailable, logAuthUnavailable, toAuthUnavailable,
} from "./_core/authAvailability";
import { ForbiddenError } from "../shared/_core/errors";

const logs: string[] = [];
vi.mock("./_core/ops/log", async (orig) => {
  const m = await orig<typeof import("./_core/ops/log")>();
  return { ...m, opsLog: (level: string, ctx: string, event: string, data: Record<string, unknown> = {}) => void logs.push(m.formatOpsLog(ctx, event, data)) };
});
const authenticateRequest = vi.fn();
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: (...a: unknown[]) => authenticateRequest(...a) } }));
const verifySessionToken = vi.fn();
vi.mock("./localAuth", () => ({ verifySessionToken: (...a: unknown[]) => verifySessionToken(...a) }));
const getSupportIdentity = vi.fn();
vi.mock("./_core/support/session", () => ({ getSupportIdentity: (...a: unknown[]) => getSupportIdentity(...a) }));
vi.mock("./_core/sessionCookie", () => ({ readSessionToken: () => "token-secreto-de-prueba" }));

import { createAuthGuardMiddleware } from "./authGuard";
import { unauthenticatedError } from "./_core/trpc";

function mockRes() {
  const res: any = { statusCode: 0, headers: {} as Record<string, string>, body: undefined as unknown };
  res.status = (c: number) => ((res.statusCode = c), res);
  res.set = (h: Record<string, string>) => ((res.headers = { ...res.headers, ...h }), res);
  res.json = (b: unknown) => ((res.body = b), res);
  return res;
}
const req = { url: "/api/trpc/crm.list", headers: {} } as any;

beforeEach(() => { logs.length = 0; authenticateRequest.mockReset(); verifySessionToken.mockReset(); getSupportIdentity.mockReset(); });

describe("clasificación de fallos de autenticación", () => {
  it("un rechazo explícito (401/403) no es una incidencia; un error de base de datos sí", () => {
    expect(isAuthRejection(ForbiddenError("Invalid session cookie"))).toBe(true);
    expect(isAuthRejection(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toBe(false);
    expect(isAuthRejection(new Error("boom"))).toBe(false);
  });

  it.each([
    ["ETIMEDOUT", "timeout"],
    ["ECONNRESET", "connection_reset"],
    ["PROTOCOL_CONNECTION_LOST", "connection_reset"],
    ["ER_CON_COUNT_ERROR", "too_many_connections"],
    ["ECONNREFUSED", "unavailable"],
    ["ER_PARSE_ERROR", "error"],
  ])("%s → %s", (code, state) => {
    const e = toAuthUnavailable(Object.assign(new Error("fallo"), { code }), "user_lookup", Date.now() - 5);
    expect(e).toBeInstanceOf(AuthUnavailableError);
    expect(e.dbState).toBe(state);
    expect(e.phase).toBe("user_lookup");
    expect(e.code).toBe(code);
  });

  it("«Too many connections» sin código también se reconoce", () => {
    expect(toAuthUnavailable(new Error("Too many connections"), "session_lookup").dbState).toBe("too_many_connections");
  });

  it("el registro no contiene cookies, tokens ni el mensaje original del error", () => {
    const err = Object.assign(new Error("Access denied for user 'admin'@'10.0.0.1' password=SECRETO cookie=abc123"), { code: "ER_ACCESS_DENIED_ERROR" });
    logAuthUnavailable("core", toAuthUnavailable(err, "user_lookup", Date.now() - 3));
    const line = logs.join("\n");
    expect(line).toContain("auth_unavailable");
    expect(line).toContain("ER_ACCESS_DENIED_ERROR");
    expect(line).toContain("user_lookup");
    expect(line).not.toMatch(/SECRETO|abc123|10\.0\.0\.1|admin/);
  });
});

describe("tRPC: 401 sesión inválida, 503 no se puede verificar", () => {
  it("sin fallo de verificación el error es UNAUTHORIZED con el mensaje de siempre", () => {
    const e = unauthenticatedError({});
    expect(e.code).toBe("UNAUTHORIZED");
    expect(e.message).toBe(UNAUTHED_ERR_MSG);
  });
  it("con fallo de verificación el error NO es UNAUTHORIZED y lleva el mensaje 503", () => {
    const cause = new AuthUnavailableError("user_lookup", "too_many_connections", "ER_CON_COUNT_ERROR");
    const e = unauthenticatedError({ authUnavailable: cause });
    expect(e.code).not.toBe("UNAUTHORIZED");
    expect(e.message).toBe(AUTH_UNAVAILABLE_MSG);
    expect(isAuthUnavailable(e)).toBe(true);
    expect(isAuthUnavailable(new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG }))).toBe(false);
    expect(authUnavailableTrpcError(cause).cause).toBe(cause);
  });
});

describe("authGuard", () => {
  it("modo OAuth: sesión rechazada → 401; no se confunde con una caída", async () => {
    authenticateRequest.mockRejectedValue(ForbiddenError("Invalid session cookie"));
    const res = mockRes(); const next = vi.fn();
    await createAuthGuardMiddleware(false)(req, res, next);
    expect(res.statusCode).toBe(401); expect(next).not.toHaveBeenCalled();
  });
  it("modo OAuth: fallo de base de datos → 503 con Retry-After y registro, sin acceso", async () => {
    authenticateRequest.mockRejectedValue(Object.assign(new Error("lost"), { code: "PROTOCOL_CONNECTION_LOST" }));
    const res = mockRes(); const next = vi.fn();
    await createAuthGuardMiddleware(false)(req, res, next);
    expect(res.statusCode).toBe(503);
    expect(res.headers["Retry-After"]).toBe("5");
    expect(res.body).toEqual(authUnavailableBody());
    expect(next).not.toHaveBeenCalled();
    expect(logs.join("")).toContain("connection_reset");
    expect(logs.join("")).not.toContain("token-secreto-de-prueba");
  });
  it("modo local: token inválido → 401; fallo comprobando soporte → 503", async () => {
    verifySessionToken.mockResolvedValue(null); getSupportIdentity.mockResolvedValue(null);
    let res = mockRes(); const next = vi.fn();
    await createAuthGuardMiddleware(true)(req, res, next);
    expect(res.statusCode).toBe(401);
    getSupportIdentity.mockRejectedValue(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }));
    res = mockRes();
    await createAuthGuardMiddleware(true)(req, res, next);
    expect(res.statusCode).toBe(503); expect(next).not.toHaveBeenCalled();
  });
  it("modo local: sesión válida → continúa; ruta pública → continúa sin comprobar", async () => {
    verifySessionToken.mockResolvedValue(7);
    const next = vi.fn();
    await createAuthGuardMiddleware(true)(req, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    verifySessionToken.mockClear();
    await createAuthGuardMiddleware(true)({ url: "/api/trpc/auth.me", headers: {} } as any, mockRes(), next);
    expect(next).toHaveBeenCalledTimes(2);
    expect(verifySessionToken).not.toHaveBeenCalled();
  });
});

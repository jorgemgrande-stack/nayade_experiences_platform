/** Plano de control: sesión de operador inválida (401) frente a registro que no responde (503 reintentable, con registro). */
import { describe, it, expect, vi, beforeEach } from "vitest";

const logs: string[] = [];
vi.mock("./_core/ops/log", async (orig) => {
  const m = await orig<typeof import("./_core/ops/log")>();
  return { ...m, opsLog: (_l: string, ctx: string, event: string, data: Record<string, unknown> = {}) => void logs.push(m.formatOpsLog(ctx, event, data)) };
});
import { authenticate } from "./controlPlane/auth";

const COOKIE = "be_cp_session=" + "a".repeat(43);
const mkReq = (method = "GET") => ({ headers: { cookie: COOKIE }, method, secure: false }) as any;
function mkRes() {
  const res: any = { statusCode: 0, headers: {} as Record<string, string>, body: undefined as any };
  res.status = (c: number) => ((res.statusCode = c), res);
  res.set = (h: Record<string, string>) => ((res.headers = h), res);
  res.json = (b: unknown) => ((res.body = b), res);
  return res;
}
const mw = (validateSession: () => Promise<unknown>) => authenticate([], undefined, { operators: { validateSession } as any, allowedOrigins: new Set(["https://admin.test"]) });
beforeEach(() => { logs.length = 0; });

describe("authenticate (operador del CRM)", () => {
  it("el registro falla → 503 auth_unavailable, Retry-After, registro estructurado sin cookie", async () => {
    const res = mkRes(); const next = vi.fn();
    await mw(async () => { throw Object.assign(new Error("Too many connections"), { code: "ER_CON_COUNT_ERROR" }); })(mkReq(), res, next);
    expect(res.statusCode).toBe(503);
    expect(res.body).toEqual({ error: "auth_unavailable", message: "No se pudo comprobar la sesión" });
    expect(res.headers["Retry-After"]).toBe("5");
    expect(next).not.toHaveBeenCalled();
    const line = logs.join("");
    expect(line).toContain("controlplane");
    expect(line).toContain("too_many_connections");
    expect(line).not.toContain("a".repeat(43));
  });
  it("sesión caducada o revocada (validateSession → null) → 401 session_expired, sin registro de incidencia", async () => {
    const res = mkRes(); const next = vi.fn();
    await mw(async () => null)(mkReq(), res, next);
    expect(res.statusCode).toBe(401);
    expect(res.body.error).toBe("session_expired");
    expect(logs.join("")).not.toContain("auth_unavailable");
    expect(next).not.toHaveBeenCalled();
  });
  it("sesión válida → continúa", async () => {
    const res = mkRes(); const next = vi.fn();
    const v = { operator: { username: "o" }, session: { id: "s".repeat(20), csrfToken: "c" }, scopes: [] };
    await mw(async () => v)(mkReq(), res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

/**
 * Contexto de sesión (LOCAL_AUTH, el modo de producción multiempresa): un fallo de MySQL jamás se convierte en
 * «sin sesión». 401 = sesión inválida; 503 (authUnavailable) = no se pudo comprobar.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";

const logs: string[] = [];
vi.mock("./_core/ops/log", async (orig) => {
  const m = await orig<typeof import("./_core/ops/log")>();
  return { ...m, opsLog: (_l: string, ctx: string, event: string, data: Record<string, unknown> = {}) => void logs.push(m.formatOpsLog(ctx, event, data)) };
});
vi.mock("./_core/support/session", () => ({ getSupportUser: async () => null, getSupportIdentity: async () => null }));
vi.mock("./_core/corporate/context", () => ({ corporateContextFor: async () => null }));

let dbBehavior: () => unknown = () => null;
vi.mock("./db", () => ({ getDb: async () => dbBehavior() }));

const row = { id: 7, isActive: true, passwordHash: null, sessionsRevokedAt: null, role: "admin" };
const chain = (rows: () => Promise<unknown[]>) => ({ select: () => ({ from: () => ({ where: () => ({ limit: rows }) }) }) });

let token = "";
const mkReq = () => ({ method: "GET", headers: { cookie: `nayade_session=${token}`, host: "t.app.bigelephant.es" }, secure: false, protocol: "http", get: () => undefined }) as any;

beforeAll(async () => {
  process.env.JWT_SECRET = "secreto-de-prueba-de-al-menos-32-caracteres-xxxxxxxx";
  process.env.SESSION_SECRET = process.env.JWT_SECRET;
  const { signSessionToken } = await import("./localAuth");
  token = await signSessionToken(7, null);
});
beforeEach(() => { logs.length = 0; });

describe("resolveUserFromRequest / createLocalContext", () => {
  it("MySQL rechaza la conexión al buscar el usuario → no disponible, no «sin sesión»", async () => {
    dbBehavior = () => chain(async () => { throw Object.assign(new Error("Too many connections"), { code: "ER_CON_COUNT_ERROR" }); });
    const { resolveUserFromRequest } = await import("./localAuth");
    const { AuthUnavailableError } = await import("./_core/authAvailability");
    await expect(resolveUserFromRequest(mkReq())).rejects.toBeInstanceOf(AuthUnavailableError);
  });

  it("la base de datos no está disponible (getDb → null) con cookie firmada → no disponible", async () => {
    dbBehavior = () => null;
    const { resolveUserFromRequest } = await import("./localAuth");
    await expect(resolveUserFromRequest(mkReq())).rejects.toMatchObject({ name: "AuthUnavailableError", phase: "user_lookup" });
  });

  it("usuario inexistente o desactivado → null (401), no es una incidencia", async () => {
    const { resolveUserFromRequest } = await import("./localAuth");
    dbBehavior = () => chain(async () => []);
    expect(await resolveUserFromRequest(mkReq())).toBeNull();
    dbBehavior = () => chain(async () => [{ ...row, isActive: false }]);
    expect(await resolveUserFromRequest(mkReq())).toBeNull();
  });

  it("sin cookie o con cookie manipulada → null sin consultar la base de datos", async () => {
    const spy = vi.fn(() => chain(async () => [row]));
    dbBehavior = spy;
    const { resolveUserFromRequest } = await import("./localAuth");
    expect(await resolveUserFromRequest({ ...mkReq(), headers: { host: "t" } })).toBeNull();
    const bad = mkReq(); bad.headers.cookie = "nayade_session=no-es-un-jwt";
    expect(await resolveUserFromRequest(bad)).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });

  it("sesión válida → usuario", async () => {
    dbBehavior = () => chain(async () => [row]);
    const { resolveUserFromRequest } = await import("./localAuth");
    expect(await resolveUserFromRequest(mkReq())).toMatchObject({ id: 7 });
  });

  it("compatibilidad: getUserFromRequest sigue devolviendo null (sin acceso) cuando no se puede comprobar", async () => {
    dbBehavior = () => chain(async () => { throw new Error("x"); });
    const { getUserFromRequest } = await import("./localAuth");
    expect(await getUserFromRequest(mkReq())).toBeNull();
  });

  it("createLocalContext: fallo → user null + authUnavailable y registro sin cookie; éxito → sin authUnavailable", async () => {
    const { createLocalContext } = await import("./_core/context.local");
    dbBehavior = () => chain(async () => { throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }); });
    const bad = await createLocalContext({ req: mkReq(), res: {} as any } as any);
    expect(bad.user).toBeNull();
    expect(bad.authUnavailable).toMatchObject({ dbState: "connection_reset", phase: "user_lookup" });
    expect(logs.join("")).toContain("auth_unavailable");
    expect(logs.join("")).not.toContain(token);
    dbBehavior = () => chain(async () => [row]);
    const ok = await createLocalContext({ req: mkReq(), res: {} as any } as any);
    expect(ok.user).toMatchObject({ id: 7 });
    expect(ok.authUnavailable).toBeNull();
  });
});

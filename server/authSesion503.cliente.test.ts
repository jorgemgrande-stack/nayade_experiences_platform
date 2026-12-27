/** Cliente: confirmación única de identidad, reintentos acotados y estado «reconectando». */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AUTH_UNAVAILABLE_MSG, UNAUTHED_ERR_MSG } from "../shared/const";
import {
  __resetAuthAvailabilityForTests, authRetryDelay, checkIdentityOnce, isAuthUnavailable, queryRetry, queryRetryDelay,
} from "../client/src/lib/authAvailability";

const reply = (status: number, body?: unknown) => ({ status, ok: status >= 200 && status < 300, json: async () => body }) as Response;
beforeEach(() => __resetAuthAvailabilityForTests());
afterEach(() => vi.unstubAllGlobals());

describe("checkIdentityOnce", () => {
  it("varias peticiones fallidas a la vez generan UNA sola comprobación", async () => {
    const f = vi.fn(async () => reply(200, { result: { data: { json: { id: 1 } } } }));
    vi.stubGlobal("fetch", f);
    const r = await Promise.all([checkIdentityOnce(), checkIdentityOnce(), checkIdentityOnce()]);
    expect(r).toEqual(["valid", "valid", "valid"]);
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("auth.me nulo → inválida (única situación que lleva al inicio de sesión)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(200, { result: { data: { json: null } } })));
    expect(await checkIdentityOnce()).toBe("invalid");
  });
  it.each([503, 500, 502, 429])("HTTP %i → no disponible (no se expulsa)", async (s) => {
    vi.stubGlobal("fetch", vi.fn(async () => reply(s)));
    expect(await checkIdentityOnce()).toBe("unavailable");
  });
  it("error de red → no disponible", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await checkIdentityOnce()).toBe("unavailable");
  });
});

describe("reintentos", () => {
  it("503 reintenta como máximo 4 veces con espera progresiva y tope", () => {
    const e = { message: AUTH_UNAVAILABLE_MSG };
    expect(isAuthUnavailable(e)).toBe(true);
    expect([0, 1, 2, 3, 4].map((n) => queryRetry(n, e))).toEqual([true, true, true, true, false]);
    const d = [0, 1, 2, 3, 4, 5, 8].map((n) => authRetryDelay(n));
    expect(d[0]).toBeGreaterThanOrEqual(1000); expect(d[0]).toBeLessThan(1500);
    expect(d[2]).toBeGreaterThanOrEqual(4000);
    expect(d[6]).toBeLessThan(15_500);
    expect(queryRetryDelay(1, e)).toBeGreaterThanOrEqual(2000);
  });
  it("una sesión inválida (401) no es «no disponible» y conserva los 3 reintentos de siempre", () => {
    const e = { message: UNAUTHED_ERR_MSG };
    expect(isAuthUnavailable(e)).toBe(false);
    expect([0, 1, 2, 3].map((n) => queryRetry(n, e))).toEqual([true, true, true, false]);
  });
});

describe("sondeos (pollInterval)", () => {
  it("ritmo normal; con 503 se espacia ×4 (mínimo 30 s) y no se queda parado", async () => {
    const { pollInterval } = await import("../client/src/lib/authAvailability");
    const ok = { state: { error: null } };
    const caido = { state: { error: { message: AUTH_UNAVAILABLE_MSG } } };
    const otro = { state: { error: { message: "otro" } } };
    expect(pollInterval(6000)(ok)).toBe(6000);
    expect(pollInterval(6000)(caido)).toBe(30_000);
    expect(pollInterval(15_000)(caido)).toBe(60_000);
    expect(pollInterval(60_000)(caido)).toBe(240_000);
    expect(pollInterval(6000)(otro)).toBe(6000);
  });
});

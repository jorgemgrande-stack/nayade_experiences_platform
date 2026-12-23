import { describe, expect, it } from "vitest";
import { assertRealActions, realScopeAllowed, type ZadarmaDeps } from "./deps";

const live = (open: boolean) => ({ mode: () => "live", realActionsOpen: () => open }) as Pick<ZadarmaDeps, "mode" | "realActionsOpen">;
const simulated = { mode: () => "simulated", realActionsOpen: () => false } as Pick<ZadarmaDeps, "mode" | "realActionsOpen">;

describe("ZADARMA_REAL_ALLOW: acciones reales permitidas en el piloto", () => {
  it("sin definir se mantiene el comportamiento anterior (todas)", () => {
    expect(realScopeAllowed("calls", {})).toBe(true);
  });
  it("definida, solo las listadas; vacía, ninguna", () => {
    const env = { ZADARMA_REAL_ALLOW: "connect, webphone_key,pbx_apply" } as NodeJS.ProcessEnv;
    for (const s of ["connect", "webphone_key", "pbx_apply"] as const) expect(realScopeAllowed(s, env)).toBe(true);
    for (const s of ["calls", "sms", "numbers", "documents", "account_signup", "credentials"] as const) expect(realScopeAllowed(s, env)).toBe(false);
    expect(realScopeAllowed("connect", { ZADARMA_REAL_ALLOW: "" } as NodeJS.ProcessEnv)).toBe(false);
    expect(realScopeAllowed("connect", { ZADARMA_REAL_ALLOW: "todo" } as NodeJS.ProcessEnv)).toBe(false);
  });
  it("assertRealActions corta lo no listado aunque la barrera global esté abierta, y no corta en simulado", () => {
    const prev = process.env.ZADARMA_REAL_ALLOW;
    process.env.ZADARMA_REAL_ALLOW = "connect";
    try {
      expect(() => assertRealActions(live(true), "Hacer llamadas reales", "calls")).toThrow(/no está permitido/);
      expect(() => assertRealActions(live(true), "La conexión", "connect")).not.toThrow();
      expect(() => assertRealActions(live(false), "La conexión", "connect")).toThrow(/cerrado/);
      expect(() => assertRealActions(simulated, "Hacer llamadas reales", "calls")).not.toThrow();
    } finally {
      if (prev === undefined) delete process.env.ZADARMA_REAL_ALLOW; else process.env.ZADARMA_REAL_ALLOW = prev;
    }
  });
});

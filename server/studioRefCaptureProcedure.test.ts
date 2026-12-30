/** Procedimiento `cms.captureReferenceUrl`: apagado por el servidor y sin empresa identificada no abre ningún navegador. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tenant: "single" as string | null, launches: 0 }));
vi.mock("./db", async (orig) => ({ ...(await orig<typeof import("./db")>()), getDb: async () => null }));
vi.mock("./pdfGenerator", async (orig) => ({
  ...(await orig<typeof import("./pdfGenerator")>()),
  launchIsolatedBrowser: async () => { state.launches++; throw new Error("no debe arrancar"); },
}));
vi.mock("./_core/tenantScope", async (orig) => ({ ...(await orig<typeof import("./_core/tenantScope")>()), currentTenantOrNull: () => state.tenant }));

import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

const caller = appRouter.createCaller({
  user: { id: 1, openId: "o", email: "a@empresa.example", name: "Ana", loginMethod: "local", role: "admin", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } as NonNullable<TrpcContext["user"]>,
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
});
const input = { url: "https://ejemplo.com/", width: 390 };

beforeEach(() => { state.tenant = "single"; state.launches = 0; });
afterEach(() => vi.unstubAllEnvs());

describe("cms.captureReferenceUrl", () => {
  it("apagado por el servidor", async () => {
    vi.stubEnv("STUDIO_REF_CAPTURE_SERVER_ENABLED", "");
    await expect(caller.cms.captureReferenceUrl(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("disabled_by_server") });
    expect(state.launches).toBe(0);
  });
  it("sin empresa identificada no captura, ni encendido", async () => {
    vi.stubEnv("STUDIO_REF_CAPTURE_SERVER_ENABLED", "1");
    state.tenant = null;
    await expect(caller.cms.captureReferenceUrl(input)).rejects.toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("empresa") });
    expect(state.launches).toBe(0);
  });
});

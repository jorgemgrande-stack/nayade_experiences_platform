/**
 * El contexto corporativo se decide y se hace cumplir en el SERVIDOR: la empresa interna no compra ni hace solicitudes
 * comerciales, aunque alguien llame a las rutas directamente; una empresa comercial sigue como siempre.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { corporate: true };
vi.mock("./_core/licenseClass/access", () => ({
  isCorporateInternal: async () => state.corporate,
  currentLicenseClass: async () => (state.corporate ? "corporate_internal" : null),
}));
vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<typeof import("./_core/tenant")>()), getTenantMode: () => "multi", getTenantId: () => "t-prueba" }));

import { connectRouter } from "./routers/connectRouter";
import { subscriptionRouter } from "./routers/subscriptionRouter";

const ctx: any = { user: { id: 1, role: "admin", email: "qa@example.test", name: "QA", loginMethod: "local" }, req: {}, res: {} };

beforeEach(() => {
  state.corporate = true;
});

describe("empresa corporativa: el servidor bloquea compra y solicitud", () => {
  it("connect.request y connect.retryActivation: FORBIDDEN", async () => {
    const c = connectRouter.createCaller(ctx);
    await expect(c.request({ key: "connect-people", type: "info" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c.retryActivation({ key: "connect-people" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("subscription.purchase y purchasePreview: FORBIDDEN en la empresa corporativa", async () => {
    const s = subscriptionRouter.createCaller(ctx);
    const input: any = { add: ["connect-people"] };
    await expect(s.purchasePreview(input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(s.purchase({ ...input, idempotencyKey: "a".repeat(20) })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("una empresa comercial no recibe el bloqueo corporativo (falla por otra razón: sin canal de solicitudes)", async () => {
    state.corporate = false;
    const c = connectRouter.createCaller(ctx);
    await expect(c.request({ key: "connect-people", type: "info" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });
});

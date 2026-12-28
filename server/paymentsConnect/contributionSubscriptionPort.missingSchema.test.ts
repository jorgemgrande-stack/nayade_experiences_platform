import { describe, expect, it, vi } from "vitest";

const { findPayment } = vi.hoisted(() => ({ findPayment: vi.fn() }));
vi.mock("../contributionSubscriptionsDb", async importOriginal => ({ ...(await importOriginal<object>()), findPayment }));

import { realContributionSubscriptionPort } from "./contributionSubscriptionPort";
import { PaymentsSchemaMissing } from "./store";

const ref = { paymentIntent: "pi_test", chargeId: "ch_test" };

describe("reembolso o disputa en una empresa sin las tablas de aportación mensual", () => {
  it("no encuentra el cobro en vez de fallar", async () => {
    findPayment.mockRejectedValueOnce(new PaymentsSchemaMissing());
    await expect(realContributionSubscriptionPort().findPayment(ref)).resolves.toBeNull();
  });

  it("no oculta otros errores de base de datos", async () => {
    findPayment.mockRejectedValueOnce(new Error("conexión perdida"));
    await expect(realContributionSubscriptionPort().findPayment(ref)).rejects.toThrow("conexión perdida");
  });
});

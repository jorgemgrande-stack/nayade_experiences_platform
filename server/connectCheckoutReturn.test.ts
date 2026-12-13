/** Vuelta de la página de pago: activando, sin confirmar, no completado o cancelado; nunca una espera sin fin. */
import { describe, it, expect } from "vitest";
import { withPendingOrders } from "../shared/connectMarketplace";
import { checkoutReturn, returnView, RETURN_REFRESH_MS, RETURN_REFRESH_TIMES } from "../shared/connectPurchase";

const paid = { outcome: "ok" as const, orderStatus: null, active: false, timedOut: false };

describe("vuelta del pago", () => {
  it("reconoce la vuelta pagada y la cancelada, y limpia las marcas sin tocar el resto", () => {
    expect(checkoutReturn("?compra=ok&session_id=cs_test_x")).toEqual({ outcome: "ok", rest: "" });
    expect(checkoutReturn("?lang=de&compra=cancelada")).toEqual({ outcome: "cancelled", rest: "?lang=de" });
    expect(checkoutReturn("").outcome).toBeNull();
  });
  it("anuncia la activación hasta que llega la licencia", () => {
    expect(returnView(paid)).toBe("activating");
    expect(returnView({ ...paid, orderStatus: "applied" })).toBe("activating");
    expect(returnView({ ...paid, orderStatus: "applied", active: true })).toBeNull();
  });
  it("pago pendiente: la espera termina", () => {
    expect(returnView({ ...paid, orderStatus: "payment_pending" })).toBe("activating");
    expect(returnView({ ...paid, orderStatus: "payment_pending", timedOut: true })).toBe("unconfirmed");
    expect(returnView({ ...paid, active: null, timedOut: true })).toBe("unconfirmed");
  });
  it("pago caducado, fallido o cancelado: se dice, sin anunciar activación", () => {
    expect(returnView({ ...paid, orderStatus: "expired" })).toBe("notCompleted");
    expect(returnView({ ...paid, orderStatus: "failed" })).toBe("notCompleted");
    expect(returnView({ ...paid, outcome: "cancelled" })).toBe("cancelled");
    expect(returnView({ ...paid, outcome: null })).toBeNull();
  });
  it("consulta durante más de lo que duran las licencias en memoria (30 s) y para antes de dos minutos", () => {
    expect(RETURN_REFRESH_MS * RETURN_REFRESH_TIMES).toBeGreaterThanOrEqual(30_000);
    expect(RETURN_REFRESH_MS * RETURN_REFRESH_TIMES).toBeLessThan(120_000);
  });
  it("un pedido sin pagar se marca como pendiente, no como activándose", () => {
    const item = { key: "a", state: "available" as const, reasons: [] as string[], purchasable: true };
    expect(withPendingOrders([item], new Set(["a"]), new Set(["a"]))[0]).toMatchObject({ unpaid: true, purchasable: false });
    expect(withPendingOrders([item], new Set(["a"]))[0].unpaid).toBeUndefined();
  });
});

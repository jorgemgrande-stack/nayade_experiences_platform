/**
 * Venta de prueba por producto: el pedido se rechaza antes de crear nada; ante una lista ilegible o sin base de datos,
 * tampoco se cobra.
 */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ value: null as string | null, dbDown: false }));
vi.mock("./db", () => ({
  getDb: async () =>
    state.dbDown ? null : { select: () => ({ from: () => ({ where: async () => (state.value === null ? [] : [{ key: "shop_test_sale_products", value: state.value }]) }) }) },
}));

import { assertNotTestSale, testSaleProductIds } from "./testSaleDb";
import { parseTestSaleIds, TEST_SALE_TEXT } from "../shared/testSale";
import { checkoutErrorMessage } from "../shared/shopOrders";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

beforeEach(() => {
  state.value = null;
  state.dbDown = false;
});

describe("venta de prueba: bloqueo en servidor", () => {
  it("sin lista configurada no afecta a nadie", async () => {
    expect(await testSaleProductIds()).toEqual([]);
    await expect(assertNotTestSale([1, 2], "es")).resolves.toBeUndefined();
  });

  it("un solo producto de prueba en el carrito rechaza el pedido entero, con el texto del idioma del comprador", async () => {
    state.value = "[5,9]";
    await expect(assertNotTestSale([24, 9], "es")).rejects.toThrow(TEST_SALE_TEXT.es.blocked);
    await expect(assertNotTestSale([5], "de-DE")).rejects.toThrow(TEST_SALE_TEXT.de.blocked);
    await expect(assertNotTestSale([24], "es")).resolves.toBeUndefined();
  });

  it("falla cerrado: lista ilegible o base de datos caída impiden el pago", async () => {
    state.value = "no-es-json";
    await expect(assertNotTestSale([24])).rejects.toThrow(/no se puede leer/);
    state.value = '{"a":1}';
    await expect(assertNotTestSale([24])).rejects.toThrow(/no se puede leer/);
    state.value = null;
    state.dbDown = true;
    await expect(assertNotTestSale([24])).rejects.toThrow(/Base de datos/);
  });

  it("solo cuentan identificadores enteros positivos y sin repetir", () => {
    expect(parseTestSaleIds('[3,3,"4",-1,2.5,7]')).toEqual([3, 7]);
  });

  it("las dos vías que abren un pago lo comprueban lo primero, antes de la pasarela y de crear reservas", () => {
    const routers = read("server/routers.ts");
    const cart = routers.slice(routers.indexOf("    cartCheckout: publicProcedure"));
    expect(cart.indexOf("assertNotTestSale(input.items.map")).toBeGreaterThan(0);
    expect(cart.indexOf("assertNotTestSale(input.items.map")).toBeLessThan(cart.indexOf('if (input.provider === "stripe")'));
    const direct = routers.slice(routers.indexOf("    createAndPay: publicProcedure"));
    expect(direct.indexOf("assertNotTestSale([input.productId])")).toBeGreaterThan(0);
    expect(direct.indexOf("assertNotTestSale([input.productId])")).toBeLessThan(direct.indexOf("isRedsysConfigured()"));
  });
});

describe("venta de prueba: lo que lee quien compra", () => {
  it("el checkout enseña el aviso del servidor en su idioma, no «el pago con tarjeta no está disponible»", () => {
    for (const lang of ["es", "de", "en", "fr"] as const) {
      expect(checkoutErrorMessage({ code: "PRECONDITION_FAILED", message: TEST_SALE_TEXT[lang].blocked }, lang)).toBe(TEST_SALE_TEXT[lang].blocked);
    }
    expect(checkoutErrorMessage({ code: "PRECONDITION_FAILED", message: "El pago online no está configurado en esta empresa." }, "es")).not.toContain("configurado");
  });
});

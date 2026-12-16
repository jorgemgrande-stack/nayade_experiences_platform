/**
 * Contratar desde el panel: un rechazo del servidor enseña su motivo (p. ej. NIF no válido); un fallo de red o interno
 * mantiene el aviso genérico de «reintentar».
 */
import { describe, expect, it } from "vitest";
import { purchaseRefusal } from "../shared/purchaseRefusal";

describe("purchaseRefusal", () => {
  it("devuelve el motivo cuando el servidor rechaza la compra", () => {
    const m = "El identificador fiscal del comprador falta o no es válido: no se abre el pago (tax_id_invalid)";
    expect(purchaseRefusal({ message: m, data: { code: "CONFLICT" } })).toBe(m);
    expect(purchaseRefusal({ message: " Ya hay un pago de módulos en curso ", data: { code: "PRECONDITION_FAILED" } })).toBe("Ya hay un pago de módulos en curso");
  });
  it("no enseña nada en errores de red o internos", () => {
    expect(purchaseRefusal({ message: "Failed to fetch", data: null })).toBeNull();
    expect(purchaseRefusal({ message: "boom", data: { code: "INTERNAL_SERVER_ERROR" } })).toBeNull();
    expect(purchaseRefusal({ message: "", data: { code: "CONFLICT" } })).toBeNull();
  });
});

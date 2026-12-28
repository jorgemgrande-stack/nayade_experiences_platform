import { describe, expect, it } from "vitest";
import { PAYMENT_METHODS, parseFooterPayments, validateFooterPayments } from "../shared/footer";

describe("ES-025 métodos de pago del pie", () => {
  it("lee lo guardado: orden cerrado, sin repetidos ni claves ajenas", () => {
    expect(parseFooterPayments('["paypal","visa","visa","x"]')).toEqual(["visa", "paypal"]);
    expect(parseFooterPayments("")).toEqual([]);
    expect(parseFooterPayments("{no json")).toEqual([]);
    expect(parseFooterPayments('{"a":1}')).toEqual([]);
  });
  it("valida lo que envía el panel", () => {
    expect(validateFooterPayments('["bizum","visa"]')).toEqual({ ok: true, value: '["visa","bizum"]' });
    expect(validateFooterPayments("")).toEqual({ ok: true, value: "[]" });
    expect(validateFooterPayments('["bitcoin"]').ok).toBe(false);
    expect(validateFooterPayments("nope").ok).toBe(false);
    expect(validateFooterPayments('{"a":1}').ok).toBe(false);
    expect(validateFooterPayments(JSON.stringify([...PAYMENT_METHODS, ...PAYMENT_METHODS])).ok).toBe(false);
  });
});

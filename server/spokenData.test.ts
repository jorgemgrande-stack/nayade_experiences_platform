import { describe, expect, it } from "vitest";
import { spokenEmail, spokenPhone } from "../shared/spokenData";

describe("correo dictado", () => {
  it.each([
    ["ana punto prueba arroba ejemplo punto com", "ana.prueba@ejemplo.com"],
    ["A N A arroba ejemplo punto es", "ana@ejemplo.es"],
    ["a ene a guion bajo dos tres arroba ejemplo punto es", "ana_23@ejemplo.es"],
    ["uve de Valencia a ele arroba ejemplo punto es", "val@ejemplo.es"],
    ["be de burro, a, erre arroba ejemplo punto es", "bar@ejemplo.es"],
    ["pepe guion ruiz noventa y dos arroba ejemplo punto es", "pepe-ruiz92@ejemplo.es"],
    ["mi correo es uve doble a doble ele arroba ejemplo punto com", "wall@ejemplo.com"],
    ["Ana.Prueba@Ejemplo.es", "ana.prueba@ejemplo.es"],
    ["maría arroba ejemplo punto es", "maria@ejemplo.es"],
  ])("%s", (said, written) => expect(spokenEmail(said)).toBe(written));

  it("no completa lo que falta", () => {
    expect(spokenEmail("ana arroba ejemplo")).toBe("ana@ejemplo");
  });

  it.each([
    "si, ana@ejemplo.es",
    "no, es ana arroba ejemplo punto es",
    "correo: ana@ejemplo.es",
    "ana arroba ejemplo punto es, gracias",
    "ana arroba ejemplo punto com o punto es",
    "ana@ejemplo.com o ana@ejemplo.es",
    "ana prueba arroba ejemplo punto es",
    "info arroba cien por cien punto es",
    "ventas arroba cinco estrellas punto com",
    "info arroba una casa punto es",
    "ana mil novecientos ochenta arroba ejemplo punto es",
    "ana dos mil arroba ejemplo punto es",
  ])("ante la duda no forma un correo: %s", (said) => {
    expect(spokenEmail(said)).not.toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/);
  });

  it("un signo final no se queda en la dirección", () => {
    expect(spokenEmail("ana arroba ejemplo punto com.")).toBe("ana@ejemplo.com");
    expect(spokenEmail("Ana@Ejemplo.es!")).toBe("ana@ejemplo.es");
    expect(spokenEmail("ana arroba ejemplo punto es punto")).toBe("ana@ejemplo.es");
  });
});

describe("teléfono dictado", () => {
  it.each([
    ["seis uno uno cero cero cero uno uno uno", "611000111"],
    ["seiscientos once, cero cero cero, ciento once", "611000111"],
    ["seiscientos once triple cero doble uno uno", "611000111"],
    ["más treinta y cuatro 611 000 111", "+34611000111"],
    ["611 000 111", "611000111"],
    ["seis once", "611"],
  ])("%s", (said, digits) => expect(spokenPhone(said)).toBe(digits));

  it("lo que no es un número se devuelve tal cual", () => {
    expect(spokenPhone("el de siempre")).toBe("el de siempre");
  });
});

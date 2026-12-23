import { describe, expect, it } from "vitest";
import { explainWhatsappError, WA_ERROR_CODES } from "../shared/whatsappErrorCodes";

describe("explicación de errores de Meta", () => {
  it("explica la ventana de 24 h y el método de pago en español y alemán", () => {
    expect(explainWhatsappError("131047", "es")?.text).toContain("24 horas");
    expect(explainWhatsappError("131047", "de")?.text).toContain("24 Stunden");
    expect(explainWhatsappError("131042", "es")?.text).toContain("método de pago");
    expect(explainWhatsappError("131042", "de")?.text).toContain("Zahlungsmethode");
  });
  it("sin código no hay explicación; un código desconocido no se inventa", () => {
    expect(explainWhatsappError(null, "es")).toBeNull();
    expect(explainWhatsappError("  ", "de")).toBeNull();
    expect(explainWhatsappError("999999", "es")).toMatchObject({ known: false, transient: false });
  });
  it("marca como transitorios solo los fallos de ritmo o de servidor", () => {
    expect(explainWhatsappError("130429", "es")?.transient).toBe(true);
    expect(explainWhatsappError("131026", "es")?.transient).toBe(false);
  });
  it("todas las entradas tienen ambos idiomas", () => {
    for (const [k, v] of Object.entries(WA_ERROR_CODES)) {
      expect(v.es.length, k).toBeGreaterThan(10);
      expect(v.de.length, k).toBeGreaterThan(10);
    }
  });
});

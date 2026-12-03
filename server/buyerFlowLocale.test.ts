import { describe, expect, it } from "vitest";
import { isBuyerFlowPath, siteLocalePrefix } from "../shared/buyerFlowLocale";

const site = { multilingual: true, defaultLocale: "de", locales: ["de", "es"] };

describe("idioma de la página de pago (sin prefijo en la URL)", () => {
  it("entrando desde la web en español, /checkout y el retorno del pago son españoles (menú, pie y <html lang>)", () => {
    for (const path of ["/checkout", "/reserva/ok", "/reserva/error"]) expect(siteLocalePrefix(path, site, "es")).toBe("es");
  });

  it("el recorrido en alemán conserva su idioma, haya o no recuerdo previo", () => {
    expect(siteLocalePrefix("/checkout", site, "de")).toBeUndefined();
    expect(siteLocalePrefix("/checkout", site, null)).toBeUndefined();
  });

  it("un recuerdo de un idioma que la empresa no ofrece, o sin idiomas adicionales, no cambia nada", () => {
    expect(siteLocalePrefix("/checkout", site, "fr")).toBeUndefined();
    expect(siteLocalePrefix("/checkout", { multilingual: false, defaultLocale: "es", locales: ["es"] }, "de")).toBeUndefined();
    expect(siteLocalePrefix("/checkout", undefined, "es")).toBeUndefined();
  });

  it("en las demás páginas manda la URL, no el recuerdo", () => {
    expect(siteLocalePrefix("/tienda", site, "es")).toBeUndefined();
    expect(siteLocalePrefix("/es/tienda", site, "de")).toBe("es");
    expect(isBuyerFlowPath("/es/checkout")).toBe(false);
  });
});

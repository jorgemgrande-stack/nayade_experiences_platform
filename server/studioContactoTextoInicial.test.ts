import { describe, expect, it } from "vitest";
import { autoText, takesAutoText } from "../shared/studio/formPrefill";
import { FEATURE_ICON_KEYS } from "../shared/studio/modules";
import { FEATURE_ICON_COMPONENTS } from "../client/src/components/site/featureIcons";

const rules = [
  "modulo=life-net&aviso=1 => Quiero que me aviséis cuando esté disponible: Life Net",
  "modulo=life-net => Me interesa su implantación: Life Net",
  " => sin condición",
  "línea sin separador",
].join("\r\n");

describe("texto inicial del formulario según la dirección", () => {
  it("escribe el texto de la primera regla que se cumple", () => {
    expect(autoText(rules, "tipo=modulo&modulo=life-net&aviso=1")).toBe("Quiero que me aviséis cuando esté disponible: Life Net");
    expect(autoText(rules, "modulo=life-net")).toBe("Me interesa su implantación: Life Net");
  });

  it("sin parámetros, con otros valores o sin reglas no escribe nada", () => {
    expect(autoText(rules, "")).toBe("");
    expect(autoText(rules, "modulo=otro&aviso=1")).toBe("");
    expect(autoText(rules, "mensaje=texto+de+un+tercero")).toBe("");
    expect(autoText(undefined, "modulo=life-net")).toBe("");
  });

  it("solo los campos de texto lo admiten", () => {
    expect(takesAutoText("textarea")).toBe(true);
    expect(takesAutoText("email")).toBe(false);
    expect(takesAutoText("hidden")).toBe(false);
  });
});

describe("icono de reproducir", () => {
  it("es propio y el de vídeo sigue igual", () => {
    expect(FEATURE_ICON_KEYS).toContain("playcircle");
    expect(FEATURE_ICON_KEYS).toContain("video");
    expect(FEATURE_ICON_COMPONENTS.playcircle).not.toBe(FEATURE_ICON_COMPONENTS.video);
  });
});

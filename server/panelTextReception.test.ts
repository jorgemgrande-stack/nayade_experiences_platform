import { describe, expect, it } from "vitest";
import { panelText } from "../shared/i18n/panelText";
import { KNOWLEDGE_KIND_LABELS, RECEPTION_LANGUAGE_LABELS, RECEPTION_TONE_LABELS, WEEKDAY_LABELS } from "../shared/receptionAi";

describe("Reception AI en alemán: etiquetas de la interfaz", () => {
  const all = [...WEEKDAY_LABELS, ...Object.values(RECEPTION_LANGUAGE_LABELS), ...Object.values(RECEPTION_TONE_LABELS), ...Object.values(KNOWLEDGE_KIND_LABELS)];
  it("todas las etiquetas (días, idiomas, tonos, tipos) tienen traducción al alemán distinta del español", () => {
    for (const es of all) {
      const de = panelText(es, "de");
      expect(de, es).not.toBe(es);
    }
  });
  it("en español no cambia nada", () => {
    for (const es of all) expect(panelText(es, "es")).toBe(es);
  });
});

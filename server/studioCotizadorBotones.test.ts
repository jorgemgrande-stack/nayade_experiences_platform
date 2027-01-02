import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buttonPrecisionCss } from "../shared/studio/buttonPrecision";

const view = readFileSync("client/src/components/site/PageBlocksView.tsx", "utf8");

describe("Botones del cotizador y del configurador", () => {
  for (const [type, name] of [["quote", "QuoteBlock"], ["configurator", "ConfiguratorBlock"]]) {
    it(type + " acota la apariencia a los enlaces de acción de su bloque", () => {
      const start = view.indexOf("function " + name + "(");
      expect(start).toBeGreaterThan(-1);
      const component = view.slice(start, view.indexOf("\n}", start));
      expect(component).toContain('data-bx-btn={b.bx ? "" : undefined}');
      expect(component).toContain("renderLink={renderLink}");
      const block = { type, id: "cotizador-1", data: {} };
      expect(buttonPrecisionCss(block)).toBe("");
      const desktop = { minH: { kind: "len", len: { v: 48, u: "px" } }, radius: { pill: true }, weight: 600 };
      const css = buttonPrecisionCss({ ...block, bx: { devices: { desktop } } });
      expect(css).toContain('[data-qr="cotizador-1"] [data-bx-btn]');
      expect(css).toContain("min-height:48px!important");
      expect(css).toContain("border-radius:9999px!important");
      expect(css).toContain("font-weight:600!important");
      expect(css).not.toContain('[data-qr="cotizador-1"] a');
    });
  }
});

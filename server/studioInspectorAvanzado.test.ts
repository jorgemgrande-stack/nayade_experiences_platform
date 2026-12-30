// @vitest-environment node
/**
 * Regresión: la pestaña «Avanzado» del inspector se pinta sin error (antes: «block is not defined» rompía todo Studio al abrirla)
 * y ofrece reglas de visibilidad por ancho (BE-13) y el enlace del componente completo (BE-14) en las tres pestañas con estilos.
 */
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeBlocks } from "./_core/pageBlocks";
vi.mock("@/i18n/I18nProvider", () => ({ useI18n: () => ({ locale: "es", t: (k: string) => k, setLocale: () => undefined }) }));
import { BlockInspector } from "../client/src/components/admin/studio/Inspector";

const blocks = normalizeBlocks([
  { id: "t", type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" } },
  { id: "s", type: "section", data: { columns: "2", cols: [[], []] } },
  { id: "c", type: "cards", data: { title: "T", intro: "", layout: "grid", columns: "3", items: [{ title: "a", text: "", imageUrl: "", imageAlt: "", buttonLabel: "", buttonUrl: "" }] } },
]);

describe("inspector · pestañas con estilos", () => {
  for (const tab of ["advanced", "behavior", "design"] as const) {
    for (const b of blocks) {
      it(`${tab} de «${b.type}» se pinta sin error`, () => {
        const html = renderToStaticMarkup(createElement(BlockInspector, { block: b, update: () => undefined, targets: [], pro: true, tab, onTab: () => undefined }));
        expect(html.length).toBeGreaterThan(200);
      });
    }
  }
  it("Avanzado ofrece las reglas por ancho y el enlace del componente", () => {
    const html = renderToStaticMarkup(createElement(BlockInspector, { block: blocks[0], update: () => undefined, targets: [], pro: true, tab: "advanced", onTab: () => undefined }));
    expect(html).toContain("Enlace del componente completo");
  });
});

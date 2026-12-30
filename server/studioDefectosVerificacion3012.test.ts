// @vitest-environment node
/**
 * Defectos hallados en la verificación en navegador del 30/12: una reacción de estado con posición/escala se aplica en la web
 * (ES-038) y el aviso de «imágenes sin archivo» no cuenta las diapositivas libres del carrusel.
 */
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeBlocks } from "./_core/pageBlocks";
import { prePublishIssues } from "../shared/studio/prePublish";
vi.mock("@/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("@/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], isLoading: false }) }));
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

const text = (extra: object = {}) => ({ id: "t", type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" }, ...extra });
const view = (blocks: unknown[]) => renderToStaticMarkup(createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: normalizeBlocks(blocks) })));

describe("ES-038 reacción de estado con escala/posición", () => {
  it("el estado inicial con una reacción de escala pinta transform: scale en el marco del bloque", () => {
    const html = view([text({ interact: { react: [{ key: "k", is: "", pos: { desktop: { scale: 1.2 } } }] } })]);
    expect(html).toContain('data-lay="t"');
    expect(html).toContain("scale(1.2)");
  });
  it("sin reacciones de posición el HTML no cambia (sin marco ni estilos)", () => {
    const html = view([text({ interact: { react: [{ key: "k", is: "", data: { title: "Otro" } }] } })]);
    expect(html).not.toContain("data-lay");
  });
  it("una reacción que no está activa no aplica la escala", () => {
    const html = view([text({ interact: { react: [{ key: "k", is: "on", pos: { desktop: { scale: 1.2 } } }] } })]);
    expect(html).not.toContain("scale(1.2)");
  });
});

describe("aviso previo a publicar", () => {
  it("una diapositiva libre del carrusel no cuenta como «imagen sin archivo»", () => {
    const blocks = normalizeBlocks([{ id: "k", type: "carousel", data: { title: "", images: [{ kind: "free", html: "<p>Hola</p>", url: "", alt: "" }, { url: "/files/1/a.jpg", alt: "a" }], perView: "1", autoplay: "off", interval: "5", lightbox: "off" } }]);
    expect(prePublishIssues(blocks).some((i) => /sin archivo/.test(i.message))).toBe(false);
  });
});

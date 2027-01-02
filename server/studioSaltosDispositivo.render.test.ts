/**
 * Saltos de línea en textos simples: opción «Respetar los saltos» del bloque, que «Ignorar en {tamaño}» puede anular.
 * Sin la opción, la página publicada no cambia.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

(globalThis as { React?: unknown }).React = React;
vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));

import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { typoCss, type BlockTypo } from "../shared/studio/typo";
import { normalizeBlocks } from "./_core/pageBlocks";

const hero = (typo?: BlockTypo) => ({ ...createBlock("hero", { title: "Título", subtitle: "Primera línea\nSegunda línea" }), id: "hero1", ...(typo ? { typo } : {}) }) as PageBlock;
const html = (block: PageBlock) => renderToStaticMarkup(React.createElement(Router, { ssrPath: "/" }, React.createElement(PageBlocksView, { blocks: [block] })));

describe("saltos de línea de los textos simples", () => {
  it("sin la opción no se añade nada, tampoco con «Ignorar en» ya guardado", () => {
    expect(html(hero())).not.toContain("white-space:pre-line!important");
    const css = typoCss({ id: "hero1", typo: { body: { hideBr: ["mobile"] } } });
    expect(css).toContain(" br{display:none!important}");
    expect(css).not.toContain("white-space");
  });

  it("con la opción los saltos se respetan sin cambiar el texto", () => {
    const page = html(hero({ all: { keepBr: true } }));
    expect(page).toContain("white-space:pre-line!important");
    expect(page).toContain('data-qr="hero1"');
    expect(page).toContain("Primera línea\nSegunda línea");
  });

  it("«Ignorar en» anula el salto solo en ese tamaño, después de la regla que lo respeta", () => {
    const css = typoCss({ id: "hero1", typo: { all: { keepBr: true }, body: { hideBr: ["mobile"] } } });
    const keep = css.indexOf("white-space:pre-line!important");
    const ignore = css.indexOf("white-space:normal!important");
    expect(keep).toBeGreaterThanOrEqual(0);
    expect(ignore).toBeGreaterThan(keep);
    expect(css.slice(keep, ignore)).toContain("@media");
    expect(css.match(/white-space:normal!important/g)).toHaveLength(1);
  });

  it("la opción sobrevive a guardar; un valor que no sea verdadero se descarta", () => {
    expect(normalizeBlocks([hero({ all: { keepBr: true } })])[0]).toMatchObject({ typo: { all: { keepBr: true } } });
    const bad = normalizeBlocks([hero({ all: { keepBr: "sí" } } as unknown as BlockTypo)])[0] as { typo?: unknown };
    expect(bad.typo).toBeUndefined();
  });
});

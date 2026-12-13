/**
 * Elephant Studio: botones que llevan a una sección de la página. El identificador es estable (renombrar o mover no
 * rompe el enlace), solo los destinos ganan `id` en la web y las secciones se ofrecen con nombres comprensibles.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

(globalThis as { React?: unknown }).React = React;
vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));

import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { createBlock, duplicateBlock, type PageBlock } from "../shared/pageBlocks";
import { linkedBlockIds, sectionTargets } from "../shared/studio/sectionLinks";
import { normalizeBlocks } from "./_core/pageBlocks";

const hero = { ...createBlock("hero", { buttonLabel: "Contactar con el equipo", buttonUrl: "#bloque-form1", title: "En Blanco" }), id: "hero1" } as PageBlock;
const form = { ...createBlock("contact_form", { title: "Escríbenos" }), id: "form1" } as PageBlock;
const text = { ...createBlock("text", { title: "La entrevista" }), id: "text1" } as PageBlock;
const html = (blocks: PageBlock[]) => renderToStaticMarkup(React.createElement(Router, { ssrPath: "/" }, React.createElement(PageBlocksView, { blocks })));

describe("enlace a una sección de la página", () => {
  it("solo el destino gana id, con margen para la cabecera, y el botón lleva a él", () => {
    const page = html([hero, text, form]);
    expect(page).toContain('href="#bloque-form1"');
    expect(page).toContain('<div id="bloque-form1" class="scroll-mt-24">');
    expect(page).not.toContain('id="bloque-text1"');
    expect(html([text, form])).not.toContain('id="bloque-');
  });

  it("sobrevive a guardar, renombrar y mover; duplicar el destino no desvía el enlace", () => {
    const saved = normalizeBlocks([form, hero, text]);
    expect((saved[1].data as { buttonUrl: string }).buttonUrl).toBe("#bloque-form1");
    const renamed = { ...form, data: { ...form.data, title: "Otro título" } } as PageBlock;
    expect(html([renamed, hero])).toContain('id="bloque-form1"');
    const copy = duplicateBlock(form);
    expect(copy.id).not.toBe("form1");
    expect(html([hero, form, copy]).match(/id="bloque-/g)).toHaveLength(1);
  });

  it("ofrece las secciones por su nombre, sin separadores ni botones, y numera las repetidas", () => {
    const list = sectionTargets([hero, createBlock("separator"), form, { ...form, id: "form2" } as PageBlock], (s) => s);
    expect(list.map((t) => t.label)).toEqual(["En Blanco (Cabecera con imagen)", "Escríbenos (Contacto)", "Escríbenos (Contacto) · 2"]);
    expect([...linkedBlockIds([hero])]).toEqual(["form1"]);
  });
});

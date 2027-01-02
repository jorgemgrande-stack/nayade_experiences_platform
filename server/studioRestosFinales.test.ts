// @vitest-environment node
/** Restos finales de Studio: orientación de la tira (048), dibujo al pasar el cursor (088), foto lateral (158), errores de formulario (114) y pestañas convertidas (011/012). Datos ficticios. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { createBlock, newFormField, type BlockDataMap, type PageBlock } from "../shared/pageBlocks";
import { losslessPlan, type CompositionPlan } from "../shared/studio/compositionLossless";
import { flatBlocks } from "../shared/studio/components";
import { Tabs } from "../client/src/components/site/ExtraBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { evaluateFormSubmission } from "./_core/studioForms";
import { normalizeBlocks } from "./_core/pageBlocks";

// El renderizador pide los cortes del sitio por tRPC; aquí no hay servidor (mismo sustituto que en el resto de pruebas de pintado)
vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));
// Sin navegador: el tamaño de la ventana se simula en el hook
const screen = vi.hoisted(() => ({ mobile: false }));
vi.mock("@/hooks/useStripRow", () => ({ useStripRow: (enabled: boolean) => enabled && screen.mobile }));

const block = (type: Parameters<typeof createBlock>[0], data: Record<string, unknown>): PageBlock => ({ ...(createBlock(type, data as never) as PageBlock), id: "m1" }) as PageBlock;
const save = (blocks: PageBlock[]) => normalizeBlocks(JSON.parse(JSON.stringify(blocks)));
const html = (blocks: PageBlock[]) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks, preview: true }))));
const plan = (b: PageBlock) => losslessPlan(b) as CompositionPlan;
type Any = PageBlock & { data: any };
const svg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>';
const svg2 = '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16"/></svg>';

describe("048 orientación anunciada con la tira en móvil", () => {
  const tabs = (extra: Record<string, unknown>) => renderToStaticMarkup(createElement(Tabs, { d: { title: "", items: [{ label: "Uno", text: "a" }, { label: "Dos", text: "b" }], ...extra } as never, blockId: "t1" }));
  it("lista lateral en tira: horizontal en móvil y vertical fuera de él", () => {
    screen.mobile = true;
    expect(tabs({ layout: "side", mobileSelector: "scroll" })).toContain('aria-orientation="horizontal"');
    expect(tabs({ layout: "side" })).toContain('aria-orientation="vertical"');
    screen.mobile = false;
    expect(tabs({ layout: "side", mobileSelector: "scroll" })).toContain('aria-orientation="vertical"');
  });
});

describe("088 dibujo propio al pasar el cursor", () => {
  it("se guarda saneado, se pinta con un dibujo propio en reposo y sin él no cambia nada", () => {
    const b = block("icon", { icon: "star", svg, hoverSvg: svg2 });
    const [s] = save([b]) as Any[];
    expect(s.data.hoverSvg).toContain("<rect");
    expect(html([s])).toContain("data-icon-hover");
    const [plain] = save([block("icon", { icon: "star", svg, hoverIcon: "check", hoverSvg: "" })]) as Any[];
    expect("hoverSvg" in plain.data).toBe(false);
    expect(html([plain])).not.toContain("data-icon-hover");
  });
  it("convertir Ventajas lo conserva", () => {
    const b = block("features", { title: "", intro: "", columns: "2", items: [{ icon: "star", svg, hoverSvg: svg2, title: "A", text: "t" }] });
    const [s] = save([b]) as Any[];
    expect(s.data.items[0].hoverSvg).toContain("<rect");
    expect(plan(s).losses).toEqual([]);
    const icon = flatBlocks(save(plan(s).blocks)).find((x) => x.type === "icon") as Any;
    expect(icon.data.hoverSvg).toContain("<rect");
  });
});

describe("158 prioridad de la foto lateral", () => {
  const hero = (extra: Record<string, unknown>) => html(save([block("hero", { title: "Hola", imageUrl: "/files/a.jpg", imageAlt: "Foto", layout: "split", ...extra })]));
  it("solo se pide cuando se activa", () => {
    const second = (extra: Record<string, unknown>) => html(save([{ ...block("heading", { title: "Antes" }), id: "h0" } as PageBlock, block("hero", { title: "Hola", imageUrl: "/files/a.jpg", layout: "split", ...extra })]));
    expect(second({})).not.toMatch(/fetchpriority="high"/i);
    expect(second({ imagePriority: "high" })).toMatch(/fetchpriority="high"/i);
    expect(hero({ imagePriority: "auto" })).toBe(hero({}));
  });
});

describe("114 textos de error del formulario", () => {
  const fields = [newFormField("email", "Correo", { required: "on", role: "email" }), newFormField("text", "Nombre", { required: "on", role: "name" }), newFormField("phone", "Teléfono", { role: "phone" })];
  const form = (extra: Partial<BlockDataMap["form"]> = {}): BlockDataMap["form"] => ({ ...createBlock("form").data, fields, consent: "on", ...extra });
  const errors = (f: BlockDataMap["form"], localized?: BlockDataMap["form"]) => {
    const r = evaluateFormSubmission(f, { elapsedMs: 8000, values: { f0: "mal", f2: "x" } }, { slug: "x", localized });
    return r.kind === "invalid" ? r.errors : {};
  };
  it("vacíos: los de serie y no se guardan", () => {
    const [s] = save([block("form", { requiredError: "" })]) as Any[];
    expect(Object.keys(s.data).filter((k) => /Error$/.test(k))).toEqual([]);
    expect(errors(form())).toEqual({ f0: "Escribe un correo electrónico válido.", f1: "Este campo es obligatorio.", f2: "Escribe un teléfono válido.", consent: "Para enviarlo, acepta la política de privacidad." });
  });
  it("propios: se guardan y los usa el servidor, con los del formulario traducido por delante", () => {
    const own = { requiredError: "Falta este dato", emailError: "Revisa el correo", phoneError: "Revisa el teléfono", consentError: "Acepta la privacidad" };
    const [s] = save([block("form", own)]) as Any[];
    expect(s.data).toMatchObject(own);
    expect(errors(form(own))).toEqual({ f0: "Revisa el correo", f1: "Falta este dato", f2: "Revisa el teléfono", consent: "Acepta la privacidad" });
    expect(errors(form(own), form({ requiredError: "Pflichtfeld" })).f1).toBe("Pflichtfeld");
  });
});

describe("011 y 012 numeración, señal y etiqueta al convertir Pestañas", () => {
  const source = block("tabs", { title: "", layout: "top", numbered: "on", numberSize: "48", numberRadius: "4", activeMark: "arrow", items: [{ label: "Uno", text: "a", badge: "Oferta" }, { label: "Dos", text: "b" }] });
  it("numeración y señal pasan a la sección y se ven en la web", () => {
    const p = plan(source);
    expect(p.losses).toEqual([{ code: "tabBadge", n: 1 }]);
    const saved = save(p.blocks) as Any[];
    expect(saved[0].data).toMatchObject({ composition: "tabs", tabsNumbered: "on", tabsNumberSize: "48", tabsNumberRadius: "4", tabsMark: "arrow" });
    const out = html(saved);
    expect(out).toContain(">01</span>");
    expect(out).toContain("width:48px;height:48px;border-radius:4px");
    expect(out.match(/lucide-arrow-right/g)).toHaveLength(2);
    expect(out).toContain("Oferta");
  });
  it("sin esas opciones la sección convertida se pinta como antes", () => {
    const saved = save(plan(block("tabs", { title: "", items: [{ label: "Uno", text: "a" }, { label: "Dos", text: "b" }] })).blocks) as Any[];
    for (const k of ["tabsNumbered", "tabsMark"]) expect(k in saved[0].data).toBe(false);
    const out = html(saved);
    expect(out).not.toContain(">01</span>");
    expect(out).not.toContain("lucide-arrow-right");
  });
});

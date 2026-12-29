// @vitest-environment node
/**
 * BE-14: enlace de componente completo (`link` en el registro blockExt). Saneado del destino, ida y vuelta de la fila,
 * herramientas de agente, interacción «Ir a una página o dirección» y renderizado (enlace estirado, aria-label, rel, inerte en el editor).
 */
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeBlocks, safeLink } from "./_core/pageBlocks";
import { blockToRowData, rowToBlock } from "./pageBuilderDb";
import { BLOCK_EXT_KEYS } from "../shared/studio/blockExt";
import { BLOCK_LEVEL_PROPS } from "../shared/studio/agentOps";
import { BLOCK_LINK_CSS, blockLinkName, blockLinkZ, normalizeBlockLink, safeHref } from "../shared/studio/blockLink";
import { normalizeInteract } from "../shared/studio/interactions";
import type { PageBlock } from "../shared/pageBlocks";
// ES-047 (#2033): PageBlocksView carga los puntos de ruptura del sitio con tRPC; sin proveedor se sustituye por una versión inerte
vi.mock("@/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("@/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], isLoading: false }) }));
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { StudioEditContext } from "../client/src/components/site/PageBlocksView";
import { AGENT_TOOLS, AgentHistory, AgentRateLimiter, executeTool, type AgentToolContext } from "./studioAgentTools";
import { MemStore } from "./studioAgentMemPort";

const text = (id: string, extra: object = {}) => ({ id, type: "text", data: { title: "Hola", html: "<p>x</p>", align: "left" }, ...extra });

describe("BE-14 saneado del destino", () => {
  it("acepta página propia, ancla, http(s), mailto y tel", () => {
    for (const u of ["/contacto", "#servicios", "https://ejemplo.org/a?b=1", "http://ejemplo.org", "mailto:hola@ejemplo.org", "tel:+34600000000"]) {
      expect(normalizeBlockLink({ url: u })?.url, u).toBe(u);
    }
    expect(normalizeBlockLink({ url: "www.ejemplo.es" })?.url).toBe("https://www.ejemplo.es");
  });
  it("rechaza javascript:, data:, vbscript:, //host y vacíos", () => {
    for (const u of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "vbscript:x", "//evil.example", "", "#", "ftp://x", 7, null, {}]) {
      expect(normalizeBlockLink({ url: u }), String(u)).toBeUndefined();
    }
    expect(normalizeBlockLink(null)).toBeUndefined();
    expect(normalizeBlockLink("x")).toBeUndefined();
  });
  it("la misma lista que los botones (safeLink delega en safeHref)", () => {
    for (const u of ["/a", "#b", "javascript:1", "https://x.org", "mailto:a@b.c", "www.x.es", "{{campo.enlace.url}}"]) expect(safeLink(u)).toBe(safeHref(u));
  });
  it("apertura: solo `true` abre pestaña nueva; el nombre se limpia y se acota", () => {
    expect(normalizeBlockLink({ url: "/a", newTab: true })).toEqual({ url: "/a", newTab: true });
    expect(normalizeBlockLink({ url: "/a", newTab: "yes" })).toEqual({ url: "/a" });
    expect(normalizeBlockLink({ url: "/a", label: "  <b>Ir</b>\n a  la tienda " })?.label).toBe("b Ir /b a la tienda");
    expect(normalizeBlockLink({ url: "/a", label: "x".repeat(500) })?.label?.length).toBe(120);
  });
});

describe("BE-14 persistencia", () => {
  it("`link` es una clave del registro blockExt y de las propiedades de agente", () => {
    expect(BLOCK_EXT_KEYS).toContain("link");
    expect(BLOCK_LEVEL_PROPS).toContain("link");
  });
  it("normalizeBlocks lo conserva, sanea un destino peligroso y lo descarta", () => {
    const [ok, bad] = normalizeBlocks([text("a", { link: { url: "/tienda", newTab: true, label: "Tienda" } }), text("b", { link: { url: "javascript:alert(1)" } })]);
    expect(ok.link).toEqual({ url: "/tienda", newTab: true, label: "Tienda" });
    expect(bad.link).toBeUndefined();
  });
  it("sobrevive a la fila publicada y vuelve igual (ida y vuelta)", () => {
    const [b] = normalizeBlocks([text("a", { link: { url: "#contacto", label: "Contacto" } })]);
    const back = rowToBlock({ type: b.type, ...blockToRowData(b) }) as PageBlock;
    expect(back.link).toEqual(b.link);
    expect(normalizeBlocks([back])[0].link).toEqual(b.link);
  });
  it("un bloque sin enlace no gana la clave", () => {
    const [b] = normalizeBlocks([text("a")]);
    expect("link" in b).toBe(false);
    expect(rowToBlock({ type: b.type, ...blockToRowData(b) }) as PageBlock).not.toHaveProperty("link");
  });
  it("también dentro de una columna de sección", () => {
    const [s] = normalizeBlocks([{ id: "s", type: "section", data: { columns: [{ blocks: [text("t", { link: { url: "/x" } })] }] } }]);
    expect((s.data as any).columns[0].blocks[0].link).toEqual({ url: "/x" });
  });
});

describe("BE-14 agentes (ES-049)", () => {
  const RANK = { none: 0, edit: 1, publish: 2, admin: 3 } as const;
  const ctxOf = (store: MemStore): AgentToolContext => ({ tenantId: "t1", actor: { id: "7", name: "Ana" }, allow: (l) => RANK[l] <= 3, port: store.port(), audit: () => {}, now: () => 1_000_000, limiter: new AgentRateLimiter(), history: new AgentHistory() });
  const okR = async (ctx: AgentToolContext, name: string, args: unknown) => { const r = await executeTool(ctx, name, args); if (!r.ok) throw new Error(`${r.error.codigo}: ${r.error.mensaje}`); return r.resultado as Record<string, any>; };
  it("se escribe y se lee con modificar_bloque / leer_bloque igual que en la interfaz", async () => {
    expect(AGENT_TOOLS.length).toBeGreaterThan(0);
    const store = new MemStore(); store.add("inicio", [text("a")]);
    const ctx = ctxOf(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    const link = { url: "/tienda", newTab: true };
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { propiedades: { link } } });
    const saved = (store.pages.get("inicio")!.draft![0] as unknown as Record<string, unknown>).link;
    expect(saved).toEqual(normalizeBlocks([text("a", { link })])[0].link);
    expect((await okR(ctx, "leer_bloque", { slug: "inicio", id: "a" })).bloque.link).toEqual(saved);
  });
  it("un destino hostil escrito por el agente no se guarda", async () => {
    const store = new MemStore(); store.add("inicio", [text("a")]);
    const ctx = ctxOf(store);
    const rev = (await okR(ctx, "leer_pagina", { slug: "inicio" })).rev;
    await okR(ctx, "modificar_bloque", { slug: "inicio", rev, id: "a", cambios: { propiedades: { link: { url: "javascript:alert(1)" } } } });
    expect(JSON.stringify(store.pages.get("inicio")!.draft)).not.toMatch(/javascript:/);
  });
});

describe("BE-14 interacción «Ir a una página o dirección»", () => {
  const norm = (a: unknown) => normalizeInteract({ on: [{ id: "r1", on: "click", do: [a] }] }, { data: () => ({}), style: () => ({}) })?.on?.[0]?.do ?? [];
  it("guarda la dirección saneada y la apertura", () => {
    expect(norm({ kind: "navigate", url: "/precios", newTab: true })).toEqual([{ kind: "navigate", url: "/precios", newTab: true }]);
    expect(norm({ kind: "navigate", url: "#faq" })).toEqual([{ kind: "navigate", url: "#faq" }]);
  });
  it("descarta esquemas peligrosos y destinos vacíos", () => {
    expect(norm({ kind: "navigate", url: "javascript:alert(1)" })).toEqual([]);
    expect(norm({ kind: "navigate", url: "" })).toEqual([]);
  });
});

describe("BE-14 render", () => {
  const view = (blocks: unknown[], opts: { preview?: boolean; edit?: boolean } = {}) => {
    const bs = normalizeBlocks(blocks);
    const el = createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: bs, preview: opts.preview }));
    return renderToStaticMarkup(opts.edit ? createElement(StudioEditContext.Provider, { value: new Proxy({ a11y: undefined, fx: undefined, itemFocus: null, selectedPart: null, selectedId: null, readOnly: false, device: "desktop", raw: new Map() }, { get: (t: any, k) => (k in t ? t[k] : () => false) }) as never }, el) : el);
  };
  const withLink = text("a", { link: { url: "/tienda" } });
  it("sin enlace el HTML no cambia (ni envoltorio, ni hoja de estilos)", () => {
    const html = view([text("a")]);
    expect(html).not.toContain("data-blk");
    expect(html).not.toContain("blk-cover");
  });
  it("con enlace: un <a href> estirado como último hijo, con nombre accesible, sin envolver el contenido", () => {
    const html = view([withLink]);
    expect(html).toMatch(/<div data-blk-link="a">[\s\S]*<a [^>]*data-blk-cover=""[^>]*href="\/tienda"[^>]*><\/a><\/div>/);
    expect(html).toContain('aria-label="Hola"');
    expect(html).toContain("[data-blk-link]>a[data-blk-cover]");
    // el contenido no queda dentro del <a>
    expect(html).not.toMatch(/<a [^>]*data-blk-cover[^>]*>[^<]/);
  });
  it("pestaña nueva: target=_blank y rel noopener noreferrer; misma pestaña: sin target", () => {
    const blank = view([text("a", { link: { url: "https://ejemplo.org", newTab: true, label: "Abrir ejemplo" } })]);
    expect(blank).toMatch(/target="_blank"/);
    expect(blank).toMatch(/rel="noopener noreferrer"/);
    expect(blank).toContain('aria-label="Abrir ejemplo"');
    const same = view([text("a", { link: { url: "https://ejemplo.org" } })]);
    expect(same).not.toContain("_blank");
  });
  it("tel: y mailto: nunca abren pestaña", () => {
    expect(view([text("a", { link: { url: "tel:+34600000000", newTab: true } })])).not.toContain("_blank");
  });
  it("el enlace de un bloque interno queda por encima del de su contenedor", () => {
    const html = view([{ id: "s", type: "section", link: { url: "/fuera" }, data: { columns: [{ blocks: [text("t", { link: { url: "/dentro" } })] }] } }]);
    expect(html).toContain('href="/fuera"');
    expect(html).toContain('href="/dentro"');
    expect(html).toContain(`z-index:${blockLinkZ(0)}`);
    expect(html).toContain(`z-index:${blockLinkZ(1)}`);
    expect(blockLinkZ(1)).toBeGreaterThan(blockLinkZ(0));
  });
  it("modo editor: inerte (ni <a> estirado ni hoja de estilos): el clic selecciona y el doble clic edita", () => {
    const html = view([withLink], { edit: true });
    expect(html).not.toContain("data-blk-cover");
    expect(html).not.toContain("data-blk-link");
  });
  it("vista previa: el enlace se pinta y no navega fuera del panel (como los botones)", () => {
    const html = view([withLink], { preview: true });
    expect(html).toContain("data-blk-cover");
  });
  it("la hoja de estilos eleva los controles internos y da foco visible", () => {
    expect(BLOCK_LINK_CSS).toMatch(/:where\(a:not\(\[data-blk-cover\]\),button,input/);
    expect(BLOCK_LINK_CSS).toContain(":focus-visible");
    expect(BLOCK_LINK_CSS).not.toMatch(/javascript|expression\(/);
  });
});

describe("BE-14 nombre accesible", () => {
  it("el configurado; si no, el título sin etiquetas; si no, el nombre del tipo", () => {
    expect(blockLinkName({ url: "/a", label: "Ir" }, { title: "T" }, "Texto")).toBe("Ir");
    expect(blockLinkName({ url: "/a" }, { title: "<b>Mi</b> título" }, "Texto")).toBe("Mi título");
    expect(blockLinkName({ url: "/a" }, {}, "Texto")).toBe("Texto");
  });
});

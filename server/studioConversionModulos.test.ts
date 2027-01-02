// @vitest-environment node
/**
 * Conversión de módulos (inventario 002-006, 016, 017, 083, 086, 088, 089): anverso y reverso, carrusel, tarjetas horizontales,
 * iconos superpuestos, hueco de imagen, desplegables, contenedores anidados y dibujo del icono por estado. Datos sintéticos.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { losslessPlan, type CompositionPlan } from "../shared/studio/compositionLossless";
import { planConversion } from "../shared/studio/componentComposition";
import { flatBlocks } from "../shared/studio/components";
import { buttonPrecisionCss, effectiveIconPlace, normalizeButtonPrecision } from "../shared/studio/buttonPrecision";
import { bxIconCss } from "../client/src/components/site/bxIconCss";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";
import { normalizeBlocks } from "./_core/pageBlocks";

// El renderizador pide los cortes del sitio por tRPC; aquí no hay servidor (mismo sustituto que en el resto de pruebas de pintado)
vi.mock("@/lib/trpc", () => ({ trpc: new Proxy({}, { get: () => new Proxy({}, { get: () => ({ useQuery: () => ({ data: undefined, isLoading: true }), useMutation: () => ({ mutate: () => {}, isPending: false }) }) }) }) }));

const block = (type: Parameters<typeof createBlock>[0], data: Record<string, unknown>, extra: Record<string, unknown> = {}): PageBlock =>
  ({ ...(createBlock(type, data as never) as PageBlock), id: "m1", ...extra }) as PageBlock;
const plan = (b: PageBlock, opts: { nested?: boolean } = {}) => losslessPlan(b, opts) as CompositionPlan;
const saved = (b: PageBlock) => normalizeBlocks(JSON.parse(JSON.stringify(plan(b).blocks)));
type Any = PageBlock & { data: any; pos?: any; box?: any };
const all = (b: PageBlock) => flatBlocks(saved(b)) as Any[];
const html = (blocks: PageBlock[]) => renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks, preview: true }))));
const item = { imageUrl: "/files/a.jpg", imageAlt: "Foto", title: "Curso", text: "Descripción" };
const cards = (data: Record<string, unknown>, items: Record<string, unknown>[] = [item]) => block("cards", { title: "", intro: "", columns: "3", items, ...data });
const sectionsWith = (b: PageBlock, composition: string) => all(b).filter((x) => x.type === "section" && x.data.composition === composition);

describe("002 anverso y reverso", () => {
  const b = cards({ variant: "flip" }, [{ ...item, backTitle: "Detrás", backText: "Más datos", backImageUrl: "/files/b.jpg", backButtonLabel: "Pedir", backButtonUrl: "/p" }]);
  it("cada tarjeta es una sección de dos caras, sin pérdidas y guardable", () => {
    expect(plan(b).losses).toEqual([]);
    const [face] = sectionsWith(b, "flip");
    const [front, back] = face.data.columns.map((c: { blocks: PageBlock[] }) => JSON.stringify(c.blocks));
    expect(front).toContain("Curso");
    expect(front).not.toContain("Detrás");
    for (const s of ["Detrás", "Más datos", "/files/b.jpg", "Pedir"]) expect(back).toContain(s);
  });
  it("en la web: botón para girar y la cara oculta fuera del teclado y de los lectores", () => {
    const out = html(saved(b));
    expect(out).toContain('data-face="front"');
    expect(out).toMatch(/data-face="back"[^>]*aria-hidden="true"/);
    expect(out).toContain('aria-pressed="false"');
  });
});

describe("003 y 004 carrusel y tarjetas horizontales", () => {
  it("carrusel: una diapositiva por tarjeta con las columnas del módulo a la vista", () => {
    const b = cards({ layout: "carousel" }, [item, item, item, item]);
    expect(plan(b).losses).toEqual([]);
    const [car] = sectionsWith(b, "carousel");
    expect(car.data.columns).toHaveLength(4);
    expect(car.data).toMatchObject({ carViewDesktop: "3", carViewMobile: "1" });
  });
  it("con más de ocho tarjetas sigue siendo un carrusel: cada módulo de la columna es una diapositiva", () => {
    const b = cards({ layout: "carousel" }, Array.from({ length: 9 }, () => item));
    expect(plan(b).losses).toEqual([]);
    const [car] = sectionsWith(b, "carousel");
    expect(car.data).toMatchObject({ layout: "1", carSlides: "blocks" });
    expect(car.data.columns[0].blocks).toHaveLength(9);
    expect(html(saved(b))).toContain('data-composition="carousel"');
  });
  it("horizontal: foto en una columna y el resto en la otra", () => {
    const b = cards({ cardOrientation: "horizontal" });
    expect(plan(b).losses).toEqual([]);
    const card = all(b).find((x) => x.type === "section" && x.data.layout === "2-3")!;
    expect(card.data.columns[0].blocks.map((x: PageBlock) => x.type)).toEqual(["image"]);
    expect(card.data.columns[1].blocks.map((x: PageBlock) => x.type)).toEqual(["heading", "text"]);
  });
});

describe("005 y 089 iconos", () => {
  const svg = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/></svg>';
  it("el icono superpuesto sobre la foto conserva su posición", () => {
    const b = cards({ variant: "overlay", iconPos: "tr", iconX: "-4" }, [{ ...item, iconSvg: svg }]);
    // El icono no pierde nada; lo único que se avisa es el texto alternativo de la foto, que pasa a ser fondo
    expect(plan(b).losses).toEqual([{ code: "itemField", n: 1, field: "imageAlt" }]);
    const icon = all(b).find((x) => x.type === "icon")!;
    // 12 px del borde de la tarjeta menos sus 20 px de relleno, y 4 px más hacia dentro por el desplazamiento
    expect(icon.pos.desktop).toMatchObject({ mode: "absolute", anchor: "tr", x: { v: -4, u: "px" }, y: { v: -8, u: "px" } });
    expect(icon.pos.mobile).toMatchObject({ mode: "absolute", anchor: "tr" });
  });
  it("«Foto arriba» con icono activado lo incluye", () => {
    const b = cards({ standardIcon: "on" }, [{ ...item, iconSvg: svg }]);
    expect(plan(b).losses).toEqual([]);
    expect(all(b).some((x) => x.type === "icon")).toBe(true);
  });
  it("Ventajas: color, fondo y posición del icono pasan al bloque «Icono»", () => {
    const b = block("features", { title: "", intro: "", columns: "2", iconColor: "#ff0000", iconBg: "#00ff00", iconPos: "tl", items: [{ icon: "star", title: "A", text: "t" }] });
    expect(plan(b).losses).toEqual([]);
    const icon = all(b).find((x) => x.type === "icon")!;
    expect(icon.data).toMatchObject({ glyphColor: "#ff0000", boxColor: "#00ff00" });
    expect(icon.pos.desktop).toMatchObject({ mode: "absolute", anchor: "tl" });
    const out = html(saved(b));
    expect(out).toContain("#ff0000");
    expect(out).toContain("#00ff00");
  });
});

describe("006 hueco de imagen", () => {
  it("la tarjeta sin foto conserva el hueco, también en la web", () => {
    const b = cards({}, [{ title: "Sin foto", text: "x" }]);
    expect(plan(b).losses).toEqual([]);
    expect(all(b).find((x) => x.type === "image")!.data).toMatchObject({ url: "", emptySlot: "on" });
    expect(html(saved(b))).toContain("data-image-slot");
  });
  it("un bloque «Imagen» vacío sigue sin publicarse si no se reserva el hueco", () => {
    expect(html([block("image", { url: "" })])).not.toContain("data-image-slot");
  });
});

describe("016 desplegables", () => {
  const b = block("accordion", { title: "Dudas", firstOpen: "on", exclusive: "on", deepLink: "on", showCount: "on", items: [{ title: "Precio", text: "r1", anchor: "precio" }, { title: "Plazos", text: "r2" }] });
  it("conserva apertura exclusiva, contador, enlaces directos y el desplegable de verdad", () => {
    expect(plan(b).losses).toEqual([]);
    const [outer] = sectionsWith(b, "disclosure");
    expect(outer.data).toMatchObject({ discFirstOpen: "on", discExclusive: "on", discDeepLink: "on", discCount: "on" });
    const out = html(saved(b));
    expect(out.match(/<details/g)).toHaveLength(2);
    expect(out.match(/<details[^>]* open=""/g)).toHaveLength(1);
    expect(out).toContain('name="apartados-');
    expect(out).toContain('id="precio"');
    expect(out).toContain('id="plazos"');
    expect(out).toContain('role="status"');
  });
  it("Abrir todo y Cerrar todo, cuando no es exclusivo", () => {
    const out = html(saved(block("accordion", { title: "", toggleAll: "on", items: [{ title: "A", text: "x" }] })));
    expect(out).toContain("Abrir todo");
    expect(out).toContain("Cerrar todo");
  });
});

describe("017 dentro de una columna", () => {
  it("Tarjetas y Ventajas se convierten dentro de un contenedor y la página se puede guardar", () => {
    for (const inner of [cards({}), block("features", {})]) {
      const s = createBlock("section", { layout: "1" }) as Any;
      const page = [{ ...s, id: "o", data: { ...s.data, columns: [{ blocks: [inner] }] } } as PageBlock];
      const check = planConversion(page, "m1");
      expect(check && check.ok).toBe(true);
      if (!check || !check.ok) continue;
      const next = [{ ...s, id: "o", data: { ...s.data, columns: [{ blocks: check.blocks }] } } as PageBlock];
      expect(() => normalizeBlocks(JSON.parse(JSON.stringify(next)))).not.toThrow();
    }
  });
});

describe("083 fondo con varias piezas", () => {
  it("Ventajas con cabecera y capas: todo va dentro de una sección que recibe las capas", () => {
    const layers = [{ kind: "color", color: "#112233", opacity: 100, blend: "normal" }];
    const b = block("features", { title: "Ventajas", columns: "2", items: [{ icon: "star", title: "A", text: "t" }] }, { layers });
    const out = saved(b);
    expect(out).toHaveLength(1);
    expect(out[0].layers).toMatchObject(layers);
    expect(plan(b).losses).toEqual([]);
  });
});

describe("086 y 088 icono del botón", () => {
  const bx = (x: unknown) => normalizeButtonPrecision(x)!;
  it("encima y debajo del texto", () => {
    const top = bx({ icon: "star", devices: { desktop: { icon: { place: "top" } } } });
    expect(effectiveIconPlace(top.devices!.desktop!.icon, false)).toBe("top");
    const css = buttonPrecisionCss({ id: "b1", type: "button", data: { bx: top } });
    expect(css).toContain("flex-direction:column!important");
    expect(bxIconCss({ id: "b1", type: "cta", bx: bx({ icon: "star", devices: { desktop: { icon: { place: "bottom" } } } }) })).toContain("margin-top:8px");
  });
  it("otro dibujo al pasar el cursor y al estar activo", () => {
    const b = bx({ icon: "star", states: { hover: { icon: "check" }, active: { icon: "heart" }, focus: { icon: "check" } } });
    expect(b.states?.focus).toBeUndefined();
    const css = buttonPrecisionCss({ id: "b1", type: "button", data: { bx: b } });
    expect(css).toContain('[data-bx-swap="hover"]');
    expect(css).toContain('[data-bx-swap="active"]');
    expect(bxIconCss({ id: "b1", type: "cta", bx: b })).toContain(":is(:hover,:focus-visible)::before");
    const out = html([block("button", { label: "Ver", url: "/x", bx: b })]);
    expect(out).toContain('data-bx-swap="hover"');
    expect(out).toContain('data-bx-swap="active"');
  });
  it("un dibujo propio inseguro no se guarda", () => {
    expect(normalizeButtonPrecision({ states: { hover: { svg: "<svg><script>alert(1)</script></svg>" } } })?.states?.hover?.svg ?? "").not.toContain("script");
  });
});

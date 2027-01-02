// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { describe, expect, it, vi } from "vitest";

vi.mock("../client/src/hooks/useSiteBreakpoints", async (orig) => ({ ...(await orig<Record<string, unknown>>()), useApplySiteBreakpoints: () => undefined }));
vi.mock("../client/src/hooks/useSiteLocale", () => ({ useSiteLocale: () => ({ locale: "es", locales: ["es"], defaultLocale: "es", ready: true }) }));

import { createBlock, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { comparisonModel } from "../shared/studio/comparison";
import { STUDIO_DE } from "../shared/i18n/studioLabels";
import { normalizeBlocks } from "./_core/pageBlocks";
import { PageBlocksView } from "../client/src/components/site/PageBlocksView";

/** Presentación de precios, comparador, configurador y prueba gratuita: opciones que, sin usarse, no cambian nada. */
const make = (type: BlockType, data: object): PageBlock => {
  const b = createBlock(type);
  return normalizeBlocks([{ ...b, id: "b1", data: { ...b.data, ...data } }])[0];
};
const data = (type: BlockType, d: object) => make(type, d).data as unknown as Record<string, any>;
const render = (b: PageBlock) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Router, { ssrPath: "/" }, createElement(PageBlocksView, { blocks: [b] }))));
const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");

const plan = (name: string, extra: object = {}) => ({ name, price: "10 €", period: "al mes", description: "", features: "Una", buttonLabel: "", buttonUrl: "", highlighted: "off", ...extra });
const pricing = (extra: object = {}, hl: object = {}) => make("pricing", { title: "Planes", plans: [plan("A"), plan("B", { highlighted: "on", priceAnnual: "100 €", ...hl })], ...extra });

describe("tarjeta destacada y selector mensual/anual", () => {
  it("sin configurar no se guarda nada nuevo y se pinta como siempre", () => {
    const d = data("pricing", { badgePosition: "top", featuredLift: "sm", featuredBorder: "accent", billingPosition: "center" });
    for (const k of ["badgePosition", "featuredLift", "featuredBorder", "billingPosition"]) expect(d[k], k).toBeUndefined();
    const html = render(pricing({ billing: "on" }));
    expect(html).toContain("border-primary shadow-lg ring-1 ring-primary md:-translate-y-2");
    expect(html).toContain('class="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">Recomendado</span>');
    expect(html).toContain('class="mx-auto mb-8 flex w-fit items-center gap-1 rounded-full border border-border bg-card p-1 text-sm font-semibold"');
  });

  it("distintivo propio, su sitio, el desplazamiento y el borde", () => {
    const b = pricing({ badgePosition: "inside", featuredLift: "lg", featuredBorder: "thick" }, { badge: "El más elegido" });
    const html = render(b);
    expect(html).toContain(">El más elegido</span>");
    expect(html).not.toContain(">Recomendado</span>");
    expect(html).toContain("mb-3 self-start");
    expect(html).toContain("md:-translate-y-6");
    expect(html).toContain("ring-2 ring-primary");
    // Guardar otra vez no cambia nada
    expect(normalizeBlocks([b])[0]).toEqual(b);
    const quiet = render(pricing({ badgePosition: "none", featuredLift: "none", featuredBorder: "none" }));
    expect(quiet).not.toContain("Recomendado");
    expect(quiet).not.toContain("md:-translate-y");
    expect(quiet).not.toContain("ring-primary");
  });

  it("el selector se puede poner a un lado o junto al título", () => {
    expect(render(pricing({ billing: "on", billingPosition: "right" }))).toContain("ml-auto mb-8 flex w-fit");
    const header = render(pricing({ billing: "on", billingPosition: "header" }));
    expect(header).toContain("md:flex-row md:items-end md:justify-between");
    expect(header.indexOf("Planes")).toBeLessThan(header.indexOf('role="radiogroup"'));
    // Sin selector, la cabecera es la de siempre
    expect(render(pricing({ billing: "off", billingPosition: "header" }))).not.toContain("md:flex-row");
  });
});

const cmp = (extra: object = {}, pin = "on") =>
  make("comparison", {
    startOpen: "closed",
    cols: [{ name: "A" }, { name: "B" }],
    rows: [{ kind: "group", feature: "Uso" }, { feature: "Fija", a: "sí", b: "no", pin }, { feature: "Oculta", a: "sí", b: "no" }],
    ...extra,
  });

describe("comparativa: filas a la vista y pantallas estrechas", () => {
  const rows = (html: string) => html.match(/<tr[^>]*data-testid="comparador-fila"[^>]*>/g) ?? [];

  it("una fila puede quedarse a la vista con su grupo plegado", () => {
    const [fixed, folded] = rows(render(cmp()));
    expect(fixed).not.toContain("hidden");
    expect(folded).toContain("hidden");
    expect(render(cmp())).toContain("Mostrando 1 de 2 filas");
    expect(render(cmp({}, "off"))).toContain("Mostrando 0 de 2 filas");
    const d = cmp({}, "off").data as unknown as Record<string, any>;
    expect(d.rows[1].pin).toBeUndefined();
    expect(comparisonModel(cmp().data as unknown as Record<string, unknown>).sections[0].rows.map((r) => r.pin)).toEqual([true, false]);
  });

  it("apilar es opcional; sin ello la tabla no cambia", () => {
    const plain = render(cmp());
    expect(plain).not.toContain("max-[900px]");
    expect(plain).not.toContain('role="cell"');
    expect((cmp({ narrow: "scroll" }).data as unknown as Record<string, unknown>).narrow).toBeUndefined();
    const stack = render(cmp({ narrow: "stack", startOpen: "open" }));
    expect(stack).toContain("max-[900px]:grid");
    expect(stack).toContain("--cmp-n:2");
    for (const role of ["table", "rowgroup", "row", "columnheader", "rowheader", "cell"]) expect(stack, role).toContain(`role="${role}"`);
    expect(stack).not.toContain("max-[900px]:sticky");
    expect(render(cmp({ narrow: "stackHeader" }))).toContain("max-[900px]:sticky");
    // Una fila plegada no recibe `display` propio: sigue oculta
    expect(rows(render(cmp({ narrow: "stack" })))[1]).not.toContain("max-[900px]:grid");
  });
});

describe("configurador, cotizador y prueba gratuita", () => {
  it("las opciones se guardan solo si se usan", () => {
    const d = data("configurator", { trialStyle: "button", mobileBar: "off" });
    expect([d.trialStyle, d.mobileBar]).toEqual([undefined, undefined]);
    expect(data("configurator", { trialStyle: "link", mobileBar: "on" })).toMatchObject({ trialStyle: "link", mobileBar: "on" });
    expect(data("quote", { mobileBar: "on" }).mobileBar).toBe("on");
    expect(data("trial_signup", { pairLayout: "auto" }).pairLayout).toBeUndefined();
    expect(data("trial_signup", { pairLayout: "stack" }).pairLayout).toBe("stack");
  });

  it("enlace de prueba de texto, marcador {plan}, barra de total en móvil y pareja sector/país", () => {
    const calc = read("client/src/components/site/QuoteCalculator.tsx");
    expect(calc).toContain("replace(/\\{plan\\}/g");
    expect(calc).toContain("renderLink(href, trialText, cls, true)");
    expect(calc).toContain("sticky bottom-0");
    expect(calc).toContain("lg:hidden");
    expect(read("client/src/components/site/PageBlocksView.tsx")).toContain('data-bx-btn={b.bx && !plain ? "" : undefined}');
    expect(read("client/src/components/site/TrialSignup.tsx")).toContain('PAIR_LAYOUT[data.pairLayout ?? "auto"]');
  });

  it("los textos nuevos del panel están en alemán", () => {
    for (const label of ["Posición del distintivo", "Posición del selector mensual / anual", "Al plegar su grupo", "En pantallas estrechas", "Barra de total en móvil", "Aspecto del enlace de prueba gratuita", "Colocación de sector y país"]) expect(STUDIO_DE[label], label).toBeTruthy();
  });
});

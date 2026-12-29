// @vitest-environment node
/**
 * BE-01 (P1): «marca ajena durante la carga». Mientras la identidad de la empresa no está resuelta (consulta
 * `public.getTheme` en curso, fallida o vacía) la cabecera y el pie son una estructura neutra: ni logotipo, ni
 * nombre, ni enlaces, ni datos de contacto de ninguna empresa (tampoco los de la instalación original).
 * Con dos empresas distintas, cada una ve solo la suya. Prueba de render del servidor de los componentes reales.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { ORIGINAL } from "../shared/sinNayade";

let current: any = null;
vi.mock("@/components/TenantTheme", () => ({
  useTenantTheme: () => ({ theme: current, isLoading: !current }),
  TenantFooter: ({ theme }: any) => createElement("footer", { "data-brand": "tenant" }, createElement("span", null, theme.brandName)),
  TenantBrand: ({ theme }: any) => createElement("span", null, theme.brandName),
}));
vi.mock("@/hooks/usePublicPhone", () => ({ usePublicPhone: () => ({ phone: "", phoneTel: undefined }) }));
import PublicFooter from "@/components/PublicFooter";
import PublicNav from "@/components/PublicNav";
import { PublicNavPending, PublicFooterPending } from "@/components/PublicChromePending";

const A = { neutralSite: true, brandName: "Empresa Alfa", logoUrl: "https://cdn.example/alfa.png", contact: { phone: "", email: "", address: "" } };
const B = { neutralSite: true, brandName: "Empresa Beta", logoUrl: "https://cdn.example/beta.png", contact: { phone: "", email: "", address: "" } };
afterEach(() => { current = null; });

function noBrand(html: string) {
  expect(html).not.toMatch(/<img/i);
  expect(html).not.toMatch(/<a[\s>]/i);
  expect(html).not.toMatch(/href=/i);
  expect(html).not.toMatch(/mailto:|tel:/i);
  expect(html).not.toMatch(ORIGINAL);
  // sin texto visible
  expect(html.replace(/<[^>]*>/g, "").trim()).toBe("");
}

describe("BE-01 identidad sin resolver", () => {
  it("esqueletos neutros: sin imagen, enlaces ni texto", () => {
    noBrand(renderToStaticMarkup(createElement(PublicNavPending)));
    noBrand(renderToStaticMarkup(createElement(PublicFooterPending)));
  });
  it("el pie real, sin tema (cargando o con error), no pinta marca de nadie", () => {
    current = null;
    noBrand(renderToStaticMarkup(createElement(PublicFooter)));
  });
  it("la cabecera real, sin tema, no pinta marca de nadie", () => {
    current = null;
    noBrand(renderToStaticMarkup(createElement(PublicNav, {})));
  });
  it("dos empresas: cada una ve solo la suya, y nunca la de la otra ni la de la instalación original", () => {
    current = A;
    const fa = renderToStaticMarkup(createElement(PublicFooter));
    expect(fa).toContain("Empresa Alfa");
    expect(fa).not.toContain("Beta"); expect(fa).not.toMatch(ORIGINAL);
    current = B;
    const fb = renderToStaticMarkup(createElement(PublicFooter));
    expect(fb).toContain("Empresa Beta"); expect(fb).not.toContain("Alfa"); expect(fb).not.toMatch(ORIGINAL);
  });
  it("la cabecera solo llega a su contenido (con marca) con el tema resuelto", () => {
    const src = readFileSync("client/src/components/PublicNav.tsx", "utf8");
    expect(src).toMatch(/if \(!theme\) return <PublicNavPending \/>;\s+return <PublicNavReady/);
  });
});

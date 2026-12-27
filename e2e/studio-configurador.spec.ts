/**
 * Configurador comercial de Studio, en una empresa de LABORATORIO con administrador efímero.
 * Crea una página «qa-e2e-…» con el bloque «Configurador» y la retira al final. No publica nada real.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-configurador.spec.ts
 *
 * `/api/public/quote-catalog` se SIMULA con `page.route` y un catálogo SINTÉTICO. Los totales esperados NO se escriben a mano: se
 * calculan con la lógica comercial existente (`computeQuote`, la misma que cubre la prueba de equivalencia con `server/catalog/quote.ts`)
 * y se comparan con lo que pinta la página. Se comprueban además el contrato de la dirección de la web original
 * (plan, periodo, items=clave*cantidad, usuarios, sedes, almacenamiento), la procedencia comercial en los enlaces de
 * solicitud, prueba gratuita y contratación, y que no se envía nada. Las credenciales solo se leen del entorno.
 */
import { test, expect, type BrowserContext, type Page, type Request } from "@playwright/test";
import { computeQuote } from "../shared/studio/quoteEngine";
import { formatQuoteMoney } from "../shared/studio/quoteBlock";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, editorBlocks, login, openStructure, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, viewport: { width: 1440, height: 900 } });
test.setTimeout(420_000);

type Item = Record<string, unknown>;
const item = (key: string, name: string, family: string, over: Item = {}): Item => ({
  key, name, family, commercialStatus: "available", planned: false, scope: "company", unit: null, monthlyCents: null, yearlyCents: null, currency: "EUR", taxRateBp: 2100,
  requires: [], bundleOf: [], compatibleWith: [], inherits: null, quotas: [], addonFor: null, ...over,
});
const quotas = (u: number | null, s: number | null, g: number | null) => [{ metric: "users", included: u }, { metric: "sites", included: s }, { metric: "storage_gb", included: g }];
const CATALOG: Item[] = [
  item("essential", "Essential", "core_plan", { monthlyCents: 2900, yearlyCents: 27900, quotas: quotas(3, 1, 5) }),
  item("business", "Business", "core_plan", { monthlyCents: 7900, yearlyCents: 75900, quotas: quotas(15, 5, 50) }),
  item("addon-user-business", "Usuario adicional", "addon", { monthlyCents: 500, unit: "por usuario", addonFor: { metric: "users", step: 1, plans: ["business"] } }),
  item("hotel-net-pms", "Hotel Net PMS", "net_module", { scope: "site", monthlyCents: 6900 }),
  item("hotel-net-channel-manager", "Hotel Net Channel Manager", "net_module", { scope: "site", monthlyCents: 4900, requires: ["hotel-net-pms"] }),
  item("hotel-net-complete", "Hotel Net Completo", "net_bundle", { scope: "site", monthlyCents: 11900, commercialStatus: "on_request", bundleOf: ["hotel-net-pms", "hotel-net-channel-manager"] }),
  item("connect-tax", "Connect Impuestos", "connect", { monthlyCents: 1900 }),
  // Fuera de las familias del configurador original: no se ofrece ni se lee de la dirección
  item("ext-demo", "Extensión de demostración", "extension", { monthlyCents: 900 }),
];

const NOTICE = "Nada se contrata automáticamente: el equipo revisa tu configuración y te confirma por escrito precio y condiciones";
const BLOCKS = [{
  id: "cfg1", type: "configurator", style: { hideOn: [] },
  data: {
    title: "Configura tu Elephant", intro: "Elige y calcula", defaultPlan: "essential", visibleKeys: "", notice: NOTICE,
    trialLabel: "Empieza gratis", requestLabel: "Pedir presupuesto", contractLabel: "Contratar ahora", contractPath: "/contratacion", requestPath: "/contratacion", trialPath: "/prueba-gratuita",
  },
}];

const writes = (r: Request) => ["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) && !/\/api\/trpc|\/api\/auth|\/__|analytics|track|collect|beacon|consent|pixel|stats|visit|vitals|log/i.test(r.url());
const root = (p: Page) => p.getByTestId("cotizador").first();
const money = (c: number) => (formatQuoteMoney(c, "EUR", "es") ?? "").replace(/\s/g, "\\s");

async function mock(ctx: BrowserContext) {
  await ctx.route("**/api/public/quote-catalog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify({ state: "available", version: "v-e2e-cfg", items: CATALOG }) }));
}

test("Configurador: contrato de la dirección original, totales de la lógica comercial y enlaces con procedencia", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => { if (writes(r)) posts.push(`${r.method()} ${r.url()}`); });
  await mock(page.context());
  await login(page);
  const { slug, save } = await createPage(page, "QA e2e configurador", BLOCKS);
  try {
    expect(save.status, save.error ?? save.raw).toBe(200);
    const saved = (await editorBlocks(page, slug)).find((b) => b.id === "cfg1").data;
    expect(saved).toMatchObject({ title: "Configura tu Elephant", trialLabel: "Empieza gratis", contractPath: "/contratacion", trialPath: "/prueba-gratuita" });

    // Editor: el inspector ofrece todos los textos y rutas
    await openStructure(page, slug);
    await dismissGuide(page);
    const fr = await canvasReady(page, 1);
    await expect(fr.getByTestId("cotizador").first()).toBeVisible({ timeout: 60_000 });
    await fr.locator('[data-studio-block="cfg1"]').first().click({ position: { x: 12, y: 12 } });
    const inspector = page.locator("aside[aria-label='Inspector']");
    await expect(inspector).toBeVisible({ timeout: 20_000 });
    for (const l of ["Texto del botón de prueba gratuita", "Página de la prueba gratuita", "Página de contratación", "Página de solicitud de presupuesto", "Mensaje bajo el resultado"]) {
      await expect(inspector.getByText(l)).toBeVisible({ timeout: 30_000 });
    }

    expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
    const anon = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
    const anonPosts: string[] = [];
    try {
      await mock(anon);
      const pub = await anon.newPage();
      pub.on("request", (r) => { if (writes(r)) anonPosts.push(`${r.method()} ${r.url()}`); });

      // Dirección de la web original, con procedencia comercial y un ítem de familia no ofrecida (se ignora)
      await pub.goto(`/${slug}?utm_source=google&utm_campaign=otono&ref=socio7&plan=business&periodo=anual&items=hotel-net-pms*2,connect-tax,ext-demo&usuarios=20&sedes=2`, { waitUntil: "domcontentloaded" });
      await expect(root(pub).getByTestId("cotizador-plan")).toHaveValue("business", { timeout: 60_000 });
      await expect(root(pub).getByTestId("cotizador-periodo-anual")).toBeChecked();
      await expect(root(pub).getByTestId("cotizador-item-hotel-net-pms")).toBeChecked();
      await expect(root(pub).getByTestId("cotizador-cantidad-hotel-net-pms")).toHaveValue("2");
      await expect(root(pub).getByTestId("cotizador-item-connect-tax")).toBeChecked();
      await expect(root(pub).locator('[data-testid="cotizador-item-ext-demo"]')).toHaveCount(0);
      await expect(root(pub).getByTestId("cotizador-usuarios")).toHaveValue("20");
      await expect(root(pub).getByTestId("cotizador-sedes")).toHaveValue("2");

      // Totales: los de la lógica comercial existente, no escritos a mano
      const expected = computeQuote({ version: "v-e2e-cfg", items: CATALOG }, { plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 2 }, { key: "connect-tax" }], users: 20, sites: 2 });
      expect(expected.ok).toBe(true);
      await expect(root(pub).getByTestId("cotizador-total-anual")).toHaveText(new RegExp(money(expected.totals!.yearlyCents)));
      await expect(root(pub).getByTestId("cotizador-total-mensual")).toHaveText(new RegExp(money(expected.totals!.monthlyCents)));
      await expect(root(pub).getByTestId("cotizador-total-anualizado")).toHaveText(new RegExp(money(expected.totals!.annualizedCents)));

      // Enlaces: configuración completa + procedencia; la solicitud, con su marca; la prueba, con el plan
      const href = async (id: string) => new URL((await root(pub).locator(`a[data-testid="${id}"], [data-testid="${id}"] a`).first().getAttribute("href")) ?? "", "https://x.test");
      const contratar = await href("cotizador-enlace-contratar");
      expect(contratar.pathname).toBe("/contratacion");
      expect([contratar.searchParams.get("plan"), contratar.searchParams.get("periodo"), contratar.searchParams.get("items"), contratar.searchParams.get("usuarios"), contratar.searchParams.get("sedes")])
        .toEqual(["business", "anual", "hotel-net-pms*2,connect-tax", "20", "2"]);
      expect([contratar.searchParams.get("utm_source"), contratar.searchParams.get("utm_campaign"), contratar.searchParams.get("ref")]).toEqual(["google", "otono", "socio7"]);
      const solicitud = await href("cotizador-enlace-solicitud");
      expect(solicitud.searchParams.get("solicitud")).toBe("presupuesto");
      expect(solicitud.searchParams.get("items")).toBe("hotel-net-pms*2,connect-tax");
      const prueba = await href("configurador-enlace-prueba");
      expect(prueba.pathname).toBe("/prueba-gratuita");
      expect([prueba.searchParams.get("plan"), prueba.searchParams.get("utm_source")]).toEqual(["business", "google"]);
      await expect(root(pub).getByText("Empieza gratis").first()).toBeVisible();

      // Cambiar la configuración reescribe la dirección con el formato original y conserva la procedencia
      await root(pub).getByTestId("cotizador-periodo-mensual").check();
      await expect.poll(() => new URL(pub.url()).searchParams.get("periodo")).toBe("mensual");
      const q = new URL(pub.url()).searchParams;
      expect([q.get("plan"), q.get("items"), q.get("usuarios"), q.get("sedes"), q.get("utm_campaign"), q.get("interval")]).toEqual(["business", "hotel-net-pms*2,connect-tax", "20", "2", "otono", null]);

      // Dependencia comercial y paquete, por la misma lógica
      await pub.goto(`/${slug}?plan=essential&items=hotel-net-channel-manager`, { waitUntil: "domcontentloaded" });
      await expect(root(pub).getByTestId("cotizador-errores")).toContainText("«Hotel Net Channel Manager» requiere «Hotel Net PMS»", { timeout: 60_000 });
      await root(pub).getByTestId("cotizador-item-hotel-net-pms").check();
      await expect(root(pub).getByTestId("cotizador-errores")).toHaveCount(0);

      // Móvil: sin desbordes ni objetivos táctiles pequeños
      await pub.setViewportSize({ width: 390, height: 844 });
      const over = await pub.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(over, "la página desborda a 390 px").toBeLessThanOrEqual(1);
      for (const id of ["cotizador-plan", "cotizador-usuarios"]) {
        const h = await root(pub).getByTestId(id).evaluate((el) => Math.round(el.getBoundingClientRect().height));
        expect(h, `${id} mide ${h}px a 390 px`).toBeGreaterThanOrEqual(44);
      }
      expect(anonPosts, "la web pública no debe escribir nada").toEqual([]);
    } finally { await anon.close(); }
    expect(posts.filter((p) => !/cms|studio/i.test(p)), "el configurador no envía nada").toEqual([]);
  } finally {
    await dispose(page, slug);
  }
});

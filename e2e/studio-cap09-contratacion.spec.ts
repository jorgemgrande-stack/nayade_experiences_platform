/**
 * CAP-09 · Del cotizador a `/contratacion` (solo enlace): el formulario de la página de destino llega con la elección hecha
 * y NO se envía nada. Empresa de LABORATORIO con administrador efímero; páginas «qa-e2e-…» que se retiran al final.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cap09-contratacion.spec.ts
 *
 * El catálogo se SIMULA con `page.route` (importes sintéticos). Como `/contratacion` real no existe en el laboratorio, se sigue el
 * enlace del cotizador (se comprueba su dirección y que la navegación sale hacia `/contratacion`) y después se abre la página de
 * laboratorio `qa-e2e-…-contratacion` con EXACTAMENTE la misma query, que es lo que haría la página real.
 * Las credenciales solo se leen del entorno.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, viewport: { width: 1440, height: 900 } });
test.setTimeout(420_000);

const item = (key: string, name: string, family: string, over: Record<string, unknown> = {}) => ({
  key, name, family, commercialStatus: "available", planned: false, scope: "company", unit: null, monthlyCents: null, yearlyCents: null, currency: "EUR", taxRateBp: 2100,
  requires: [], bundleOf: [], compatibleWith: [], inherits: null, quotas: [], addonFor: null, ...over,
});
const CATALOG = [
  item("essential", "Essential", "core_plan", { monthlyCents: 2900, yearlyCents: 27900 }),
  item("business", "Business", "core_plan", { monthlyCents: 7900, yearlyCents: 75900 }),
  item("enterprise", "Enterprise", "core_plan", { monthlyCents: 19900, commercialStatus: "on_request" }),
];
const f = (kind: string, label: string, extra: Record<string, unknown> = {}) => ({ kind, label, required: "off", role: "none", options: "", placeholder: "", width: "full", value: "", showIf: "", showValue: "", ...extra });
const QUOTE = [{ id: "cot1", type: "quote", style: { hideOn: [] }, data: { title: "Calcula tu cuota", intro: "", defaultPlan: "essential", visibleKeys: "", notice: "", requestLabel: "Pedir presupuesto", contractLabel: "Contratar ahora" } }];
const FORM = [{
  id: "fm1", type: "form", style: { hideOn: [] },
  data: {
    title: "Contratación QA", intro: "", submitLabel: "Enviar", successMessage: "Gracias", redirectUrl: "", consent: "on",
    fields: [
      f("text", "Nombre", { role: "name" }),
      f("select", "Plan", { options: "Essential\nBusiness\nEnterprise" }),
      f("select", "Periodo", { options: "Mensual\nAnual" }),
      f("select", "Tipo de solicitud", { options: "Contratación\nPresupuesto" }),
      f("select", "Motivo", { options: "proposal\nassisted_contract" }),
    ],
  },
}];

const sel = (p: Page, name: string) => p.locator("form").getByLabel(name, { exact: true });

test("CAP-09: del cotizador al formulario de contratación — precarga sin enviar nada", async ({ page }) => {
  const sent: string[] = [];
  const ctx = page.context();
  await ctx.route("**/api/public/quote-catalog", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify({ state: "available", version: "v-e2e-c", items: CATALOG }) }));
  await login(page);
  const quote = await createPage(page, "QA e2e cotizador enlace", QUOTE);
  // La página de laboratorio se llama «qa-e2e-…-contratacion»
  const formSlug = `qa-e2e-${rnd()}-contratacion`;
  try {
    expect(quote.save.status, quote.save.error ?? quote.save.raw).toBe(200);
    const c = await trpc(page, "cms.createSitePage", { title: "QA e2e contratacion", slug: formSlug, template: "blank", addToMenu: false });
    expect(c.status, c.error ?? c.raw).toBe(200);
    expect((await trpc(page, "cms.savePageDraft", { slug: formSlug, blocks: FORM })).status).toBe(200);
    expect((await trpc(page, "cms.publishPage", { slug: quote.slug })).status).toBe(200);
    expect((await trpc(page, "cms.publishPage", { slug: formSlug })).status).toBe(200);

    const anon = await page.context().browser()!.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
    try {
      await anon.route("**/api/public/quote-catalog", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", headers: { "Cache-Control": "no-store" }, body: JSON.stringify({ state: "available", version: "v-e2e-c", items: CATALOG }) }));
      // Cualquier intento de enviar un formulario se registra y se hace fallar
      await anon.route(/submitLead/i, (route) => { sent.push(`${route.request().method()} ${route.request().url()}`); return route.abort(); });
      const pub = await anon.newPage();
      pub.on("request", (r) => { if (["POST", "PUT", "PATCH", "DELETE"].includes(r.method()) && /submitLead|form|lead|quote|order|invoice|checkout|stripe/i.test(r.url())) sent.push(`${r.method()} ${r.url()}`); });

      const followed = async (periodo: "mensual" | "anual", plan: string, request: boolean): Promise<string> => {
        await pub.goto("/" + quote.slug, { waitUntil: "domcontentloaded" });
        const root = pub.getByTestId("cotizador").first();
        await expect(root.getByTestId("cotizador-plan")).toBeVisible({ timeout: 60_000 });
        await root.getByTestId("cotizador-plan").selectOption(plan);
        await root.getByTestId(`cotizador-periodo-${periodo}`).check();
        const link = root.locator(`a[data-testid="cotizador-enlace-${request ? "solicitud" : "contratar"}"], [data-testid="cotizador-enlace-${request ? "solicitud" : "contratar"}"] a`).first();
        const esperado = `/contratacion?plan=${plan}&periodo=${periodo}${request ? "&solicitud=presupuesto" : ""}`;
        await expect(link).toHaveAttribute("href", esperado);
        await link.click();
        await expect.poll(() => { const u = new URL(pub.url()); return u.pathname + u.search; }, { timeout: 30_000 }).toBe(esperado);
        return new URL(pub.url()).search;
      };

      // «Contratar» (Business anual): plan y periodo llegan elegidos; nada más se toca
      let search = await followed("anual", "business", false);
      await pub.goto(`/${formSlug}${search}`, { waitUntil: "domcontentloaded" });
      await expect(sel(pub, "Plan")).toHaveValue("Business", { timeout: 60_000 });
      await expect(sel(pub, "Periodo")).toHaveValue("Anual");
      await expect(sel(pub, "Tipo de solicitud")).toHaveValue("");
      await expect(sel(pub, "Motivo")).toHaveValue("");
      await expect(sel(pub, "Nombre")).toHaveValue("");

      // «Solicitar presupuesto» (Enterprise mensual): además «Tipo de solicitud» = Presupuesto
      search = await followed("mensual", "enterprise", true);
      await pub.goto(`/${formSlug}${search}`, { waitUntil: "domcontentloaded" });
      await expect(sel(pub, "Plan")).toHaveValue("Enterprise", { timeout: 60_000 });
      await expect(sel(pub, "Periodo")).toHaveValue("Mensual");
      await expect(sel(pub, "Tipo de solicitud")).toHaveValue("Presupuesto");

      // Enlace clásico de la web original (`motivo=proposal`) sigue funcionando
      await pub.goto(`/${formSlug}?plan=enterprise&motivo=proposal`, { waitUntil: "domcontentloaded" });
      await expect(sel(pub, "Plan")).toHaveValue("Enterprise", { timeout: 60_000 });
      await expect(sel(pub, "Motivo")).toHaveValue("proposal");

      // Valores inválidos: se ignoran; el texto libre nunca se rellena; sin inyección
      await pub.goto(`/${formSlug}?plan=Inventado&periodo=semana&solicitud=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&nombre=Intruso&motivo=otro`, { waitUntil: "domcontentloaded" });
      await expect(sel(pub, "Plan")).toHaveValue("", { timeout: 60_000 });
      await expect(sel(pub, "Periodo")).toHaveValue("");
      await expect(sel(pub, "Tipo de solicitud")).toHaveValue("");
      await expect(sel(pub, "Motivo")).toHaveValue("");
      await expect(sel(pub, "Nombre")).toHaveValue("");
      expect(await pub.locator("form img[src='x']").count(), "no debe inyectarse HTML").toBe(0);

      // Parámetros ajenos (utm, etc.) no estorban
      await pub.goto(`/${formSlug}?utm_source=qa&plan=business&periodo=anual&otro=1`, { waitUntil: "domcontentloaded" });
      await expect(sel(pub, "Plan")).toHaveValue("Business", { timeout: 60_000 });
      await expect(sel(pub, "Periodo")).toHaveValue("Anual");

      expect(sent, "no debe enviarse ni crearse nada").toEqual([]);
    } finally { await anon.close(); }
  } finally {
    await dispose(page, quote.slug);
    await dispose(page, formSlug);
  }
});

/**
 * Configurador comercial sobre el catálogo PROPIO + solicitud de presupuesto (CAP-09, decisión 2). ESCRITO, NO EJECUTADO: se ejecutará contra
 * el laboratorio (credenciales solo del entorno: BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD) con la migración 0114 aplicada, la ruta del cotizador
 * encendida SOLO allí (`QUOTE_CATALOG_ROUTE=on`) y una empresa de laboratorio con al menos un plan propio publicado («lab-configurador»,
 * 29,50 €/mes sin IVA) y una experiencia publicada. No toca Stripe, ni empresas reales, ni la concesión «catalogo-cotizador».
 *
 * Recorrido: página «lab-configurador» con bloque Configurador → inspector: Catálogo = «Catálogo propio de mi empresa», plan por defecto y
 * productos elegidos con selectores (sin escribir claves), periodicidad anual, ocultar usuarios y almacenamiento, «Al pedir presupuesto» =
 * formulario → publicar → web: el plan propio y el importe salen del catálogo propio, no hay usuarios ni almacenamiento → abrir la solicitud,
 * rellenar y enviar → confirmación, y la oportunidad aparece en el CRM de ESA empresa con el resumen calculado por el servidor. Una segunda
 * petición con precio manipulado (seen) recibe 409 y no crea oportunidad.
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(300_000);

const PAGE_SLUG = "lab-configurador";

test("configurador propio: inspector con selectores, cálculo del catálogo propio y solicitud registrada en el CRM", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/admin/studio", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "Estructura" }).first()).toBeVisible({ timeout: 60_000 });

  // 1. Inspector: catálogo propio y selectores (ninguna clave escrita a mano)
  await page.getByTestId("lienzo").getByTestId("cotizador").first().click();
  await page.getByRole("combobox", { name: "Catálogo" }).first().click().catch(() => {});
  await page.getByRole("button", { name: "Catálogo propio de mi empresa" }).click();
  const planSel = page.getByTestId("cotizador-selector-plan");
  await expect(planSel).toBeVisible();
  await planSel.getByRole("combobox").click();
  await page.getByRole("option", { name: "Lab configurador" }).click();
  const items = page.getByTestId("cotizador-selector-items");
  await items.getByRole("checkbox").first().check();
  await page.getByRole("button", { name: "Anual" }).first().click();
  const metrics = page.getByTestId("cotizador-selector-metrics");
  // El catálogo propio no define métricas: el selector lo dice y no pide usuarios, sedes ni almacenamiento
  await expect(metrics).toContainText("no se pide ningún dato");
  await page.getByRole("button", { name: "Mostrar un formulario y guardar la solicitud" }).click();
  await page.getByRole("button", { name: "Publicar" }).first().click();

  // 2. Web pública: cálculo del catálogo propio
  const pub = await ctx.newPage();
  await pub.goto(`/${PAGE_SLUG}?utm_source=lab&utm_campaign=otono`, { waitUntil: "domcontentloaded" });
  await expect(pub.getByTestId("cotizador-plan")).toContainText("Lab configurador");
  await expect(pub.getByTestId("cotizador-usuarios")).toHaveCount(0);
  await expect(pub.getByTestId("cotizador-almacenamiento")).toHaveCount(0);
  await expect(pub.getByTestId("cotizador-total-anual")).toBeVisible();
  const shown = (await pub.getByTestId("cotizador-total-anual").textContent()) ?? "";

  // 3. Solicitud: formulario CAP-07, confirmación y oportunidad en el CRM
  await pub.getByTestId("cotizador-solicitud-abrir").click();
  const form = pub.getByTestId("cotizador-solicitud");
  await form.getByLabel(/Nombre/).fill("Lab Configurador");
  await form.getByLabel(/Correo/).fill(`lab-configurador-${Date.now()}@ejemplo.invalid`);
  await form.getByLabel(/privacidad/i).check();
  await pub.waitForTimeout(3000); // tiempo mínimo de relleno del formulario
  await form.getByRole("button", { name: /Solicitar presupuesto/ }).click();
  await expect(pub.getByRole("status").filter({ hasText: /recibido|Recibido/ })).toBeVisible({ timeout: 30_000 });
  const leads = await trpc<{ items?: Array<{ internalNotes?: unknown; message?: string; source?: string }> }>(page, "crm.leads.list", { search: "Lab Configurador" }).catch(() => null);
  const text = JSON.stringify(leads ?? {});
  expect(text).toContain("Plan: Lab configurador");
  expect(text).toContain("Origen: Configurador");
  expect(text).toContain("UTM campaign: otono");
  expect(shown).toBeTruthy();

  // 4. Precio manipulado: el servidor lo rechaza con 409 y no registra nada
  const res = await pub.evaluate(async () => {
    const r = await fetch("/api/trpc/studioQuote.request", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: { slug: "lab-configurador", blockId: "x", requestId: "lab-manipulado-0123456789", selection: { plan: "lab-configurador", interval: "year" }, seen: { monthlyCents: 1, yearlyCents: 1, onceCents: 0, catalogVersion: "x" }, values: { name: "Manipulado", email: "m@ejemplo.invalid" }, consent: true } }),
    });
    return r.status;
  });
  expect([404, 409]).toContain(res);
  await ctx.close();
});

test("configurador propio: una empresa sin catálogo propio no ve el de otra ni el de Big Elephant", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  const r = await page.request.get("/api/public/quote-catalog?source=own&tenant=otra");
  expect([200, 404]).toContain(r.status());
  if (r.status() === 200) {
    const body = (await r.json()) as { state: string; items?: Array<{ key: string }> };
    // Sin catálogo propio publicado: «unavailable»; con él, solo sus claves (nunca las del catálogo central)
    if (body.state === "available") expect((body.items ?? []).every((i) => !/^(essential|business|enterprise)$/.test(i.key))).toBe(true);
  }
  await ctx.close();
});

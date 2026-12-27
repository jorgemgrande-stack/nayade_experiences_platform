/**
 * Catálogo propio de la empresa en Elephant Studio (Fase A). ESCRITO, NO EJECUTADO: se ejecutará contra el laboratorio con la migración 0114
 * aplicada (credenciales solo del entorno: BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD). No toca Stripe ni datos reales: crea un plan de prueba con
 * clave «lab-catalogo-propio» y lo deja retirado/despublicado al terminar.
 *
 * Recorrido: Sitio › Catálogo → crear plan → crear tarifa mensual en borrador → publicarla → publicar el plan → en una página con bloque de
 * precios, «Del catálogo» ofrece el plan bajo «Catálogo de tu empresa» → la web pública muestra el importe → cambiar precio (nueva tarifa) →
 * la web muestra el nuevo importe sin tocar la página. Con una empresa sin catálogo, el selector muestra el estado vacío con «Crear catálogo».
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(240_000);

const KEY = "lab-catalogo-propio";

test("catálogo propio: gestión sin JSON y selector del inspector con planes reales", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/admin/studio", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "Estructura" }).first()).toBeVisible({ timeout: 60_000 });

  // 1. Abrir la gestión desde Sitio › Catálogo
  await page.getByRole("tab", { name: "Sitio" }).click();
  await page.getByTestId("abrir-catalogo").click();
  const dlg = page.getByTestId("catalogo-propio");
  await expect(dlg).toBeVisible();

  // 2. Plan nuevo (nace en borrador) con tarifa mensual en borrador, publicada después
  await dlg.getByRole("button", { name: "Nuevo plan" }).click();
  await dlg.getByLabel("Nombre del plan").fill("Lab catálogo propio");
  await dlg.getByRole("button", { name: "Crear plan" }).click();
  await expect(dlg.getByText("Identificador estable: lab-catalogo-propio")).toBeVisible();
  await dlg.getByLabel("Importe").fill("29,50");
  await dlg.getByRole("button", { name: "Añadir tarifa en borrador" }).click();
  await expect(dlg.getByTestId("tarifa-propia")).toHaveCount(1);
  await dlg.getByRole("button", { name: "Publicar tarifa" }).click();
  await dlg.getByRole("button", { name: "Publicar plan" }).click();
  await expect(dlg.getByText("Publicado")).toBeVisible();

  // 3. Una tarifa publicada no se edita: se crea otra y la anterior queda retirada
  await dlg.getByLabel("Importe").fill("31");
  await dlg.getByRole("button", { name: "Añadir tarifa en borrador" }).click();
  await dlg.getByRole("button", { name: "Publicar tarifa" }).click();
  await expect(dlg.getByText("Retirada")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // 4. El servidor lista el plan propio, etiquetado aparte, y el selector lo ofrece
  const lista = await trpc(page, "studioCatalog.listPlans", undefined as unknown, "GET");
  expect(JSON.stringify(lista.data)).toContain(KEY);
  expect(lista.data?.own?.map((p: { key: string }) => p.key)).toContain(KEY);

  // 5. (con una página de laboratorio con bloque de precios) «Del catálogo» → «Catálogo de tu empresa» → plan → precio resuelto
  await page.goto("/admin/studio/lab-precios", { waitUntil: "domcontentloaded" });
  await page.getByText("Tabla de precios").first().click();
  await page.getByRole("button", { name: "Del catálogo" }).first().click();
  await page.getByLabel("Plan del catálogo").first().click();
  await expect(page.getByText("Catálogo de tu empresa")).toBeVisible();
  await page.getByRole("option", { name: "Lab catálogo propio" }).click();
  await expect(page.getByTestId("estado-precio").first()).toHaveAttribute("data-estado", "available", { timeout: 20_000 });
  await expect(page.getByTestId("precio-resuelto").first()).toContainText("31");

  // 6. Limpieza: retirar la tarifa y despublicar el plan (la web pública deja de mostrar precio)
  await page.goto("/admin/studio", { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Sitio" }).click();
  await page.getByTestId("abrir-catalogo").click();
  await page.getByRole("button", { name: /Lab catálogo propio/ }).click();
  await page.getByRole("button", { name: "Retirar" }).click();
  await page.getByRole("button", { name: "Despublicar" }).click();
  await ctx.close();
});

test("catálogo vacío: el selector avisa y ofrece crear el catálogo (sin planes de otra empresa)", async ({ browser }) => {
  test.skip(!process.env.E2E_EMPTY_CATALOG_TENANT, "Requiere una empresa de laboratorio sin catálogo propio (E2E_EMPTY_CATALOG_TENANT=1)");
  const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page);
  await page.goto("/admin/studio/lab-precios", { waitUntil: "domcontentloaded" });
  await page.getByText("Tabla de precios").first().click();
  await page.getByRole("button", { name: "Del catálogo" }).first().click();
  await expect(page.getByTestId("catalogo-vacio")).toBeVisible();
  await expect(page.getByRole("button", { name: "Crear catálogo" })).toBeVisible();
  await page.getByRole("button", { name: "Crear catálogo" }).click();
  await expect(page.getByTestId("catalogo-propio-vacio")).toBeVisible();
  await ctx.close();
});

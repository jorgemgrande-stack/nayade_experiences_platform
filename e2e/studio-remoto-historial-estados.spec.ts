/**
 * Acreditación en navegador REMOTO de ST-03 (historial «Mis borradores»), ST-05 (estados de publicación) y ST-09
 * (gestión de páginas: retirar y volver a publicar) de Elephant Studio. Solo con la interfaz; la API se usa para PREPARAR
 * estados (guardar un borrador distinto) y para LEER lo guardado.
 *
 * Laboratorio con administrador efímero. Páginas «qa-e2e-…» propias, retiradas y borradas al final. No toca nada más.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-remoto-historial-estados.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, las pruebas se omiten.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, dismissGuide, dispose, editorBlocks, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1440, height: 900 } });
test.setTimeout(420_000);

const textBlock = (id: string, marker: string) => ({ id, type: "text", data: { title: "", html: `<p>${marker}</p>`, align: "left" }, style: { hideOn: [] } });

async function newPage(page: Page, title: string, slug: string, marker: string) {
  const c = await trpc(page, "cms.createSitePage", { title, slug, template: "blank", addToMenu: false });
  expect(c.status, c.error ?? c.raw).toBe(200);
  const s = await trpc(page, "cms.savePageDraft", { slug, blocks: [textBlock("t1", marker)] });
  expect(s.status, s.error ?? s.raw).toBe(200);
}

async function saveDraft(page: Page, slug: string, marker: string) {
  const s = await trpc(page, "cms.savePageDraft", { slug, blocks: [textBlock("t1", marker)] });
  expect(s.status, s.error ?? s.raw).toBe(200);
}

async function openStudio(page: Page, slug: string, query = "") {
  await page.goto("/admin/studio/" + slug + query, { waitUntil: "domcontentloaded" });
  await dismissGuide(page);
  await expect(page.getByRole("tab", { name: "Estructura" })).toBeVisible({ timeout: 60_000 });
  await canvasReady(page, 1);
}

/** Publicar → «Publicar ahora» (o «Volver a publicar» si ya se publicó antes). */
async function publishInStudio(page: Page, label: RegExp) {
  await page.getByRole("button", { name: label }).first().click();
  const dlg = page.getByRole("alertdialog").first();
  await expect(dlg).toBeVisible({ timeout: 20_000 });
  const go = dlg.getByRole("button", { name: /Publicar ahora/ });
  if (!(await go.isEnabled())) throw new Error("«Publicar ahora» desactivado: " + (await dlg.innerText()).replace(/\s+/g, " ").slice(0, 600));
  await go.click();
  await expect(dlg).toBeHidden({ timeout: 60_000 });
}

async function openHistory(page: Page) {
  await page.getByRole("button", { name: "Historial de versiones" }).first().click();
  await expect(page.getByRole("heading", { name: "Historial de versiones" })).toBeVisible({ timeout: 20_000 });
}

/** Fila de la tabla de Páginas, buscándola por su texto único. */
async function listingRow(page: Page, token: string, title: string) {
  await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Buscar páginas").fill(token);
  const row = page.getByRole("row").filter({ hasText: title });
  await expect(row).toHaveCount(1, { timeout: 60_000 });
  return row;
}

async function publicText(page: Page, slug: string): Promise<string> {
  await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500); // la página pública se pinta en el cliente; se vuelve a leer en los sondeos
  return page.locator("body").innerText();
}

test("ST-03: «Mis borradores» lista los puntos y «Recuperar este borrador» devuelve el contenido sin tocar la web ni perder lo que había", async ({ page }) => {
  const token = rnd();
  const slug = `qa-e2e-his-${token}`;
  const UNO = `UNO${token}`;
  const DOS = `DOS${token}`;
  try {
    await login(page);
    await newPage(page, `QA historial ${token}`, slug, UNO);

    await test.step("1. Publicar «UNO» desde Studio (queda el punto «Antes de publicar»)", async () => {
      await openStudio(page, slug);
      await publishInStudio(page, /^Publicar$/);
    });

    await test.step("2. Preparar un borrador distinto («DOS») con la web publicada intacta", async () => {
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await saveDraft(page, slug, DOS);
      expect(JSON.stringify(await editorBlocks(page, slug))).toContain(DOS);
      await expect.poll(async () => await publicText(page, slug), { timeout: 60_000, message: "la web publicada sigue mostrando UNO" }).toContain(UNO);
      expect(await page.locator("body").innerText()).not.toContain(DOS);
    });

    await test.step("3. Historial → pestañas «Publicadas» y «Mis borradores»; en «Mis borradores» están los puntos", async () => {
      await openStudio(page, slug);
      await expect((await canvasReady(page, 1)).locator("body")).toContainText(DOS, { timeout: 30_000 });
      await openHistory(page);
      await expect(page.getByRole("tab", { name: "Publicadas" })).toHaveAttribute("aria-selected", "true");
      await page.getByRole("tab", { name: "Mis borradores" }).click();
      await expect(page.getByRole("tab", { name: "Mis borradores" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText("Antes de publicar", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("Antes de tus últimos cambios", { exact: true })).toBeVisible();
      const buttons = page.getByRole("button", { name: "Recuperar este borrador" });
      expect(await buttons.count(), "un botón «Recuperar este borrador» por punto").toBeGreaterThanOrEqual(2);
      await expect(page.getByText(/\d+ bloques?/).first()).toBeVisible();
    });

    await test.step("4. Pulsar «Recuperar este borrador» en «Antes de publicar»: vuelve «UNO», la web no cambia y se avisa", async () => {
      const item = page.locator("li").filter({ has: page.getByText("Antes de publicar", { exact: true }) }).first();
      await item.getByRole("button", { name: "Recuperar este borrador" }).click();
      await expect(page.getByText("Borrador recuperado. Con Ctrl+Z vuelves a lo que tenías.").first()).toBeVisible({ timeout: 30_000 });
      const fr = await canvasReady(page, 1);
      await expect(fr.locator("body")).toContainText(UNO, { timeout: 30_000 });
      await expect(fr.locator("body")).not.toContainText(DOS);
      await expect.poll(async () => JSON.stringify(await editorBlocks(page, slug)), { timeout: 45_000, message: "el borrador del servidor pasa a UNO" }).toContain(UNO);
      expect(JSON.stringify(await editorBlocks(page, slug))).not.toContain(DOS);
    });

    await test.step("5. Ctrl+Z devuelve lo que había antes de recuperar («DOS»)", async () => {
      await page.keyboard.press("Control+z");
      const fr = await canvasReady(page, 1);
      await expect(fr.locator("body")).toContainText(DOS, { timeout: 30_000 });
      await expect.poll(async () => JSON.stringify(await editorBlocks(page, slug)), { timeout: 45_000 }).toContain(DOS);
    });

    await test.step("6. Recuperar otra vez y comprobar que «DOS» no se perdió: queda un punto «Antes de recuperar una versión» que lo contiene", async () => {
      await openHistory(page);
      await page.getByRole("tab", { name: "Mis borradores" }).click();
      const item = page.locator("li").filter({ has: page.getByText("Antes de publicar", { exact: true }) }).first();
      await item.getByRole("button", { name: "Recuperar este borrador" }).click();
      await expect(page.getByText("Borrador recuperado. Con Ctrl+Z vuelves a lo que tenías.").first()).toBeVisible({ timeout: 30_000 });
      await expect.poll(async () => JSON.stringify(await editorBlocks(page, slug)), { timeout: 45_000 }).toContain(UNO);
      await openHistory(page);
      await page.getByRole("tab", { name: "Mis borradores" }).click();
      const safety = page.locator("li").filter({ has: page.getByText("Antes de recuperar una versión", { exact: true }) }).first();
      await expect(safety, "el borrador que se sustituyó queda como punto").toBeVisible({ timeout: 30_000 });
      await safety.getByRole("button", { name: "Recuperar este borrador" }).click();
      const fr = await canvasReady(page, 1);
      await expect(fr.locator("body")).toContainText(DOS, { timeout: 30_000 });
    });

    await test.step("7. Durante todo el proceso la web publicada siguió mostrando «UNO»", async () => {
      await expect.poll(async () => await publicText(page, slug), { timeout: 60_000 }).toContain(UNO);
      expect(await page.locator("body").innerText()).not.toContain(DOS);
    });
  } finally {
    await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" }).catch(() => undefined);
    await dispose(page, slug);
  }
});

test("ST-05 + ST-09: estados de publicación en Studio y en el listado, retirar y volver a publicar (con lo nunca publicado rechazado)", async ({ page }) => {
  const token = rnd();
  const slug = `qa-e2e-est-${token}`;
  const title = `QA estados ${token}`;
  const UNO = `UNO${token}`;
  const DOS = `DOS${token}`;
  const sitioFila = (heading: string) => page.locator("section[aria-labelledby='sitio-paginas'] > div").filter({ has: page.getByRole("heading", { name: heading, exact: true }) }).getByRole("button", { name: new RegExp(title) });
  try {
    await login(page);
    await newPage(page, title, slug, UNO);

    await test.step("ST-09 a. Lo nunca publicado: «Volver a publicar» se rechaza con mensaje claro y la página sigue sin verse", async () => {
      const row = await listingRow(page, token, title);
      await expect(row.getByText("Borrador", { exact: true })).toBeVisible();
      await expect(row).toContainText("(aún no visible)");
      await row.getByRole("button", { name: `Más opciones: ${title}` }).click();
      await expect(page.getByRole("menuitem", { name: "Retirar de la web" }), "una página no publicada no se puede retirar").toHaveCount(0);
      await page.getByRole("menuitem", { name: "Volver a publicar" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg).toContainText(`¿Volver a publicar «${title}»?`);
      await dlg.getByRole("button", { name: "Publicar", exact: true }).click();
      await expect(page.getByText(/Esta página aún no se ha publicado nunca\. Ábrela en Elephant Studio, revisa su contenido y pulsa «Publicar»\./).first()).toBeVisible({ timeout: 30_000 });
      await expect(dlg).toBeHidden({ timeout: 20_000 });
      const again = page.getByRole("row").filter({ hasText: title });
      await expect(again).toContainText("(aún no visible)");
      await expect(again.getByText("Borrador", { exact: true })).toBeVisible();
    });

    await test.step("ST-05 b. Studio, pestaña Sitio: la página está en «Borradores (aún no se ven en tu web)» con la insignia «Borrador»; el historial aún está vacío", async () => {
      await openStudio(page, slug);
      await page.getByRole("tab", { name: "Sitio" }).click();
      const fila = sitioFila("Borradores (aún no se ven en tu web)");
      await expect(fila).toBeVisible({ timeout: 30_000 });
      await expect(fila.getByText("Borrador", { exact: true })).toBeVisible();
      await openHistory(page);
      await expect(page.getByText("Todavía no hay versiones. Se guardará la primera cuando publiques esta página.")).toBeVisible({ timeout: 30_000 });
      await page.keyboard.press("Escape");
    });

    await test.step("ST-05 c. Publicar: la insignia «En tu web» aparece en la versión 1 y la página pasa a «Publicadas»", async () => {
      await publishInStudio(page, /^Publicar$/);
      await openHistory(page);
      const v1 = page.locator("li").filter({ hasText: /Versión 1/ }).first();
      await expect(v1.getByText("En tu web", { exact: true })).toBeVisible({ timeout: 30_000 });
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: "Sitio" }).click();
      const fila = sitioFila("Publicadas");
      await expect(fila).toBeVisible({ timeout: 30_000 });
      await expect(fila.getByText("Publicada", { exact: true })).toBeVisible();
    });

    await test.step("ST-05 d. Con un borrador posterior («DOS») la página muestra «Cambios pendientes» en Studio y «Cambios sin publicar» en el listado", async () => {
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await saveDraft(page, slug, DOS);
      await openStudio(page, slug);
      await page.getByRole("tab", { name: "Sitio" }).click();
      const fila = sitioFila("Publicadas");
      await expect(fila.getByText("Cambios pendientes", { exact: true })).toBeVisible({ timeout: 30_000 });
      const row = await listingRow(page, token, title);
      await expect(row.getByText("Cambios sin publicar", { exact: true })).toBeVisible();
      await expect(row).not.toContainText("(aún no visible)");
    });

    await test.step("ST-09 e. Retirar: «Cancelar» no cambia nada; «Retirar de la web» la quita y avisa con lo que implica", async () => {
      const row = page.getByRole("row").filter({ hasText: title });
      await row.getByRole("button", { name: `Más opciones: ${title}` }).click();
      await page.getByRole("menuitem", { name: "Retirar de la web" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg).toContainText(`¿Retirar «${title}» de la web?`);
      await expect(dlg).toContainText("No se borra nada: el contenido y el historial se conservan");
      await dlg.getByRole("button", { name: "Cancelar" }).click();
      await expect(dlg).toBeHidden();
      await expect(row).not.toContainText("(aún no visible)");
      expect(await publicText(page, slug)).toContain(UNO);
      await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" });
      await page.getByLabel("Buscar páginas").fill(token);
      const row2 = page.getByRole("row").filter({ hasText: title });
      await row2.getByRole("button", { name: `Más opciones: ${title}` }).click();
      await page.getByRole("menuitem", { name: "Retirar de la web" }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: "Retirar de la web" }).click();
      await expect(page.getByText("La página se ha retirado de tu web. Sigue guardada como borrador.").first()).toBeVisible({ timeout: 30_000 });
      await expect(row2).toContainText("(aún no visible)", { timeout: 30_000 });
      await expect(row2.getByText("Borrador", { exact: true })).toBeVisible();
      await expect.poll(async () => (await publicText(page, slug)).includes(UNO), { timeout: 45_000, message: "la página retirada ya no debe verse" }).toBe(false);
    });

    await test.step("ST-05 f. Retirada: en el historial NINGUNA versión dice «En tu web» y en Sitio vuelve a «Borradores»", async () => {
      await openStudio(page, slug);
      await openHistory(page);
      await expect(page.locator("li").filter({ hasText: /Versión 1/ }).first()).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("En tu web", { exact: true })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await page.getByRole("tab", { name: "Sitio" }).click();
      const fila = sitioFila("Borradores (aún no se ven en tu web)");
      await expect(fila).toBeVisible({ timeout: 30_000 });
      await expect(fila.getByText("Borrador", { exact: true })).toBeVisible();
    });

    await test.step("ST-09 g. Volver a publicar: vuelve a verse el ÚLTIMO CONTENIDO PUBLICADO («UNO», no el borrador «DOS») y «En tu web» regresa", async () => {
      const row = await listingRow(page, token, title);
      await row.getByRole("button", { name: `Más opciones: ${title}` }).click();
      await expect(page.getByRole("menuitem", { name: "Retirar de la web" })).toHaveCount(0);
      await page.getByRole("menuitem", { name: "Volver a publicar" }).click();
      const dlg = page.getByRole("alertdialog");
      await expect(dlg).toContainText("con el último contenido publicado");
      await dlg.getByRole("button", { name: "Publicar", exact: true }).click();
      await expect(page.getByText("La página vuelve a estar en tu web").first()).toBeVisible({ timeout: 30_000 });
      await expect(row).not.toContainText("(aún no visible)", { timeout: 30_000 });
      await expect.poll(async () => (await publicText(page, slug)).includes(UNO), { timeout: 45_000 }).toBe(true);
      expect(await page.locator("body").innerText()).not.toContain(DOS);
      await openStudio(page, slug);
      await openHistory(page);
      await expect(page.locator("li").filter({ hasText: /Versión 1/ }).first().getByText("En tu web", { exact: true })).toBeVisible({ timeout: 30_000 });
    });
  } finally {
    await page.goto("/admin/cms/paginas", { waitUntil: "domcontentloaded" }).catch(() => undefined);
    await dispose(page, slug);
  }
});

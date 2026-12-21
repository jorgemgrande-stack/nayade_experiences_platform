/**
 * Cierre de Studio, en una empresa de LABORATORIO con administrador efímero: guardado sin conexión y ranuras vacías del
 * carrusel. Crea páginas «qa-e2e-…» en BORRADOR (no publica nada). No usar contra una empresa real.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-st-lab-guardado.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, las pruebas se omiten.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure" });
test.setTimeout(180_000);

async function login(page: Page) {
  await page.goto("/login");
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASS);
  await page.click('button[type="submit"]');
  await expect(page).toHaveURL(/\/admin/, { timeout: 30_000 });
}
async function trpc(page: Page, proc: string, input: unknown, method: "POST" | "GET" = "POST") {
  return page.evaluate(async ({ proc, input, method }) => {
    const url = method === "GET" ? `/api/trpc/${proc}?input=${encodeURIComponent(JSON.stringify({ json: input }))}` : `/api/trpc/${proc}`;
    const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify({ json: input }) });
    const j = await r.json().catch(() => null);
    return { status: r.status, error: j?.error?.json?.message as string | undefined, data: j?.result?.data?.json };
  }, { proc, input, method });
}
const text = (id: string, t: string) => ({ id, type: "text", data: { title: "", html: `<p>${t}</p>`, align: "left" }, style: { hideOn: [] } });
async function draft(page: Page, title: string, blocks: unknown[]) {
  const slug = "qa-e2e-" + Math.random().toString(36).slice(2, 8);
  const c = await trpc(page, "cms.createSitePage", { title, slug, template: "blank", addToMenu: false });
  expect(c.status, c.error).toBe(200);
  const s = await trpc(page, "cms.savePageDraft", { slug, blocks });
  expect(s.status, s.error).toBe(200);
  return slug;
}
async function openStructure(page: Page, slug: string) {
  await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Estructura" }).click({ timeout: 60_000 });
  await expect(page.locator("ol[aria-label='Bloques de la página'] > li").first()).toBeVisible({ timeout: 60_000 });
}
const types = async (page: Page, slug: string) => ((await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks ?? []).map((b: { type: string }) => b.type).join(",");

test.describe("Studio · cierre: guardado sin conexión y carrusel (laboratorio)", () => {
  test("sin conexión el indicador lo dice, no se pierde nada y al volver la red se guarda solo", async ({ page, context }) => {
    await login(page);
    const slug = await draft(page, "QA e2e sin conexión", [text("a1", "Uno"), text("a2", "Dos")]);
    await openStructure(page, slug);
    const items = page.locator("ol[aria-label='Bloques de la página'] > li");
    await expect(items).toHaveCount(2);
    await context.setOffline(true);
    await items.nth(0).getByRole("button", { name: "Duplicar bloque" }).click();
    await expect(items).toHaveCount(3);
    // Antes: «Guardando…» sin fin. Ahora: el aviso de que no hay conexión y que se guardará al volver
    await expect(page.getByText("Sin conexión: se guardará al volver")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Guardando…")).toHaveCount(0);
    // Mientras tanto, el servidor sigue con las dos versiones de antes
    await context.setOffline(false);
    await expect(page.getByText("Sin conexión: se guardará al volver")).toHaveCount(0, { timeout: 30_000 });
    await expect.poll(() => types(page, slug), { timeout: 30_000 }).toBe("text,text,text");
    // Cerrar y volver a abrir: sigue ahí
    await openStructure(page, slug);
    await expect(page.locator("ol[aria-label='Bloques de la página'] > li")).toHaveCount(3);
  });

  test("carrusel: una ranura sin foto avisa de que no se guarda, y las fotos con enlace se conservan al reabrir", async ({ page }) => {
    await login(page);
    const img = (n: number) => ({ url: `/qa-e2e-${n}.png`, alt: `Foto ${n}` });
    const slug = await draft(page, "QA e2e carrusel", [
      { id: "c1", type: "carousel", data: { title: "Galería", images: [img(1), img(2)], perView: "3", autoplay: "off", lightbox: "on" }, style: { hideOn: [] } },
    ]);
    await openStructure(page, slug);
    await page.locator("ol[aria-label='Bloques de la página'] > li").first().locator("button").first().click();
    await page.getByRole("button", { name: "Añadir imagen" }).click();
    await expect(page.getByText("Falta elegir la foto", { exact: false }).first()).toBeVisible({ timeout: 20_000 });
    // Tras el autoguardado el servidor conserva las 2 fotos reales (la ranura vacía no se guarda)
    await page.waitForTimeout(4000);
    const saved = (await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks?.[0]?.data?.images ?? [];
    expect(saved.map((i: { url: string }) => i.url)).toEqual(["/qa-e2e-1.png", "/qa-e2e-2.png"]);
    // Cerrar y reabrir: las 2 fotos siguen y sin ranura vacía ni aviso
    await openStructure(page, slug);
    await page.locator("ol[aria-label='Bloques de la página'] > li").first().locator("button").first().click();
    await expect(page.getByLabel("Descripción de la imagen 2")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Falta elegir la foto", { exact: false })).toHaveCount(0);
  });
});

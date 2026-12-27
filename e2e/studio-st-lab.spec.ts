/**
 * Comprobaciones de navegador de la auditoría ST de Elephant Studio (ST-07, 15, 17, 18, 19, 20, 21, 27).
 * Para una empresa de LABORATORIO con administrador efímero. Crea páginas en BORRADOR con slug «qa-e2e-…», fuera del menú:
 * nunca publica ni toca el resto de la web. No usar contra una empresa real.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-st-lab.spec.ts
 *
 * Las credenciales solo se leen del entorno (no se escriben en código ni en trazas). Sin ellas, las pruebas se omiten.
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
async function trpc(page: Page, proc: string, input: unknown) {
  return page.evaluate(async ({ proc, input }) => {
    const r = await fetch(`/api/trpc/${proc}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ json: input }) });
    const j = await r.json().catch(() => null);
    return { status: r.status, error: j?.error?.json?.message as string | undefined };
  }, { proc, input });
}
async function draft(page: Page, title: string, blocks: unknown[]) {
  const slug = "qa-e2e-" + Math.random().toString(36).slice(2, 8);
  const c = await trpc(page, "cms.createSitePage", { title, slug, template: "blank", addToMenu: false });
  expect(c.status, c.error).toBe(200);
  const s = await trpc(page, "cms.savePageDraft", { slug, blocks });
  expect(s.status, s.error).toBe(200);
  return slug;
}
async function openStudio(page: Page, slug: string) {
  await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "Estructura" })).toBeVisible({ timeout: 60_000 });
}
async function reviewText(page: Page) {
  await page.getByRole("button", { name: /^Publicar$/ }).first().click();
  const dlg = page.getByRole("alertdialog").first();
  await expect(dlg).toBeVisible({ timeout: 20_000 });
  return { dlg, text: (await dlg.innerText()).replace(/\s+/g, " ") };
}

test.describe("Studio · auditoría ST en navegador (laboratorio)", () => {
  test("ST-19/20/21/27: revisión antes de publicar y Estructura", async ({ page }) => {
    await login(page);
    const img = (id: string, style: Record<string, unknown>) => ({ id, type: "image", data: { url: "/x.png", alt: "Foto" }, style });
    const slug = await draft(page, "QA e2e revisión", [
      img("i1", { hideOn: [], showFrom: "2099-12-20", showUntil: "2099-12-10" }),
      img("i2", { hideOn: [], anchor: "precios" }), img("i3", { hideOn: [], anchor: "precios" }),
      { id: "t1", type: "text", data: { title: "", html: "<p>Texto oculto</p>", align: "left" }, style: { hideOn: ["desktop", "tablet", "mobile"] } },
      { id: "h1", type: "html", data: { html: '<div class="hero"><h2>Titular del HTML</h2><p>cuerpo</p></div>' } },
    ]);
    await openStudio(page, slug);
    await page.getByRole("tab", { name: "Estructura" }).click();
    await expect(page.locator("ol[aria-label='Bloques de la página']")).toContainText(/Titular del HTML/);
    const { dlg, text } = await reviewText(page);
    expect(text).toMatch(/vigencia empieza .* después de acabar/i);
    expect(text).toMatch(/ancla «precios» ya la usa otro bloque/i);
    expect(text).toMatch(/oculto en todos los dispositivos/i);
    await expect(dlg.getByRole("button", { name: /Publicar ahora/ })).toBeDisabled();
  });

  test("ST-15/17/18: formularios — validador previo y «Probar formulario»", async ({ page }) => {
    await login(page);
    const f = (kind: string, label: string, extra: Record<string, unknown> = {}) => ({ kind, label, required: "off", role: "none", options: "", placeholder: "", width: "full", value: "", ...extra });
    const slug = await draft(page, "QA e2e formulario", [{
      id: "fm1", type: "form", style: { hideOn: [] },
      data: { title: "Contacto QA", intro: "", submitLabel: "Enviar", successMessage: "Gracias", redirectUrl: "", consent: "on",
        fields: [f("text", "Asunto"), f("select", "Tipo", { required: "on", options: "" }), f("text", "Extra", { showIf: "¿Quieres más?", showValue: "Sí" })] },
    }]);
    await openStudio(page, slug);
    const { text } = await reviewText(page);
    expect(text).toMatch(/uso «Correo»/);
    expect(text).toMatch(/uso «Nombre»/);
    expect(text).toMatch(/no tiene opciones/i);
    expect(text).toMatch(/solo se muestra si/i);
    await page.keyboard.press("Escape");
    await page.getByRole("tab", { name: "Estructura" }).click();
    await page.locator("ol[aria-label='Bloques de la página'] button").first().click();
    await page.getByRole("button", { name: /Probar formulario/ }).first().click();
    await expect(page.getByRole("dialog").first()).toContainText(/No se crea ninguna oportunidad/);
  });

  for (const w of [1280, 768, 390]) {
    test(`ST-07: palabras largas sin desborde horizontal a ${w} px`, async ({ page }) => {
      await page.setViewportSize({ width: w, height: 900 });
      await login(page);
      const L = "Datenschutzgrundverordnungsdurchführungsbestimmungen";
      const slug = await draft(page, "QA e2e desbordes", [
        { id: "c1", type: "cta", data: { title: L, text: L, buttonLabel: L, buttonUrl: "/", secondaryLabel: "", secondaryUrl: "" }, style: { hideOn: [] } },
        { id: "t1", type: "text", data: { title: L, html: `<p>${L} ${L}</p>`, align: "left" }, style: { hideOn: [] } },
      ]);
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      // En anchos estrechos los paneles están plegados (no hay pestaña «Estructura»): se espera al lienzo
      await expect.poll(() => page.frames().length, { timeout: 60_000 }).toBeGreaterThan(1);
      await page.waitForTimeout(6000);
      for (const fr of page.frames()) {
        const r = await fr.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })).catch(() => null);
        if (r) expect(r.sw, `desborde horizontal a ${w} px`).toBeLessThanOrEqual(r.cw + 1);
      }
    });
  }
});

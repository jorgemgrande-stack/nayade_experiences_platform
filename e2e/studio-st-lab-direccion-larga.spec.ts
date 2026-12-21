/**
 * Verificación de #1556 (cerrojo de página con nombre de longitud fija) y de la subida de imágenes, en una empresa de
 * LABORATORIO con administrador efímero. Crea páginas «qa-e2e-…»; la que publica la retira al final. No usar contra una
 * empresa real.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-st-lab-direccion-larga.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, las pruebas se omiten.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure" });
test.setTimeout(120_000);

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
const text = (id: string, t: string) => ({ id, type: "text", data: { title: "", html: `<p>${t}</p>`, align: "left" }, style: { hideOn: [] } });

test.describe("Studio · direcciones largas y subida de imagen (laboratorio)", () => {
  for (const n of [34, 48, 60]) {
    test(`#1556: crear, guardar y publicar con una dirección de ${n} caracteres`, async ({ page }) => {
      await login(page);
      const slug = ("qa-e2e-largo-" + Math.random().toString(36).slice(2) + "x".repeat(60)).slice(0, n);
      expect(slug.length).toBe(n);
      const c = await trpc(page, "cms.createSitePage", { title: `QA e2e dirección ${n}`, slug, template: "blank", addToMenu: false });
      expect(c.status, c.error).toBe(200);
      const s = await trpc(page, "cms.savePageDraft", { slug, blocks: [text("a1", "Dirección larga")] });
      expect(s.status, s.error).toBe(200);
      const p = await trpc(page, "cms.publishPage", { slug });
      expect(p.status, p.error).toBe(200);
      // La web pública se pinta en el navegador: se lee el texto ya renderizado
      const resp = await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
      expect(resp?.status()).toBe(200);
      await expect(page.getByText("Dirección larga")).toBeVisible({ timeout: 30_000 });
      const w = await trpc(page, "cms.setPagePublished", { slug, isPublished: false });
      expect(w.status, w.error).toBe(200);
    });
  }

  test("subida de imagen con la sesión del administrador", async ({ page }) => {
    await login(page);
    // PNG de 1×1 generado en la prueba
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    const r = await page.request.post("/api/upload/image", { multipart: { image: { name: "qa-e2e.png", mimeType: "image/png", buffer: png } } });
    const body = await r.text();
    expect(r.status(), body.slice(0, 200)).toBe(200);
    expect(JSON.parse(body).url).toBeTruthy();
  });
});

/**
 * Cierre de Studio — ST-08, ST-12 y ST-14 en navegador EMULADO (no es un dispositivo físico): perfil móvil con eventos
 * táctiles (Pixel 7 e iPhone 13 emulados sobre Chromium). Empresa de LABORATORIO con administrador efímero; crea páginas
 * «qa-e2e-…» y las retira. No usar contra una empresa real.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cierre-movil.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, las pruebas se omiten.
 */
import { test, expect, devices, type Page, type BrowserContext } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "";
const EMAIL = process.env.ADMIN_EMAIL ?? "";
const PASS = process.env.ADMIN_PASSWORD ?? "";
test.skip(!BASE || !EMAIL || !PASS, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
// Solo el perfil (ventana, táctil, agente): el motor sigue siendo Chromium
const { defaultBrowserType: _a, ...pixel } = devices["Pixel 7"];
const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
test.use({ trace: "off", video: "off", screenshot: "only-on-failure" });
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

for (const [name, profile] of [["Pixel 7 (emulado)", pixel], ["iPhone 13 (emulado)", iphone]] as const) {
  test.describe(`Studio móvil · ${name}`, () => {
    // El perfil móvil se aplica a un contexto propio (test.use con isMobile/táctil dentro de un grupo no está permitido)
    let ctx: BrowserContext;
    let page: Page;
    test.beforeEach(async ({ browser }) => {
      ctx = await browser.newContext({ ...profile, baseURL: BASE });
      page = await ctx.newPage();
    });
    test.afterEach(async () => { await ctx.close(); });

    test("ST-08: el visitante puede ampliar (sin maximum-scale ni user-scalable=no) en la web y en el panel", async () => {
      await page.goto("/login");
      for (const path of ["/login", "/"]) {
        await page.goto(path, { waitUntil: "domcontentloaded" });
        const content = (await page.locator('meta[name="viewport"]').getAttribute("content")) ?? "";
        expect(content, `viewport de ${path}`).toContain("width=device-width");
        expect(content, `viewport de ${path}`).not.toMatch(/maximum-scale|user-scalable\s*=\s*(no|0)/i);
      }
    });

    test("ST-14: carrusel en móvil — flechas táctiles, paginación, detener el avance y reducir movimiento", async () => {
      await login(page);
      const images = Array.from({ length: 6 }, (_, i) => ({ url: `/qa-e2e-${i + 1}.png`, alt: `Foto ${i + 1}` }));
      const slug = await draft(page, "QA e2e carrusel móvil", [
        { id: "c1", type: "carousel", data: { title: "Galería", images, perView: "2", autoplay: "on", lightbox: "off" }, style: { hideOn: [] } },
      ]);
      expect((await trpc(page, "cms.publishPage", { slug })).status).toBe(200);
      try {
        await page.goto("/" + slug, { waitUntil: "domcontentloaded" });
        const region = page.getByRole("region", { name: "Galería" });
        await expect(region).toBeVisible({ timeout: 30_000 });
        // Flechas con tamaño táctil (≥ 44 px)
        for (const n of ["Anterior", "Siguiente"]) {
          const box = await region.getByRole("button", { name: n }).boundingBox();
          expect(box?.width ?? 0, `flecha ${n}`).toBeGreaterThanOrEqual(44);
          expect(box?.height ?? 0, `flecha ${n}`).toBeGreaterThanOrEqual(44);
        }
        const tabs = region.getByRole("tab");
        const total = await tabs.count();
        expect(total).toBeGreaterThan(1);
        const selected = () => region.locator('[role="tab"][aria-selected="true"]').getAttribute("aria-label");
        // Detener el avance automático con un toque y comprobar que no avanza solo
        const stop = region.getByRole("button", { name: "Detener el avance automático" });
        await stop.tap();
        await expect(region.getByRole("button", { name: "Reanudar el avance automático" })).toHaveAttribute("aria-pressed", "true");
        const before = await selected();
        await page.waitForTimeout(6500);
        expect(await selected(), "detenido: no debe avanzar solo").toBe(before);
        // Con toques: siguiente hasta la última página, y de vuelta
        // (un toque cada vez: el siguiente se calcula desde la página ya mostrada)
        for (let i = 0; i < total - 1; i++) {
          await region.getByRole("button", { name: "Siguiente" }).tap();
          await expect(region.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute("aria-label", `Ir a la página ${i + 2}`, { timeout: 10_000 });
        }
        await expect(region.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute("aria-label", `Ir a la página ${total}`, { timeout: 10_000 });
        await region.getByRole("button", { name: "Anterior" }).tap();
        await expect(region.locator('[role="tab"][aria-selected="true"]')).toHaveAttribute("aria-label", `Ir a la página ${total - 1}`, { timeout: 10_000 });
        // Reducir movimiento: sin botón de detener y sin avance automático
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.reload({ waitUntil: "domcontentloaded" });
        const region2 = page.getByRole("region", { name: "Galería" });
        await expect(region2).toBeVisible({ timeout: 30_000 });
        await expect(region2.getByRole("button", { name: /avance automático/ })).toHaveCount(0);
        const first = await region2.locator('[role="tab"][aria-selected="true"]').getAttribute("aria-label");
        await page.waitForTimeout(6500);
        expect(await region2.locator('[role="tab"][aria-selected="true"]').getAttribute("aria-label"), "movimiento reducido: no avanza solo").toBe(first);
      } finally {
        await page.emulateMedia({ reducedMotion: null });
        await trpc(page, "cms.setPagePublished", { slug, isPublished: false });
      }
    });

    test("ST-12: «Mover a…» con toques en el editor móvil", async () => {
      await login(page);
      const slug = await draft(page, "QA e2e mover móvil", [text("a1", "Uno"), text("a2", "Dos"), text("a3", "Tres")]);
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      // En móvil los paneles están plegados: se abren con el icono de panel de la barra superior
      const estructura = page.getByRole("tab", { name: "Estructura" });
      await page.waitForTimeout(8000);
      if (!(await estructura.isVisible().catch(() => false))) await page.touchscreen.tap(67, 20);
      await page.waitForTimeout(1500);
      if (!(await estructura.isVisible().catch(() => false))) {
        const top = await page.evaluate(() => [...document.querySelectorAll("button,[role=tab]")].map((e) => { const r = e.getBoundingClientRect(); return { n: (e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 30), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), v: r.width > 0 }; }).filter((e) => e.v && e.y < 120));
        throw new Error("No aparece la pestaña Estructura en móvil; controles de la barra superior: " + JSON.stringify(top) + " viewport " + JSON.stringify(page.viewportSize()));
      }
      await estructura.tap();
      const items = page.locator("ol[aria-label='Bloques de la página'] > li");
      await expect(items).toHaveCount(3, { timeout: 60_000 });
      await items.nth(0).locator("button").first().tap();
      await page.getByRole("button", { name: "Mover a…" }).first().tap();
      await page.getByRole("menuitem", { name: /Después del bloque 3/ }).or(page.getByText(/Después del bloque 3/)).first().tap();
      await expect.poll(async () => ((await trpc(page, "cms.pageEditor", { slug }, "GET")).data?.blocks ?? []).map((b: { id: string }) => b.id).join(","), { timeout: 30_000 }).toBe("a2,a3,a1");
    });
  });
}

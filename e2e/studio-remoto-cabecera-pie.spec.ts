/**
 * ST-24 en navegador REMOTO: sin solapes de cabecera y pie. (1) En el lienzo (1568 y 390 px) la cabecera no tapa el
 * primer bloque y el pie no tapa el último, sin desborde horizontal; (2) la hoja lateral «Cabecera y pie de tu web» se
 * abre completa a 1568 px y a 390 px (con los paneles plegados se abren con «Mostrar panel izquierdo») con sus
 * bloques de texto (título, descripción, aviso, «Cabecera», «Pie de página») uno debajo de otro, sin solaparse.
 * No cambia ningún ajuste del sitio. Página «qa-e2e-…» propia.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-remoto-cabecera-pie.spec.ts
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { BASE, HAS_ENV, canvasReady, createPage, dismissGuide, dispose, login, rnd } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.use({ baseURL: BASE || undefined, trace: "off", video: "off", screenshot: "only-on-failure", viewport: { width: 1568, height: 1000 } });
test.setTimeout(300_000);

const text = (id: string, html: string) => ({ id, type: "text", data: { title: "", html, align: "left" }, style: { hideOn: [] } });

type Box = { top: number; bottom: number; left: number; right: number };
async function box(l: Locator): Promise<Box> {
  return l.evaluate((el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; });
}

for (const [w, h] of [[1568, 1000], [390, 844]] as const) {
  test(`ST-24: lienzo a ${w} px — cabecera y pie sin solapes ni desborde`, async ({ page }) => {
    const token = rnd();
    let slug = "";
    try {
      await page.setViewportSize({ width: w, height: h });
      await login(page);
      ({ slug } = await createPage(page, `QA solapes ${token}`, [text("a1", `<p>PRIMERO ${token}</p>`), text("a2", "<p>Medio</p>"), text("a3", `<p>ÚLTIMO ${token}</p>`)]));
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      const fr = await canvasReady(page, 3);
      await expect(fr.locator("header").first()).toBeVisible({ timeout: 45_000 });
      await expect(fr.locator("footer").first()).toBeAttached({ timeout: 45_000 });
      await fr.locator("body").evaluate((b) => b.ownerDocument.defaultView!.scrollTo(0, 0));
      const head = await box(fr.locator("header").first());
      const first = await box(fr.locator('[data-studio-block="a1"]').first());
      console.log(`[ST-24 ${w}] cabecera.bottom=${Math.round(head.bottom)} primer.top=${Math.round(first.top)}`);
      const overlay = await fr.locator("header").first().evaluate((el) => getComputedStyle(el).position);
      // Cabecera transparente «sobre la portada» es un ajuste permitido: solo se exige cuando no está superpuesta a propósito
      if (!/fixed|absolute/.test(overlay) || head.bottom <= first.top + 1) expect(head.bottom, "la cabecera no tapa el primer bloque").toBeLessThanOrEqual(first.top + 1);
      else expect(head.bottom, "cabecera superpuesta (fixed/absolute): el primer bloque debe quedar debajo de ella").toBeLessThanOrEqual(first.top + 1);
      // Final de la página: el pie no tapa el último bloque
      await fr.locator("footer").first().scrollIntoViewIfNeeded();
      await fr.locator("body").evaluate((b) => b.ownerDocument.defaultView!.scrollTo(0, b.ownerDocument.documentElement.scrollHeight));
      const last = await box(fr.locator('[data-studio-block="a3"]').first());
      const foot = await box(fr.locator("footer").first());
      console.log(`[ST-24 ${w}] último.bottom=${Math.round(last.bottom)} pie.top=${Math.round(foot.top)}`);
      expect(last.bottom, "el pie no tapa el último bloque").toBeLessThanOrEqual(foot.top + 1);
      expect(foot.bottom).toBeGreaterThan(foot.top);
      const dims = await fr.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
      expect(dims.sw, "sin desborde horizontal en el lienzo").toBeLessThanOrEqual(dims.cw + 1);
    } finally {
      if (slug) await dispose(page, slug);
    }
  });

  test(`ST-24: hoja «Cabecera y pie de tu web» a ${w} px — completa y sin solapes`, async ({ page }) => {
    const token = rnd();
    let slug = "";
    try {
      await page.setViewportSize({ width: w, height: h });
      await login(page);
      ({ slug } = await createPage(page, `QA hoja ${token}`, [text("a1", "<p>Uno</p>")]));
      await page.goto("/admin/studio/" + slug, { waitUntil: "domcontentloaded" });
      await dismissGuide(page);
      await canvasReady(page, 1);
      const tab = page.getByRole("tab", { name: "Sitio" });
      if (!(await tab.isVisible().catch(() => false))) await page.getByRole("button", { name: "Mostrar panel izquierdo" }).click();
      await tab.click({ timeout: 30_000 });
      await page.getByRole("button", { name: /Cabecera y pie/ }).first().click();
      const dlg = page.getByRole("dialog").filter({ hasText: "Cabecera y pie de tu web" });
      await expect(dlg).toBeVisible({ timeout: 30_000 });
      await expect(dlg.getByRole("heading", { name: "Pie de página" })).toBeAttached({ timeout: 30_000 });
      const vp = page.viewportSize()!;
      const sheet = await box(dlg);
      console.log(`[ST-24 ${w}] hoja left=${Math.round(sheet.left)} right=${Math.round(sheet.right)} viewport=${vp.width}`);
      expect(sheet.right, "la hoja cabe en la pantalla").toBeLessThanOrEqual(vp.width + 1);
      expect(sheet.left).toBeGreaterThanOrEqual(-1);
      if (w <= 430) expect(sheet.right - sheet.left, "a móvil ocupa todo el ancho").toBeGreaterThanOrEqual(vp.width - 2);
      const dims = await dlg.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }));
      expect(dims.sw, "sin desborde horizontal en la hoja").toBeLessThanOrEqual(dims.cw + 1);

      // Bloques de texto en orden vertical y sin solaparse
      const title = dlg.getByRole("heading", { name: "Cabecera y pie de tu web" });
      const note = dlg.getByRole("note").first();
      const cab = dlg.getByRole("heading", { name: "Cabecera", exact: true });
      const pie = dlg.getByRole("heading", { name: "Pie de página", exact: true });
      await expect(note).toContainText("la cabecera y el pie son comunes a todas las páginas");
      const bT = await box(title); const bN = await box(note);
      expect(bT.bottom, "el título no se solapa con el aviso").toBeLessThanOrEqual(bN.top + 1);
      await cab.scrollIntoViewIfNeeded();
      const bC = await box(cab);
      await pie.scrollIntoViewIfNeeded();
      const bP = await box(pie);
      expect(bC.bottom).toBeLessThanOrEqual(bP.top + 1);
      // Cada texto visible dentro de la hoja está dentro de sus límites horizontales
      const outside = await dlg.evaluate((root) => {
        const rr = root.getBoundingClientRect();
        return [...root.querySelectorAll("h2,h3,p,label")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > rr.right + 1 || r.left < rr.left - 1); }).map((e) => (e.textContent ?? "").slice(0, 40));
      });
      expect(outside, "ningún texto se sale de la hoja").toEqual([]);
      // Bajar hasta el final: el pie de la hoja (último contenido) es alcanzable
      await dlg.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await expect(dlg.getByRole("button", { name: "Configurar el botón de WhatsApp" })).toBeVisible();
      // Se cierra con Escape y el editor queda usable
      await page.keyboard.press("Escape");
      await expect(dlg).toBeHidden({ timeout: 15_000 });
    } finally {
      if (slug) await dispose(page, slug);
    }
  });
}

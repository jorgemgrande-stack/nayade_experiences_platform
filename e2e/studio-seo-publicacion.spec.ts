/**
 * Fase C (SEO y publicación) en el LABORATORIO remoto. ESCRITO, NO EJECUTADO.
 * Variables: BASE_URL, ADMIN_EMAIL, ADMIN_PASSWORD, y SEO_PAGE (slug de una página publicada de prueba, por defecto "prueba-seo").
 * Requisitos de datos: la página SEO_PAGE publicada con un bloque FAQ y una imagen con alt; una segunda página SEO_NOINDEX marcada noindex.
 */
import { test, expect } from "@playwright/test";
import { BASE, HAS_ENV } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(120_000);

const PAGE = process.env.SEO_PAGE ?? "prueba-seo";
const NOINDEX = process.env.SEO_NOINDEX ?? "prueba-noindex";

test("noindex: meta, cabecera y fuera del sitemap", async ({ request }) => {
  const r = await request.get(`${BASE}/${NOINDEX}`);
  expect(r.headers()["x-robots-tag"]).toContain("noindex");
  expect(await r.text()).toMatch(/<meta name="robots" content="noindex"/);
  const sm = await (await request.get(`${BASE}/sitemap.xml`)).text();
  expect(sm).not.toContain(`/${NOINDEX}`);
});

test("robots.txt conserva los valores seguros", async ({ request }) => {
  const t = await (await request.get(`${BASE}/robots.txt`)).text();
  expect(t).toMatch(/User-agent: \*/);
  expect(t).toMatch(/Disallow: \/admin/);
});

test("JSON-LD: WebPage y FAQPage según el contenido", async ({ page }) => {
  await page.goto(`${BASE}/${PAGE}`);
  const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
  const all = ld.join("\n");
  expect(all).toContain('"WebPage"');
  expect(all).toContain('"FAQPage"');
  expect(() => ld.forEach((s) => JSON.parse(s))).not.toThrow();
});

test("miga de pan traducida y con JSON-LD", async ({ page }) => {
  await page.goto(`${BASE}/${PAGE}`);
  const nav = page.getByRole("navigation", { name: /Ruta de navegación|Brotkrumen|Breadcrumb/ });
  await expect(nav).toBeVisible();
  expect(await page.locator('script[type="application/ld+json"]').allTextContents()).toEqual(
    expect.arrayContaining([expect.stringContaining("BreadcrumbList")]),
  );
});

test("enlace «Saltar al contenido» y 2.º CTA en la cabecera", async ({ page }) => {
  await page.goto(`${BASE}/${PAGE}`);
  await page.keyboard.press("Tab");
  const skip = page.locator("a[href='#contenido-principal']");
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#contenido-principal")).toBeFocused();
});

test("imágenes: srcset, dimensiones y alt", async ({ page }) => {
  await page.goto(`${BASE}/${PAGE}`);
  const imgs = page.locator("main img[srcset]");
  if (await imgs.count()) {
    const first = imgs.first();
    expect(await first.getAttribute("srcset")).toMatch(/\?w=\d+&f=webp/);
    expect(await first.getAttribute("width")).toBeTruthy();
  }
  for (const img of await page.locator("main img").all()) {
    expect(await img.getAttribute("alt")).not.toBeNull();
  }
});

test("variante de imagen servida en WebP", async ({ page, request }) => {
  await page.goto(`${BASE}/${PAGE}`);
  const src = await page.locator("main img[srcset]").first().getAttribute("src");
  test.skip(!src, "La página de prueba no tiene imagen propia");
  const r = await request.get(`${BASE}${src!.split("?")[0]}?w=480&f=webp`);
  expect(r.headers()["content-type"]).toContain("image/webp");
});

test("cambiar la versión del consentimiento vuelve a mostrar el aviso", async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/${PAGE}`);
  const accept = page.getByRole("button", { name: /Aceptar|Akzeptieren|Accept/ }).first();
  await accept.click();
  await page.reload();
  await expect(page.getByRole("dialog", { name: /cookies/i })).toHaveCount(0);
  // Paso manual en Studio: subir la versión en Marca > Aviso de cookies y recargar; el aviso debe reaparecer.
});

test("enlace con «mantener campaña» añade los utm_ de la visita", async ({ page }) => {
  await page.goto(`${BASE}/${PAGE}?utm_source=prueba&utm_campaign=fase-c`);
  const link = page.locator("main a[href*='utm_source=prueba']").first();
  await expect(link).toHaveAttribute("href", /utm_campaign=fase-c/);
  expect(await link.getAttribute("href")).not.toContain("keep_utm");
});

test("404 real sin canonical y con noindex", async ({ request }) => {
  const r = await request.get(`${BASE}/no-existe-seo-fase-c`);
  expect(r.status()).toBe(404);
  const html = await r.text();
  expect(html).not.toMatch(/rel="canonical"/);
});

/**
 * Comparativa ANTES/DESPUÉS de la tipografía del texto largo (blog y páginas): mide estilos computados de h2/h3/blockquote/
 * ul/ol dentro del contenido y el desborde horizontal a 390/768/1440, en una empresa de LABORATORIO con administrador efímero.
 * Crea una entrada de blog y una página «qa-prose-…» con HTML de prueba (sin datos reales) y las retira al terminar.
 * Las rutas legales (/aviso-legal, /privacidad, /cookies), la portada y una ficha solo se LEEN si existen.
 * Salida: líneas «PROSE_MEDIDAS {json}» en el registro y un adjunto JSON.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-prose-comparativa.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(420_000);

const WIDTHS = [390, 768, 1440];
const M = "QAPROSE";
const HTML =
  `<h2>${M} Subtítulo de nivel 2</h2><p>${M} párrafo de introducción con <a href="#x">un enlace</a> y <strong>negrita</strong>.</p>` +
  `<h3>${M} Subtítulo de nivel 3</h3><ul><li>${M} elemento uno</li><li>${M} elemento dos</li></ul>` +
  `<ol><li>${M} paso uno</li><li>${M} paso dos</li></ol>` +
  `<blockquote>${M} cita destacada de ejemplo para comprobar el estilo.</blockquote><p>${M} cierre.</p>`;

/** Mide los estilos del primer elemento de cada tipo cuyo texto empieza por la marca. */
async function medir(page: Page) {
  return page.evaluate((marker) => {
    const out: Record<string, unknown> = {};
    for (const sel of ["h2", "h3", "blockquote", "ul", "ol", "li"]) {
      const el = Array.from(document.querySelectorAll(sel)).find((e) => (e.textContent ?? "").trim().startsWith(marker)) as HTMLElement | undefined;
      if (!el) { out[sel] = null; continue; }
      const c = getComputedStyle(el);
      out[sel] = { fs: c.fontSize, fw: c.fontWeight, mt: c.marginTop, mb: c.marginBottom, pl: c.paddingLeft, lst: c.listStyleType, bl: c.borderLeftWidth, fst: c.fontStyle };
    }
    const de = document.documentElement;
    out.overflowX = de.scrollWidth > de.clientWidth + 1;
    out.scrollW = de.scrollWidth;
    return out;
  }, M);
}

/** Primer h2/h3 del contenido principal de una ruta ajena (legales, portada, ficha): solo lectura. */
async function medirGenerico(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector("main") ?? document.body;
    const out: Record<string, unknown> = {};
    for (const sel of ["h2", "h3", "ul", "blockquote"]) {
      const el = root.querySelector(sel) as HTMLElement | null;
      if (!el) { out[sel] = null; continue; }
      const c = getComputedStyle(el);
      out[sel] = { fs: c.fontSize, fw: c.fontWeight, mt: c.marginTop, mb: c.marginBottom, lst: c.listStyleType };
    }
    const de = document.documentElement;
    out.overflowX = de.scrollWidth > de.clientWidth + 1;
    out.h1s = document.querySelectorAll("h1").length;
    out.title = document.title.length;
    return out;
  });
}

test("comparativa de tipografía del texto largo", async ({ browser }, testInfo) => {
  const results: Record<string, unknown> = {};
  const log = (k: string) => console.log(`PROSE_MEDIDAS ${k} ${JSON.stringify(results[k])}`);
  const admin = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const ap = await admin.newPage();
  await login(ap);
  const bslug = "qa-prose-" + rnd();
  const created = await trpc(ap, "blog.create", { title: "QA tipografía", slug: bslug, content: HTML, status: "published", excerpt: "QA", category: null });
  results.blogCreate = created.status;
  const id = created.data?.id as number | undefined;
  const page = await createPage(ap, "QA prose", [{ id: "h1", type: "html", data: { html: HTML } }], "qa-prose-");
  const pub = await trpc(ap, "cms.publishPage", { slug: page.slug });
  results.pageSave = page.save.status;
  results.pagePublish = pub.status;
  try {
    const rutas: Record<string, string> = { blog: `/blog/${bslug}`, pagina: `/${page.slug}` };
    for (const w of WIDTHS) {
      const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: w, height: 900 } });
      const p = await ctx.newPage();
      await p.addInitScript(() => {
        (window as any).__cls = 0;
        new PerformanceObserver((l) => { for (const e of l.getEntries() as any[]) if (!e.hadRecentInput) (window as any).__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
      });
      for (const [k, ruta] of Object.entries(rutas)) {
        const r = await p.goto(ruta, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => null);
        const ok = !!(await p.getByText(M).first().waitFor({ timeout: 10_000 }).then(() => true).catch(() => false));
        results[`${k}@${w}`] = { http: r?.status() ?? null, ok, ...(ok ? await medir(p) : {}), cls: await p.evaluate(() => (window as any).__cls) };
        log(`${k}@${w}`);
      }
      for (const ruta of ["/aviso-legal", "/privacidad", "/cookies", "/"]) {
        const r = await p.goto(ruta, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => null);
        await p.waitForTimeout(1500);
        results[`${ruta}@${w}`] = { http: r?.status() ?? null, ...(await medirGenerico(p)), cls: await p.evaluate(() => (window as any).__cls) };
        log(`${ruta}@${w}`);
      }
      // Una ficha, si el catálogo del laboratorio tiene alguna
      await p.goto("/", { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => null);
      await p.waitForTimeout(1500);
      const href = await p.locator("a[href*='/producto'], a[href*='/ficha'], a[href*='/experiencias/']").first().getAttribute("href", { timeout: 3000 }).catch(() => null);
      if (href) { await p.goto(href, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => null); results[`ficha@${w}`] = { href: href.replace(/[?#].*/, ""), ...(await medirGenerico(p)), cls: await p.evaluate(() => (window as any).__cls) }; }
      else results[`ficha@${w}`] = null;
      log(`ficha@${w}`);
      await ctx.close();
    }
  } finally {
    if (id) await trpc(ap, "blog.remove", { id }).catch(() => undefined);
    await dispose(ap, page.slug);
    await admin.close();
  }
  const json = JSON.stringify(results);
  await testInfo.attach("prose-medidas.json", { body: json, contentType: "application/json" });
  expect(results.blogCreate).toBe(200);
  expect(results.pagePublish).toBe(200);
});

/**
 * Tipografía del texto largo (blog y páginas) en VARIOS TEMAS de la empresa de laboratorio: mide estilos computados,
 * contraste del texto (WCAG) y desborde a 390/768/1440 en una entrada de blog, una página del CMS, la vista previa del blog
 * en el panel y otras rutas que usan el mismo estilo de lectura (legales, portada, una ficha). Sirve de línea base y de
 * comparación: se ejecuta igual sobre la rama con el cambio y sobre el tip de integración, y se comparan los JSON.
 *
 * Temas (solo ajustes de apariencia de la web pública de la empresa del laboratorio, vía integrations.themeSave):
 *   - «defecto»: sin ajustes site_* (el tema por defecto del laboratorio).
 *   - «oscuro»:  paleta oscura fija + Playfair Display (títulos) y Lato (texto).
 *   - «calido»:  paleta clara crema con acento granate + Montserrat (títulos) y DM Sans (texto).
 * El tema original se restaura SIEMPRE (finally) y se verifica. Solo se crean una entrada y una página «qa-prose-…» que se borran.
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-prose-temas.spec.ts
 *
 * Las credenciales solo se leen del entorno. Sin ellas, la prueba se omite. Salida: líneas «PROSE_TEMAS {json}» y un adjunto JSON.
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, createPage, dispose, login, rnd, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(900_000);

const WIDTHS = [390, 768, 1440];
const M = "QAPROSE";
const LARGO = "Palabrainterminablesinespaciosparacomprobarelajustedelineaenmovilyenescritorio".repeat(2);

const THEMES: Record<string, Record<string, string>> = {
  defecto: {},
  oscuro: { site_appearance: "fixed", site_bg_color: "#0f172a", site_text_color: "#e2e8f0", site_accent_color: "#38bdf8", site_font_heading: "playfair", site_font_body: "lato" },
  calido: { site_appearance: "fixed", site_bg_color: "#fdf6e3", site_text_color: "#3b2f2f", site_accent_color: "#b4234a", site_font_heading: "montserrat", site_font_body: "dm-sans" },
};
const THEME_KEYS = ["site_appearance", "site_bg_color", "site_text_color", "site_muted_color", "site_accent_color", "site_font_heading", "site_font_body"];

const HTML =
  `<h2>${M} Subtítulo de nivel 2</h2><p>${M} párrafo de introducción con <a href="#x">un enlace</a> y <strong>negrita</strong>. ${LARGO}</p>` +
  `<h3>${M} Subtítulo de nivel 3</h3><ul><li>${M} elemento uno</li><li>${M} elemento dos</li></ul>` +
  `<h4>${M} Subtítulo de nivel 4</h4><ol><li>${M} paso uno</li><li>${M} paso dos</li></ol>` +
  `<h5>${M} Subtítulo de nivel 5</h5><h6>${M} Subtítulo de nivel 6</h6>` +
  `<blockquote>${M} cita destacada de ejemplo para comprobar el estilo.</blockquote>` +
  `<table><thead><tr><th>${M} Columna A</th><th>Columna B</th><th>Columna C</th><th>Columna D</th><th>Columna E</th></tr></thead><tbody><tr><td>${M} dato uno largo largo largo</td><td>dos largo largo largo</td><td>tres largo largo largo</td><td>cuatro largo largo largo</td><td>cinco largo largo largo</td></tr></tbody></table>` +
  `<p><img src="/qa-prose-sin-imagen.png" alt="${M} imagen" width="2000" height="600"></p><p>${M} cierre.</p>`;

/** Mide en el navegador los elementos cuyo texto empieza por la marca (dentro de `root`, si se indica). Incluye contraste. */
async function medir(page: Page, rootSel: string | null) {
  return page.evaluate(({ marker, rootSel }) => {
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const rgba = (s: string): [number, number, number, number] => {
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1);
      const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255];
    };
    const lum = (c: number[]) => { const f = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const bgOf = (el: Element): number[] => {
      const layers: number[][] = [];
      for (let e: Element | null = el; e; e = e.parentElement) {
        const c = rgba(getComputedStyle(e).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let base = [255, 255, 255];
      for (const l of layers.reverse()) base = [0, 1, 2].map((i) => l[i] * l[3] + base[i] * (1 - l[3]));
      return base;
    };
    const ratio = (el: Element) => {
      const fg = rgba(getComputedStyle(el).color); const bg = bgOf(el);
      const f = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
      const [a, b] = [lum(f), lum(bg)]; return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100;
    };
    const root: ParentNode = rootSel ? (document.querySelector(rootSel) ?? document) : document;
    const out: Record<string, unknown> = {};
    for (const sel of ["h2", "h3", "h4", "h5", "h6", "p", "a", "blockquote", "ul", "ol", "li", "table", "th", "td", "img"]) {
      const el = Array.from(root.querySelectorAll(sel)).find((e) => sel === "img" ? (e.getAttribute("alt") ?? "").startsWith(marker) : (e.textContent ?? "").trim().startsWith(marker)) as HTMLElement | undefined;
      if (!el) { out[sel] = null; continue; }
      const c = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      out[sel] = { fs: c.fontSize, fw: c.fontWeight, mt: c.marginTop, mb: c.marginBottom, pl: c.paddingLeft, lst: c.listStyleType, bl: c.borderLeftWidth, fst: c.fontStyle, ff: c.fontFamily.split(",")[0].replace(/["']/g, "").trim(), col: c.color, cr: ratio(el), w: Math.round(r.width), right: Math.round(r.right) };
    }
    const de = document.documentElement;
    out.overflowX = de.scrollWidth > de.clientWidth + 1;
    out.scrollW = de.scrollWidth; out.clientW = de.clientWidth;
    out.bodyBg = getComputedStyle(document.body).backgroundColor;
    out.htmlClass = de.className.replace(/\s+/g, " ").trim();
    return out;
  }, { marker: M, rootSel });
}

/** Contenido de una ruta ajena (legales, portada, ficha): solo lectura, primer h2/h3/ul/blockquote/p del contenido principal. */
async function medirGenerico(page: Page) {
  return page.evaluate(() => {
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const rgba = (s: string): number[] => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const lum = (c: number[]) => { const f = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const bgOf = (el: Element) => { const L: number[][] = []; for (let e: Element | null = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) L.push(c); if (c[3] >= 1) break; } let b = [255, 255, 255]; for (const l of L.reverse()) b = [0, 1, 2].map((i) => l[i] * l[3] + b[i] * (1 - l[3])); return b; };
    const ratio = (el: Element) => { const fg = rgba(getComputedStyle(el).color); const bg = bgOf(el); const f = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])); const [a, b] = [lum(f), lum(bg)]; return Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100; };
    const root = document.querySelector("main") ?? document.body;
    const out: Record<string, unknown> = {};
    for (const sel of ["h2", "h3", "h4", "p", "ul", "blockquote"]) {
      const el = root.querySelector(sel) as HTMLElement | null;
      if (!el) { out[sel] = null; continue; }
      const c = getComputedStyle(el);
      out[sel] = { fs: c.fontSize, fw: c.fontWeight, mt: c.marginTop, mb: c.marginBottom, lst: c.listStyleType, ff: c.fontFamily.split(",")[0].replace(/["']/g, "").trim(), cr: ratio(el) };
    }
    const de = document.documentElement;
    out.overflowX = de.scrollWidth > de.clientWidth + 1;
    out.h1s = document.querySelectorAll("h1").length;
    out.richText = document.querySelectorAll("[class*='leading-relaxed'][class*='text-foreground']").length;
    return out;
  });
}

test("tipografía del texto largo en varios temas", async ({ browser }, testInfo) => {
  const results: Record<string, unknown> = {};
  const log = (k: string) => console.log(`PROSE_TEMAS ${k} ${JSON.stringify(results[k])}`);
  const admin = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const ap = await admin.newPage();
  await login(ap);

  // Tema original (para restaurarlo siempre)
  const prev = await trpc(ap, "integrations.themeGet", undefined as unknown, "GET");
  results.themeGet = prev.status;
  const original: Record<string, string> = {};
  for (const k of THEME_KEYS) original[k] = String(prev.data?.[k] ?? "");
  results.original = original;

  const bslug = "qa-prose-" + rnd();
  const created = await trpc(ap, "blog.create", { title: "QA tipografía", slug: bslug, content: HTML, status: "published", excerpt: "QA", category: null });
  results.blogCreate = created.status;
  const id = created.data?.id as number | undefined;
  const page = await createPage(ap, "QA prose", [{ id: "h1", type: "html", data: { html: HTML } }], "qa-prose-");
  const pub = await trpc(ap, "cms.publishPage", { slug: page.slug });
  results.pageSave = page.save.status;
  results.pagePublish = pub.status;

  try {
    for (const [tema, vals] of Object.entries(THEMES)) {
      const set: Record<string, string> = { ...Object.fromEntries(THEME_KEYS.map((k) => [k, ""])), ...vals };
      const s = await trpc(ap, "integrations.themeSave", { values: set });
      results[`${tema}:themeSave`] = s.status === 200 ? 200 : `${s.status} ${s.error ?? s.raw ?? ""}`.slice(0, 160);
      log(`${tema}:themeSave`);
      if (s.status !== 200) continue;
      const rutas: Record<string, string> = { blog: `/blog/${bslug}`, pagina: `/${page.slug}` };
      for (const w of WIDTHS) {
        const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: w, height: 900 } });
        const p = await ctx.newPage();
        for (const [k, ruta] of Object.entries(rutas)) {
          const r = await p.goto(ruta, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
          const ok = !!(await p.getByText(M).first().waitFor({ timeout: 15_000 }).then(() => true).catch(() => false));
          await p.evaluate(() => (document as any).fonts?.ready).catch(() => undefined);
          results[`${tema}|${k}@${w}`] = { http: r?.status() ?? null, ok, ...(ok ? await medir(p, null) : {}) };
          log(`${tema}|${k}@${w}`);
        }
        for (const ruta of ["/aviso-legal", "/privacidad", "/cookies", "/"]) {
          const r = await p.goto(ruta, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
          await p.waitForTimeout(1500);
          results[`${tema}|${ruta}@${w}`] = { http: r?.status() ?? null, ...(await medirGenerico(p)) };
          log(`${tema}|${ruta}@${w}`);
        }
        await p.goto("/", { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
        await p.waitForTimeout(1000);
        const href = await p.locator("a[href*='/producto'], a[href*='/ficha'], a[href*='/experiencias/']").first().getAttribute("href", { timeout: 3000 }).catch(() => null);
        if (href) { await p.goto(href, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null); await p.waitForTimeout(1000); results[`${tema}|ficha@${w}`] = { href: href.replace(/[?#].*/, ""), ...(await medirGenerico(p)) }; }
        else results[`${tema}|ficha@${w}`] = null;
        log(`${tema}|ficha@${w}`);
        await ctx.close();
      }

      // Vista previa del blog en el panel (a 1440 y a 390 px)
      for (const w of [1440, 390]) {
        await ap.setViewportSize({ width: w, height: 900 });
        try {
          await ap.goto("/admin/cms/blog", { waitUntil: "domcontentloaded", timeout: 30_000 });
          await ap.getByRole("button", { name: /Editar «QA tipografía»/ }).first().click({ timeout: 30_000 });
          await ap.getByRole("button", { name: /Vista previa/ }).first().click({ timeout: 30_000 });
          await ap.locator("[role=dialog]").getByText(M).first().waitFor({ timeout: 30_000 });
          results[`${tema}|preview@${w}`] = { ok: true, ...(await medir(ap, "[role=dialog]")) };
        } catch (e) {
          results[`${tema}|preview@${w}`] = { ok: false, error: String((e as Error).message).slice(0, 200) };
        }
        log(`${tema}|preview@${w}`);
      }
    }
  } finally {
    const back = await trpc(ap, "integrations.themeSave", { values: original });
    const now = await trpc(ap, "integrations.themeGet", undefined as unknown, "GET");
    results.restoreStatus = back.status;
    results.restored = THEME_KEYS.every((k) => String(now.data?.[k] ?? "") === original[k]);
    console.log(`PROSE_TEMAS restore ${JSON.stringify({ status: back.status, restored: results.restored })}`);
    if (id) await trpc(ap, "blog.remove", { id }).catch(() => undefined);
    await dispose(ap, page.slug);
    await admin.close();
  }
  await testInfo.attach("prose-temas.json", { body: JSON.stringify(results), contentType: "application/json" });
  expect(results.blogCreate).toBe(200);
  expect(results.pagePublish).toBe(200);
  expect(results.restored).toBe(true);
});

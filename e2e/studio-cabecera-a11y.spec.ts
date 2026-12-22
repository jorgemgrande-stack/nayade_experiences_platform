/**
 * Cabecera pública: menú móvil cerrado (enfocables ocultos) y contraste del CTA «Canjear cupón», en varios temas y anchos.
 * Mide sin tocar nada salvo el tema del laboratorio (integrations.themeSave, restaurado SIEMPRE en finally).
 * Temas: defecto, oscuro, cálido (ajustes site_* de la empresa del laboratorio).
 * Salida: líneas «CAB_A11Y {json}» y un adjunto JSON. Se ejecuta igual antes (integración) y después (rama).
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cabecera-a11y.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, login, trpc, createPage, dispose } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(900_000);

const WIDTHS = [390, 768, 1366, 1440];
const THEMES: Record<string, Record<string, string>> = {
  defecto: {},
  oscuro: { site_appearance: "fixed", site_bg_color: "#0f172a", site_text_color: "#e2e8f0", site_accent_color: "#38bdf8", site_font_heading: "playfair", site_font_body: "lato" },
  calido: { site_appearance: "fixed", site_bg_color: "#fdf6e3", site_text_color: "#3b2f2f", site_accent_color: "#b4234a", site_font_heading: "montserrat", site_font_body: "dm-sans" },
};
const HEADER_KEYS = ["site_header_style", "site_header_tone", "site_header_overlay", "site_header_bg_color", "site_header_text_color", "brand_logo_url"];
const THEME_KEYS = ["site_appearance", "site_bg_color", "site_text_color", "site_muted_color", "site_accent_color", "site_font_heading", "site_font_body", ...HEADER_KEYS];
/** Casos de cabecera: portada transparente, centrada con degradado y fondo de cabecera propio oscuro (sin tema oscuro de la web). */
const LOGO = "https://www.gstatic.com/images/branding/product/1x/googleg_48dp.png";
const HERO_LIGHT = "#e5e7eb";
const HERO_DARK = "#1f2937";
const HEADER_CASES: Record<string, { vals: Record<string, string>; hero?: string }> = {
  "sobre-portada-claro": { vals: { site_header_style: "classic", site_header_overlay: "true", site_header_tone: "dark" }, hero: HERO_LIGHT },
  "sobre-portada-oscuro": { vals: { site_header_style: "classic", site_header_overlay: "true", site_header_tone: "light" }, hero: HERO_DARK },
  "centrada-tono-dark": { vals: { site_header_style: "centered", site_header_tone: "dark", brand_logo_url: LOGO }, hero: HERO_LIGHT },
  "centrada-tono-light": { vals: { site_header_style: "centered", site_header_tone: "light", brand_logo_url: LOGO }, hero: HERO_DARK },
  "cabecera-oscura-1": { vals: { site_header_bg_color: "#0f172a" } },
  "cabecera-oscura-2": { vals: { site_header_bg_color: "#4a0d1f" } },
  "web-oscura-cabecera-clara": { vals: { site_appearance: "fixed", site_bg_color: "#0f172a", site_text_color: "#e2e8f0", site_accent_color: "#38bdf8", site_header_bg_color: "#f8fafc" } },
};
const FOC = "a[href], button, input, select, textarea, [tabindex]:not([tabindex='-1'])";

/** Estado de la superficie móvil de la cabecera (el último div[data-site-surface] hijo directo de header). */
async function superficie(page: Page) {
  return page.evaluate((foc) => {
    const hs = Array.from(document.querySelectorAll("header > div[data-site-surface]"));
    const s = hs[hs.length - 1] as HTMLElement | undefined;
    if (!s) return { existe: false };
    const todos = Array.from(s.querySelectorAll(foc)) as HTMLElement[];
    const tabulables = todos.filter((e) => !e.closest("[inert]") && !e.hasAttribute("disabled") && e.checkVisibility({ visibilityProperty: true }));
    const r = s.getBoundingClientRect();
    return {
      existe: true,
      display: getComputedStyle(s).display,
      alto: Math.round(r.height),
      ariaHidden: s.getAttribute("aria-hidden"),
      inert: s.hasAttribute("inert"),
      enfocables: todos.length,
      tabulables: tabulables.length,
      tabulablesTexto: tabulables.map((e) => (e.textContent || e.getAttribute("aria-label") || e.tagName).trim().slice(0, 30)),
    };
  }, FOC);
}

/** Recorre con Tab y registra el orden; marca cuántos paradas caen dentro de la superficie móvil. */
async function recorrerTab(page: Page, n = 40) {
  await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
  const orden: string[] = [];
  let enSuperficie = 0;
  for (let i = 0; i < n; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body) return null;
      const hs = Array.from(document.querySelectorAll("header > div[data-site-surface]"));
      const s = hs[hs.length - 1];
      return { t: ((a.getAttribute("aria-label") || a.textContent || a.tagName) as string).trim().replace(/\s+/g, " ").slice(0, 28), dentro: !!s && s.contains(a) };
    });
    if (!r) break;
    if (r.dentro) enSuperficie++;
    orden.push((r.dentro ? "[M]" : "") + r.t);
  }
  return { orden, enSuperficie };
}

/** Contraste calculado del texto de un elemento frente a su fondo compuesto. */
async function contraste(page: Page, selector: string, texto?: string, refBg?: string) {
  return page.evaluate(({ sel, texto, refBg }) => {
    const el = Array.from(document.querySelectorAll(sel)).find((e) => (e as HTMLElement).checkVisibility({ visibilityProperty: true }) && (e as HTMLElement).getBoundingClientRect().width > 0 && (!texto || new RegExp(texto, "i").test(e.textContent || ""))) as HTMLElement | undefined;
    if (!el) return null;
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const rgba = (s: string) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const lum = (c: number[]) => { const f = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const L: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) L.push(c); if (c[3] >= 1) break; }
    let bg = [255, 255, 255]; if (refBg) { L.length = 0; L.push(rgba(refBg)); } for (const l of L.reverse()) bg = [0, 1, 2].map((i) => l[i] * l[3] + bg[i] * (1 - l[3]));
    const fg = rgba(getComputedStyle(el).color); const f = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const [a, b] = [lum(f), lum(bg)];
    const hd = document.querySelector("header[data-site-header]") as HTMLElement | null;
    return { overHero: hd?.dataset.overHero ?? null, siteMode: document.documentElement.dataset.siteMode ?? null, ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, color: getComputedStyle(el).color, bg: bg.map(Math.round).join(",") };
  }, { sel: selector, texto, refBg });
}

/** Teclado con el menú móvil: foco al abrir, Tab hacia el primer enlace, Escape y cierre con el botón. */
async function teclado(page: Page) {
  const abrir = page.getByRole("button", { name: "Abrir el menú" });
  if (!(await abrir.isVisible().catch(() => false))) return "n/a (sin botón de menú)";
  const act = () => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return a ? (a.getAttribute("aria-label") || a.textContent || a.tagName).trim().slice(0, 24) : null; });
  const dentro = () => page.evaluate(() => { const hs = Array.from(document.querySelectorAll("header > div[data-site-surface]")); const s = hs[hs.length - 1]; return !!s && !!document.activeElement && s.contains(document.activeElement); });
  const r: Record<string, unknown> = {};
  await abrir.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  r.trasAbrir = { foco: await act(), inert: (await superficie(page) as any).inert, tabulables: (await superficie(page) as any).tabulables };
  await page.keyboard.press("Tab");
  r.tabAlPrimero = { foco: await act(), dentro: await dentro() };
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  r.trasEscape = { foco: await act(), inert: (await superficie(page) as any).inert, tabulables: (await superficie(page) as any).tabulables };
  await page.getByRole("button", { name: "Abrir el menú" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(400);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  r.cierreConBoton = { foco: await act(), inert: (await superficie(page) as any).inert };
  return r;
}

test("cabecera pública: menú móvil cerrado y contraste del cupón", async ({ browser }, testInfo) => {
  const results: Record<string, unknown> = {};
  const log = (k: string) => console.log(`CAB_A11Y ${k} ${JSON.stringify(results[k])}`);
  const admin = await browser.newContext({ baseURL: BASE, viewport: { width: 1440, height: 900 } });
  const ap = await admin.newPage();
  await login(ap);
  const prev = await trpc(ap, "integrations.themeGet", undefined as unknown, "GET");
  const original: Record<string, string> = {};
  for (const k of THEME_KEYS) original[k] = String(prev.data?.[k] ?? "");
  results.original = Object.fromEntries(Object.entries(original).filter(([, v]) => v).map(([k]) => [k, "(con valor)"]));
  // Página de laboratorio con portada a todo el ancho (imagen sin archivo, con color de fondo) para la cabecera transparente
  const heroHtml = (c: string) => `<img src="/qa-cab-hero.png" alt="QAHERO" width="2000" height="600" style="display:block;width:100%;height:600px;background:${c}">`;
  const hero = await createPage(ap, "QA cabecera portada", [{ id: "h1", type: "html", data: { html: heroHtml(HERO_LIGHT) } }], "qa-cab-");
  const pub = await trpc(ap, "cms.publishPage", { slug: hero.slug });
  results.heroPublish = pub.status;

  const casos: Array<[string, Record<string, string>, string | undefined]> = [
    ...Object.entries(THEMES).map(([n, v]) => [n, v, undefined] as [string, Record<string, string>, string | undefined]),
    ...Object.entries(HEADER_CASES).map(([n, c]) => [n, c.vals, c.hero] as [string, Record<string, string>, string | undefined]),
  ];
  try {
    for (const [caso, vals, refBg] of casos) {
      const set: Record<string, string> = { ...Object.fromEntries(THEME_KEYS.map((k) => [k, ""])), ...vals };
      const s = await trpc(ap, "integrations.themeSave", { values: set });
      results[`${caso}:themeSave`] = s.status === 200 ? 200 : `${s.status} ${s.error ?? s.raw ?? ""}`.slice(0, 160);
      if (s.status !== 200) { log(`${caso}:themeSave`); continue; }
      const widths = caso in HEADER_CASES ? [390, 1440] : WIDTHS;
      for (const w of widths) {
        const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: w, height: 900 } });
        const p = await ctx.newPage();
        const k = `${caso}@${w}`;
        const r = await p.goto(refBg ? `/${hero.slug}` : "/", { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
        await p.locator("header").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
        await p.waitForTimeout(2000);
        const out: Record<string, unknown> = { http: r?.status() ?? null };
        out.cerrado = await superficie(p);
        out.tabCerrado = await recorrerTab(p);
        out.cuponEscritorio = await contraste(p, "header a[href$='canjear-cupon']", undefined, refBg);
        const abrir = p.getByRole("button", { name: "Abrir el menú" });
        if (await abrir.isVisible().catch(() => false)) {
          await abrir.click();
          await p.waitForTimeout(500);
          out.abierto = await superficie(p);
          out.cuponMovil = await contraste(p, "header div[data-site-surface] button", "cup[oó]n|coupon|gutschein");
          await p.keyboard.press("Escape");
          await p.waitForTimeout(500);
          out.trasEscape = { superficie: await superficie(p), foco: await p.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName) || null) };
        } else out.abierto = "n/a (botón de menú oculto a este ancho)";
        if (refBg) {
          await p.evaluate(() => window.scrollTo(0, 400));
          await p.waitForTimeout(800);
          out.cuponDesplazado = await contraste(p, "header a[href$='canjear-cupon']");
        }
        results[k] = out;
        log(k);
        await ctx.close();
      }
    }
    // Teclado con el menú móvil (390 y 1000 px: justo bajo el escritorio) en el tema por defecto
    await trpc(ap, "integrations.themeSave", { values: Object.fromEntries(THEME_KEYS.map((k) => [k, ""])) });
    for (const w of [390, 1000]) {
      const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: w, height: 900 } });
      const p = await ctx.newPage();
      await p.goto("/", { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
      await p.locator("header").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
      await p.waitForTimeout(1500);
      results[`teclado@${w}`] = await teclado(p);
      log(`teclado@${w}`);
      await ctx.close();
    }
    // Vista previa del CMS (contexto reportado por Soporte), con el tema oscuro de la web
    await trpc(ap, "integrations.themeSave", { values: { ...Object.fromEntries(THEME_KEYS.map((k) => [k, ""])), ...THEMES.oscuro } });
    try {
      await ap.setViewportSize({ width: 1440, height: 900 });
      await ap.goto("/admin/cms/paginas/vista-previa/lab-pagina", { waitUntil: "domcontentloaded", timeout: 30_000 });
      await ap.waitForTimeout(4000);
      results["cms-preview-oscuro@1440"] = { cuponEscritorio: await contraste(ap, "header a[href$='canjear-cupon']"), cerrado: await superficie(ap) };
    } catch (e) { results["cms-preview-oscuro@1440"] = { error: String((e as Error).message).slice(0, 160) }; }
    log("cms-preview-oscuro@1440");
  } finally {
    const back = await trpc(ap, "integrations.themeSave", { values: original });
    const now = await trpc(ap, "integrations.themeGet", undefined as unknown, "GET");
    results.restoreStatus = back.status;
    results.restored = THEME_KEYS.every((k) => String(now.data?.[k] ?? "") === original[k]);
    console.log(`CAB_A11Y restore ${JSON.stringify({ status: back.status, restored: results.restored })}`);
    await dispose(ap, hero.slug);
    await admin.close();
  }
  await testInfo.attach("cabecera-a11y.json", { body: JSON.stringify(results), contentType: "application/json" });
  expect(results.restored).toBe(true);
});

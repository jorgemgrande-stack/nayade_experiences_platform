/**
 * Cabecera pública: menú móvil cerrado (enfocables ocultos) y contraste del CTA «Canjear cupón», en varios temas y anchos.
 * Mide sin tocar nada salvo el tema del laboratorio (integrations.themeSave, restaurado SIEMPRE en finally).
 * Temas: defecto, oscuro, cálido (ajustes site_* de la empresa del laboratorio).
 * Salida: líneas «CAB_A11Y {json}» y un adjunto JSON. Se ejecuta igual antes (integración) y después (rama).
 *
 *   BASE_URL=https://… ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm exec playwright test e2e/studio-cabecera-a11y.spec.ts
 */
import { test, expect, type Page } from "@playwright/test";
import { BASE, HAS_ENV, login, trpc } from "./studio-cierre-helpers";

test.skip(!HAS_ENV, "Faltan BASE_URL, ADMIN_EMAIL o ADMIN_PASSWORD");
test.setTimeout(900_000);

const WIDTHS = [390, 768, 1366, 1440];
const THEMES: Record<string, Record<string, string>> = {
  defecto: {},
  oscuro: { site_appearance: "fixed", site_bg_color: "#0f172a", site_text_color: "#e2e8f0", site_accent_color: "#38bdf8", site_font_heading: "playfair", site_font_body: "lato" },
  calido: { site_appearance: "fixed", site_bg_color: "#fdf6e3", site_text_color: "#3b2f2f", site_accent_color: "#b4234a", site_font_heading: "montserrat", site_font_body: "dm-sans" },
};
const THEME_KEYS = ["site_appearance", "site_bg_color", "site_text_color", "site_muted_color", "site_accent_color", "site_font_heading", "site_font_body"];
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
async function contraste(page: Page, selector: string, texto?: string) {
  return page.evaluate(({ sel, texto }) => {
    const el = Array.from(document.querySelectorAll(sel)).find((e) => (e as HTMLElement).checkVisibility({ visibilityProperty: true }) && (e as HTMLElement).getBoundingClientRect().width > 0 && (!texto || new RegExp(texto, "i").test(e.textContent || ""))) as HTMLElement | undefined;
    if (!el) return null;
    const cv = document.createElement("canvas"); cv.width = cv.height = 1;
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    const rgba = (s: string) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = "#000"; cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
    const lum = (c: number[]) => { const f = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
    const L: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) L.push(c); if (c[3] >= 1) break; }
    let bg = [255, 255, 255]; for (const l of L.reverse()) bg = [0, 1, 2].map((i) => l[i] * l[3] + bg[i] * (1 - l[3]));
    const fg = rgba(getComputedStyle(el).color); const f = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const [a, b] = [lum(f), lum(bg)];
    return { ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, color: getComputedStyle(el).color, bg: bg.map(Math.round).join(",") };
  }, { sel: selector, texto });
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

  try {
    for (const [tema, vals] of Object.entries(THEMES)) {
      const set: Record<string, string> = { ...Object.fromEntries(THEME_KEYS.map((k) => [k, ""])), ...vals };
      const s = await trpc(ap, "integrations.themeSave", { values: set });
      results[`${tema}:themeSave`] = s.status;
      if (s.status !== 200) { log(`${tema}:themeSave`); continue; }
      for (const w of WIDTHS) {
        const ctx = await browser.newContext({ baseURL: BASE, viewport: { width: w, height: 900 } });
        const p = await ctx.newPage();
        const k = `${tema}@${w}`;
        const r = await p.goto("/", { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
        await p.locator("header").first().waitFor({ timeout: 20_000 }).catch(() => undefined);
        await p.waitForTimeout(1500);
        const out: Record<string, unknown> = { http: r?.status() ?? null };
        out.cerrado = await superficie(p);
        out.tabCerrado = await recorrerTab(p);
        out.cuponEscritorio = await contraste(p, "header a[href$='canjear-cupon']");
        const abrir = p.getByRole("button", { name: "Abrir el menú" });
        if (await abrir.isVisible().catch(() => false)) {
          await abrir.click();
          await p.waitForTimeout(500);
          out.abierto = await superficie(p);
          out.cuponMovil = await contraste(p, "header div[data-site-surface] button", "cup[oó]n|coupon|gutschein");
          out.cuponMovilSelector = "botón con texto cupón|coupon|gutschein";
          await p.keyboard.press("Escape");
          await p.waitForTimeout(500);
          out.trasEscape = { superficie: await superficie(p), foco: await p.evaluate(() => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName) || null) };
        } else out.abierto = "n/a (botón de menú oculto a este ancho)";
        results[k] = out;
        log(k);
        await ctx.close();
      }
    }
    // Vista previa del CMS (contexto reportado por Soporte): tema oscuro, 1440 px
    try {
      await ap.setViewportSize({ width: 1440, height: 900 });
      await ap.goto("/admin/cms/paginas/vista-previa/lab-pagina", { waitUntil: "domcontentloaded", timeout: 30_000 });
      await ap.waitForTimeout(4000);
      results["cms-preview@1440"] = { cuponEscritorio: await contraste(ap, "header a[href$='canjear-cupon']"), cerrado: await superficie(ap) };
    } catch (e) { results["cms-preview@1440"] = { error: String((e as Error).message).slice(0, 160) }; }
    log("cms-preview@1440");
  } finally {
    const back = await trpc(ap, "integrations.themeSave", { values: original });
    const now = await trpc(ap, "integrations.themeGet", undefined as unknown, "GET");
    results.restored = THEME_KEYS.every((k) => String(now.data?.[k] ?? "") === original[k]);
    console.log(`CAB_A11Y restore ${JSON.stringify({ status: back.status, restored: results.restored })}`);
    await admin.close();
  }
  await testInfo.attach("cabecera-a11y.json", { body: JSON.stringify(results), contentType: "application/json" });
  expect(results.restored).toBe(true);
});

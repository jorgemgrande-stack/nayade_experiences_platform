/**
 * Inicio y Pendientes de Admin 2.0 contra la referencia aprobada. SIN backend (tRPC simulado en el navegador con datos
 * sintéticos deterministas) y con la hora fija (sábado 26/12/2026 10:00) para que saludo y fecha no varíen.
 *
 *   HOME_OUT=../referencia_out/resultado/inicio pnpm exec playwright test e2e/admin2-ref-home.spec.ts
 * Filtros: HOME_ONLY=regex de id, HOME_VIEWS=nombres separados por coma, HOME_SCHEMES=claro,oscuro.
 * Para cada captura se guardan también los rectángulos de los componentes comparables (`.medidas.json`).
 */
import { test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.env.HOME_OUT ?? "test-results/admin2-ref-home");
fs.mkdirSync(path.join(OUT, "medidas"), { recursive: true });

import { NOW, dataFor, type Profile } from "./fixtures/admin2-inicio-mocks";

const VIEWS = [
  { name: "1920x1080", width: 1920, height: 1080 },
  { name: "1440x900", width: 1440, height: 900 },
  { name: "1366x768", width: 1366, height: 768 },
  { name: "1024x768", width: 1024, height: 768 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "390x844", width: 390, height: 844 },
];

async function mock(page: Page, profile: Profile, over: Record<string, unknown> = {}) {
  const data = { ...dataFor(profile), ...over };
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const names = decodeURIComponent(url.pathname.replace(/^.*\/api\/trpc\//, "")).split(",");
    if (profile === "carga" && /coreHome|zadarma|whatsappCloud|notifications|setupWizard/.test(names.join())) return; // nunca responde
    let inputs: Record<string, { json?: unknown }> = {};
    try { inputs = JSON.parse(url.searchParams.get("input") ?? "{}"); } catch { /* sin entrada */ }
    const body = names.map((n, i) => {
      if (profile === "error" && /^(coreHome\.(summary|pending|recentActivity)|notifications\.feed|crmTasks\.summary|zadarma\.deskOverview)$/.test(n)) {
        return { error: { json: { message: "No se ha podido leer", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } } };
      }
      if (profile === "sinpermiso" && /^(coreHome|zadarma|whatsappCloud|notifications|crmTasks)/.test(n)) {
        return { error: { json: { message: "Sin permiso", code: -32003, data: { code: "FORBIDDEN", httpStatus: 403 } } } };
      }
      const v = data[n];
      const input = (inputs[String(i)] as { json?: unknown } | undefined)?.json;
      return { result: { data: { json: typeof v === "function" ? (v as (x: unknown) => unknown)(input) : n in data ? v : null } } };
    });
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

const MEASURE = [
  ["heading", ".be-home-heading"], ["h1", ".be-home h1"], ["subtitle", ".be-home-heading p"], ["periods", ".be-home-periods"], ["periodSel", ".be-home-periods .sel"], ["create", ".be-home-heading .be-home-primary"],
  ["cards", ".be-home-cards"], ["card0", ".be-home-metric"], ["num", ".be-home-metric .be-home-num"], ["badge", ".be-home-metric .be-home-badge"], ["spark", ".be-home-spark"], ["trend", ".be-home-metric .be-home-trend"],
  ["mid", ".be-home-mid"], ["midCard0", ".be-home-mid .be-home-card"], ["chart", ".be-home-chart"], ["legend", ".be-home-legend"], ["item", ".be-home-item"], ["count", ".be-home-count"],
  ["data", ".be-home-data"], ["thead", ".be-home-thead"], ["line", ".be-home-line:not(.be-home-thead)"], ["avatar", ".be-home-line .be-home-avatar"], ["tag", ".be-home-tag"],
];

async function measure(page: Page) {
  return page.evaluate((sel) => {
    const main = document.querySelector('[data-be="main"]') ?? document.body;
    const mr = main.getBoundingClientRect();
    const cs = (el: Element) => { const s = getComputedStyle(el); return { fontFamily: s.fontFamily, letterSpacing: s.letterSpacing, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight, color: s.color, backgroundColor: s.backgroundColor, borderRadius: s.borderRadius, padding: s.padding, gap: s.gap, display: s.display }; };
    const out: Record<string, unknown> = { scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth, scrollHeight: document.documentElement.scrollHeight, main: { x: mr.x, y: mr.y, width: mr.width } };
    for (const [k, q] of sel) {
      const el = document.querySelector(q);
      if (!el) { out[k] = null; continue; }
      const r = el.getBoundingClientRect();
      out[k] = { rect: { x: Math.round((r.x) * 10) / 10, y: Math.round((r.y) * 10) / 10, width: Math.round(r.width * 10) / 10, height: Math.round(r.height * 10) / 10 }, styles: cs(el) };
    }
    return out;
  }, MEASURE);
}

interface Shot { id: string; url: string; profile: Profile; days?: number; click?: string; over?: Record<string, unknown> }
const SHOTS: Shot[] = [
  { id: "inicio-completa", url: "/admin", profile: "completa" },
  { id: "inicio-completa-d7", url: "/admin", profile: "completa", days: 7 },
  { id: "inicio-completa-d90", url: "/admin", profile: "completa", days: 90 },
  { id: "inicio-web", url: "/admin", profile: "web" },
  { id: "inicio-vacio", url: "/admin", profile: "vacio" },
  { id: "inicio-carga", url: "/admin", profile: "carga" },
  { id: "inicio-error", url: "/admin", profile: "error" },
  { id: "inicio-sinpermiso", url: "/admin", profile: "sinpermiso" },
  { id: "inicio-prueba", url: "/admin", profile: "prueba" },
  { id: "inicio-crear", url: "/admin", profile: "completa", click: "home-create" },
  { id: "pendientes-completa", url: "/admin/pendientes", profile: "completa" },
  { id: "pendientes-web", url: "/admin/pendientes", profile: "web" },
  { id: "pendientes-vacio", url: "/admin/pendientes", profile: "vacio" },
  { id: "pendientes-carga", url: "/admin/pendientes", profile: "carga" },
  { id: "pendientes-error", url: "/admin/pendientes", profile: "error" },
  { id: "pendientes-sinpermiso", url: "/admin/pendientes", profile: "sinpermiso" },
];
const ONLY = process.env.HOME_ONLY ? new RegExp(process.env.HOME_ONLY) : null;
const ONLY_VIEWS = process.env.HOME_VIEWS ? process.env.HOME_VIEWS.split(",") : null;
const SCHEMES = (process.env.HOME_SCHEMES ?? "claro,oscuro").split(",");
const LANG = process.env.HOME_LANG ?? "es";

for (const scheme of SCHEMES) {
  for (const v of VIEWS) {
    if (ONLY_VIEWS && !ONLY_VIEWS.includes(v.name)) continue;
    for (const s of SHOTS) {
      if (ONLY && !ONLY.test(s.id)) continue;
      const name = `${s.id}-${scheme}-${LANG === "es" ? "" : LANG + "-"}${v.name}`;
      test(name, async ({ page }) => {
        test.setTimeout(150_000);
        await page.clock.setFixedTime(new Date(NOW));
        await page.emulateMedia({ colorScheme: scheme === "oscuro" ? "dark" : "light" });
        await page.addInitScript(([t, l]) => { localStorage.setItem("nayade-admin-theme", t); localStorage.setItem("be.admin2", "1"); localStorage.setItem("panel.uiLocale.1", l); if (l) localStorage.setItem("home.period", ""); }, [scheme === "oscuro" ? "dark" : "light", LANG] as const);
        if (s.days) await page.addInitScript((d) => localStorage.setItem("home.period", String(d)), s.days);
        else await page.addInitScript(() => localStorage.setItem("home.period", "30"));
        await mock(page, s.profile, s.over);
        await page.setViewportSize({ width: v.width, height: v.height });
        await page.goto(s.url);
        if (s.profile === "carga") await page.waitForTimeout(4000);
        else {
          await page.waitForSelector('[data-be="home-reference"], [data-be="pendientes"]', { timeout: 90_000 }).catch(() => undefined);
          await page.waitForTimeout(s.profile === "error" ? 9000 : 2000);
        }
        if (s.click) {
          await page.getByTestId(s.click).first().click();
          await page.waitForTimeout(500);
        }
        fs.writeFileSync(path.join(OUT, "medidas", `${name}.json`), JSON.stringify(await measure(page), null, 1));
        await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
      });
    }
  }
}

/**
 * Admin 2.0 · referencia visual definitiva · SHELL (barra lateral + cabecera) con datos sintéticos y SIN backend (tRPC simulado).
 * Capturas y medidas en SHELL_OUT. Lánzalo con su propio puerto:
 *   SHELL_OUT=../referencia_out/resultado/shell VISUAL_PORT=5481 npx playwright test e2e/admin2-shell-ref.spec.ts
 * Variables: SHELL_VIEWS (nombres), SHELL_THEMES (claro,oscuro), SHELL_PROFILES (completa,web), SHELL_URL (por defecto /admin).
 */
import { test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const OUT = path.resolve(process.env.SHELL_OUT ?? "test-results/shell-ref");
fs.mkdirSync(OUT, { recursive: true });
const NOW = Date.now();
const DAY = 86_400_000;

const FULL_CAPS = [
  "crm-contacts", "crm-accounts", "crm-activity", "crm-tags", "crm-leads", "crm-quotes", "crm-tasks", "crm-funnel-advanced",
  "shop-catalog", "shop-variants", "shop-orders", "shop-coupons", "cms-editor", "cms-pages-forms", "cms-blog",
  "bill-invoices", "bill-series", "bill-payments", "bill-cash", "bill-reports", "admin-panel", "admin-users", "comms-email",
  "phone", "voice-ai", "whatsapp-ai", "reception-ai", "copilot-advanced", "automations-advanced", "contracts-esign",
  "email-campaigns", "seo-control", "tax-filings",
];
const WEB_CAPS = ["cms-editor", "cms-pages-forms", "cms-blog", "admin-panel", "admin-users", "phone", "whatsapp-ai", "reception-ai"];

const overview = (caps: string[]) => ({
  mode: "multi", licensing: "capabilities", plan: { key: "essential", name: "Essential" }, state: "active", trial: null,
  capabilities: caps.map((id) => ({ id, name: id, tier: "essential", group: id.split("-")[0], writable: true })),
  visible: caps, readOnly: [], limits: [], upgradeUrl: null,
});

const base = (caps: string[]): Record<string, unknown> => ({
  "auth.me": { id: 1, openId: "o", name: "Jorge Grande", email: "jorge@empresa.example", role: "admin" },
  "subscription.overview": overview(caps),
  "config.getPublicSettings": { brand_name: "Big Elephant", panel_install_mode: "multi", brand_logo_url: "/brand/elephant-mark.png" },
  "config.listFeatureFlags": [],
  "modules.active": { modules: [], navigation: [] },
  "panel.navigation": { entries: [], routes: [] },
  "zadarma.status": { enabled: true },
  "public.getTheme": { neutralSite: true, primaryColor: "#e82938", name: "Big Elephant" },
  "notifications.feed": { totalAlerts: 5, sections: [
    { kind: "lead", label: "Solicitudes nuevas", total: 3, severity: "warning", ctaAllPath: "/admin/crm?tab=leads", items: [] },
    { kind: "quote", label: "Presupuestos sin respuesta", total: 2, severity: "info", ctaAllPath: "/admin/crm?tab=quotes", items: [] },
  ] },
  "crmTasks.summary": { minePending: 4, mineOverdue: 1 },
  "support.available": false,
  "newsletter.status": { enabled: false },
  "recurringSessions.status": { enabled: false },
  "ghlInbox.legacyStatus": { available: false },
});

async function mock(page: Page, data: Record<string, unknown>) {
  await page.route("**/api/trpc/**", async (route) => {
    const url = new URL(route.request().url());
    const names = decodeURIComponent(url.pathname.replace(/^.*\/api\/trpc\//, "")).split(",");
    const body = names.map((n) => ({ result: { data: { json: n in data ? data[n] : null } } }));
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
}

const VIEWS = [
  { w: 1920, h: 1080 }, { w: 1440, h: 900 }, { w: 1366, h: 768 }, { w: 1024, h: 768 }, { w: 768, h: 1024 }, { w: 390, h: 844 },
];
const THEMES = (process.env.SHELL_THEMES ?? "claro,oscuro").split(",");
const PROFILES = (process.env.SHELL_PROFILES ?? "completa,web").split(",");
const ONLY = process.env.SHELL_VIEWS ? process.env.SHELL_VIEWS.split(",") : null;
const URLS = (process.env.SHELL_URL ?? "/admin").split(",");
const ACTIONS = (process.env.SHELL_ACTIONS ?? "").split(",").filter(Boolean); // fold | open | usermenu | search

const SELECTORS: Record<string, string> = {
  aside: "aside[data-be=sidebar]", "aside .brand": "aside .be-brand", "aside .brand img": "aside .be-brand img", "aside .switch": "aside .be-switch",
  "aside nav": "aside nav", ".nav.active": "aside .be-nav[aria-current=page]", ".label": "aside .be-label", ".asidebottom": "aside .be-bottom",
  "#workspace": ".be-main-wrap", header: "header.be-header", "header .search": "header [data-be=search]", "header .ico": "header .be-ico",
  "header .avatar": "header .be-avatar", "header .pipe": "header .be-pipe", "header title": "header #panel-page-title",
};

for (const profile of PROFILES) {
  for (const theme of THEMES) {
    for (const v of VIEWS) {
      if (ONLY && !ONLY.includes(`${v.w}x${v.h}`)) continue;
      for (const url of URLS) {
        for (const action of ACTIONS.length ? ACTIONS : [""]) {
          const tag = `shell${url === "/admin" ? "" : "-" + url.replace(/[^a-z0-9]+/gi, "_")}${action ? "-" + action : ""}`;
          test(`${tag} · ${profile} · ${theme} · ${v.w}x${v.h}`, async ({ page }) => {
            await page.emulateMedia({ colorScheme: theme === "oscuro" ? "dark" : "light", reducedMotion: "reduce" });
            await page.addInitScript((t) => { localStorage.setItem("nayade-admin-theme", t); localStorage.setItem("be.admin2", "1"); }, theme === "oscuro" ? "dark" : "light");
            await mock(page, base(profile === "web" ? WEB_CAPS : FULL_CAPS));
            await page.setViewportSize({ width: v.w, height: v.h });
            await page.goto(url);
            await page.locator("header.be-header").waitFor({ timeout: 90_000 });
            await page.waitForTimeout(3000);
            if (action === "fold") await page.getByTestId("header-menu").click();
            if (action === "open") await page.getByTestId("header-menu").click();
            if (action === "usermenu") await page.getByTestId("header-user").click();
            if (action === "search") await page.keyboard.press("Control+k");
            await page.waitForTimeout(500);
            const name = `${tag}-${theme}-${profile}-${v.w}x${v.h}`;
            await page.screenshot({ path: path.join(OUT, `${name}.png`) });
            const meas = await page.evaluate((sel) => {
              const out: Record<string, unknown> = { scrollWidth: document.documentElement.scrollWidth, innerWidth: innerWidth };
              for (const [k, s] of Object.entries(sel)) {
                const el = document.querySelector(s as string) as HTMLElement | null;
                if (!el) { out[k] = null; continue; }
                const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
                out[k] = { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), fs: cs.fontSize, fw: cs.fontWeight, color: cs.color, bg: cs.backgroundColor, br: cs.borderRadius, pad: cs.padding };
              }
              out.navItems = Array.from(document.querySelectorAll("aside .be-nav")).map((e) => (e.textContent ?? "").trim());
              return out;
            }, SELECTORS);
            fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(meas, null, 1));
          });
        }
      }
    }
  }
}

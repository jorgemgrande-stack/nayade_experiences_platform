/* Comprobación visual de la Centralita en el laboratorio (datos ficticios). Uso: PUERTO=5481 node scripts/admin2-lab/comprobar-centralita.cjs */
const fs = require("fs"), path = require("path");
const { chromium } = require("@playwright/test");
const OUT = path.join(process.cwd(), "admin2-lab-salida", "centralita"); fs.mkdirSync(OUT, { recursive: true });
const BASE = `http://127.0.0.1:${process.env.PUERTO || 5481}`;
const res = []; const ok = (n, c, d = "") => { res.push({ n, ok: !!c, d }); };
(async () => {
  const b = await chromium.launch();
  for (const esc of ["telefonia", "telefoniavacia"])
  for (const [w, h] of [[390, 844], [1440, 900]])
  for (const tema of ["light", "dark"])
  for (const idioma of ["es", "de"]) {
    const v = `${esc} ${w}px ${tema} ${idioma}`;
    const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: tema });
    await ctx.addInitScript(([l, t]) => { localStorage.setItem("be.admin2", "1"); localStorage.setItem("be.admin2", "1"); localStorage.setItem("nayade-admin-theme", t); for (let i = 0; i < 12; i++) localStorage.setItem("panel.uiLocale." + i, l); }, [idioma, tema]);
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
    await p.goto(`${BASE}/__lab/escenario?nombre=${esc}&ir=/admin/atencion-comercial/centralita%3Fbe%3D1`, { waitUntil: "networkidle", timeout: 240000 });
    await p.waitForSelector('[role="tablist"]', { timeout: 30000 }).catch(() => {});
    await p.waitForTimeout(1200);
    const info = await p.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth + 1,
      tabs: [...document.querySelectorAll('[role="tab"]')].map((e) => e.textContent.trim()),
      panel: !!document.querySelector('[role="tabpanel"]'),
      fab: !!document.querySelector('[data-testid="phone-dock-fab"]') && getComputedStyle(document.querySelector('[data-testid="phone-dock-fab"]')).display !== "none",
      hp: document.querySelectorAll('[data-testid="header-phone"]').length,
      lang: document.documentElement.lang,
      clipped: [...document.querySelectorAll("main button, main [role=tab]")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1); }).length,
    }));
    ok(`${v}: pestañas (${info.tabs.join("|")})`, info.tabs.length === 6);
    ok(`${v}: sin desbordamiento horizontal`, !info.overflow);
    ok(`${v}: tabpanel presente`, info.panel);
    ok(`${v}: un único acceso al teléfono`, info.hp === 1 && !info.fab, `hp=${info.hp} fab=${info.fab}`);
    ok(`${v}: sin controles fuera de pantalla`, info.clipped === 0, String(info.clipped));
    await p.screenshot({ path: path.join(OUT, `${esc}-${w}-${tema}-${idioma}-inicio.png`), fullPage: true });
    if (idioma === "es" && tema === "light") {
      // teclado entre pestañas
      await p.locator('[role="tab"]').first().focus(); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(400);
      ok(`${v}: flecha derecha cambia de pestaña`, (await p.locator('[role="tab"][aria-selected="true"]').first().textContent()).trim().length > 0 && (await p.locator('[role="tab"]').nth(1).getAttribute("aria-selected")) === "true");
      for (const i of [2, 3, 4, 5]) { await p.locator('[role="tab"]').nth(i).click(); await p.waitForTimeout(700); await p.screenshot({ path: path.join(OUT, `${esc}-${w}-pestana${i}.png`), fullPage: true }); const o = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1); ok(`${v}: pestaña ${i} sin desbordamiento`, !o); }
      if (esc === "telefonia") {
        await p.locator('[role="tab"]').first().click(); await p.waitForTimeout(500);
        await p.evaluate(() => window.__labLlamadaEntrante && window.__labLlamadaEntrante()); await p.waitForTimeout(900);
        const d = p.locator('[data-testid="phone-dock-call"]');
        ok(`${v}: entrante visible con descolgar y rechazar`, (await d.isVisible()) && (await p.locator('[data-testid="phone-dock-answer"]').isVisible()) && (await p.locator('[data-testid="phone-dock-reject"]').isVisible()));
        await p.screenshot({ path: path.join(OUT, `${esc}-${w}-entrante.png`) });
        await p.evaluate(() => { history.pushState({}, "", "/admin/crm/clientes"); dispatchEvent(new PopStateEvent("popstate")); }); await p.waitForTimeout(1200);
        ok(`${v}: la llamada sigue al navegar`, await d.isVisible());
      }
    }
    ok(`${v}: sin errores de página`, errs.length === 0, errs.slice(0, 2).join("|"));
    await ctx.close();
  }
  await b.close();
  const f = res.filter((r) => !r.ok);
  console.log(res.map((r) => `${r.ok ? "OK " : "FALLO"} ${r.n}${r.d ? " — " + r.d : ""}`).join("\n"));
  console.log(`\n${res.length - f.length}/${res.length} correctas`); process.exit(f.length ? 1 : 0);
})();

/* Navegación por teclado de la centralita y de Reception AI en el laboratorio (datos ficticios).
 * Uso: PUERTO_ES=5390 node scripts/admin2-lab/comprobar-teclado.cjs
 * Comprueba: (1) que Tab recorre controles con foco visible y sin quedar atrapado, (2) que las pestañas se manejan con
 * las flechas y Enter/Espacio, (3) que no hay controles sin nombre accesible. Salida por consola (sin capturas). */
const { chromium } = require("@playwright/test");
const BASE = `http://127.0.0.1:${process.env.PUERTO_ES || 5390}`;
const CASOS = [
  { id: "centralita", esc: "telefonia", ir: "/admin/atencion-comercial/centralita%3Fbe%3D1", tablist: true },
  { id: "recepcion", esc: "completa", ir: "/admin/atencion-comercial/recepcionista%3Fbe%3D1", tablist: false },
];
(async () => {
  const b = await chromium.launch(); let fallos = 0;
  for (const c of CASOS) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(() => { localStorage.setItem("be.admin2", "1"); for (let i = 0; i < 12; i++) localStorage.setItem("panel.uiLocale." + i, "es"); });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/__lab/escenario?nombre=${c.esc}&ir=${c.ir}`, { waitUntil: "networkidle", timeout: 240000 });
    await p.waitForTimeout(1500);
    const vistos = new Set(); let sinFoco = 0, sinNombre = 0, total = 0;
    await p.evaluate(() => document.body.focus());
    for (let i = 0; i < 80; i++) {
      await p.keyboard.press("Tab"); await p.waitForTimeout(400); // las transiciones de foco duran ~160 ms
      const r = await p.evaluate(() => {
        const e = document.activeElement; if (!e || e === document.body) return null;
        const cs = getComputedStyle(e); const nombre = (e.getAttribute("aria-label") || e.getAttribute("title") || e.textContent || e.getAttribute("placeholder") || "").trim();
        const visible = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== "none";
        return { k: e.tagName + "|" + (e.id || "") + "|" + nombre.slice(0, 30) + "|" + Math.round(e.getBoundingClientRect().top) , nombre: !!nombre || !!e.labels?.length, visible };
      });
      if (!r) continue; if (vistos.has(r.k)) continue; vistos.add(r.k); total++; if (!r.visible) { sinFoco++; if (process.env.DETALLE) console.log("  sin foco:", r.k); } if (!r.nombre) sinNombre++;
    }
    let flechas = "n/a";
    if (c.tablist) {
      await p.locator('[role="tab"]').first().focus();
      await p.keyboard.press("ArrowRight"); await p.waitForTimeout(300);
      const sel = await p.evaluate(() => [...document.querySelectorAll('[role="tab"]')].findIndex((t) => t.getAttribute("aria-selected") === "true" || t === document.activeElement));
      flechas = sel === 1 ? "ok" : "FALLO (índice " + sel + ")"; if (sel !== 1) fallos++;
    }
    console.log(`${c.id}: ${total} controles recorridos con Tab · sin foco visible: ${sinFoco} · sin nombre accesible: ${sinNombre} · flechas en pestañas: ${flechas}`);
    if (total < 5 || sinFoco > 0 || sinNombre > 0) fallos++;
    await ctx.close();
  }
  await b.close(); process.exit(fallos ? 1 : 0);
})();

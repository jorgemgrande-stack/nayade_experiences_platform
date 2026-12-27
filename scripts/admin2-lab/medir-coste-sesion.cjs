/* Mide en el laboratorio las peticiones tRPC de un administrador abierto (datos ficticios, reloj simulado).
   Uso: PUERTO=5482 ETIQUETA=antes ESCENARIO=completa node scripts/admin2-lab/medir-coste-sesion.cjs */
const fs = require("fs"), path = require("path");
const { chromium } = require("@playwright/test");
const BASE = `http://127.0.0.1:${process.env.PUERTO || 5482}`;
const ESC = process.env.ESCENARIO || "completa";
const OUT = path.join(process.cwd(), "admin2-lab-salida", "coste"); fs.mkdirSync(OUT, { recursive: true });
const MIN = 60000;
const resumen = (lista) => { const m = {}; for (const p of lista) m[p] = (m[p] || 0) + 1; return m; };
const total = (m) => Object.values(m).reduce((a, b) => a + b, 0);

async function abrir(browser, ctx, ruta) {
  const p = await ctx.newPage(); const reg = { procs: [], http: 0 };
  p.on("request", (r) => {
    const u = new URL(r.url()); if (!u.pathname.includes("/api/trpc/")) return;
    reg.http++; for (const n of decodeURIComponent(u.pathname.split("/api/trpc/")[1]).split(",")) reg.procs.push(n);
  });
  await p.clock.install({ time: new Date("2026-12-26T10:00:00Z") });
  await p.goto(`${BASE}/__lab/escenario?nombre=${ESC}&ir=${encodeURIComponent(ruta)}`, { waitUntil: "load", timeout: 240000 });
  return { p, reg };
}
async function avanzar(p, ms) { for (let t = 0; t < ms; t += 15000) { await p.clock.runFor(Math.min(15000, ms - t)); await p.waitForTimeout(60); } }
async function ocultar(p, oculto) { await p.evaluate((o) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (o ? "hidden" : "visible") }); Object.defineProperty(document, "hidden", { configurable: true, get: () => o }); document.dispatchEvent(new Event("visibilitychange")); window.dispatchEvent(new Event(o ? "blur" : "focus")); }, oculto); }
function tomar(reg) { const m = resumen(reg.procs); const r = { http: reg.http, procs: total(m), porProc: m }; reg.procs = []; reg.http = 0; return r; }

(async () => {
  const b = await chromium.launch(); const sal = {};
  const nuevo = () => b.newContext({ viewport: { width: 1440, height: 900 } }).then(async (c) => { await c.addInitScript(() => localStorage.setItem("be.admin2", "1")); return c; });
  // 1. carga inicial + 2. reposo visible 30 min
  { const ctx = await nuevo(); const { p, reg } = await abrir(b, ctx, "/admin?be=1");
    await p.waitForTimeout(6000); await avanzar(p, 5000); sal.cargaInicial = tomar(reg);
    await avanzar(p, 30 * MIN); sal.reposoVisible30min = tomar(reg);
    // 3. segundo plano 30 min
    await ocultar(p, true); tomar(reg); await avanzar(p, 30 * MIN); sal.segundoPlano30min = tomar(reg); await ocultar(p, false); await p.waitForTimeout(500); sal.alVolverAlPrimerPlano = tomar(reg);
    // 4. navegación entre 6 pantallas
    for (const r of ["/admin/crm/clientes", "/admin/presupuestos", "/admin/operaciones/reservas", "/admin/contabilidad", "/admin/crm/clientes", "/admin"]) { await p.evaluate((x) => { history.pushState({}, "", x); dispatchEvent(new PopStateEvent("popstate")); }, r); await p.waitForTimeout(900); await avanzar(p, 2000); }
    sal.navegacion6pantallas = tomar(reg);
    // 5. desconexión 5 min y recuperación
    await ctx.setOffline(true); tomar(reg); await avanzar(p, 5 * MIN); sal.sinRed5min = tomar(reg); await ctx.setOffline(false); await avanzar(p, 30000); sal.alRecuperarRed30s = tomar(reg);
    await ctx.close(); }
  // 6. tres pestañas, 10 min
  { const ctx = await nuevo(); const ps = []; for (let i = 0; i < 3; i++) ps.push(await abrir(b, ctx, "/admin?be=1"));
    await Promise.all(ps.map((x) => x.p.waitForTimeout(6000))); ps.forEach((x) => tomar(x.reg));
    for (let t = 0; t < 10 * MIN; t += 15000) for (const x of ps) await x.p.clock.runFor(15000);
    sal.tresPestanas10min = { http: ps.reduce((a, x) => a + x.reg.http, 0), procs: ps.reduce((a, x) => a + x.reg.procs.length, 0), porProc: resumen(ps.flatMap((x) => x.reg.procs)) };
    await ctx.close(); }
  await b.close();
  fs.writeFileSync(path.join(OUT, `${process.env.ETIQUETA || "medida"}-${ESC}.json`), JSON.stringify(sal, null, 1));
  for (const [k, v] of Object.entries(sal)) { console.log(`\n## ${k}: ${v.http} HTTP, ${v.procs} procedimientos`); console.log(Object.entries(v.porProc).sort((a, c) => c[1] - a[1]).slice(0, 12).map(([n, c]) => `  ${c}  ${n}`).join("\n")); }
})().catch((e) => { console.error(e); process.exit(1); });

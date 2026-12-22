/**
 * [403] Tiempo hasta ver el error (PanelError con «Reintentar») o contenido, con rol agente (perfil rol-acotado), en pantallas cuyo
 * servicio responde 403. Mide ms reales y nº de peticiones tRPC; NO asserta (observación para comparar ANTES/DESPUÉS de #1599).
 */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, vigilar, PW_A } from "./helpers";

test("[403] medición del tiempo hasta el estado de error (rol agente)", async ({ browser }) => {
  test.setTimeout(150_000);
  const s = pila(); test.skip(s.perfil !== "rol-acotado", "solo perfil rol-acotado");
  const A = s.companies[0]; const r = new Recorrido("medicion-403");
  const x = await sesion(browser, A, A.adminEmail, PW_A); if (!x.st) throw new Error(`login ${x.status}`);
  for (const ruta of ["/admin/usuarios", "/admin/productos", "/admin/configuracion/integraciones"]) {
    const c = await ctx(browser, x.st); const p = await c.newPage(); vigilar(p);
    const t0 = Date.now(); const ev: Record<string, number | string | null> = { primer403: null, errorVisible: null, sinCargando: null };
    let peticiones = 0, n403 = 0; const porProc: Record<string, number> = {};
    p.on("request", (q) => { const m = q.url().match(/\/api\/trpc\/([^?]+)/); if (m) { peticiones++; for (const n of m[1].split(",")) porProc[n] = (porProc[n] ?? 0) + 1; } });
    p.on("response", (q) => { if (/\/api\/trpc\//.test(q.url()) && q.status() === 403) { n403++; if (ev.primer403 === null) ev.primer403 = Date.now() - t0; } });
    await p.goto(`${A.origin}${ruta}`, { waitUntil: "commit" }).catch(() => {});
    while (Date.now() - t0 < 25_000) {
      if (ev.errorVisible === null && (await p.getByRole("button", { name: /reintentar|retry/i }).first().isVisible().catch(() => false))) ev.errorVisible = Date.now() - t0;
      if (ev.sinCargando === null && ev.primer403 !== null && (await p.locator("[role=status]").count().catch(() => 1)) === 0 && (await p.locator("body").innerText().catch(() => "")).length > 200) ev.sinCargando = Date.now() - t0;
      if (ev.errorVisible !== null && ev.sinCargando !== null) break;
      await p.waitForTimeout(100);
    }
    const texto = (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ");
    const mejor = Object.entries(porProc).sort((a, b) => b[1] - a[1]).slice(0, 6);
    r.nota(`403 ${ruta}`, "error visible cuanto antes, sin reintentos largos", JSON.stringify({ ...ev, url: p.url().replace(A.origin, ""), peticionesTrpc: peticiones, respuestas403: n403, porProcedimiento: Object.fromEntries(mejor), mencionaEquipoTecnico: /equipo t[eé]cnico/i.test(texto), reintentarVisible: ev.errorVisible !== null, finalTexto: texto.slice(-260) }));
    await c.close();
  }
});

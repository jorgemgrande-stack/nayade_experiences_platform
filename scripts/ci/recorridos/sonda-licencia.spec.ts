/** [sonda] Qué muestra cada ruta de Finance Sync / Bancos y TPV según el perfil (limitada = Essential, a = todo concedido). Solo observación. */
import { test } from "@playwright/test";
import { Recorrido, pila, ctx, sesion, ver, PW_A } from "./helpers";

test("[sonda] Finance Sync y Bancos/TPV por perfil", async ({ browser }) => {
  const s = pila(); test.skip(!["a", "limitada"].includes(s.perfil), "perfiles a y limitada");
  const A = s.companies[0]; const r = new Recorrido(`sonda-licencia-${s.perfil}`);
  const x = await sesion(browser, A, A.adminEmail, PW_A); if (!x.st) throw new Error(`login ${x.status}`);
  const c = await ctx(browser, x.st); const p = await c.newPage();
  for (const ruta of ["/admin/finance-sync", "/admin/bank-import-pos", "/admin/contabilidad/finance-sync", "/admin/contabilidad/movimientos-bancarios", "/admin/contabilidad/operaciones-tpv"]) {
    const v = await ver(p, `${A.origin}${ruta}`);
    const controles = await p.locator("main button, main input, main a, main select, main textarea").count().catch(() => -1);
    const m = (await p.locator("main").first().innerText({ timeout: 2000 }).catch(() => v.texto)).replace(/\s+/g, " ").trim();
    r.nota(`sonda ${ruta}`, "evidencia", JSON.stringify({ perfil: s.perfil, urlFinal: v.url.replace(A.origin, ""), caracteresBody: v.texto.length, caracteresMain: m.length, controlesEnMain: controles, textoMain: m.slice(0, 220) }));
  }
  await c.close();
});

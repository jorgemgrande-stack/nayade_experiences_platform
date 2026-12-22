/**
 * SIMULACIÓN de fallos de red y de recursos antiguos (cobertura de Soporte #1582 + staleBuildReload), en laboratorio.
 * Playwright intercepta la red: entrada 404/503/abortada/lenta, chunks perezosos 404 (cliente con bundle antiguo frente a
 * servidor nuevo), offline, API 5xx y lenta, almacenamiento bloqueado. Nada llega a clientes ni a producción. Perfil A, sin sesión.
 * Invariantes: nunca pantalla en blanco permanente, nunca bucle de recargas (≤2 cargas del documento), mensaje accionable.
 */
import { test, type Page } from "@playwright/test";
import { Recorrido, pila, ctx, montada, montadaEspera, exige } from "./helpers";

test.setTimeout(120_000);
const AVISO = /^(Recargar|Neu laden)$/;
const ACCION = /recargar|reintentar|neu laden/i;
const RUTA_LAZY = "/solicitar-anulacion";

async function abrir(c: any, url: string, opts: { entrada?: (route: any, n: number) => Promise<void> | void; init?: string } = {}) {
  const p: Page = await c.newPage();
  const m = { docs: 0, entradas: 0, p };
  if (opts.init) await p.addInitScript(opts.init);
  p.on("request", (q) => { if (q.resourceType() === "document") m.docs++; });
  if (opts.entrada) await p.route(/\/assets\/index-[\w-]+\.js(\?.*)?$/, (route) => { m.entradas++; return opts.entrada!(route, m.entradas) as any; });
  await p.goto(url, { waitUntil: "commit" }).catch(() => {});
  return m;
}
/** Qué ve el usuario pasado el tiempo: app montada, aviso/botón accionable o blanco. */
async function estado(p: Page, esperaMs: number) {
  const fin = Date.now() + esperaMs;
  if (await p.getByRole("button", { name: AVISO }).isVisible().catch(() => false)) return "aviso-guardian";
  while (Date.now() < fin) {
    if (await montada(p)) { const btn = await p.getByRole("button", { name: ACCION }).count(); const txt = (await p.locator("body").innerText().catch(() => "")); if (btn && /No se pudo|Algo no ha ido bien|Die Anwendung/.test(txt)) return "mensaje+accion"; if (!btn || !/No se pudo|Algo no ha ido bien/.test(txt)) return "app"; }
    if (await p.getByRole("button", { name: AVISO }).isVisible().catch(() => false)) return "aviso-guardian";
    await p.waitForTimeout(500);
  }
  return (await p.locator("body").innerText().catch(() => "")).trim().length ? "contenido-sin-montar" : "BLANCO";
}

let browserRef: any;
const s = pila(); const A = s.companies[0];
const nuevo = () => ctx(browserRef);
/** Cada paso es un test independiente (timeout propio): un paso lento no arrastra a los demás. */
function caso(id: string, esperado: string, fn: () => Promise<string | void>) {
  test(id, async ({ browser }) => {
    test.skip(s.perfil !== "a" && !(s.perfil === "marca" && id.startsWith("F11")), "solo perfil A (F11 también en marca)"); browserRef = browser;
    const rr = new Recorrido("resiliencia-red"); await rr.paso(id, esperado, fn); rr.cerrar();
  });
}
const r = { paso: caso, nota: (id: string, e: string, real: string, v: "observado" | "no-medible" = "observado") => new Recorrido("resiliencia-red").nota(id, e, real, v), cerrar() {} };
{

  await r.paso("F1 entrada 404 (índice antiguo)", "aviso con «Recargar» o UNA recarga; ≤2 cargas del documento; nunca blanco", async () => {
    const c = await nuevo(); const m = await abrir(c, `${A.origin}/`, { entrada: (rt) => rt.fulfill({ status: 404, contentType: "text/html", body: "no" }) });
    const e = await estado(m.p, 25_000); await m.p.waitForTimeout(8_000);
    exige(e !== "BLANCO", "pantalla en blanco"); exige(m.docs <= 2, `bucle: ${m.docs} cargas`); await c.close(); return `${e} · docs=${m.docs} · peticiones entrada=${m.entradas}`;
  });
  await r.paso("F2 entrada 503", "igual que 404: aviso o una recarga, sin bucle", async () => {
    const c = await nuevo(); const m = await abrir(c, `${A.origin}/`, { entrada: (rt) => rt.fulfill({ status: 503, body: "" }) });
    const e = await estado(m.p, 25_000); await m.p.waitForTimeout(8_000); exige(e !== "BLANCO", "blanco"); exige(m.docs <= 2, `bucle ${m.docs}`); await c.close(); return `${e} · docs=${m.docs}`;
  });
  await r.paso("F3 entrada abortada (red cae a mitad)", "aviso o una recarga, sin bucle", async () => {
    const c = await nuevo(); const m = await abrir(c, `${A.origin}/`, { entrada: (rt) => rt.abort("connectionreset") });
    const e = await estado(m.p, 25_000); await m.p.waitForTimeout(8_000); exige(e !== "BLANCO", "blanco"); exige(m.docs <= 2, `bucle ${m.docs}`); await c.close(); return `${e} · docs=${m.docs}`;
  });
  await r.paso("F4 entrada lenta (6 s, bajo el umbral de 15 s)", "la app monta sin aviso ni recarga (sin falso positivo)", async () => {
    const c = await nuevo(); const m = await abrir(c, `${A.origin}/`, { entrada: async (rt) => { await new Promise((z) => setTimeout(z, 6000)); await rt.continue(); } });
    const e = await estado(m.p, 30_000); exige(e === "app", `estado ${e}`); exige(m.docs === 1, `recargas inesperadas: docs=${m.docs}`); await c.close(); return `app montada · docs=${m.docs}`;
  });
  await r.paso("F5 entrada muy lenta solo la 1.ª vez (18 s)", "el guardián recarga UNA vez a los 15 s y la 2.ª carga (rápida) monta la app", async () => {
    const c = await nuevo(); const m = await abrir(c, `${A.origin}/`, { entrada: async (rt, n) => { if (n === 1) await new Promise((z) => setTimeout(z, 18_000)); await rt.continue().catch(() => {}); } });
    const e = await estado(m.p, 45_000); exige(e === "app", `estado ${e}`); exige(m.docs <= 2, `bucle ${m.docs}`); await c.close(); return `${e} · docs=${m.docs} (recarga automática=${m.docs === 2})`;
  });
  await r.paso("F6 entrada 404 con sessionStorage bloqueado", "sin poder apuntar la recarga: aviso inmediato accionable, sin recargar", async () => {
    const c = await nuevo(); const m = await abrir(c, `${A.origin}/`, { init: "Object.defineProperty(window,'sessionStorage',{get(){throw new Error('bloqueado')}})", entrada: (rt) => rt.fulfill({ status: 404, body: "" }) });
    await m.p.getByRole("button", { name: AVISO }).waitFor({ state: "visible", timeout: 25_000 }).catch(() => {});
    const visible = await m.p.getByRole("button", { name: AVISO }).isVisible().catch(() => false); exige(visible, "no aparece el aviso"); exige(m.docs === 1, `recarga con almacenamiento bloqueado: docs=${m.docs}`); await c.close(); return `aviso visible · docs=${m.docs}`;
  });
  await r.paso("F7 recuperación pulsando «Recargar» tras el aviso", "con la red de vuelta, el botón recarga y la app monta", async () => {
    const c = await nuevo(); let roto = true;
    const p = await c.newPage(); let docs = 0; p.on("request", (q) => { if (q.resourceType() === "document") docs++; });
    await p.route(/\/assets\/index-[\w-]+\.js(\?.*)?$/, (rt) => (roto ? rt.fulfill({ status: 404, body: "" }) : rt.continue()));
    await p.addInitScript("try{sessionStorage.setItem('be_arranque_recarga',String(Date.now()))}catch(e){}"); // ya recargó: va directo al aviso
    await p.goto(`${A.origin}/`, { waitUntil: "commit" }).catch(() => {});
    const b = p.getByRole("button", { name: AVISO }); await b.waitFor({ state: "visible", timeout: 25_000 }); roto = false; await b.click();
    const e = await estado(p, 25_000); exige(e === "app", `tras pulsar: ${e}`); await c.close(); return `aviso → recargar → ${e} · docs=${docs}`;
  });

  // Cliente con bundle ANTIGUO frente a servidor NUEVO: la app ya cargada intenta abrir una página cuyo fichero (hash antiguo) ya no existe
  const navegarLazy = (p: Page) => p.evaluate((ru) => { history.pushState({}, "", ru); dispatchEvent(new PopStateEvent("popstate")); }, RUTA_LAZY);
  const romperChunks = async (c: any, modo: "siempre" | "una-vez") => {
    const vistos = new Set<string>(); let activo = false; let fallos = 0;
    await c.route(/\/assets\/[^/]+\.js(\?.*)?$/, (rt: any) => {
      const u = rt.request().url();
      if (activo && !vistos.has(u) && !/\/assets\/index-/.test(u) && (modo === "siempre" || fallos === 0)) { fallos++; return rt.fulfill({ status: 404, contentType: "text/html", body: "<html>404</html>" }); }
      vistos.add(u); return rt.continue();
    });
    return { activar: () => { activo = true; }, fallos: () => fallos };
  };
  await r.paso("F8 chunk perezoso 404 transitorio (despliegue en curso)", "preloadError → UNA recarga automática y la página abre bien", async () => {
    const c = await nuevo(); const k = await romperChunks(c, "una-vez"); const p = await c.newPage(); let docs = 0; p.on("request", (q) => { if (q.resourceType() === "document") docs++; });
    await p.goto(`${A.origin}/`, { waitUntil: "load" }); exige(await montadaEspera(p), "no monta"); k.activar(); await navegarLazy(p);
    await p.waitForTimeout(6000); const e = await estado(p, 20_000); exige(e !== "BLANCO", "blanco tras fallo de chunk"); exige(docs <= 2, `bucle ${docs}`);
    const url = p.url().replace(A.origin, ""); await c.close(); return `${e} · docs=${docs} · chunks rotos=${k.fallos()} · url=${url}`;
  });
  await r.paso("F9 chunk perezoso 404 permanente (ficheros antiguos retirados)", "una recarga como máximo; después mensaje con acción; nunca blanco ni bucle", async () => {
    const c = await nuevo(); const k = await romperChunks(c, "siempre"); const p = await c.newPage(); let docs = 0; p.on("request", (q) => { if (q.resourceType() === "document") docs++; });
    await p.goto(`${A.origin}/`, { waitUntil: "load" }); k.activar(); await navegarLazy(p);
    await p.waitForTimeout(8000); const e = await estado(p, 20_000); exige(e !== "BLANCO", "blanco permanente"); exige(docs <= 2, `bucle ${docs}`);
    const cuerpo = (await p.locator("body").innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 120); await c.close(); return `${e} · docs=${docs} · «${cuerpo}»`;
  });
  await r.paso("F10 offline al abrir una página perezosa", "sin conexión no se recarga (evita la página del navegador); mensaje con «Reintentar»; al volver la red se recupera", async () => {
    const c = await nuevo(); const p = await c.newPage(); let docs = 0; p.on("request", (q) => { if (q.resourceType() === "document") docs++; });
    await p.goto(`${A.origin}/`, { waitUntil: "load" }); exige(await montadaEspera(p), "no monta");
    await c.setOffline(true); await navegarLazy(p); await p.waitForTimeout(5000);
    exige(docs === 1, `recargó sin conexión (docs=${docs})`); const durante = await estado(p, 8000); exige(durante !== "BLANCO", "blanco sin conexión");
    await c.setOffline(false); const btn = p.getByRole("button", { name: ACCION }).first();
    if (await btn.count()) { await btn.click(); await p.waitForTimeout(1500); }
    const e = await estado(p, 20_000); await c.close(); return `offline → ${durante}; tras volver la red y pulsar → ${e} · docs=${docs}`;
  });
  // F11: se inyecta 503 con page/context.route("**/api/trpc/**") (toda llamada tRPC, GET y POST, antes de cargar «/» o «/tienda»);
  // «blanco» = tras montaje esperado (hasta 19 s) #root sin __reactContainer o body.innerText vacío. Se captura evidencia para distinguir
  // «sin Suspense/lazy colgado» de «React montó pero pinta vacío»: pageerror, body.innerText, #root.innerHTML, peticiones /assets y su estado.
  // Variantes: formato del 503 (texto plano del laboratorio / JSON tRPC válido con superjson, en lote o no). Métricas por procedimiento tRPC.
  const errTrpc = { error: { json: { message: "lab 503", code: -32603, data: { code: "SERVICE_UNAVAILABLE", httpStatus: 503 } } } };
  for (const formato of ["plano", "trpc-json"]) for (const ruta of ["/", "/tienda"]) {
    await r.paso(`F11 API 503 (${formato}) en la carga inicial de ${ruta}`, "app usable o mensaje; sin spinner eterno; <60 peticiones tRPC en 19 s", async () => {
      const c = await nuevo();
      await c.route("**/api/trpc/**", (rt) => {
        if (formato === "plano") return rt.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "lab 503" } }) });
        const procs = new URL(rt.request().url()).pathname.split("/api/trpc/")[1]?.split(",") ?? [""];
        const batch = new URL(rt.request().url()).searchParams.has("batch");
        return rt.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify(batch ? procs.map(() => errTrpc) : errTrpc) });
      });
      const p = await c.newPage(); const pe: string[] = []; const porProc: Record<string, number> = {}; let total = 0;
      p.on("pageerror", (e) => pe.push(String(e.message).slice(0, 200)));
      p.on("request", (q) => { const m = q.url().match(/\/api\/trpc\/([^?]+)/); if (m) { total++; for (const n of m[1].split(",")) porProc[n] = (porProc[n] ?? 0) + 1; } });
      await p.goto(`${A.origin}${ruta}`, { waitUntil: "load" }).catch(() => {}); await p.waitForTimeout(19_000);
      const ev = await p.evaluate(() => ({ status: document.querySelectorAll("[role=status]").length, spinner: document.querySelectorAll(".animate-spin").length, body: document.body.innerText.replace(/\s+/g, " ").trim().slice(0, 300), reactMontado: Object.keys(document.getElementById("root") ?? {}).some((k) => k.startsWith("__reactContainer")) })).catch(() => null);
      const top = Object.entries(porProc).sort((a, b) => b[1] - a[1]).slice(0, 12);
      r.nota(`F11 métricas ${formato} ${ruta}`, "evidencia (no aserción)", JSON.stringify({ tema: s.perfil, peticionesTrpc: total, porProcedimiento: Object.fromEntries(top), roleStatus: ev?.status, spinners: ev?.spinner, bodyInnerText19s: ev?.body, reactMontado: ev?.reactMontado, pageerror: pe }));
      exige(total < 60, `${total} peticiones tRPC en 19 s (objetivo <60); top: ${top.slice(0, 3).map(([k, v]) => k + "=" + v).join(", ")}`);
      exige((ev?.body ?? "").length > 0 || (ev?.spinner ?? 0) === 0, `spinner eterno sin texto (spinners=${ev?.spinner}, role=status=${ev?.status})`);
      await c.close(); return `${total} peticiones · body=«${(ev?.body ?? "").slice(0, 60)}» · spinners=${ev?.spinner}`;
    });
  }
  await r.paso("F12 API lenta (4 s por petición)", "monta y acaba mostrando contenido sin error ni recarga", async () => {
    const c = await nuevo(); await c.route("**/api/trpc/**", async (rt) => { await new Promise((z) => setTimeout(z, 4000)); await rt.continue().catch(() => {}); });
    const p = await c.newPage(); let docs = 0; p.on("request", (q) => { if (q.resourceType() === "document") docs++; });
    await p.goto(`${A.origin}/tienda`, { waitUntil: "load" }); const e = await estado(p, 30_000); exige(e === "app", `estado ${e}`); exige(docs === 1, `recarga inesperada docs=${docs}`); await c.close(); return `${e} · docs=${docs}`;
  });
  await r.paso("F13 red lenta global en /assets (3 s por fichero)", "monta bajo 15 s sin falso positivo del guardián", async () => {
    const c = await nuevo(); await c.route(/\/assets\//, async (rt) => { await new Promise((z) => setTimeout(z, 3000)); await rt.continue().catch(() => {}); });
    const p = await c.newPage(); let docs = 0; p.on("request", (q) => { if (q.resourceType() === "document") docs++; });
    await p.goto(`${A.origin}/`, { waitUntil: "commit" }); const e = await estado(p, 40_000); exige(e === "app", `estado ${e}`); await c.close(); return `${e} · docs=${docs}`;
  });
  if (s.perfil === "a") r.nota("F14 cabeceras de caché del HTML (no-cache) y de /assets", "Cache-Control: no-cache en index.html", "no medible aquí: la pila de laboratorio sirve el cliente con su propio servidor estático (no el serveStatic de producción); lo cubre server/indexSinCache.test.ts (vitest de la PR #1582)", "no-medible");
  if (s.perfil === "a") r.nota("F15 caché del navegador entre despliegues / service worker", "bundle viejo servido desde caché disco/SW", "no medible en un único despliegue de laboratorio (no hay dos versiones reales); se emula solo con rutas 404 (F8/F9). No hay service worker declarado en el cliente", "no-medible");
}

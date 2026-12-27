#!/usr/bin/env node
/**
 * Laboratorio local de Elephant Studio (datos ficticios, sin red, sin secretos, sin base de datos).
 *
 *   node scripts/studio-lab/serve.mjs --escenario=software|servicios|corporativa|vacia|aislamiento [--puerto=5410] [--abrir] [--reiniciar]
 *
 * Arranca Vite (solo el cliente) en 127.0.0.1 con un servidor tRPC simulado en el mismo origen. A diferencia del laboratorio de Admin 2.0,
 * aquí SÍ se guarda lo que haces (páginas, borradores, publicación, catálogo, colecciones, bloques globales y formularios) en memoria y en
 * `scripts/studio-lab/.lab-data/<escenario>.json` (ignorado por git). Reinicio: /__lab/reiniciar o --reiniciar.
 * Las empresas se distinguen por el Host: http://<empresa>.localhost:<puerto> (ver /__lab).
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { exec } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, "..", "..");
const req = createRequire(path.join(raiz, "package.json"));
const cargar = async (modulo) => { const m = await import(pathToFileURL(req.resolve(modulo)).href); return m.default ?? m; };
const { createServer } = await import(pathToFileURL(req.resolve("vite")).href);
const react = await cargar("@vitejs/plugin-react");
const tailwindcss = await cargar("@tailwindcss/vite");
const { crearManejador } = await import("./mock/trpc.mjs");
const { crearGestor } = await import("./mock/estado.mjs");
const { respuestaPlanPrice, respuestaQuoteCatalog, sitemap } = await import("./mock/rutasPublicas.mjs");
const { svgImagen } = await import("./fixtures/imagenes.mjs");
const { ESCENARIOS, NOMBRES_ESCENARIO, DESCRIPCION } = await import("./fixtures/escenarios.mjs");

const args = Object.fromEntries(process.argv.slice(2).map((a) => { const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? true] : [a, true]; }));
const inicial = args.escenario ?? "software";
if (!NOMBRES_ESCENARIO.includes(inicial)) { console.error(`Escenario desconocido «${inicial}». Opciones: ${NOMBRES_ESCENARIO.join(", ")}`); process.exit(1); }

function puertoLibre(desde) {
  return new Promise((ok) => { const probar = (p) => { const s = net.createServer(); s.once("error", () => probar(p + 1)); s.once("listening", () => s.close(() => ok(p))); s.listen(p, "127.0.0.1"); }; probar(desde); });
}
const puerto = args.puerto ? Number(args.puerto) : await puertoLibre(5410);

let servidor; // se asigna abajo; los módulos reales se cargan con su SSR (sin tocar la configuración de Vite del proyecto)
async function cargarModulos() {
  const l = (p) => servidor.ssrLoadModule(p);
  const [pb, spb, cat, catSvc, own, col, glo, mem, proj, thm, sf, wab] = await Promise.all([
    l("/@fs/" + path.join(raiz, "shared/pageBlocks.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/_core/pageBlocks.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/studioCatalog.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "shared/studio/ownCatalog.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "shared/studio/collections.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/studioCollectionsService.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/studioGlobalBlocksService.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/studioGlobalBlocksMemoryRepo.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/dataSources/ownQuoteProjection.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "server/_core/theme.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "shared/storefront.ts").replace(/\\/g, "/")),
    l("/@fs/" + path.join(raiz, "shared/whatsappButton.ts").replace(/\\/g, "/")),
  ]);
  const { AlmacenCatalogo } = await import("./mock/estado.mjs");
  void own;
  return {
    createBlock: pb.createBlock, normalizeBlocks: spb.normalizeBlocks,
    OwnCatalogService: cat.OwnCatalogService, DuplicatePlanKey: cat.DuplicatePlanKey, planOfferState: catSvc.planOfferState,
    CollectionsService: col.CollectionsService, ...glo, MemoryGlobalsRepo: mem.MemoryGlobalsRepo, projectOwnQuoteCatalog: proj.projectOwnQuoteCatalog, buildTheme: thm.buildTheme, FALLBACK_GENERIC_STOREFRONT: sf.FALLBACK_GENERIC_STOREFRONT, parseWhatsappButtonConfig: wab.parseWhatsappButtonConfig, AlmacenCatalogo,
  };
}

const gestor = crearGestor({ raiz, cargarModulos, escenarioId: inicial });
const desconocidos = new Map();
const manejar = crearManejador({ gestor, desconocidos });

const hostSinPuerto = (rq) => String(rq.headers.host ?? "").split(":")[0];
const json = (res, v, st = 200) => { res.statusCode = st; res.setHeader("content-type", "application/json"); res.setHeader("cache-control", "no-store"); res.end(JSON.stringify(v)); };
const html = (res, s) => { res.statusCode = 200; res.setHeader("content-type", "text/html; charset=utf-8"); res.end(s); };

const portada = () => {
  const esc = ESCENARIOS[gestor.escenarioId];
  const enl = (T, ruta) => `http://${T.host}:${puerto}${ruta}`;
  return `<!doctype html><meta charset="utf-8"><title>Laboratorio de Elephant Studio</title>
<style>body{font:15px system-ui;max-width:760px;margin:40px auto;padding:0 20px;color:#222}a{color:#0b5fff}li{margin:7px 0}code{background:#eef;padding:1px 5px;border-radius:4px}.b{display:inline-block;background:#fee;border:1px solid #fbb;padding:2px 8px;border-radius:6px}</style>
<h1>Laboratorio de Elephant Studio</h1>
<p>Datos <b>ficticios</b>, sin red ni secretos. Lo que guardes y publiques aquí se queda en la memoria del laboratorio (y en <code>scripts/studio-lab/.lab-data</code>); no toca ningún dato real. Escenario actual: <b>${esc.etiqueta}</b>.</p>
<h2>Escenarios</h2><ul>${NOMBRES_ESCENARIO.map((n) => `<li><a href="/__lab/escenario?nombre=${n}">${n}</a> — ${DESCRIPCION[n]}${n === gestor.escenarioId ? " <b>(actual)</b>" : ""}</li>`).join("")}</ul>
<h2>Empresas de este escenario</h2><ul>${[...gestor.tenants.values()].map((T) => `<li><b>${T.spec.brand}</b> (<code>${T.host}</code>): <a href="${enl(T, "/admin/studio")}">Editor</a> · <a href="${enl(T, "/")}">Web pública</a> · <a href="${enl(T, "/admin/studio?")}#catalogo">Catálogo</a> · <a href="${enl(T, "/admin/cms/colecciones")}">Colecciones</a> · <a href="${enl(T, "/admin/studio-globales")}">Bloques globales</a> · <a href="${enl(T, "/__lab/leads")}">Solicitudes recibidas</a></li>`).join("")}</ul>
<p>Modo oscuro y alemán: controles de la propia aplicación; la web pública en alemán está en <code>/de/…</code>.</p>
<p><span class="b">Reinicio</span> <a href="/__lab/reiniciar">Volver a los datos de partida de este escenario</a> · <a href="/__lab/desconocidos">Procedimientos sin fixture</a> · <a href="/__lab/estado">Estado (JSON)</a></p>`;
};

const pluginLab = {
  name: "studio-lab-mock",
  configureServer(srv) {
    srv.middlewares.use(async (rq, res, next) => {
      const url = rq.url ?? "";
      try {
        if (url.startsWith("/api/trpc/")) return await manejar(rq, res);
        if (url.startsWith("/lab-img/")) {
          const u = new URL(url, "http://lab.local"); const id = path.basename(u.pathname, ".svg");
          res.setHeader("content-type", "image/svg+xml"); res.setHeader("cache-control", "public, max-age=60");
          return res.end(svgImagen(id, u.searchParams.get("t") || id.replace(/[-_]/g, " ")));
        }
        if (url.startsWith("/uploads/")) { res.setHeader("content-type", "image/svg+xml"); return res.end(svgImagen(path.basename(url).split("?")[0], "Archivo subido (ficticio)")); }
        if (url.startsWith("/__lab/escenario")) {
          const u = new URL(url, "http://lab.local"); const n = u.searchParams.get("nombre") ?? "";
          if (NOMBRES_ESCENARIO.includes(n)) { gestor.escenarioId = n; await gestor.cargar(); desconocidos.clear(); }
          res.statusCode = 302; res.setHeader("location", "/__lab"); return res.end();
        }
        if (url.startsWith("/__lab/reiniciar")) { await gestor.reiniciar(); desconocidos.clear(); res.statusCode = 302; res.setHeader("location", "/__lab"); return res.end(); }
        if (url.startsWith("/__lab/desconocidos")) return json(res, Object.fromEntries(desconocidos));
        if (url.startsWith("/__lab/estado")) {
          const T = gestor.tenantDeHost(rq.headers.host);
          return json(res, { escenario: gestor.escenarioId, empresa: T.id, host: T.host, paginas: T.repo.pages.map((p) => ({ slug: p.slug, publicada: p.isPublished, borrador: !!p.draft })), planes: T.catalogoStore.plans.length, colecciones: T.colStore.cols.length, globales: T.repo.rows.length, solicitudes: T.leads.length + T.quoteRequests.length });
        }
        if (url.startsWith("/__lab/leads")) { const T = gestor.tenantDeHost(rq.headers.host); return json(res, { empresa: T.id, leads: T.leads, presupuestos: T.quoteRequests }); }
        if (url === "/__lab" || url === "/__lab/") return html(res, portada());
        if (url.startsWith("/api/public/plan-price")) { const T = gestor.tenantDeHost(rq.headers.host); return json(res, await respuestaPlanPrice(T, Object.fromEntries(new URL(url, "http://l").searchParams))); }
        if (url.startsWith("/api/public/quote-catalog")) { const T = gestor.tenantDeHost(rq.headers.host); return json(res, await respuestaQuoteCatalog(T, Object.fromEntries(new URL(url, "http://l").searchParams), gestor)); }
        if (url.startsWith("/sitemap.xml")) { const T = gestor.tenantDeHost(rq.headers.host); res.setHeader("content-type", "application/xml"); return res.end(sitemap(T, rq.headers.host)); }
        if (url.startsWith("/robots.txt")) { res.setHeader("content-type", "text/plain"); return res.end(`User-agent: *\nDisallow: /admin\nSitemap: http://${rq.headers.host}/sitemap.xml\n`); }
        // Cualquier otra llamada a /api (cookies, oauth, salud...): respuesta vacía y segura, sin red
        if (url.startsWith("/api/")) return json(res, {});
      } catch (e) { console.warn("[studio-lab]", url, e?.stack ?? e); return json(res, { error: String(e?.message ?? e) }, 500); }
      next();
    });
  },
};

servidor = await createServer({
  configFile: false,
  root: path.join(raiz, "client"),
  envDir: raiz,
  publicDir: path.join(raiz, "client", "public"),
  plugins: [react(), tailwindcss(), pluginLab],
  define: { "import.meta.env.VITE_LOCAL_AUTH": JSON.stringify("") },
  resolve: { alias: { "@": path.join(raiz, "client", "src"), "@shared": path.join(raiz, "shared"), "@assets": path.join(raiz, "attached_assets") } },
  server: { host: "127.0.0.1", port: puerto, strictPort: true, allowedHosts: true, fs: { strict: true, allow: [raiz], deny: ["**/.*"] } },
  cacheDir: path.join(raiz, "node_modules", ".vite-studio-lab"),
  logLevel: "warn",
});
if (args.reiniciar) await gestor.reiniciar(inicial); else await gestor.cargar();
await servidor.listen();
const base = `http://127.0.0.1:${puerto}`;
const primera = [...gestor.tenants.values()][0];
console.log(`\nLaboratorio de Studio listo (escenario «${gestor.escenarioId}»).\n  Portada del laboratorio: ${base}/__lab\n${[...gestor.tenants.values()].map((T) => `  ${T.spec.brand}: editor http://${T.host}:${puerto}/admin/studio  ·  web http://${T.host}:${puerto}/`).join("\n")}\n  Parar: Ctrl+C\n`);
if (args.abrir) exec(`start "" "http://${primera.host}:${puerto}/admin/studio"`);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, async () => { await servidor.close(); process.exit(0); });

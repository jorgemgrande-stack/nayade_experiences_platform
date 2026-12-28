#!/usr/bin/env node
/**
 * Laboratorio local de Big Elephant Admin 2.0 (datos ficticios, sin backend ni sesión real).
 *
 *   node scripts/admin2-lab/serve.mjs --escenario=completa|web|minima [--puerto=5390] [--abrir]
 *
 * Arranca Vite (solo el cliente) en 127.0.0.1 con un servidor tRPC simulado en el mismo origen (/api/trpc).
 * No modifica la configuración de Vite del proyecto: usa su propia configuración en línea.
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
const cargar = async (modulo) => {
  const m = await import(pathToFileURL(req.resolve(modulo)).href);
  return m.default ?? m;
};
const { createServer } = await import(pathToFileURL(req.resolve("vite")).href);
const react = await cargar("@vitejs/plugin-react");
const tailwindcss = await cargar("@tailwindcss/vite");
const { crearManejador } = await import("./mock/trpc.mjs");
const { cargarEscenario, NOMBRES_ESCENARIO } = await import("./fixtures/index.mjs");

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = a.match(/^--([^=]+)(?:=(.*))?$/);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const idInicial = args.escenario ?? "completa";
if (!NOMBRES_ESCENARIO.includes(idInicial)) {
  console.error(`Escenario desconocido «${idInicial}». Opciones: ${NOMBRES_ESCENARIO.join(", ")}`);
  process.exit(1);
}

function puertoLibre(desde) {
  return new Promise((ok) => {
    const probar = (p) => {
      const s = net.createServer();
      s.once("error", () => probar(p + 1));
      s.once("listening", () => s.close(() => ok(p)));
      s.listen(p, "127.0.0.1");
    };
    probar(desde);
  });
}
const puerto = args.puerto ? Number(args.puerto) : await puertoLibre(5390);

let escenario = await cargarEscenario(idInicial);
const desconocidos = new Map();
const manejar = crearManejador({ obtenerEscenario: () => escenario, desconocidos });

const portada = () => `<!doctype html><meta charset="utf-8"><title>Laboratorio Admin 2.0</title>
<style>body{font:15px system-ui;max-width:640px;margin:48px auto;padding:0 20px;color:#222}a{color:#0b5fff}li{margin:8px 0}</style>
<h1>Laboratorio Admin 2.0</h1><p>Datos <b>ficticios</b> (empresa «Casa Ejemplo», fecha fija 26/12/2026). Solo lectura. Escenario actual: <b>${escenario.etiqueta}</b>.</p>
<ul>${NOMBRES_ESCENARIO.map((n) => `<li><a href="/__lab/escenario?nombre=${n}&ir=/admin%3Fbe%3D1">${n}</a>${n === escenario.id ? " (actual)" : ""}</li>`).join("")}</ul>
<p><a href="/admin?be=1">Abrir el administrador</a> · <a href="/admin/crm/clientes?be=1">Clientes</a> · <a href="/admin?be=0">Panel antiguo (be=0)</a></p>
<p><small>Procedimientos sin fixture (se responden vacíos): <a href="/__lab/desconocidos">/__lab/desconocidos</a></small></p>`;

const pluginLab = {
  name: "admin2-lab-mock",
  configureServer(server) {
    server.middlewares.use(async (rq, res, next) => {
      const url = rq.url ?? "";
      if (url.startsWith("/api/trpc/")) return manejar(rq, res);
      if (url.startsWith("/__lab/escenario")) {
        const u = new URL(url, "http://lab.local");
        const n = u.searchParams.get("nombre") ?? "";
        if (NOMBRES_ESCENARIO.includes(n)) {
          escenario = await cargarEscenario(n);
          desconocidos.clear();
        }
        res.statusCode = 302;
        res.setHeader("location", u.searchParams.get("ir") || "/__lab");
        return res.end();
      }
      // Idioma del panel en el laboratorio (para las capturas en alemán)
      if (url.startsWith("/__lab/idioma")) {
        globalThis.__labLocale = new URL(url, "http://lab.local").searchParams.get("v") === "de" ? "de" : "es";
        res.statusCode = 204;
        return res.end();
      }
      if (url.startsWith("/__lab/zadarma-simulado.js")) {
        res.setHeader("content-type", "application/javascript");
        return res.end(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "zadarma-simulado.js")));
      }
      if (url.startsWith("/__lab/desconocidos")) {
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify(Object.fromEntries(desconocidos), null, 2));
      }
      if (url === "/__lab" || url === "/__lab/") {
        res.setHeader("content-type", "text/html; charset=utf-8");
        return res.end(portada());
      }
      // Cualquier otra llamada a /api (cookies, oauth, salud...): respuesta vacía y segura, sin red
      if (url.startsWith("/api/")) {
        res.setHeader("content-type", "application/json");
        return res.end("{}");
      }
      next();
    });
  },
};

const servidor = await createServer({
  configFile: false,
  root: path.join(raiz, "client"),
  envDir: raiz,
  publicDir: path.join(raiz, "client", "public"),
  plugins: [react(), tailwindcss(), pluginLab],
  define: { "import.meta.env.VITE_LOCAL_AUTH": JSON.stringify("") },
  resolve: { alias: { "@": path.join(raiz, "client", "src"), "@shared": path.join(raiz, "shared"), "@assets": path.join(raiz, "attached_assets") } },
  server: { host: "127.0.0.1", port: puerto, strictPort: true, fs: { strict: true, deny: ["**/.*"] } },
  cacheDir: path.join(raiz, "node_modules", ".vite-admin2-lab"),
  logLevel: "warn",
});
await servidor.listen();
const base = `http://127.0.0.1:${puerto}`;
console.log(`\nLaboratorio Admin 2.0 listo (escenario «${escenario.id}»).\n  Administrador: ${base}/admin?be=1\n  Cambiar de escenario: ${base}/__lab\n  Parar: Ctrl+C\n`);
if (args.abrir) exec(`start "" "${base}/admin?be=1"`);
for (const s of ["SIGINT", "SIGTERM"]) {
  process.on(s, async () => {
    await servidor.close();
    process.exit(0);
  });
}

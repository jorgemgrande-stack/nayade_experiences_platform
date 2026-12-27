/**
 * Índice sin caché + guardián de arranque (P1 del «/admin en blanco»).
 * - El HTML del fallback SPA lleva `Cache-Control: no-cache`; los ficheros con hash conservan las cabeceras de express.static.
 * - El script en línea de client/index.html recarga una sola vez (guarda en sessionStorage) o muestra el aviso.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import type { PublicRouteDeps } from "./_core/publicRoutes";

const INDEX = fs.readFileSync(path.join(__dirname, "..", "client", "index.html"), "utf8");

const deps = (): PublicRouteDeps => ({
  multi: false,
  tenantPage: async () => null,
  dynamicPageExists: async () => false,
  blogLicensed: async () => true,
  blogPostPublished: async () => false,
  moduleAvailable: async () => false,
});

describe("cabeceras del índice y de los ficheros con hash", () => {
  let server: http.Server;
  let base = "";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "indice-sin-cache-"));
  const get = (p: string) =>
    new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
      http.get(`${base}${p}`, { headers: { host: "mi-empresa.example" } }, (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      }).on("error", reject);
    });

  beforeAll(async () => {
    fs.copyFileSync(path.join(__dirname, "..", "client", "index.html"), path.join(dir, "index.html"));
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "assets", "index-abc123.js"), "console.log(1)");
    const { serveStatic } = await import("./_core/vite");
    const app = express();
    serveStatic(app, { distPath: dir, routeDeps: () => deps() });
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 120_000);
  afterAll(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("el HTML del fallback SPA (portada, panel y 404) lleva Cache-Control: no-cache", async () => {
    for (const p of ["/", "/admin", "/esto-no-existe"]) {
      const r = await get(p);
      expect(r.headers["cache-control"], p).toBe("no-cache");
      expect(String(r.headers["content-type"]), p).toContain("text/html");
    }
  });

  it("un fichero estático con hash NO cambia de cabeceras (las de express.static, sin no-cache)", async () => {
    const r = await get("/assets/index-abc123.js");
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("public, max-age=0");
    expect(r.headers["cache-control"]).not.toContain("no-cache");
  });
});

describe("guardián de arranque de client/index.html", () => {
  const script = /<script id="arranque-guardian">([\s\S]*?)<\/script>/.exec(INDEX)?.[1] ?? "";

  it("está en el <head>, antes del script de entrada, y usa sessionStorage dentro de try/catch", () => {
    expect(script.length).toBeGreaterThan(100);
    const i = INDEX.indexOf('id="arranque-guardian"');
    expect(i).toBeGreaterThan(INDEX.indexOf("<head>"));
    expect(i).toBeLessThan(INDEX.indexOf("</head>"));
    expect(i).toBeLessThan(INDEX.indexOf('src="/src/main.tsx"'));
    expect(script).toContain("sessionStorage");
    expect(script).toMatch(/try\s*\{[\s\S]*sessionStorage[\s\S]*\}\s*catch/);
    expect(script).not.toContain("innerHTML");
    expect(script).not.toContain('<div id="root">'); // el servidor sustituye ese bloque con una expresión regular
  });

  /** Ejecuta el script con un entorno simulado y devuelve lo que hizo. */
  function run(opts: { storage?: "ok" | "rota" | "ya-recargado"; mounted?: boolean; lang?: string; evento?: boolean }) {
    const log = { reloads: 0, timers: [] as { fn: () => void; ms: number }[], listeners: [] as ((e: unknown) => void)[], children: [] as { tag: string; text: string }[] };
    const store: Record<string, string> = opts.storage === "ya-recargado" ? { be_arranque_recarga: String(Date.now() - 1000) } : {};
    const sessionStorage =
      opts.storage === "rota"
        ? { getItem: () => { throw new Error("bloqueado"); }, setItem: () => { throw new Error("bloqueado"); } }
        : { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
    const mk = (tag: string): any => ({ tag, style: {}, children: [] as any[], textContent: "", setAttribute() {}, appendChild(c: any) { this.children.push(c); log.children.push({ tag: c.tag, text: c.textContent }); return c; }, removeChild() {}, firstChild: null });
    const root: any = mk("div");
    if (opts.mounted) root["__reactContainer$x"] = {};
    const document = { getElementById: () => root, createElement: mk };
    const window = { addEventListener: (_t: string, fn: (e: unknown) => void) => log.listeners.push(fn) };
    const location = { reload: () => { log.reloads++; } };
    new Function("window", "document", "sessionStorage", "location", "navigator", "setTimeout", "Date", "Object", "String", "Number", script)(
      window, document, sessionStorage, location, { language: opts.lang ?? "es-ES" }, (fn: () => void, ms: number) => log.timers.push({ fn, ms }), Date, Object, String, Number,
    );
    if (opts.evento) log.listeners[0]({ target: { tagName: "SCRIPT", type: "module", src: "https://x/assets/index-viejo.js" } });
    else log.timers[0]?.fn();
    return log;
  }

  it("temporizador ~15 s: sin app montada y sin recarga previa, recarga una vez y no muestra aviso", () => {
    const l = run({});
    expect(l.timers[0].ms).toBe(15000);
    expect(l.reloads).toBe(1);
    expect(l.children).toEqual([]);
  });

  it("error de carga del script de entrada: recuperación inmediata (una recarga)", () => {
    expect(run({ evento: true }).reloads).toBe(1);
  });

  it("ya recargada en la ventana: no recarga, muestra el aviso en español con botón", () => {
    const l = run({ storage: "ya-recargado" });
    expect(l.reloads).toBe(0);
    expect(l.children.some((c) => c.text === "No se pudo cargar la aplicación.")).toBe(true);
    expect(l.children.some((c) => c.tag === "button" && c.text === "Recargar")).toBe(true);
  });

  it("almacenamiento bloqueado: nunca recarga solo, solo aviso; en alemán si el navegador es alemán", () => {
    const l = run({ storage: "rota", lang: "de-AT" });
    expect(l.reloads).toBe(0);
    // La caja contenedora (div) también se añade al raíz: se comprueban el texto y el botón, que es lo que ve la persona
    expect(l.children.filter((c) => c.tag !== "div").map((c) => c.text)).toEqual(["Die Anwendung konnte nicht geladen werden.", "Neu laden"]);
  });

  it("si la app ya montó, no hace nada (ni recarga ni aviso)", () => {
    const l = run({ mounted: true });
    expect(l.reloads).toBe(0);
    expect(l.children).toEqual([]);
  });
});

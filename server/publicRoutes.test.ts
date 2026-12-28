/**
 * Web pública: 404 real para lo que no existe (sin romper las rutas del cliente) y título de la portada con los
 * datos de la empresa. Las rutas del servidor reflejan exactamente las de client/src/App.tsx.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { CLIENT_ROUTES, PRIVATE_PREFIXES, classifyPublicPath, resolvePublicRoute, type PublicRouteDeps } from "./_core/publicRoutes";

const deps = (over: Partial<PublicRouteDeps> = {}): PublicRouteDeps => ({
  multi: true,
  tenantPage: async (slug) => (slug === "servicios" || slug === "politica-de-privacidad" ? { title: "Servicios", metaTitle: null, metaDescription: "Lo que hacemos" } : null),
  dynamicPageExists: async (slug) => slug === "landing",
  blogLicensed: async () => true,
  blogPostPublished: async (slug) => slug === "publicada",
  moduleAvailable: async (id) => id === "spa",
  ...over,
});

describe("rutas del cliente", () => {
  // Las rutas con idioma (/:locale/:slug, /:locale/tienda/:slug y /:locale/blog/:slug) las resuelve el multidioma (resolveRequest), no esta lista
  it("la lista del servidor coincide con las rutas de App.tsx (sin las privadas ni el comodín /:slug)", () => {
    const app = fs.readFileSync(path.join(__dirname, "..", "client", "src", "App.tsx"), "utf8");
    const paths = Array.from(app.matchAll(/<Route path="([^"]+)"/g), (m) => m[1]);
    const isPrivate = (p: string) => PRIVATE_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`));
    const publicPaths = paths.filter((p) => !isPrivate(p) && p !== "/:slug" && p !== "/:locale/:slug" && p !== "/:a/:b/:c" && p !== "/:a/:b/:c/:d" && p !== "/:locale/tienda" && p !== "/:locale/tienda/:slug" && p !== "/:locale/blog" && p !== "/:locale/blog/:slug" && p !== "/404");
    expect([...publicPaths].sort()).toEqual([...CLIENT_ROUTES].sort());
  });
});

describe("clasificación", () => {
  it("rutas conocidas, privadas y con parámetros se sirven; lo desconocido es 404", () => {
    for (const p of ["/", "/contacto", "/contacto/", "/experiencias/x", "/restaurantes/a/reservar", "/login", "/admin/lo-que-sea/1", "/empleado"]) {
      expect(classifyPublicPath(p, false).kind, p).toBe("app");
    }
    // ES-023: tres niveles en multiempresa se consultan como página con niveles (si no existe, 404 al resolver)
    expect(classifyPublicPath("/no/existe/nada", true).kind).toBe("tenantPage");
    expect(classifyPublicPath("/no/existe/nada", false).kind).toBe("notFound");
    expect(classifyPublicPath("/assets/falta.js", true).kind).toBe("notFound");
    expect(classifyPublicPath("/404", false).kind).toBe("notFound");
  });

  it("/:slug: página de la empresa en multi; 404 en una sola empresa (como el cliente)", () => {
    expect(classifyPublicPath("/servicios", true)).toEqual({ kind: "tenantPage", slug: "servicios" });
    expect(classifyPublicPath("/servicios", false).kind).toBe("notFound");
    expect(classifyPublicPath("/Mayusculas", true).kind).toBe("notFound");
    expect(classifyPublicPath("/privacidad", true)).toEqual({ kind: "tenantPage", slug: "politica-de-privacidad" });
    expect(classifyPublicPath("/privacidad", false).kind).toBe("app");
  });

  it("secciones sectoriales solo en multi dependen del módulo", () => {
    expect(classifyPublicPath("/hotel/suite", true)).toEqual({ kind: "sector", moduleId: "hotel" });
    expect(classifyPublicPath("/restaurantes", true)).toEqual({ kind: "sector", moduleId: "restaurants" });
    expect(classifyPublicPath("/hotel", false).kind).toBe("app");
  });
});

describe("resolución", () => {
  it("consulta el contenido de la empresa", async () => {
    expect(await resolvePublicRoute("/servicios", deps())).toMatchObject({ status: 200, page: { title: "Servicios" } });
    expect((await resolvePublicRoute("/borrador", deps())).status).toBe(404);
    expect((await resolvePublicRoute("/pagina/landing", deps())).status).toBe(200);
    expect((await resolvePublicRoute("/pagina/otra", deps())).status).toBe(404);
    expect((await resolvePublicRoute("/blog", deps())).status).toBe(200);
    expect((await resolvePublicRoute("/blog/publicada", deps())).status).toBe(200);
    expect((await resolvePublicRoute("/blog/borrador", deps())).status).toBe(404);
    expect((await resolvePublicRoute("/blog", deps({ blogLicensed: async () => false }))).status).toBe(404);
    expect((await resolvePublicRoute("/spa/masaje", deps())).status).toBe(200);
    expect((await resolvePublicRoute("/hotel", deps())).status).toBe(404);
  });

  it("secciones según lo contratado (multi): sin Lego Packs ni cupones ni presupuesto, 404; la tienda existe", async () => {
    const essential = { licensed: true, store: true, checkout: true, quotes: true, coupons: false, hotel: false, spa: false, restaurants: false };
    const d = deps({ siteFeatures: async () => essential });
    expect(classifyPublicPath("/lego-packs/dia", true)).toEqual({ kind: "site", path: "/lego-packs/dia" });
    expect(classifyPublicPath("/lego-packs/dia", false).kind).toBe("app");
    expect(classifyPublicPath("/experiencias/camiseta", true).kind).toBe("app");
    for (const p of ["/lego-packs", "/lego-packs/dia", "/canjear-cupon"]) expect((await resolvePublicRoute(p, d)).status, p).toBe(404);
    for (const p of ["/tienda", "/experiencias", "/presupuesto", "/experiencias/camiseta"]) expect((await resolvePublicRoute(p, d)).status, p).toBe(200);
    const sinPresupuesto = deps({ siteFeatures: async () => ({ ...essential, quotes: false }) });
    expect((await resolvePublicRoute("/presupuesto", sinPresupuesto)).status).toBe(404);
    // Instalación propia o sin la comprobación: todo existe como siempre
    const legacy = deps({ siteFeatures: async () => ({ licensed: false, store: true, checkout: true, quotes: true, coupons: true, hotel: true, spa: true, restaurants: true }) });
    for (const p of ["/lego-packs", "/canjear-cupon", "/tienda"]) expect((await resolvePublicRoute(p, legacy)).status, p).toBe(200);
    expect((await resolvePublicRoute("/lego-packs", deps())).status).toBe(200);
  });

  it("si la comprobación falla se sirve la página (nunca un 404 falso)", async () => {
    const boom = async () => {
      throw new Error("BD caída");
    };
    expect((await resolvePublicRoute("/servicios", deps({ tenantPage: boom }))).status).toBe(200);
    expect((await resolvePublicRoute("/lego-packs", deps({ siteFeatures: boom }))).status).toBe(200);
  });
});

describe("servidor estático (una sola empresa)", () => {
  let server: http.Server;
  let base = "";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "web-publica-"));
  const get = (p: string) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      http.get(`${base}${p}`, { headers: { host: "mi-empresa.example" } }, (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: b }));
      }).on("error", reject);
    });

  beforeAll(async () => {
    fs.copyFileSync(path.join(__dirname, "..", "client", "index.html"), path.join(dir, "index.html"));
    fs.writeFileSync(path.join(dir, "app.js"), "console.log(1)");
    const { serveStatic } = await import("./_core/vite");
    const app = express();
    serveStatic(app, { distPath: dir, routeDeps: () => deps({ multi: false }) });
    server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 120_000);
  afterAll(async () => {
    if (server) await new Promise<void>((r) => server.close(() => r()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("la portada pasa por la inyección: título no vacío", async () => {
    const r = await get("/");
    expect(r.status).toBe(200);
    expect(r.text).not.toContain("<title></title>");
    expect(r.text).toMatch(/<title>[^<]+<\/title>/);
    expect(r.text).toContain('<link rel="canonical" href="https://mi-empresa.example"');
  });

  it("rutas conocidas 200; desconocidas 404 con noindex y la misma SPA; ficheros estáticos se sirven", async () => {
    expect((await get("/contacto")).status).toBe(200);
    const nf = await get("/esto-no-existe");
    expect(nf.status).toBe(404);
    expect(nf.text).toContain('<meta name="robots" content="noindex" />');
    expect(nf.text).toContain('<div id="root">');
    expect((await get("/admin/ayuda")).status).toBe(200);
    expect((await get("/app.js")).text).toBe("console.log(1)");
  });
});

describe("ES-023 páginas con niveles", () => {
  const deps = (pages: string[], collections: string[] = []) => ({
    multi: true,
    siteFeatures: undefined,
    moduleAvailable: async () => true,
    tenantPage: async (s: string) => (pages.includes(s) ? { slug: s, title: s, metaTitle: null, metaDescription: null } : null),
    dynamicPageExists: async () => false,
    blogLicensed: async () => false,
    blogPostPublished: async () => false,
    collectionEntry: async (p: string, s: string) => collections.includes(`${p}/${s}`),
  });
  it("dos niveles: una ficha de colección tiene prioridad; si no, la página con niveles", async () => {
    expect((await resolvePublicRoute("/servicios/consultoria", deps(["servicios/consultoria"]))).status).toBe(200);
    expect((await resolvePublicRoute("/servicios/otra", deps(["servicios/consultoria"]))).status).toBe(404);
    expect((await resolvePublicRoute("/casos/uno", deps([], ["casos/uno"]))).status).toBe(200);
  });
  it("tres niveles", async () => {
    expect((await resolvePublicRoute("/a/b/c", deps(["a/b/c"]))).status).toBe(200);
    expect((await resolvePublicRoute("/a/b/c", deps(["a/b"]))).status).toBe(404);
    expect((await resolvePublicRoute("/a/b/c/d", deps(["a/b/c"]))).status).toBe(404);
  });
  it("en una sola empresa no existen", async () => {
    expect((await resolvePublicRoute("/a/b/c", { ...deps(["a/b/c"]), multi: false } as never)).status).toBe(404);
  });
});

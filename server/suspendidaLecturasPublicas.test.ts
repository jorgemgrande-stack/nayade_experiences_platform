/**
 * Empresa suspendida (web pública cerrada): las lecturas públicas de negocio bajo /api/* se cierran (503) sin sesión.
 * Regla: lista permitida (falla cerrado). Ver server/_core/tenantRegistry/suspendedReadGuard.ts.
 */
import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { resolveTenantMiddleware } from "./_core/tenantRegistry/tenantMiddleware";
import { isAuthOnlyTrpcPath, suspendedPublicReadGuard } from "./_core/tenantRegistry/suspendedReadGuard";
import { accessPolicy } from "./_core/tenantRegistry/lifecycle";
import { PUBLIC_TRPC_ROUTES } from "./authGuard";

type St = "active" | "trial" | "grace" | "suspended";
const FILE_ID = "0123456789abcdefghijklmnop"; // 26 caracteres
const servers: http.Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

function tenantResolver(status: St) {
  const policy = accessPolicy(status);
  return { resolveHost: async () => ({ kind: "resolved", tenant: { tenantId: "acme", status, registryVersion: 1, policy, domain: "acme.example", domainKind: "platform_subdomain" } }) } as never;
}

async function serve(app: express.Express) {
  app.use((_req, res) => void res.status(200).send("DATOS"));
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return (method: string, path: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string; h: http.IncomingHttpHeaders }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, path, method, headers: { host: "acme.example", ...headers } }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body, h: res.headers }));
      });
      req.on("error", reject);
      req.end();
    });
}

async function boot(status: St, session: (req: express.Request) => boolean = () => false) {
  const app = express();
  app.use(resolveTenantMiddleware(tenantResolver(status)));
  app.use(suspendedPublicReadGuard({ hasSession: async (r) => session(r) }));
  return serve(app);
}
const withCookie = (r: express.Request) => String(r.headers.cookie ?? "").includes("sesion=ok");
const COOKIE = { cookie: "sesion=ok" };

const business = [...PUBLIC_TRPC_ROUTES].filter((p) => !p.startsWith("auth."));

describe("suspendida: lecturas públicas de negocio", () => {
  it("el inventario de procedimientos públicos de authGuard incluye public/hotel/spa/restaurants/ticketing", () => {
    for (const p of ["public.getTheme", "public.getExperiences", "hotel.getRoomTypes", "spa.getTreatments", "restaurants.getAll", "ticketing.listActiveProducts", "recurringSessions.preview", "recurringSessions.offersPublic"]) expect(PUBLIC_TRPC_ROUTES.has(p), p).toBe(true);
  });

  it("sin sesión: TODOS los procedimientos públicos de negocio dan 503 neutro, sin datos", async () => {
    const get = await boot("suspended");
    for (const p of business) {
      const r = await get("GET", `/api/trpc/${p}?input=%7B%7D`);
      expect(r.status, p).toBe(503);
      expect(r.body, p).toBe("Service unavailable");
      expect(r.h["retry-after"], p).toBe("30");
      expect(r.h["cache-control"], p).toBe("no-store");
    }
    expect((await get("HEAD", "/api/trpc/public.getTheme")).status).toBe(503);
  });

  it("sin sesión: ficheros privados, aprendizaje, módulos y cualquier otra ruta /api/* no listada dan 503", async () => {
    const get = await boot("suspended");
    for (const p of [`/api/files/${FILE_ID}`, `/api/files/${FILE_ID}?exp=1`, `/api/files/${FILE_ID}?sig=x`, "/api/invoices/preview?n=FAC-1", "/api/learning/resource/1", "/api/newsletter/export", "/api/ghl/templates", "/api/modules/x/y", "/api/redsys/health", "/api/trpc/", "/api/trpc", "/api/desconocida"]) {
      expect((await get("GET", p)).status, p).toBe(503);
    }
  });

  it("lotes: un solo procedimiento de negocio cierra todo el lote; solo auth.* pasa sin sesión", async () => {
    const get = await boot("suspended");
    expect((await get("GET", "/api/trpc/auth.me,public.getTheme?batch=1")).status).toBe(503);
    expect((await get("GET", "/api/trpc/public.getTheme,auth.me?batch=1")).status).toBe(503);
    expect((await get("GET", "/api/trpc/auth.me,auth.myPermissions?batch=1")).status).toBe(200);
    expect((await get("GET", "/api/trpc/auth.me?batch=1&input=%7B%7D")).status).toBe(200);
    // Codificaciones raras: nunca se interpretan como permitidas
    expect((await get("GET", "/api/trpc/auth.me%2Cpublic.getTheme")).status).toBe(503);
    expect((await get("GET", "/api/trpc/auth.me,,public.getTheme")).status).toBe(503);
    expect((await get("GET", "/api/trpc/auth.me,")).status).toBe(503);
    expect((await get("GET", "/api/trpc/auth.me/../public.getTheme")).status).toBe(503);
    expect(isAuthOnlyTrpcPath("/api/trpc/auth.me,auth.logout")).toBe(true);
    expect(isAuthOnlyTrpcPath("/api/trpc/auth.me,subscription.get")).toBe(false);
    expect(isAuthOnlyTrpcPath("/api/trpc/xauth.me")).toBe(false);
  });

  it("acceso del panel: /api/auth/*, y la web (no /api) la sigue decidiendo el resolvedor", async () => {
    const get = await boot("suspended");
    expect((await get("GET", "/api/auth/me")).status).toBe(200);
    expect((await get("GET", "/api/auth/validate-reset-token?token=x")).status).toBe(200);
    expect((await get("GET", "/admin")).status).toBe(200);
    expect((await get("GET", "/assets/x.js")).status).toBe(200);
    expect((await get("GET", "/")).status).toBe(503);
    expect((await get("GET", "/experiencias")).status).toBe(503);
  });

  it("enlaces firmados: pasan al manejador (que verifica la firma); sin firma completa, no", async () => {
    const get = await boot("suspended");
    expect((await get("GET", `/api/files/${FILE_ID}?exp=9999999999&sig=abc`)).status).toBe(200);
    expect((await get("GET", "/api/invoices/preview?n=FAC-1&sig=abc")).status).toBe(200);
    expect((await get("GET", `/api/files/${FILE_ID}?exp=9999999999`)).status).toBe(503);
    expect((await get("GET", `/api/files/${FILE_ID}/../x?exp=1&sig=a`)).status).toBe(503);
    expect((await get("GET", "/api/files/corto?exp=1&sig=a")).status).toBe(503);
  });

  it("con sesión del panel de la empresa: auth/subscription/dataExport/support y lecturas autenticadas siguen pasando", async () => {
    const get = await boot("suspended", withCookie);
    for (const p of ["auth.me", "auth.myPermissions", "subscription.get", "dataExport.list", "dataExport.link", "support.list", "crm.clients.list", "public.getTheme"]) {
      expect((await get("GET", `/api/trpc/${p}`, COOKIE)).status, p).toBe(200);
    }
    expect((await get("GET", "/api/trpc/auth.me,subscription.get,crm.clients.list?batch=1", COOKIE)).status).toBe(200);
    expect((await get("GET", `/api/files/${FILE_ID}`, COOKIE)).status).toBe(200);
    expect((await get("GET", "/api/invoices/preview?n=FAC-1", COOKIE)).status).toBe(200);
    // Una cookie que no es sesión no abre nada
    expect((await get("GET", "/api/trpc/public.getTheme", { cookie: "sesion=falsa" })).status).toBe(503);
  });

  it("falla cerrado: si la comprobación de sesión lanza, 503", async () => {
    const app = express();
    app.use(resolveTenantMiddleware(tenantResolver("suspended")));
    app.use(suspendedPublicReadGuard({ hasSession: async () => { throw new Error("bd caída"); } }));
    const get = await serve(app);
    expect((await get("GET", "/api/trpc/public.getTheme")).status).toBe(503);
  });

  it("salud y escrituras: /healthz y /readyz exentos; las escrituras siguen como hasta ahora (403; login permitido)", async () => {
    const get = await boot("suspended");
    expect((await get("GET", "/healthz")).status).toBe(200);
    expect((await get("GET", "/readyz")).status).toBe(200);
    expect((await get("POST", "/api/auth/login")).status).toBe(200);
    expect((await get("POST", "/api/trpc/hotel.createBooking")).status).toBe(403);
    expect((await get("POST", "/api/redsys/notification")).status).toBe(403);
  });
});

describe("no regresión: empresas con la web abierta y modo single", () => {
  it.each(["active", "trial", "grace"] as const)("%s: todo igual (200), con y sin sesión", async (s) => {
    const get = await boot(s);
    for (const p of business) expect((await get("GET", `/api/trpc/${p}`)).status, p).toBe(200);
    expect((await get("GET", `/api/files/${FILE_ID}`)).status).toBe(200);
    expect((await get("GET", "/api/trpc/auth.me,public.getTheme?batch=1")).status).toBe(200);
    expect((await get("GET", "/")).status).toBe(200);
    expect((await get("POST", "/api/trpc/hotel.createBooking")).status).toBe(200);
  });

  it("single (sin tenant resuelto): el guard no interviene", async () => {
    const app = express();
    app.use(suspendedPublicReadGuard({ hasSession: async () => false }));
    const get = await serve(app);
    expect((await get("GET", "/api/trpc/public.getTheme")).status).toBe(200);
    expect((await get("GET", `/api/files/${FILE_ID}`)).status).toBe(200);
  });
});

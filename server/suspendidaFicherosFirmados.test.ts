/**
 * Empresa suspendida: un enlace firmado de /api/files/:id solo entrega exportaciones de datos y facturas; el resto de
 * categorías responde 503 neutro. Con la empresa activa no cambia nada. Sin sesión ni firma, 401 como siempre.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";

const ID = "0123456789abcdefghijklmnop";
let category = "media";

vi.mock("./_core/expressAuth", () => ({ resolveSessionUser: async () => null }));
vi.mock("./customRolesAccess", () => ({ checkPermission: async () => true }));
vi.mock("./_core/legacyDb", () => ({ legacyPool: () => ({}) }));
vi.mock("./_core/companyOwner", () => ({ getCompanyOwnerEmail: async () => null }));
vi.mock("./dataExport/service", () => ({ MysqlDataExportStore: class { downloaded = async () => undefined; } }));
vi.mock("./_core/files/service", () => {
  class StorageUnavailableError extends Error {}
  const row = () => ({ objectId: ID, category, visibility: "private", contentType: "application/pdf", sha256: "x", sizeBytes: 3, originalName: "a.pdf" });
  return {
    OBJECT_ID_RE: /^[0-9a-z]{26}$/,
    StorageUnavailableError,
    objectStorageEnabled: () => true,
    verifySignedLink: (_id: string, _e: unknown, sig: unknown) => (sig === "buena" ? "valid" : "invalid"),
    fileService: () => ({
      find: async () => row(),
      read: async () => ({ data: Buffer.from("PDF") }),
      openStream: async () => null,
      storage: { kind: "local" },
    }),
  };
});

import { resolveTenantMiddleware } from "./_core/tenantRegistry/tenantMiddleware";
import { accessPolicy } from "./_core/tenantRegistry/lifecycle";
import fileRouter from "./fileRoutes";

const servers: http.Server[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

async function boot(status: "active" | "suspended") {
  const policy = accessPolicy(status);
  const resolver = { resolveHost: async () => ({ kind: "resolved", tenant: { tenantId: "acme", status, registryVersion: 1, policy, domain: "acme.example", domainKind: "platform_subdomain" } }) } as never;
  const app = express();
  app.use(resolveTenantMiddleware(resolver));
  app.use(fileRouter);
  const server = http.createServer(app);
  servers.push(server);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return (path: string) =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      http.get({ host: "127.0.0.1", port, path, headers: { host: "acme.example" } }, (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      }).on("error", reject);
    });
}

describe("/api/files/:id con enlace firmado según el estado de la empresa", () => {
  it("suspendida: solo data-export e invoice se entregan; el resto, 503 sin datos", async () => {
    const get = await boot("suspended");
    for (const c of ["data-export", "invoice"]) {
      category = c;
      expect((await get(`/api/files/${ID}?exp=9999999999&sig=buena`)).status, c).toBe(200);
    }
    for (const c of ["media", "quote", "reservation", "voucher", "coupon", "hr-doc", "internal", "expense", "learning-content"]) {
      category = c;
      const r = await get(`/api/files/${ID}?exp=9999999999&sig=buena`);
      expect(r.status, c).toBe(503);
      expect(r.body, c).toBe("Service unavailable");
    }
  });

  it("suspendida: firma inválida, 403 como siempre; sin sesión ni firma, 401", async () => {
    const get = await boot("suspended");
    category = "data-export";
    expect((await get(`/api/files/${ID}?exp=9999999999&sig=mala`)).status).toBe(403);
    expect((await get(`/api/files/${ID}`)).status).toBe(401);
  });

  it("activa: cualquier categoría con enlace firmado sigue sirviéndose (sin cambios)", async () => {
    const get = await boot("active");
    for (const c of ["data-export", "invoice", "quote", "voucher", "media"]) {
      category = c;
      expect((await get(`/api/files/${ID}?exp=9999999999&sig=buena`)).status, c).toBe(200);
    }
  });
});

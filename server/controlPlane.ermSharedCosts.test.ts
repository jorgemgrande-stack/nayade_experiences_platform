/**
 * API de costes compartidos por mes (`/cp/v1/resources/shared-costs/*`): validar sin guardar, cargar un mes FICTICIO,
 * leerlo con desglose y reparto, permisos (perfil comercial sin margins:read: 403) y nota en Rentabilidad.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { MemoryUsageStore, hourOf } from "./_core/erm/usage";
import { MemorySharedCostStore, monthRange } from "./_core/erm/sharedCosts";
import { MES_FICTICIO, TOTAL_FICTICIO_CENTS } from "./_core/erm/sharedCosts.fixture";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService, type Actor } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { ESTIMATED_COST_MODEL } from "./_core/erm/costs";

describe("API de costes compartidos por mes", () => {
  let server: http.Server;
  let sinStore: http.Server;
  let port: number;
  let port2: number;
  const ADMIN = "shared-admin-token-aaaaaaaaaaaaaaaaaaaa";
  const LECTURA = "shared-read-token-bbbbbbbbbbbbbbbbbbbbb";
  const COMERCIAL = "shared-comercial-token-cccccccccccccccc";
  const OP: Actor = { type: "operator", id: "test" };

  beforeAll(async () => {
    const reg = new MemoryTenantRegistryStore();
    const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    const registry = new TenantRegistryService(reg, () => ring);
    for (const id of ["grande", "pequena", "sin-uso"]) await registry.createTenant({ id, displayName: id.toUpperCase() }, OP);
    const usage = new MemoryUsageStore();
    const h = hourOf(monthRange("2026-11").from + 5 * 86_400_000);
    await usage.add([
      { tenantId: "grande", metric: "http.request", hourStart: h, quantity: 750 },
      { tenantId: "pequena", metric: "http.request", hourStart: h, quantity: 250 },
    ]);
    const base = {
      tokens: [
        { id: "admin", sha256: hashToken(ADMIN), scopes: ["usage:read", "billing:read", "billing:write", "margins:read", "tenants:read", "crm:read"] },
        { id: "lectura", sha256: hashToken(LECTURA), scopes: ["crm:read", "billing:read", "margins:read", "usage:read"] },
        { id: "comercial", sha256: hashToken(COMERCIAL), scopes: ["crm:read", "billing:read", "usage:read", "tenants:read"] },
      ] as Array<{ id: string; sha256: string; scopes: any[] }>,
      registry,
      reader: reg,
      entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
      quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
      platformTarget: "edge.example.com",
      costModel: { model: { ...ESTIMATED_COST_MODEL, sharedMonthlyCents: 30000 }, error: null },
      usage,
    };
    server = http.createServer(createControlPlaneApp({ ...base, sharedCostStore: new MemorySharedCostStore() }));
    sinStore = http.createServer(createControlPlaneApp(base));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    await new Promise<void>((r) => sinStore.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    port2 = (sinStore.address() as AddressInfo).port;
  });
  afterAll(async () => {
    for (const s of [server, sinStore]) {
      s.closeAllConnections();
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  const call = (method: string, path: string, token: string, body?: unknown, p = port) =>
    new Promise<{ status: number; json: any }>((resolve, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = http.request({ host: "127.0.0.1", port: p, path: `/cp/v1${path}`, method, headers: { authorization: `Bearer ${token}`, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) } }, (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: b ? JSON.parse(b) : null }));
      });
      req.on("error", reject);
      if (data) req.write(data);
      req.end();
    });

  it("validar no guarda: informe con desglose y huella; con errores, 422", async () => {
    const ok = await call("POST", "/resources/shared-costs/validate", ADMIN, { csv: MES_FICTICIO, period: "2026-11", expectedTotalCents: TOTAL_FICTICIO_CENTS });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ ok: true, period: "2026-11", totalCents: 28475, lineCount: 6, persisted: false });
    expect(ok.json.lines).toBeUndefined();
    expect(ok.json.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    const bad = await call("POST", "/resources/shared-costs/validate", ADMIN, { csv: MES_FICTICIO.replace("EUR,SAAS", "USD,SAAS"), period: "2026-11" });
    expect(bad.status).toBe(422);
    expect(bad.json.errors[0]).toMatchObject({ code: "currency", line: 6 });
    expect((await call("GET", "/resources/shared-costs/months", ADMIN)).json.months).toEqual([]);
  });

  it("cargar el mes: 201; repetir igual, «unchanged»; distinto sin replace, 409; con replace, versión 2", async () => {
    const body = { csv: MES_FICTICIO, fileName: "costes-2026-11.csv", expectedTotalCents: TOTAL_FICTICIO_CENTS, reason: "Mes ficticio de prueba" };
    const c = await call("PUT", "/resources/shared-costs/months/2026-11", ADMIN, body);
    expect(c.status).toBe(201);
    expect(c.json).toMatchObject({ status: "created", persisted: true, month: { period: "2026-11", totalCents: 28475, version: 1, loadedBy: "crm:admin" } });
    expect((await call("PUT", "/resources/shared-costs/months/2026-11", ADMIN, body)).json.status).toBe("unchanged");
    const otro = { ...body, csv: MES_FICTICIO.replace("12.00,2.52", "15.00,3.15"), expectedTotalCents: undefined };
    expect((await call("PUT", "/resources/shared-costs/months/2026-11", ADMIN, otro)).status).toBe(409);
    const rep = await call("PUT", "/resources/shared-costs/months/2026-11", ADMIN, { ...otro, replace: true });
    expect(rep.status).toBe(200);
    expect(rep.json.month).toMatchObject({ version: 2, totalCents: 28775 });
    // El periodo de la ruta manda: un fichero de otro mes no entra
    const mal = await call("PUT", "/resources/shared-costs/months/2026-10", ADMIN, body);
    expect(mal.status).toBe(422);
    expect(mal.json.errors.map((e: any) => e.code)).toEqual(["period_expected"]);
  });

  it("leer el mes: líneas, desglose por proveedor y concepto, reparto por peticiones y diferencia con las tarifas", async () => {
    const r = await call("GET", "/resources/shared-costs/months/2026-11", LECTURA);
    expect(r.status).toBe(200);
    expect(r.json.lines).toHaveLength(6);
    expect(r.json.byProvider[0]).toMatchObject({ provider: "Railway", cents: 22530 });
    expect(r.json.model).toEqual({ sharedMonthlyCents: 30000, sharedBasis: "http.request", deltaCents: 30000 - 28775 });
    expect(r.json.allocation.available).toBe(true);
    expect(r.json.allocation.tenants).toEqual([
      expect.objectContaining({ tenantId: "grande", displayName: "GRANDE", share: 0.75, cents: 21581, available: true }),
      expect.objectContaining({ tenantId: "pequena", share: 0.25, cents: 7194, available: true }),
      expect.objectContaining({ tenantId: "sin-uso", quantity: 0, cents: 0, available: true }),
    ]);
    expect(r.json.allocation.tenants.reduce((s: number, t: any) => s + t.cents, 0)).toBe(28775);
    const lista = await call("GET", "/resources/shared-costs/months", LECTURA);
    expect(lista.json.months.map((m: any) => [m.period, m.version])).toEqual([["2026-11", 2]]);
    expect((await call("GET", "/resources/shared-costs/months/2026-10", LECTURA)).status).toBe(404);
    expect((await call("GET", "/resources/shared-costs/months/noviembre", LECTURA)).status).toBe(400);
  });

  it("Rentabilidad lleva la nota del último mes cargado", async () => {
    const p = await call("GET", "/resources/profitability?days=30", ADMIN);
    expect(p.status).toBe(200);
    expect(p.json.sharedCostMonth).toMatchObject({ period: "2026-11", totalCents: 28775, modelSharedMonthlyCents: 30000, deltaCents: 1225 });
    expect((await call("GET", "/resources/profitability?days=30", ADMIN, undefined, port2)).json.sharedCostMonth).toBeNull();
  });

  it("permisos: el perfil comercial (sin margins:read) no ve ni carga; la lectura no carga; sin migración, 501 y «no disponible»", async () => {
    for (const path of ["/resources/shared-costs/months", "/resources/shared-costs/months/2026-11"]) expect((await call("GET", path, COMERCIAL)).status, path).toBe(403);
    expect((await call("POST", "/resources/shared-costs/validate", COMERCIAL, { csv: MES_FICTICIO })).status).toBe(403);
    expect((await call("PUT", "/resources/shared-costs/months/2026-11", LECTURA, { csv: MES_FICTICIO, reason: "sin permiso de escritura" })).status).toBe(403);
    expect((await call("PUT", "/resources/shared-costs/months/2026-11", "token-inventado-xxxxxxxxxxxxxxxxxxxx", { csv: MES_FICTICIO, reason: "sin token" })).status).toBe(401);
    expect((await call("PUT", "/resources/shared-costs/months/2026-11", ADMIN, { csv: MES_FICTICIO, reason: "sin store" }, port2)).status).toBe(501);
    expect((await call("GET", "/resources/shared-costs/months", ADMIN, undefined, port2)).json).toMatchObject({ available: false, months: [] });
    // Validar sigue funcionando sin la migración: no persiste nada
    expect((await call("POST", "/resources/shared-costs/validate", ADMIN, { csv: MES_FICTICIO }, port2)).status).toBe(200);
  });
});

/**
 * Rentabilidad sin el tope de 500 facturas propias y sin leer las empresas una a una. Datos sintéticos.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { MemoryCrmStore } from "./crm/store";
import { CrmService } from "./crm/service";
import { MemoryInvoicingStore } from "./invoicing/store";
import { lineOf, totals } from "./invoicing/rules";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";

const TOKEN = "rentab-sin-tope-token-aaaaaaaaaaaaaaaaaaaa";

describe("rentabilidad con más de 500 facturas propias", () => {
  let server: http.Server;
  let port: number;
  const crmStore = new MemoryCrmStore();
  const get = vi.spyOn(crmStore, "get");

  beforeAll(async () => {
    const reg = new MemoryTenantRegistryStore();
    const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    const crm = new CrmService({ store: crmStore });
    const ids = [(await crm.createCompany({ name: "Sintética A SL" }, "operator:test")).id, (await crm.createCompany({ name: "Sintética B SL" }, "operator:test")).id];
    const store = Object.assign(new MemoryInvoicingStore(), { mode: "live" as const });
    const today = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    for (let n = 0; n < 620; n++) {
      const lines = [lineOf(1, "Cuota", 1, 100, 2100)];
      await store.insertDraft({ sourceKey: `k:${n}`, kind: "invoice", paymentStatus: "paid", companyId: ids[n % 2], billingRef: `charge:${n}`, paymentRef: null, originalInvoiceId: null, operationDate: today, periodStart: null, periodEnd: null, periodLabel: null, currency: "EUR", ...totals(lines), customer: null, notes: null, createdBy: "operator:test", createdAt: Date.now(), lines });
    }
    for (const r of store.rows) r.status = "issued";
    server = http.createServer(
      createControlPlaneApp({
        tokens: [{ id: "full", sha256: hashToken(TOKEN), scopes: ["usage:read", "billing:read", "margins:read"] }],
        registry: new TenantRegistryService(reg, () => ring),
        reader: reg,
        entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
        quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
        platformTarget: "edge.example.com",
        crm: { service: crm, store: crmStore },
        invoicing: { store, issueEnabled: false, seriesCode: "EB" },
      }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
    get.mockClear();
  }, 60_000);
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  it("suma las 620, no marca la fuente como incompleta y no pide las empresas una a una", async () => {
    const body = await new Promise<any>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: "/cp/v1/resources/profitability", headers: { authorization: `Bearer ${TOKEN}` } }, (res) => {
          let b = "";
          res.on("data", (c) => (b += c));
          res.on("end", () => resolve(JSON.parse(b)));
        })
        .on("error", reject);
    });
    expect(body.revenueSources.find((s: any) => s.source === "own_invoices")).toMatchObject({ status: "live", entries: 620, cents: 62_000, truncated: false });
    expect(body.totals.billedCents).toBe(62_000);
    expect(body.tenants.map((t: any) => t.displayName).sort()).toEqual(["Sintética A SL", "Sintética B SL"]);
    expect(get).not.toHaveBeenCalled();
  });
});

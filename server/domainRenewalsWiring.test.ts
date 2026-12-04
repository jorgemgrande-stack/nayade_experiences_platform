/**
 * Cableado real del plano de control con las ALTAS APAGADAS: la tarea periódica envía los avisos de 30 y 15 días al
 * contacto de la empresa, la empresa paga la renovación y el operador la gestiona; sin mensaje de migración pendiente.
 */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "./_core/tenantRegistry/service";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { MemoryDomainOrderStore, oneYearAfter } from "./commerce/domainOrders";
import { DAY_MS, MemoryDomainRenewalStore } from "./commerce/domainRenewals";

const TENANT = "t1-uno";
const CORE = "token-sintetico-del-core-aaaaaaaaaaaaaaaa";
const OPERATOR = "token-sintetico-operador-bbbbbbbbbbbbbbbbbb";

describe("altas apagadas: cableado del plano de control", () => {
  const orders = new MemoryDomainOrderStore();
  const renewals = new MemoryDomainRenewalStore();
  const mails: Array<{ to: string; subject: string; body: string }> = [];
  let server: http.Server;
  let orderId = 0;
  const expiresAt = () => orders.rows[0]!.expiresAt!;

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2027-11-04T09:00:00Z"));
    const crmStore = new MemoryCrmStore();
    const crm = new CrmService({ store: crmStore });
    const company = await crm.createCompany({ name: "Empresa Prueba", billingEmail: "facturas@empresa.example" }, "t");
    await crm.createContact(company.id, { name: "Contacto Prueba", email: "contacto@empresa.example" }, "t");
    await crmStore.update("companies", company.id, { tenantId: TENANT } as never);
    // Un dominio simulado ya registrado antes de apagar las altas
    const { order } = await orders.insert({ tenantId: TENANT, orderKey: "clave-0001", domain: "miempresa.es", tld: "es", simulated: true, registrant: { holderType: "person", firstName: "Ana", lastName: "Prueba", email: "ana@example.test", phone: "+34.600000000", address: "Calle 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" }, netCents: 1900, renewalNetCents: 1900, providerCostCents: 975, requestedBy: "user:1", createdAt: Date.parse("2026-12-04T12:00:00Z") });
    orderId = order.id;
    await orders.update(order.id, order.version, { status: "registered", expiresAt: oneYearAfter(Date.parse("2026-12-04T12:00:00Z")) }, Date.now());

    const reg = new MemoryTenantRegistryStore();
    const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    const app = createControlPlaneApp({
      tokens: [
        { id: "core", sha256: hashToken(CORE), scopes: ["commerce:domain-register"] },
        { id: "operador", sha256: hashToken(OPERATOR), scopes: ["margins:read", "billing:write"], actorType: "operator" },
      ],
      registry: new TenantRegistryService(reg, () => ring),
      reader: reg,
      entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
      quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
      platformTarget: "edge.example.com",
      crm: { service: crm, store: crmStore },
      mail: { platform: { send: async (_t: unknown, _k: unknown, _c: unknown, to: string, content: { subject: string }) => void mails.push({ to, subject: content.subject, body: JSON.stringify(content) }), policy: { supportEmail: "soporte@example.test" } } },
      // Como queda sin CP_DOMAIN_PURCHASE_MODE: sin registrador, precios ni empresas autorizadas
      domainPurchase: { mode: "off", tenants: new Set(), prices: {}, registrar: null, store: orders, renewals, reason: "mode_off" },
      domainChecksEveryMs: 60_000,
    } as never);
    server = http.createServer(app).listen(0);
  });
  afterAll(() => {
    server.close();
    vi.useRealTimers();
  });

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1${path}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, json: (await r.json().catch(() => null)) as any };
  };
  const pass = () => vi.advanceTimersByTimeAsync(61_000);

  it("avisos a 30 y 15 días, pago de la renovación y gestión del operador, sin hablar de migraciones", async () => {
    // Antes de que toque, el operador ya ve el dominio y no hay error de migración
    const before = await call(OPERATOR, "GET", "/domain-renewals");
    expect(before.status).toBe(200);
    expect(before.json).toMatchObject({ mode: "off", renewals: [], domains: [{ domain: "miempresa.es" }] });

    vi.setSystemTime(new Date(expiresAt() - 30 * DAY_MS));
    await pass();
    vi.setSystemTime(new Date(expiresAt() - 15 * DAY_MS));
    await pass();
    await pass();
    expect(mails.map((m) => m.subject)).toEqual(["[Prueba] Renueva miempresa.es: caduca en 30 días", "[Prueba] Renueva miempresa.es: caduca en 15 días"]);
    for (const m of mails) {
      expect(m.to).toBe("contacto@empresa.example");
      expect(m.body).toContain("hora peninsular");
    }

    const mine = await call(CORE, "GET", `/commerce/tenants/${TENANT}/domain-orders`);
    expect(mine.json).toMatchObject({ enabled: false, orders: [{ domain: "miempresa.es", due: { canPay: true, amount: { totalCents: 2299 } } }] });
    expect((await call(CORE, "POST", `/commerce/tenants/${TENANT}/domain-quote`, { domain: "nuevo.es" })).status).toBe(503);

    const base = `/commerce/tenants/${TENANT}/domain-orders/${orderId}/renewal`;
    expect((await call(CORE, "POST", `${base}/pay`, { expectedTotalCents: 2299, requestedBy: "user:1", returnUrl: null })).json.renewal.status).toBe("awaiting_payment");
    expect((await call(CORE, "POST", `${base}/simulate-payment`, {})).json.renewal.status).toBe("paid");

    const list = await call(OPERATOR, "GET", "/domain-renewals");
    expect(list.json.renewals).toMatchObject([{ status: "paid", domain: "miempresa.es" }]);
    const day = new Date(oneYearAfter(expiresAt())).toISOString().slice(0, 10);
    expect((await call(OPERATOR, "POST", `/domain-renewals/${list.json.renewals[0].id}/renewed`, { expiresOn: day })).status).toBe(200);
    expect((await call(OPERATOR, "POST", `/domain-orders/${orderId}/autorenew-off`, {})).status).toBe(200);
    expect(new Date(expiresAt()).toISOString().slice(0, 10)).toBe(day);
  });
});

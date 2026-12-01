/**
 * Recorrido ÚNICO por HTTP de un presupuesto con precio personalizado: propuesta → aceptación del cliente por su enlace
 * → pago → renovación → impago → gracia → suspensión → recuperación. Aplicación real del plano de control sobre
 * almacenes en memoria; Stripe es el doble de siempre (sin red ni claves) y la firma del webhook es la del SDK.
 * El tramo de cobro contra MySQL real está en subscriptionsTerms.stripe.mysql.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import Stripe from "stripe";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { ROLE_SCOPES } from "./controlPlane/operatorRoles";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { MemorySubscriptionStore } from "./subscriptions/store";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { seedElephantSource } from "./catalog/seed";
import { MemoryTermsStore } from "./commercialTerms/store";
import { MemoryTermsBillingStore } from "./commercialTerms/billingStore";
import { CUSTOM_PRICING_SCOPE } from "./commercialTerms/permission";
import { CUSTOM_SERVICE_PRODUCT_ID } from "./commercialTerms/stripeGateway";
import { MemoryExternalStore } from "./external/store";
import { MemoryOrderStore } from "./orchestrator/store";
import type { StripeConfig } from "./stripe/config";
import { stripeWebhookVerifier, type GwEvent, type NegotiatedCheckoutInput } from "./stripe/gateway";
import { MemoryStripeStore } from "./stripe/store";
import { FakeStripeGateway } from "./stripe/testing";

const TOK = { admin: "ciclo-admin-token-aaaaaaaaaaaaaaaaaaaaaa", sales: "ciclo-sales-token-bbbbbbbbbbbbbbbbbbbbbb", writer: "ciclo-writer-token-cccccccccccccccccccc", service: "ciclo-service-token-dddddddddddddddddd" };
const PUBLIC = "https://admin.example.test/cp/v1/public/contract-acceptance";
// Valores ficticios construidos en tiempo de ejecución (no son credenciales)
const config: StripeConfig = { mode: "test", apiKey: ["sk", "test", "x".repeat(24)].join("_"), webhookSecret: ["whsec", "d".repeat(32)].join("_"), apiVersion: "2026-09-30.endive", keyKind: "secret", namespace: "local", eventsRetentionDays: 180, taxPolicy: "test_net_no_tax", billingMode: "classic" };
const sdk = new Stripe(config.apiKey, { apiVersion: "2026-09-30.endive" as Stripe.LatestApiVersion });
let clock = Date.UTC(2026, 10, 1, 10);

interface Env {
  server: http.Server;
  port: number;
  gw: FakeStripeGateway;
  stripeStore: MemoryStripeStore;
  billingStore: MemoryTermsBillingStore;
  crmStore: MemoryCrmStore;
  P: Record<string, number>;
  companyId: number;
}

async function build(enabled: boolean): Promise<Env> {
  const reg = new MemoryTenantRegistryStore();
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const registry = new TenantRegistryService(reg, () => ring);
  const crmStore = new MemoryCrmStore();
  const crm = new CrmService({ store: crmStore });
  const company = await crm.createCompany({ name: "Hotel Ejemplo", legalName: "Hotel Ejemplo, S.L.", taxId: "B12345674", country: "ES", billingEmail: "facturas@hotel.example" }, "t");
  await crm.createContact(company.id, { firstName: "Admin", lastName: "Hotel", email: "admin@hotel.example", isPrimary: true }, "t");
  const webStore = new MemoryWebStore();
  const web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock });
  await seedElephantSource(web, webStore);
  const gw = new FakeStripeGateway();
  const stripeStore = new MemoryStripeStore();
  const P: Record<string, number> = {};
  for (const key of ["essential", "connect-voice"]) {
    P[key] = (await webStore.listPrices((await webStore.getEntry("product", key))!.id)).find((p) => p.status === "approved" && p.kind === "monthly")!.id;
    gw.addProduct({ id: `prod_${key}`, name: key });
    await stripeStore.upsertPrice({ webPriceId: P[key], stripeProductId: `prod_${key}`, stripePriceId: `price_${key}`, lookupKey: `es:${key}:monthly:eur:v${P[key]}`, now: clock });
  }
  const admin = ROLE_SCOPES.admin.filter((s) => !s.startsWith("commerce:"));
  const billingStore = new MemoryTermsBillingStore();
  const app = createControlPlaneApp({
    tokens: [
      { id: "ana", sha256: hashToken(TOK.admin), scopes: [...admin], actorType: "operator" },
      { id: "comercial", sha256: hashToken(TOK.sales), scopes: [...ROLE_SCOPES.sales], actorType: "operator" },
      { id: "operador", sha256: hashToken(TOK.writer), scopes: ["subscriptions:read", "subscriptions:write"], actorType: "operator" },
      { id: "integracion", sha256: hashToken(TOK.service), scopes: [...admin] },
    ],
    registry,
    reader: reg,
    entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "edge.example.com",
    crm: { service: crm, store: crmStore },
    web: { store: webStore },
    subscriptions: { store: new MemorySubscriptionStore(), now: () => clock, terms: new MemoryTermsStore(), termsBilling: { enabled, store: billingStore } },
    external: { store: new MemoryExternalStore("test"), urls: { acceptance: PUBLIC, setupSuccess: `${PUBLIC}/autorizado`, setupCancel: `${PUBLIC}/cancelado`, portalReturn: `${PUBLIC}/portal` }, ipSalt: "sal-de-pruebas-para-seudonimizar-ips" },
    capabilities: new MemoryCapabilityStore(),
    orders: { store: new MemoryOrderStore(), payments: null },
    stripe: {
      config,
      store: stripeStore,
      gateway: gw,
      urls: { success: "https://web.example/estado", cancel: "https://web.example/cancelada", portalReturn: "https://app.elephant.test/admin" },
      checkoutEnabled: true,
      verifyWebhook: stripeWebhookVerifier(config),
      workerEnabled: false,
      publicStatus: false,
      selfService: false,
      termsVersion: null,
    },
  } as never);
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: (server.address() as AddressInfo).port, gw, stripeStore, billingStore, crmStore, P, companyId: company.id };
}

type Res = { status: number; json: any };
const call = (env: Env, method: string, path: string, o: { token?: string | null; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
  new Promise<Res>((resolve, reject) => {
    const data = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    const token = o.token === undefined ? TOK.admin : o.token;
    const req = http.request(
      { host: "127.0.0.1", port: env.port, path: `/cp/v1${path}`, method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...(o.headers ?? {}) } },
      (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => {
          let json: any = null;
          try {
            json = b ? JSON.parse(b) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
const webhook = (env: Env, ev: GwEvent) => {
  const raw = JSON.stringify({ id: ev.id, object: "event", type: ev.type, created: Math.floor(Date.now() / 1000), livemode: false, api_version: ev.apiVersion, data: { object: { id: ev.objectId, object: ev.objectType } } });
  return call(env, "POST", "/stripe/webhook", { token: null, raw, headers: { "stripe-signature": sdk.webhooks.generateTestHeaderString({ payload: raw, secret: config.webhookSecret }) } });
};
async function deliver(env: Env) {
  for (const ev of env.gw.events.slice().reverse()) expect((await webhook(env, ev)).status).toBe(200);
  for (let i = 0; i < 300; i++) {
    const c = await env.stripeStore.eventCounts();
    if (c.received === 0 && c.processing === 0) return c;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("los eventos no terminaron de procesarse");
}

const raw = (env: Env, method: string, path: string, form?: Record<string, string>) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    const data = form ? new URLSearchParams(form).toString() : undefined;
    const req = http.request({ host: "127.0.0.1", port: env.port, path: `/cp/v1${path}`, method, headers: data ? { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(data) } : {} }, (res) => {
      let b = "";
      res.on("data", (c) => (b += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b }));
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });

describe("presupuesto con precio personalizado: aceptación, cobro, renovación, impago y recuperación", () => {
  let env: Env;
  const tick = (ms: number) => {
    clock = ms;
    env.gw.now = Math.floor(ms / 1000);
  };
  beforeAll(async () => {
    env = await build(true);
    tick(clock);
  });
  afterAll(async () => {
    env.server.closeAllConnections();
    await new Promise<void>((r) => env.server.close(() => r()));
  });

  const billing = async (id: number) => (await call(env, "GET", `/subscriptions/${id}/terms/billing/stripe`)).json;
  const invoices = async (id: number) => ((await billing(id)).invoices as Array<{ status: string; billingReason: string; subtotalCents: number }>).map((i) => `${i.billingReason}:${i.status}:${i.subtotalCents}`).sort();
  const periodEnd = async (id: number) => (await call(env, "GET", `/subscriptions/${id}`)).json.subscription.currentPeriodEnd as number;

  it("el ciclo completo cobra siempre el precio pactado y no duplica nada", async () => {
    // 1. Propuesta con cuota negociada (99 € en lugar de la tarifa) que el cliente debe aceptar
    const created = await call(env, "POST", "/commercial-terms/packages", {
      body: {
        companyId: env.companyId,
        interval: "month",
        pricingMode: "global",
        globalAmountCents: 9900,
        presentation: "global",
        packageName: "Paquete a medida",
        requiresAcceptance: true,
        reason: "Presupuesto con precio personalizado",
        lines: [
          { kind: "catalog", productKey: "essential", priceId: env.P.essential },
          { kind: "catalog", productKey: "connect-voice", priceId: env.P["connect-voice"] },
        ],
      },
    });
    expect(created.status).toBe(201);
    const termsId = created.json.terms.id as number;
    const sent = await call(env, "POST", `/commercial-terms/${termsId}/acceptance`, { body: { signer: { name: "Marta Ruiz", email: "marta@hotel.example", role: "Administradora" }, expectedRevision: created.json.terms.revision } });
    expect(sent.status).toBe(201);
    const url = (sent.json.url as string).replace("https://admin.example.test/cp/v1", "");
    const token = url.split("token=")[1];
    expect(env.gw.calls).toEqual([]);

    // 2. El cliente ve su documento y acepta sin sesión: se crea la suscripción y se activan las condiciones
    const page = await raw(env, "GET", url);
    expect(page.status).toBe(200);
    expect(page.body).toMatch(/99,00\s€/);
    const accepted = await raw(env, "POST", url, { token, name: "Marta Ruiz", accept: "1" });
    expect([200, 303]).toContain(accepted.status);
    const terms = (await call(env, "GET", `/commercial-terms/${termsId}`)).json.terms;
    expect(terms).toMatchObject({ status: "active", acceptanceStatus: "accepted" });
    const id = terms.subscriptionId as number;
    expect(await env.crmStore.get("contracts", terms.contractId)).toMatchObject({ status: "signed", amountCents: 9900 });

    // 3. Pago: una sola sesión (la que abrió la aceptación o la del operador) y enlace por el webhook firmado
    const start = await call(env, "POST", `/subscriptions/${id}/terms/billing/start`);
    expect(start.status).toBe(200);
    expect(start.json).toMatchObject({ status: "pending", recurringCents: 9900, firstChargeCents: 9900 });
    expect(env.gw.calls.filter((c) => c.op === "checkout.sessions.create(negotiated)")).toHaveLength(1);
    const stripeId = env.gw.completeNegotiatedSession(start.json.sessionId);
    expect((await deliver(env)).failed).toBe(0);
    expect((await billing(id)).billing).toMatchObject({ status: "active", stripeSubscriptionId: stripeId });
    expect(await invoices(id)).toEqual(["subscription_create:paid:9900"]);

    // 4. Renovación cobrada (los webhooks se entregan repetidos y en orden inverso)
    const first = await periodEnd(id);
    tick(first + 60_000);
    env.gw.chargeNegotiatedPeriod(stripeId);
    expect((await deliver(env)).failed).toBe(0);
    expect((await billing(id)).billing.status).toBe("active");
    expect(await invoices(id)).toEqual(["subscription_create:paid:9900", "subscription_cycle:paid:9900"]);
    const second = await periodEnd(id);
    expect(second).toBeGreaterThan(first);

    // 5. Impago de la renovación siguiente: gracia, sin suspender todavía
    tick(second + 60_000);
    const failed = env.gw.chargeNegotiatedPeriod(stripeId, "open");
    expect((await deliver(env)).failed).toBe(0);
    const grace = (await billing(id)).billing;
    expect(grace.status).toBe("past_due");
    expect(grace.graceEndsAt).toBeGreaterThan(clock);

    // 6. Gracia vencida y Stripe sigue en impago: la conciliación suspende
    tick(grace.graceEndsAt + 60_000);
    expect((await call(env, "POST", "/stripe/reconcile", { body: {} })).status).toBe(200);
    expect((await billing(id)).billing.status).toBe("suspended");

    // 7. El cliente paga la factura pendiente: vuelve al corriente
    env.gw.invoices.set(failed, { ...env.gw.invoices.get(failed)!, status: "paid", amountPaid: 9900 });
    env.gw.updateSubscription(stripeId, { status: "active" });
    env.gw.emit("invoice.paid", "invoice", failed);
    expect((await deliver(env)).failed).toBe(0);
    expect((await billing(id)).billing).toMatchObject({ status: "active", graceEndsAt: null });
    expect(await invoices(id)).toEqual(["subscription_create:paid:9900", "subscription_cycle:paid:9900", "subscription_cycle:paid:9900"]);

    // Al final: una suscripción de Stripe, un Customer, un contrato y lo pactado coincide con lo que Stripe cobra
    expect(env.gw.subscriptions.size).toBe(1);
    expect(env.gw.calls.filter((c) => c.op === "customers.create")).toHaveLength(1);
    expect(await env.crmStore.list("contracts", { companyId: env.companyId })).toHaveLength(1);
    expect((await call(env, "GET", `/subscriptions/${id}/terms/billing`)).json).toMatchObject({ consistent: true, differences: [] });
  }, 30_000);
});

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import Stripe from "stripe";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { createContractActivation } from "./crm/activation";
import { issueTicket } from "./crm/publicApi";
import { issuePreviewToken } from "./web/publicSite";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { MemorySubscriptionStore } from "./subscriptions/store";
import { catalogFromWebStore } from "./subscriptions/ports";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { MemoryTrialStore } from "./trials/store";
import { ProvisioningService } from "./_core/provisioning/service";
import { MemoryProvisioningStore } from "./_core/provisioning/ports";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { seedElephantSource } from "./catalog/seed";
import { capabilitiesOfTier } from "./catalog/capabilities";
import { MemoryOrderStore } from "./orchestrator/store";
import type { TrialNotifier } from "./trials/onboarding";
import { desiredCatalog, planCatalogWrites, syncCatalog } from "./stripe/catalog";
import type { StripeConfig } from "./stripe/config";
import { stripeWebhookVerifier, type GwEvent } from "./stripe/gateway";
import { MemoryStripeStore } from "./stripe/store";
import { FakeStripeGateway } from "./stripe/testing";
import { StripeGatewayError } from "./stripe/gateway";
import { MemorySubscriptionChangeStore, SubscriptionChangeError } from "./stripe/changes";
import { MemoryCourtesyStore } from "./_core/courtesy/store";
import { MemoryCourtesyModuleStore } from "./courtesyModules/store";
import { MemoryModuleAuthorizationStore } from "./courtesyModules/authorizations";
import { MemoryTenantLimitStore } from "./_core/limits/store";
import { MemoryInvoiceLineStore } from "./stripe/invoiceLines";
import { setLogSink } from "./_core/ops/log";
import { MemoryImplementationStore } from "./implementation/store";
import { applyWhatsappSale, WHATSAPP_KEY } from "./catalog/review20261212whatsappSale";
import { applyAcademySale } from "./catalog/review20261210academySale";
import { BUSINESS_POLICIES } from "./_core/erm/policy";
import { applyAcademyTiers } from "./catalog/review20261214academyTiers";
import { ACADEMY_TIERS, studentLimit } from "../shared/academyTiers";
import { businessLimit } from "./quotaPolicyCatalog";

const ADMIN = "purchase-admin-token-aaaaaaaaaaaaaaaaaaa";
/** Token de servicio del Core: SOLO compra (el tenant lo pone el Core desde su sesión). */
const CORE = "purchase-core-token-bbbbbbbbbbbbbbbbbbbbb";
const WEB = "https://web.example";
const INTAKE_SECRET = "s".repeat(48);
// Valores ficticios construidos en tiempo de ejecución (no son credenciales)
const config: StripeConfig = { mode: "test", apiKey: ["sk", "test", "x".repeat(24)].join("_"), webhookSecret: ["whsec", "b".repeat(32)].join("_"), apiVersion: "2026-09-30.endive", keyKind: "secret", namespace: "local", eventsRetentionDays: 180, taxPolicy: "test_net_no_tax", billingMode: "classic" };
const sdk = new Stripe(config.apiKey, { apiVersion: "2026-09-30.endive" as Stripe.LatestApiVersion });

let clock = Date.UTC(2026, 9, 18, 9);
let server: http.Server;
let port = 0;
let crm: CrmService;
let registry: MemoryTenantRegistryStore;
let provisioningSvc: ProvisioningService;
const caps = new MemoryCapabilityStore();
const crmStore = new MemoryCrmStore();
const webStore = new MemoryWebStore();
const subsStore = new MemorySubscriptionStore();
const trialStore = new MemoryTrialStore();
const orders = new MemoryOrderStore();
const gw = new FakeStripeGateway();
const changes = new MemorySubscriptionChangeStore();
const limits = new MemoryTenantLimitStore();
const invoiceLines = new MemoryInvoiceLineStore();
const implementations = new MemoryImplementationStore();
const FOR_SALE = ["connect-people", "addon-user-essential"];
/** Producto interno de pruebas (solo en esta prueba): `connect-tax`, que además forma parte del paquete `connect-pack-finance`. */
const INTERNAL = "connect-tax";
const ACADEMY = "connect-academy";
/** Cupo de almacenamiento Learning que el Core aplicaría a la empresa con las licencias que tiene ahora (Resource Manager). */
const learningQuota = async (tenantId: string) => businessLimit(BUSINESS_POLICIES.find((p) => p.metric === "learning_storage_gb")!, { grants: await caps.list(tenantId), contracted: [], exceptions: [], now: clock }, "business");
const internalTenants = new Set<string>();
const stripeStore = new MemoryStripeStore();
const courtesy = new MemoryCourtesyStore();
const cmStore = new MemoryCourtesyModuleStore();
const authorizations = new MemoryModuleAuthorizationStore();
/** Datos de la primera compra suelta: empresa con domicilio y condiciones aceptadas. */
const BILLING = {
  billing: { type: "business", legalName: "Cliente Ficticio SL", taxId: "B12345674", line1: "Calle Inventada 1", city: "Ciudad", postalCode: "28001", country: "ES" },
  consents: { terms: true, termsVersion: "test-v1" },
};
const outbox: Array<{ kind: string; to: string; data: Record<string, unknown> }> = [];
const notify: TrialNotifier = {
  verification: async (to, l) => void outbox.push({ kind: "verification", to, data: l }),
  welcome: async (to, i) => void outbox.push({ kind: "welcome", to, data: i }),
  expiryNotice: async (to, i) => void outbox.push({ kind: "expiry", to, data: i }),
};

type Res = { status: number; json: any; raw: string };
const call = (method: string, path: string, o: { token?: string | null; body?: unknown; raw?: string; headers?: Record<string, string> } = {}) =>
  new Promise<Res>((resolve, reject) => {
    const data = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    const token = o.token === undefined ? ADMIN : o.token;
    const req = http.request(
      { host: "127.0.0.1", port, path: `/cp/v1${path}`, method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...(o.headers ?? {}) } },
      (res) => {
        let b = "";
        res.on("data", (c) => (b += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, json: b ? JSON.parse(b) : null, raw: b }));
      },
    );
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
const ok = async (p: Promise<Res>, expected: number | number[] = 200) => {
  const r = await p;
  if (!(Array.isArray(expected) ? expected : [expected]).includes(r.status)) throw new Error(`${r.status} ${r.raw}`);
  return r.json;
};
const key = () => crypto.randomBytes(12).toString("hex");

/** Lo que Stripe enviaría al destino del webhook para un evento, firmado con el secreto real. */
const stripeWebhook = (ev: GwEvent) => {
  const raw = JSON.stringify({ id: ev.id, object: "event", type: ev.type, created: Math.floor(Date.now() / 1000), livemode: false, api_version: ev.apiVersion, data: { object: { id: ev.objectId, object: ev.objectType } } });
  return call("POST", "/stripe/webhook", { token: null, raw, headers: { "stripe-signature": sdk.webhooks.generateTestHeaderString({ payload: raw, secret: config.webhookSecret }) } });
};
/** El webhook guarda y responde; el procesamiento sigue en segundo plano: se espera a que termine. */
const until = async (fn: () => Promise<boolean>) => {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("no llegó al estado esperado");
};
const orderState = async (id: number) => (await ok(call("GET", `/orders/${id}`))).order.state as string;

beforeAll(async () => {
  registry = new MemoryTenantRegistryStore();
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const reg = new TenantRegistryService(registry, () => ring);
  const provisioning = new ProvisioningService({
    registry: reg,
    reader: registry,
    databases: { ensureDatabase: async (id) => ({ dsn: `mysql://u_${id}:x@db.invalid:3306/es_${id}`, serverAlias: "test" }), dropDatabase: async () => undefined },
    schema: { apply: async () => ({ baselineVersion: "0000_baseline", schemaVersion: "0000_baseline" }) },
    seeder: { seedAdmin: async () => ({ created: true, inviteToken: crypto.randomBytes(8).toString("hex") }), seedBranding: async () => undefined },
    entitlements: { grant: async () => undefined },
    quotas: { set: async () => undefined },
    store: new MemoryProvisioningStore(),
    now: () => clock,
    sleep: async () => undefined,
  });
  provisioningSvc = provisioning;
  const web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock });
  await seedElephantSource(web, webStore);
  // Aprobados para venta libre SOLO en esta prueba (en el catálogo real nada está «available»)
  for (const key of [...FOR_SALE, INTERNAL]) {
    const { entry: e } = await web.get("product", key);
    const draft = structuredClone(e.draft) as { technicalStatus?: string; catalog?: Record<string, unknown> };
    draft.technicalStatus = "available";
    // El producto interno de pruebas: disponible para comprar, pero nunca público
    draft.catalog = { ...(draft.catalog ?? {}), commercialStatus: "available", ...(key === INTERNAL ? { internalOnly: true } : {}) };
    const saved = await web.save("product", key, { draft, expectedVersion: e.draftVersion }, "operator:test");
    await web.publish("product", key, saved.draftVersion, "operator:test");
  }
  // Sin productos internos, el catálogo de Stripe deseado no los incluye (lo que se pediría en live)
  expect((await desiredCatalog(catalogFromWebStore(webStore))).some((d) => d.productKey === INTERNAL)).toBe(false);
  // Catálogo de Stripe creado según el plan de escrituras (lo que hará una persona en el sandbox) y enlazado
  const desired = await desiredCatalog(catalogFromWebStore(webStore), { includeInternal: true });
  for (const op of (await planCatalogWrites(desired, gw)).operations) {
    if (op.op === "create_product") gw.addProduct({ id: `prod_test_${op.productKey}`, name: op.params.name, metadata: op.params.metadata });
    else gw.addPrice({ id: `price_test_${op.params.metadata.es_web_price_id}`, productId: `prod_test_${op.productKey}`, lookupKey: op.params.lookup_key, unitAmount: op.params.unit_amount, interval: op.params.recurring.interval, metadata: op.params.metadata });
  }
  // + Social Token Net: en venta directa en la semilla, como en production (11/11/2026)
  expect((await syncCatalog(desired, gw, stripeStore, clock)).linked.filter((l) => l.sellable)).toHaveLength(4 + FOR_SALE.length + 1 + 1);
  // Elephant Academy (10/12/2026), con la revisión real del catálogo: precio de 29 € aprobado, Price de Stripe creado y enlazado
  // (lo que haría una persona) y SOLO entonces la venta directa
  const academyLinked = async (id: number) => !!(await stripeStore.priceForWebPrice(id));
  const academy1 = await applyAcademySale(web, webStore, academyLinked, { apply: true, author: "operacion:test-academy" });
  expect(academy1.stripePending).toHaveLength(1);
  expect((await webStore.getEntry("product", ACADEMY))!.publication).toBe("published");
  const academyDesired = await desiredCatalog(catalogFromWebStore(webStore), { includeInternal: true });
  expect(academyDesired.find((d) => d.productKey === ACADEMY)).toMatchObject({ sellable: false, amountCents: 2900 });
  for (const op of (await planCatalogWrites(academyDesired, gw)).operations) {
    if (op.op === "create_product") gw.addProduct({ id: `prod_test_${op.productKey}`, name: op.params.name, metadata: op.params.metadata });
    else gw.addPrice({ id: `price_test_${op.params.metadata.es_web_price_id}`, productId: `prod_test_${op.productKey}`, lookupKey: op.params.lookup_key, unitAmount: op.params.unit_amount, interval: op.params.recurring.interval, metadata: op.params.metadata });
  }
  await syncCatalog(academyDesired, gw, stripeStore, clock);
  const academy2 = await applyAcademySale(web, webStore, academyLinked, { apply: true, author: "operacion:test-academy" });
  expect(academy2.conflicts).toEqual([]);
  expect(academy2.stripePending).toEqual([]);
  // Elephant WhatsApp AI (12/12/2026): Price mensual de 29,00 € enlazado y SOLO entonces venta directa (como hará la revisión real)
  {
    const { entry: e } = await web.get("product", WHATSAPP_KEY);
    const draft = structuredClone(e.draft) as { catalog?: Record<string, unknown> };
    draft.catalog = { ...(draft.catalog ?? {}), commercialStatus: "on_request" };
    const saved = await web.save("product", WHATSAPP_KEY, { draft, expectedVersion: e.draftVersion }, "operator:test");
    await web.publish("product", WHATSAPP_KEY, saved.draftVersion, "operator:test");
  }
  const waLinked = async (id: number) => !!(await stripeStore.priceForWebPrice(id));
  await applyWhatsappSale(web, webStore, waLinked, { apply: true, author: "operacion:test-wa" });
  const waDesired = await desiredCatalog(catalogFromWebStore(webStore), { includeInternal: true });
  for (const op of (await planCatalogWrites(waDesired, gw)).operations) {
    if (op.op === "create_product") gw.addProduct({ id: `prod_test_${op.productKey}`, name: op.params.name, metadata: op.params.metadata });
    else gw.addPrice({ id: `price_test_${op.params.metadata.es_web_price_id}`, productId: `prod_test_${op.productKey}`, lookupKey: op.params.lookup_key, unitAmount: op.params.unit_amount, interval: op.params.recurring.interval, metadata: op.params.metadata });
  }
  JSON.stringify((await syncCatalog(waDesired, gw, stripeStore, clock)).linked.filter((l) => l.productKey === WHATSAPP_KEY));
  const waRep = await applyWhatsappSale(web, webStore, waLinked, { apply: true, author: "operacion:test-wa" });
  expect(waRep).toMatchObject({ stripePending: [], conflicts: [] });
  crm = new CrmService({ store: crmStore, activation: createContractActivation({ provisioning, platformDomain: "elephant.test", actor: { type: "operator", id: "test" } }), now: () => clock });
  const all = ["crm:read", "crm:write", "web:read", "provisioning:write", "subscriptions:read", "subscriptions:write", "entitlements:write", "tenants:read", "orders:read", "orders:write", "orders:approve", "billing:write", "ops:read"] as const;
  const app = createControlPlaneApp({
    tokens: [
      { id: "admin", sha256: hashToken(ADMIN), scopes: [...all] },
      { id: "core", sha256: hashToken(CORE), scopes: ["commerce:purchase"] },
    ],
    registry: reg,
    reader: registry,
    entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "edge.example.com",
    provisioning,
    platformDomain: "elephant.test",
    crm: { service: crm, store: crmStore },
    web: { store: webStore },
    subscriptions: { store: subsStore, now: () => clock },
    capabilities: caps,
    courtesy,
    limits,
    // Sin topes de peticiones: la prueba da de alta varias empresas en menos de un minuto
    perMinute: 100_000,
    perIpMinute: 100_000,
    trials: { store: trialStore, publicEnabled: true, autoProvision: true, notify },
    orders: { store: orders, payments: null },
    // Implantación asistida montada: un producto Net de sector pagado abre su expediente
    implementation: { store: implementations },
    publicIntake: { secret: INTAKE_SECRET, origins: [WEB] },
    stripe: {
      config,
      store: stripeStore,
      gateway: gw,
      urls: { success: `${WEB}/contratacion/estado`, cancel: `${WEB}/contratacion/cancelada`, portalReturn: "https://app.elephant.test/admin/suscripcion" },
      checkoutEnabled: true,
      verifyWebhook: stripeWebhookVerifier(config),
      workerEnabled: false,
      publicStatus: true,
      selfService: true,
      termsVersion: "test-v1",
      purchases: { enabled: true, changes, internalTenants, courtesyModules: { store: cmStore, liveEnabled: false, authorizations } },
      invoiceLines,
    },
  });
  server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((r) => server.close(() => r()));
});

/** Pedido asistido contratado (firmado) para una empresa nueva. */
async function contractedOrder(name: string, plan = "essential", interval = "month") {
  const c = await crm.createCompany({ name }, "operator:test");
  await crm.createContact(c.id, { name: "Ana Beta", email: `ana@c${c.id}.example` }, "operator:test");
  const created = await ok(call("POST", "/orders", { body: { idempotencyKey: key(), companyId: c.id, request: { plan, interval, items: [] } } }), 201);
  await ok(call("POST", `/orders/${created.order.id}/accept`, { body: { signatureRef: `firma-beta-${c.id}`, approvalReason: "Aprobado por producto para la beta" } }), [200, 202]);
  return { orderId: created.order.id as number, companyId: c.id };
}

/** Empresa con Essential mensual pagado por Checkout y activo. */
async function activeCompany(name: string) {
  const { orderId, companyId } = await contractedOrder(name);
  const s = await ok(call("POST", `/stripe/orders/${orderId}/checkout`));
  gw.completeSession(s.sessionId);
  await ok(stripeWebhook(gw.events[0]));
  await until(async () => (await orderState(orderId)) === "active");
  const tenantId = (await ok(call("GET", `/orders/${orderId}`))).order.tenantId as string;
  const subId = gw.sessions.get(s.sessionId)!.subscriptionId!;
  return { orderId, companyId, tenantId, subId, customerId: gw.subscriptions.get(subId)!.customerId };
}
const buy = (tenantId: string, body: Record<string, unknown>, token: string | null = CORE) => call("POST", `/commerce/tenants/${tenantId}/purchases`, { token, body: { idempotencyKey: key(), buyer: "user:7", ...(body.add ? BILLING : {}), ...body } });
/** Entrega por webhook (firma real) los eventos que el doble emitió desde `mark`, en orden. */
async function deliverSince(mark: number) {
  for (const ev of gw.events.slice(0, gw.events.length - mark).reverse()) await ok(stripeWebhook(ev));
}
const settled = () => until(async () => { const c = await stripeStore.eventCounts(); return c.received === 0 && c.processing === 0; });
const capsOf = async (tenantId: string) => (await caps.list(tenantId)).filter((g) => g.status === "active").map((g) => g.capabilityId);


const DAY = 86_400_000;
/** Empresa nueva con tenant (alta normal por pedido aceptado, SIN pago) y un plan concedido por cortesía. */
async function courtesyCompany(name: string, o: { plan?: string; endsAt?: number | null } = {}) {
  const c = await crm.createCompany({ name }, "operator:test");
  await crm.createContact(c.id, { name: "Ana Beta", email: `ana@c${c.id}.example` }, "operator:test");
  const tenantId = `cortesia-${c.id}-${key().slice(0, 4)}`;
  const r = await provisioningSvc.run({ tenantId, displayName: name, adminEmail: `ana@c${c.id}.example`, platformDomain: "elephant.test" }, { type: "operator", id: "test" });
  if (r.status !== "completed") throw new Error("alta no completada");
  await crmStore.update("companies", c.id, { tenantId });
  const plan = o.plan ?? "enterprise";
  await courtesy.create({ tenantId, companyId: c.id, productKey: plan, productName: plan, family: "core_plan", quantity: 1, setupPending: false, capabilities: [], limits: [], endsAt: o.endsAt === undefined ? null : o.endsAt, reason: "cortesía de prueba", createdBy: "operator:test", createdAt: clock });
  return { companyId: c.id, tenantId };
}
const preview = (t: string, body: Record<string, unknown>) => call("POST", `/commerce/tenants/${t}/purchases/preview`, { token: CORE, body });

describe("compra de módulos con un plan concedido por cortesía", () => {
  it("ciclo completo: precio, Checkout, licencia tras el pago y sin doble venta", async () => {
    const c = await courtesyCompany("Cortesía Ciclo SL");
    gw.now = Math.floor(clock / 1000);
    expect(await capsOf(c.tenantId)).not.toContain("people-hr");
    // Vista previa: importe y fechas propias del módulo (no hay base contra la que prorratear)
    const p = (await ok(preview(c.tenantId, { add: ["connect-people"] }))).preview;
    expect(p).toMatchObject({ currency: "eur", amountDueCents: 1900, recurringDeltaCents: 1900, interval: "month", standalone: { firstChargeCents: 1900 } });
    expect(p.standalone.periodEnd).toBeGreaterThan(p.standalone.periodStart);
    // Compra: abre Checkout; nada concedido antes de pagar
    const idem = key();
    const r = await ok(buy(c.tenantId, { idempotencyKey: idem, add: ["connect-people"] }), [200, 201]);
    expect(r.purchase).toMatchObject({ status: "payment_pending" });
    expect(r.purchase.paymentUrl).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect(await capsOf(c.tenantId)).not.toContain("people-hr");
    // La repetición no abre otra sesión
    const sessions = gw.sessions.size;
    const again = await ok(buy(c.tenantId, { idempotencyKey: idem, add: ["connect-people"] }), [200, 201]);
    expect(again.purchase.orderId).toBe(r.purchase.orderId);
    expect(gw.sessions.size).toBe(sessions);
    // Pago completado → webhook → licencia con origen propio; el plan concedido, intacto
    const sid = Array.from(gw.sessions.keys()).pop()!;
    const mark = gw.events.length;
    const subId = gw.completeSession(sid);
    await deliverSince(mark);
    await settled();
    expect(await capsOf(c.tenantId)).toContain("people-hr");
    const held = (await caps.list(c.tenantId)).filter((g) => g.capabilityId === "people-hr");
    expect(held.every((g) => g.source === `module-purchase:${subId}`)).toBe(true);
    expect((await courtesy.list(c.tenantId)).filter((g) => g.family === "core_plan" && g.status === "active")).toHaveLength(1);
    // Ya contratado: no se vende dos veces
    expect((await buy(c.tenantId, { add: ["connect-people"] })).status).toBe(409);
    expect(gw.sessions.size).toBe(sessions);
    expect(cmStore.liveOf).toBeDefined();

    // Segundo módulo: misma suscripción, sin otro Checkout ni otra suscripción
    internalTenants.add(c.tenantId);
    const subsBefore = gw.subscriptions.size;
    const second = await ok(buy(c.tenantId, { add: [INTERNAL] }), [200, 201]);
    expect(second.purchase.status).toBe("applied");
    expect(gw.sessions.size).toBe(sessions);
    expect(gw.subscriptions.size).toBe(subsBefore);
    expect(gw.subscriptions.get(subId)!.priceIds).toHaveLength(2);
    const taxCaps = (await caps.list(c.tenantId)).filter((g) => g.source === `module-purchase:${subId}` && g.status === "active");
    expect(taxCaps.length).toBeGreaterThan(1);
    // Repetir el segundo no cobra otra vez ni duplica licencias
    expect((await buy(c.tenantId, { add: [INTERNAL] })).status).toBe(409);
    expect(gw.subscriptions.get(subId)!.priceIds).toHaveLength(2);

    // Cancelar el primero: a fin de periodo, sin abonos; plan concedido y demás licencias intactos
    const rp = (await ok(call("POST", `/commerce/tenants/${c.tenantId}/reductions/preview`, { token: CORE, body: { remove: ["connect-people"] } }))).preview;
    expect(rp.recurringDeltaCents).toBe(-1900);
    await ok(call("POST", `/commerce/tenants/${c.tenantId}/reductions`, { token: CORE, body: { idempotencyKey: key(), buyer: "user:7", remove: ["connect-people"] } }), [200, 201]);
    const sub = gw.subscriptions.get(subId)!;
    expect(sub.priceIds).toHaveLength(1);
    expect(sub.cancelAtPeriodEnd).toBe(false);
    const peopleGrants = (await caps.list(c.tenantId)).filter((g) => g.capabilityId === "people-hr");
    expect(peopleGrants.every((g) => g.validUntil === sub.currentPeriodEnd * 1000)).toBe(true);
    expect(await capsOf(c.tenantId)).toContain("people-hr");
    expect((await courtesy.list(c.tenantId)).filter((g) => g.family === "core_plan" && g.status === "active")).toHaveLength(1);
    // Cancelar el último: baja programada, sin tocar el plan
    await ok(call("POST", `/commerce/tenants/${c.tenantId}/reductions`, { token: CORE, body: { idempotencyKey: key(), buyer: "user:7", remove: [INTERNAL] } }), [200, 201]);
    expect(gw.subscriptions.get(subId)!.cancelAtPeriodEnd).toBe(true);
    expect((await courtesy.list(c.tenantId)).filter((g) => g.family === "core_plan" && g.status === "active")).toHaveLength(1);
  });

  it("módulo ya concedido (pendiente o activo, por concesión o por licencia): ni vista previa ni compra, sin abrir pago", async () => {
    gw.now = Math.floor(clock / 1000);
    const rejected = async (tenantId: string, label: string) => {
      const sessions = gw.sessions.size;
      const subs = gw.subscriptions.size;
      expect((await preview(tenantId, { add: ["connect-people"] })).status, label).toBe(409);
      const r = await buy(tenantId, { add: ["connect-people"] });
      expect(r.status, label).toBe(409);
      expect(r.json.message, label).toMatch(/no se cobra dos veces/);
      expect([gw.sessions.size, gw.subscriptions.size], label).toEqual([sessions, subs]);
      expect(await cmStore.liveOf(tenantId), label).toBeNull();
    };
    for (const setupPending of [true, false]) {
      const c = await courtesyCompany(`Cortesía Módulo ${setupPending ? "Pendiente" : "Activo"} SL`);
      await courtesy.create({ tenantId: c.tenantId, companyId: c.companyId, productKey: "connect-people", productName: "People", family: "connect", quantity: 1, setupPending, capabilities: ["people-hr"], limits: [], endsAt: null, reason: "cortesía de prueba", createdBy: "operator:test", createdAt: clock });
      await rejected(c.tenantId, `concesión ${setupPending}`);
    }
    for (const status of ["pending_setup", "active"] as const) {
      const c = await courtesyCompany(`Licencia Módulo ${status} SL`);
      await caps.apply(c.tenantId, [{ capabilityId: "people-hr", siteId: "", status, validUntil: null, source: "operator" }], { actor: "t", reason: null, now: clock });
      await rejected(c.tenantId, `licencia ${status}`);
    }
  });

  it("cortesía vencida o retirada: bloqueo con su mensaje, sin tocar Stripe", async () => {
    const expired = await courtesyCompany("Cortesía Vencida SL", { endsAt: clock + DAY });
    gw.now = Math.floor(clock / 1000);
    const before = gw.sessions.size;
    clock += 2 * DAY;
    const r1 = await buy(expired.tenantId, { add: ["connect-people"] });
    clock -= 2 * DAY;
    expect(r1.json.message).toMatch(/ha vencido/);
    const retired = await courtesyCompany("Cortesía Retirada SL");
    const grant = (await courtesy.list(retired.tenantId))[0];
    await courtesy.update(grant.id, { status: "revoked", closedReason: "prueba" }, { action: "revoked", actor: "operator:test", reason: "prueba", at: clock });
    const r2 = await buy(retired.tenantId, { add: ["connect-people"] });
    expect(r2.json.message).toMatch(/se ha retirado/);
    expect(gw.sessions.size).toBe(before);
  });

  it("cliente con plan pagado y el módulo concedido sin cargo (pendiente o activo): no se le vende", async () => {
    for (const setupPending of [true, false]) {
      const a = await activeCompany(`Plan Pagado Concedido ${setupPending} SL`);
      gw.now = Math.floor(clock / 1000);
      await courtesy.create({ tenantId: a.tenantId, companyId: a.companyId, productKey: "connect-people", productName: "People", family: "connect", quantity: 1, setupPending, capabilities: ["people-hr"], limits: [], endsAt: null, reason: "cortesía de prueba", createdBy: "operator:test", createdAt: clock });
      const r = await buy(a.tenantId, { add: ["connect-people"] });
      expect(r.status).toBe(409);
      expect(r.json.message).toMatch(/concesión sin cargo/);
      expect(gw.subscriptions.get(a.subId)!.priceIds).toHaveLength(1);
    }
  });

  it("cliente con plan pagado: sigue el recorrido de siempre", async () => {
    const a = await activeCompany("Plan Pagado Cortesía SL");
    gw.now = Math.floor(clock / 1000);
    const r = await ok(buy(a.tenantId, { add: ["connect-people"] }), 201);
    expect(r.purchase.status).toBe("applied");
    expect(gw.subscriptions.get(a.subId)!.priceIds).toHaveLength(2);
    expect(await cmStore.liveOf(a.tenantId)).toBeNull();
  });

  it("WhatsApp AI (29 €/mes): compra, activación tras el pago, segundo módulo y baja del primero a fin de periodo con Enterprise intacto", async () => {
    const c = await courtesyCompany("Cortesía WhatsApp SL");
    gw.now = Math.floor(clock / 1000);
    const p = (await ok(preview(c.tenantId, { add: [WHATSAPP_KEY] }))).preview;
    expect(p).toMatchObject({ amountDueCents: 2900, recurringDeltaCents: 2900 });
    const r = await ok(buy(c.tenantId, { add: [WHATSAPP_KEY] }), [200, 201]);
    expect(r.purchase.status).toBe("payment_pending");
    expect(await capsOf(c.tenantId)).not.toContain("whatsapp-ai");
    const sid = Array.from(gw.sessions.keys()).pop()!;
    const item = gw.sessions.get(sid)!.input.lineItems![0] as { priceId: string };
    expect(gw.prices.find((x) => x.id === item.priceId)).toMatchObject({ unitAmount: 2900, interval: "month" });
    const mark = gw.events.length;
    const subId = gw.completeSession(sid);
    await deliverSince(mark);
    await settled();
    expect(await capsOf(c.tenantId)).toContain("whatsapp-ai");
    // Segundo módulo en la misma suscripción
    const second = await ok(buy(c.tenantId, { add: ["connect-people"] }), [200, 201]);
    expect(second.purchase.status).toBe("applied");
    expect(gw.subscriptions.get(subId)!.priceIds).toHaveLength(2);
    expect(gw.subscriptions.size).toBeGreaterThan(0);
    // Baja del primero: programada a fin de periodo, sin abonos; el segundo sigue activo y el plan, intacto
    await ok(call("POST", `/commerce/tenants/${c.tenantId}/reductions`, { token: CORE, body: { idempotencyKey: key(), buyer: "user:7", remove: [WHATSAPP_KEY] } }), [200, 201]);
    const sub = gw.subscriptions.get(subId)!;
    expect(sub.priceIds).toHaveLength(1);
    const wa = (await caps.list(c.tenantId)).filter((g) => g.capabilityId === "whatsapp-ai");
    expect(wa.length).toBeGreaterThan(0);
    expect(wa.every((g) => g.status === "active" && g.validUntil === sub.currentPeriodEnd * 1000)).toBe(true);
    expect(await capsOf(c.tenantId)).toContain("people-hr");
    const plans = (await courtesy.list(c.tenantId)).filter((g) => g.family === "core_plan");
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({ productKey: "enterprise", status: "active", endsAt: null });
  });

  it("Checkout: si Stripe falla tras el alta no queda un alta colgada y se puede reintentar sin duplicar la suscripción", async () => {
    const c = await courtesyCompany("Cortesía Fallo Checkout SL");
    gw.now = Math.floor(clock / 1000);
    const spy = vi.spyOn(gw, "createCheckoutSession").mockRejectedValueOnce(new Error("stripe caído"));
    const failedKey = key();
    const bad = await buy(c.tenantId, { idempotencyKey: failedKey, add: [WHATSAPP_KEY] });
    spy.mockRestore();
    expect(bad.status).toBe(409);
    expect(bad.json.message).toMatch(/No se pudo abrir el pago/);
    expect(await cmStore.liveOf(c.tenantId)).toBeNull();
    // Repetir la misma clave nunca dice «aplicado»
    const replay = await call("POST", `/commerce/tenants/${c.tenantId}/purchases`, { token: CORE, body: { idempotencyKey: failedKey, buyer: "user:7", add: [WHATSAPP_KEY], ...BILLING } });
    expect(replay.json.purchase?.status).toBe("expired");
    // Reintento con clave nueva: una sola sesión y, al pagar, una sola suscripción
    const subsBefore = gw.subscriptions.size;
    const ok1 = await ok(buy(c.tenantId, { add: [WHATSAPP_KEY] }), [200, 201]);
    expect(ok1.purchase.status).toBe("payment_pending");
    const mark = gw.events.length;
    gw.completeSession(Array.from(gw.sessions.keys()).pop()!);
    await deliverSince(mark);
    await settled();
    expect(gw.subscriptions.size).toBe(subsBefore + 1);
    expect(await capsOf(c.tenantId)).toContain("whatsapp-ai");
  });

  it("Checkout: un alta que murió sin sesión se descarta pasado el plazo y no bloquea ni se da por aplicada", async () => {
    const c = await courtesyCompany("Cortesía Alta Huérfana SL");
    gw.now = Math.floor(clock / 1000);
    const company = (await crmStore.list("companies", { tenantId: c.tenantId }))[0];
    const customer = await gw.createCustomer({ name: "x", email: null, metadata: {} }, key());
    const { purchase } = await cmStore.insert({ tenantId: c.tenantId, companyId: company.id, stripeCustomerId: customer.id, idempotencyKey: `cmp-${c.tenantId}-${key()}`, productKeys: [WHATSAPP_KEY], createdBy: "user:7", createdAt: clock });
    const statusOf = async () => (await ok(call("GET", `/commerce/tenants/${c.tenantId}/purchases/${purchase.id}`, { token: CORE }))).purchase.status;
    // Recién creada: se está abriendo, no está aplicada
    expect(await statusOf()).toBe("payment_pending");
    expect((await buy(c.tenantId, { add: [WHATSAPP_KEY] })).status).toBe(409);
    clock += 5 * 60_000;
    expect(await statusOf()).toBe("expired");
    const retry = await ok(buy(c.tenantId, { add: [WHATSAPP_KEY] }), [200, 201]);
    expect(retry.purchase.status).toBe("payment_pending");
  });

  it("segundo módulo con el cobro pendiente: el estado sigue pendiente y la licencia solo llega al confirmarse el pago", async () => {
    const c = await courtesyCompany("Cortesía Segundo Pendiente SL");
    gw.now = Math.floor(clock / 1000);
    await ok(buy(c.tenantId, { add: [WHATSAPP_KEY] }), [200, 201]);
    const mark = gw.events.length;
    const subId = gw.completeSession(Array.from(gw.sessions.keys()).pop()!);
    await deliverSince(mark);
    await settled();
    expect(await capsOf(c.tenantId)).toContain("whatsapp-ai");
    // El cobro del segundo módulo no se completa (autenticación pendiente)
    const customerId = gw.subscriptions.get(subId)!.customerId;
    gw.paymentOutcome.set(customerId, "requires_action");
    const mark2 = gw.events.length;
    const r = await ok(buy(c.tenantId, { add: ["connect-people"] }), [200, 201]);
    gw.paymentOutcome.delete(customerId);
    expect(r.purchase.status).toBe("payment_pending");
    await deliverSince(mark2);
    await settled();
    expect(await capsOf(c.tenantId)).not.toContain("people-hr");
    // El panel consulta después: sigue pendiente (no «aplicado» por mirar el alta original)
    const statusOf = async () => (await ok(call("GET", `/commerce/tenants/${c.tenantId}/purchases/${r.purchase.orderId}`, { token: CORE }))).purchase;
    expect((await statusOf()).status).toBe("payment_pending");
    expect(await capsOf(c.tenantId)).not.toContain("people-hr");
    // Se confirma el pago → la segunda licencia se activa; antes, nunca
    const mark3 = gw.events.length;
    await gw.payInvoice(gw.subscriptions.get(subId)!.latestInvoiceId!);
    await deliverSince(mark3);
    await settled();
    expect(await capsOf(c.tenantId)).toContain("people-hr");
    expect((await statusOf()).status).toBe("applied");
    expect(gw.subscriptions.get(subId)!.priceIds).toHaveLength(2);
  });
});

const catalogOf = async (t: string) => (await ok(call("GET", `/commerce/tenants/${t}/catalog`, { token: CORE }))).catalog as { purchasesEnabled: boolean; customTerms: boolean; authorized?: boolean; items: Array<{ key: string; purchasable: boolean }> };
const pay = async () => {
  const mark = gw.events.length;
  const subId = gw.completeSession(Array.from(gw.sessions.keys()).pop()!);
  await deliverSince(mark);
  await settled();
  return subId;
};

describe("controles fiscales de la compra suelta", () => {
  it("sin datos de facturación o como particular no se abre nada en Stripe", async () => {
    const c = await courtesyCompany("Cortesía Sin Datos SL");
    gw.now = Math.floor(clock / 1000);
    const before = gw.sessions.size;
    const none = await call("POST", `/commerce/tenants/${c.tenantId}/purchases`, { token: CORE, body: { idempotencyKey: key(), buyer: "user:7", add: ["connect-people"] } });
    expect(none.status).toBe(400);
    expect(none.json.message).toMatch(/datos de facturación/);
    const consumer = await buy(c.tenantId, { add: ["connect-people"], billing: { type: "consumer", firstName: "Ana", lastName: "Beta", country: "ES", postalCode: "28001", line1: "Calle Inventada 1", city: "Ciudad" } });
    expect(consumer.json.message).toMatch(/solo para empresas/);
    const stale = await buy(c.tenantId, { add: ["connect-people"], consents: { terms: true, termsVersion: "anterior" } });
    expect(stale.status).toBe(400);
    expect(gw.sessions.size).toBe(before);
    expect(await cmStore.liveOf(c.tenantId)).toBeNull();
  });

  it("guarda el perfil con el id del alta y el cobro deja UNA factura con su documento fiscal", async () => {
    const c = await courtesyCompany("Cortesía Factura SL");
    gw.now = Math.floor(clock / 1000);
    const p = (await ok(preview(c.tenantId, { add: ["connect-people"] }))).preview;
    expect(p.standalone.buyer).toEqual({ termsVersion: "test-v1", privacyVersion: null });
    const r = await ok(buy(c.tenantId, { add: ["connect-people"] }), 201);
    const id = r.purchase.orderId as number;
    expect(await stripeStore.buyerProfile(id)).toMatchObject({ type: "business", taxId: "B12345674", scenario: "business:es_mainland" });
    await pay();
    const docs = (await stripeStore.listFiscalDocuments({ orderId: id, limit: 10 })).filter((d) => d.kind === "invoice");
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ status: "pending", totalCents: 1900 });
  });
});

describe("condiciones personalizadas: contratan cualquier módulo disponible a precio de catálogo", () => {
  const custom = new Set<number>();
  const restore: Array<() => void> = [];
  beforeAll(() => {
    const list = subsStore.list.bind(subsStore);
    const items = subsStore.items.bind(subsStore);
    const a = vi.spyOn(subsStore, "list").mockImplementation(async (f) => {
      const id = (f as { companyId?: number } | undefined)?.companyId;
      return id && custom.has(id) ? ([{ id: 900_000 + id, companyId: id, tenantId: null, status: "active" }] as never) : list(f as never);
    });
    const b = vi.spyOn(subsStore, "items").mockImplementation(async (id) => (id >= 900_000 ? ([{ termsId: 1, priceKind: "monthly", effectiveFrom: 0, effectiveTo: null }] as never) : items(id)));
    restore.push(() => a.mockRestore(), () => b.mockRestore());
  });
  afterAll(() => restore.forEach((f) => f()));
  const customCompany = async (name: string) => {
    const c = await courtesyCompany(name);
    custom.add(c.companyId);
    return c;
  };

  it("sin ninguna autorización puede contratar y el catálogo se lo ofrece", async () => {
    gw.now = Math.floor(clock / 1000);
    const a = await customCompany("Acuerdo Libre SL");
    const cat = await catalogOf(a.tenantId);
    expect(cat).toMatchObject({ customTerms: false, authorized: true, purchasesEnabled: true });
    expect(cat.items.filter((i) => i.purchasable).map((i) => i.key)).toEqual(expect.arrayContaining([WHATSAPP_KEY]));
    await ok(preview(a.tenantId, { add: [WHATSAPP_KEY] }));
    expect(await authorizations.list(a.tenantId)).toEqual([]);
  });

  it("compra por su propia suscripción: 29 €, una sola licencia, acuerdo y plan intactos; no se repite y se puede quitar", async () => {
    gw.now = Math.floor(clock / 1000);
    const a = await customCompany("Acuerdo Compra SL");
    const planBefore = await courtesy.list(a.tenantId);
    const subsBefore = gw.subscriptions.size;
    expect((await ok(preview(a.tenantId, { add: [WHATSAPP_KEY] }))).preview).toMatchObject({ amountDueCents: 2900, recurringDeltaCents: 2900 });
    await ok(buy(a.tenantId, { add: [WHATSAPP_KEY] }), 201);
    expect(await capsOf(a.tenantId)).not.toContain("whatsapp-ai");
    const subId = await pay();
    expect(gw.subscriptions.size).toBe(subsBefore + 1);
    expect(gw.subscriptions.get(subId)!.priceIds).toHaveLength(1);
    const wa = (await caps.list(a.tenantId)).filter((g) => g.capabilityId === "whatsapp-ai");
    expect(wa).toHaveLength(1);
    expect(wa[0].source).toBe(`module-purchase:${subId}`);
    expect(await courtesy.list(a.tenantId)).toEqual(planBefore);
    expect((await buy(a.tenantId, { add: [WHATSAPP_KEY] })).status).toBe(409);
    await ok(call("POST", `/commerce/tenants/${a.tenantId}/reductions`, { token: CORE, body: { idempotencyKey: key(), buyer: "user:7", remove: [WHATSAPP_KEY] } }), [200, 201]);
    expect(gw.subscriptions.get(subId)!.cancelAtPeriodEnd).toBe(true);
  });

  it("la API de autorizaciones no admite un token de servicio", async () => {
    const a = await customCompany("Acuerdo Token SL");
    const r = await call("POST", `/module-authorizations/${a.tenantId}`, { token: ADMIN, body: { productKey: WHATSAPP_KEY, reason: "Autorizado para la prueba" } });
    expect(r.status).toBe(403);
    expect(await authorizations.list(a.tenantId)).toEqual([]);
  });
});

describe("Elephant Academy por cupo de alumnos: elegir tramo, pagar, ampliar y conservar lo anterior", () => {
  const limitOf = async (tenantId: string) => studentLimit(await caps.list(tenantId), clock);
  const catalogOf = async (tenantId: string) => (await ok(call("GET", `/commerce/tenants/${tenantId}/catalog`, { token: CORE }))).catalog;
  const academyItem = async (tenantId: string) => (await catalogOf(tenantId)).items.find((i: { key: string }) => i.key === ACADEMY);
  let web: WebAdminService;
  const linked = async (id: number) => !!(await stripeStore.priceForWebPrice(id));

  beforeAll(async () => {
    web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock });
  });

  it("sin los tramos a la venta, la cortesía no ofrece «Contratar» y explica por qué", async () => {
    const c = await courtesyCompany("Academy Sin Tramos SL", { plan: "essential" });
    expect(await academyItem(c.tenantId)).toMatchObject({ purchasable: false, blockedReason: expect.stringContaining("todavía no están a la venta") });
  });

  it("la revisión crea los tramos sin aprobar precios ni abrir la venta", async () => {
    const first = await applyAcademyTiers(web, webStore, linked, { apply: true, author: "operacion:test-tramos" });
    expect(first.conflicts).toEqual([]);
    expect(first.pricePending).toHaveLength(3);
    // Dirección aprueba cada precio; sin su Price de Stripe tampoco se abre
    for (const t of ACADEMY_TIERS) {
      const entry = (await webStore.getEntry("product", t.key))!;
      const draft = (await webStore.listPrices(entry.id)).find((p) => p.status === "draft")!;
      await web.approvePrice(draft.id, "operator:test");
    }
    const second = await applyAcademyTiers(web, webStore, linked, { apply: true, author: "operacion:test-tramos" });
    expect(second.stripePending.map((p) => p.amountCents)).toEqual([2900, 5900, 11900]);
    const desired = (await desiredCatalog(catalogFromWebStore(webStore), { includeInternal: true })).filter((d) => d.productKey.startsWith("connect-academy-"));
    expect(desired).toHaveLength(3);
    for (const op of (await planCatalogWrites(desired, gw)).operations) {
      if (op.op === "create_product") gw.addProduct({ id: `prod_test_${op.productKey}`, name: op.params.name, metadata: op.params.metadata });
      else gw.addPrice({ id: `price_test_${op.params.metadata.es_web_price_id}`, productId: `prod_test_${op.productKey}`, lookupKey: op.params.lookup_key, unitAmount: op.params.unit_amount, interval: op.params.recurring.interval, metadata: op.params.metadata });
    }
    await syncCatalog(desired, gw, stripeStore, clock);
    const third = await applyAcademyTiers(web, webStore, linked, { apply: true, author: "operacion:test-tramos" });
    expect(third).toMatchObject({ conflicts: [], stripePending: [], pricePending: [] });
    const again = await applyAcademyTiers(web, webStore, linked, { apply: true, author: "operacion:test-tramos" });
    expect(again.changed).toEqual([]);
    // Los tramos no salen como productos sueltos: van dentro de la ficha de Academy
    const pub = (await web.publicSite()).catalog.products.map((p) => p.key);
    expect(pub).toContain(ACADEMY);
    expect(pub.filter((k) => k.startsWith("connect-academy-"))).toEqual([]);
  });

  it("Enterprise de cortesía: elige cupo, ve importe, IVA y renovación; el pago concede el tramo una sola vez y ampliar cobra la diferencia", async () => {
    const c = await courtesyCompany("Academy Cortesía SL");
    gw.now = Math.floor(clock / 1000);
    const item = await academyItem(c.tenantId);
    expect((await catalogOf(c.tenantId)).items.filter((i: { key: string }) => i.key.startsWith("connect-academy-"))).toEqual([]);
    // Enterprise incluye de verdad lo que incluya su plan; los tramos se ofrecen con su precio del catálogo
    expect(item.tiers.map((t: { students: number; monthly: { amountCents: number } }) => [t.students, t.monthly.amountCents])).toEqual([[50, 2900], [150, 5900], [500, 11900]]);
    expect((await preview(c.tenantId, { add: [ACADEMY] })).status).toBeGreaterThanOrEqual(400);

    const p = (await ok(preview(c.tenantId, { add: ["connect-academy-50"] }))).preview;
    expect(p).toMatchObject({ amountDueCents: 2900, renewal: { netCents: 2900, taxCents: 609, totalCents: 3509 } });
    const r = await ok(buy(c.tenantId, { add: ["connect-academy-50"] }), [200, 201]);
    expect(await capsOf(c.tenantId)).not.toContain("learning");
    const sid = Array.from(gw.sessions.keys()).pop()!;
    const mark = gw.events.length;
    const subId = gw.completeSession(sid);
    await deliverSince(mark);
    await until(async () => (await capsOf(c.tenantId)).includes("learning"));
    expect(await limitOf(c.tenantId)).toBe(50);
    expect((await learningQuota(c.tenantId)).limit).toBe(10);
    // Stripe reenvía los mismos eventos: nada se duplica
    const before = JSON.stringify(await caps.list(c.tenantId));
    await deliverSince(mark);
    await settled();
    expect(JSON.stringify(await caps.list(c.tenantId))).toBe(before);
    expect(r.purchase.orderId).toBeGreaterThan(0);

    // Ampliación: sustituye la partida (nunca dos cobros de Academy) y sube el cupo
    const up = (await ok(preview(c.tenantId, { add: ["connect-academy-150"] }))).preview;
    expect(up).toMatchObject({ recurringDeltaCents: 3000, renewal: { netCents: 5900, totalCents: 7139 } });
    const m2 = gw.events.length;
    const done = await ok(buy(c.tenantId, { add: ["connect-academy-150"] }), [200, 201]);
    expect(done.purchase.status).toBe("applied");
    await deliverSince(m2);
    await settled();
    expect(await limitOf(c.tenantId)).toBe(150);
    expect((await learningQuota(c.tenantId)).limit).toBe(10);
    expect(gw.subscriptions.get(subId)!.items!.filter((i) => i.quantity > 0)).toHaveLength(1);
    // No se baja de tramo comprando
    expect((await preview(c.tenantId, { add: ["connect-academy-50"] })).status).toBeGreaterThanOrEqual(400);
    // El plan concedido, intacto
    expect((await courtesy.list(c.tenantId)).map((g) => g.productKey)).toEqual(["enterprise"]);
    // «Dar de baja Academy» desde Módulos quita el tramo contratado, a fin de periodo
    const down = (await ok(call("POST", `/commerce/tenants/${c.tenantId}/reductions/preview`, { token: CORE, body: { remove: [ACADEMY] } }))).preview;
    expect(down).toMatchObject({ recurringDeltaCents: -5900, lines: [{ productKey: "connect-academy-150" }] });
  });

  it("plan pagado: elige cupo, se cobra la diferencia al ampliar y la suscripción base no se toca", async () => {
    const a = await activeCompany("Academy Plan Pagado SL");
    const basePrices = gw.subscriptions.get(a.subId)!.items!.map((i) => i.priceId);
    const p = (await ok(preview(a.tenantId, { add: ["connect-academy-50"] }))).preview;
    expect(p.recurringDeltaCents).toBe(2900);
    expect(p.renewal.totalCents).toBeGreaterThan(p.renewal.netCents);
    const mark = gw.events.length;
    await ok(buy(a.tenantId, { add: ["connect-academy-50"] }), [200, 201]);
    await deliverSince(mark);
    await until(async () => (await limitOf(a.tenantId)) === 50);
    await settled();
    const up = (await ok(preview(a.tenantId, { add: ["connect-academy-500"] }))).preview;
    expect(up.recurringDeltaCents).toBe(9000);
    const m2 = gw.events.length;
    await ok(buy(a.tenantId, { add: ["connect-academy-500"] }), [200, 201]);
    await deliverSince(m2);
    await until(async () => (await limitOf(a.tenantId)) === 500);
    await settled();
    const now = gw.subscriptions.get(a.subId)!.items!.filter((i) => i.quantity > 0).map((i) => i.priceId);
    expect(now).toHaveLength(basePrices.length + 1);
    for (const id of basePrices) expect(now).toContain(id);
  });

  it("quien ya tenía Academy sin cupo lo conserva sin límite y no se le vende otra vez", async () => {
    const c = await courtesyCompany("Academy Anterior SL", { plan: "essential" });
    await caps.apply(c.tenantId, [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "operator" }], { actor: "test", reason: "activación anterior", now: clock });
    expect(await limitOf(c.tenantId)).toBeNull();
    expect((await preview(c.tenantId, { add: ["connect-academy-50"] })).status).toBe(409);
  });
});

describe("plan estándar pagado fuera de Stripe: al contratar un módulo, el plan pasa a Stripe", () => {
  /** Essential mensual activado sin Stripe (cobro externo aprobado por el equipo). */
  const externalCompany = async (name: string, category = "offline_payment") => {
    const { orderId, companyId } = await contractedOrder(name);
    await ok(call("POST", `/orders/${orderId}/approve`, { body: { reason: "Cobro por transferencia verificado", category, reference: "TRF-1" } }), [200, 202]);
    await until(async () => (await orderState(orderId)) === "active");
    const tenantId = (await ok(call("GET", `/orders/${orderId}`))).order.tenantId as string;
    return { orderId, companyId, tenantId };
  };
  const planSubs = (orderId: number) => Array.from(gw.subscriptions.values()).filter((x) => x.metadata.es_order_id === String(orderId));

  it("un plan regalado (sin cobro) nunca pasa a cobrarse: sigue con su gestor", async () => {
    gw.now = Math.floor(clock / 1000);
    for (const category of ["internal", "promotional", "partner", "exception"]) {
      const a = await externalCompany(`Plan Regalado ${category} SL`, category);
      const before = gw.sessions.size;
      expect((await buy(a.tenantId, { add: ["connect-people"] })).status).toBe(409);
      expect(gw.sessions.size).toBe(before);
    }
  });

  it("avisa de la cuota y la fecha, no toca nada sin pago y, al pagar, programa el plan una sola vez", async () => {
    gw.now = Math.floor(clock / 1000);
    const a = await externalCompany("Paga Por Transferencia SL");
    const p = (await ok(preview(a.tenantId, { add: ["connect-people"] }))).preview;
    expect(p.amountDueCents).toBe(1900);
    expect(p.planMove).toMatchObject({ interval: "month" });
    expect(p.planMove.amountCents).toBeGreaterThan(0);
    expect(p.planMove.startsAt).toBeGreaterThan(clock + 48 * 3_600_000);

    expect((await ok(buy(a.tenantId, { add: ["connect-people"] }), 201)).purchase.status).toBe("payment_pending");
    const input = Array.from(gw.sessions.values()).pop()!.input;
    expect(input.notice).toMatch(/se cobrará con esta misma tarjeta/);
    expect(input.lineItems).toHaveLength(1); // hoy solo se cobra el módulo
    expect(planSubs(a.orderId)).toHaveLength(0);
    expect(await stripeStore.subscriptionsOfCompany(a.companyId)).toEqual([]);

    const moduleSubId = await pay();
    await until(async () => (await stripeStore.subscriptionsOfCompany(a.companyId)).length === 1);
    expect(await capsOf(a.tenantId)).toContain("people-hr");
    const [plan] = planSubs(a.orderId);
    expect(plan).toMatchObject({ status: "trialing", currentPeriodEnd: Math.floor(p.planMove.startsAt / 1000) });
    expect(plan.id).not.toBe(moduleSubId);
    expect(await orderState(a.orderId)).toBe("active");

    // Repetir los eventos no crea otra suscripción del plan
    for (const ev of gw.events.slice(0, 6)) await ok(stripeWebhook(ev));
    await settled();
    expect(planSubs(a.orderId)).toHaveLength(1);

    // El siguiente módulo se añade a su suscripción de módulos, no vuelve a pasar el plan
    const second = await ok(buy(a.tenantId, { add: [WHATSAPP_KEY] }), [200, 201]);
    expect(second.purchase.status).toBe("applied");
    expect(gw.subscriptions.get(moduleSubId)!.priceIds).toHaveLength(2);
    expect(planSubs(a.orderId)).toHaveLength(1);
    expect((await ok(preview(a.tenantId, { add: ["connect-scheduling"] }), [200, 409])).preview?.planMove).toBeUndefined();
  });
});

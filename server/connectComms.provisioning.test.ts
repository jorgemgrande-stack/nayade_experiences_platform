/**
 * Elephant Connect · Comunicaciones: aprovisionamiento REAL de cada producto (orden de Dirección del 25/12/2026).
 *
 * Recorre pedido → aceptación → pago simulado firmado → suscripción → licencias por capacidad, en memoria, con empresas de
 * laboratorio y datos sintéticos (sin Stripe real, sin cobros). Comprueba las capacidades que concede de verdad cada
 * contratación NUEVA, la conservación de los derechos históricos y que cancelar un módulo no inutiliza los demás.
 */
import { beforeEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { SignedTestProvider } from "./orchestrator/payments";
import { CommercialOrchestrator, type OrchestratorDeps } from "./orchestrator/service";
import { MemoryOrderStore } from "./orchestrator/store";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { MemorySubscriptionStore } from "./subscriptions/store";
import { SubscriptionService } from "./subscriptions/service";
import { ShadowBillingService } from "./subscriptions/shadow";
import { catalogFromWebStore, crmFromStore } from "./subscriptions/ports";
import { LicensingService } from "./licensing/service";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { COMPANY_WIDE } from "./_core/capabilities/model";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { seedElephantSource } from "./catalog/seed";
import { quote } from "./catalog/quote";
import { quoteCatalogFromSite } from "./catalog/snapshot";

const SECRET = "secreto-del-proveedor-de-pruebas-0123456789abcdef";
const key = () => crypto.randomBytes(12).toString("hex");
const actor = "operator:test";
const HISTORIC = Date.UTC(2026, 9, 16, 9);
const NEW_ERA = Date.UTC(2027, 0, 15, 9);
const COMMS = ["phone", "voice-ai", "reception-ai", "whatsapp-ai"];

let clock: number;
let svc: CommercialOrchestrator;
let crm: CrmService;
let subsStore: MemorySubscriptionStore;
let subs: SubscriptionService;
let caps: MemoryCapabilityStore;
let orders: MemoryOrderStore;
let provider: SignedTestProvider;
let licensing: LicensingService;

async function build(now: number) {
  clock = now;
  const crmStore = new MemoryCrmStore();
  subsStore = new MemorySubscriptionStore();
  caps = new MemoryCapabilityStore();
  orders = new MemoryOrderStore();
  provider = new SignedTestProvider({ webhookSecret: SECRET });
  const webStore = new MemoryWebStore();
  const web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock });
  await seedElephantSource(web, webStore);
  // Solo en el catálogo en memoria de la prueba: los tres productos contratables (el estado real del catálogo no se toca)
  for (const k of ["connect-voice", "connect-reception-ai", "connect-whatsapp-ai", "connect-pack-communications"]) {
    const e = (await webStore.getEntry("product", k))!;
    const d = e.draft as Record<string, unknown> & { catalog: Record<string, unknown> };
    const saved = await web.save("product", k, { draft: { ...d, technicalStatus: "partial", catalog: { ...d.catalog, commercialStatus: "on_request" } }, expectedVersion: e.draftVersion } as never, actor);
    await web.publish("product", k, saved.draftVersion, actor);
  }
  const platform = { activate: async ({ company }: { company: { id: number; tenantId: string | null } }) => ({ tenantId: company.tenantId ?? `t-lab-${company.id}` }) };
  crm = new CrmService({ store: crmStore, activation: { activate: async (i) => platform.activate(i) }, now: () => clock });
  const catalog = catalogFromWebStore(webStore);
  const crmPort = crmFromStore(crmStore);
  subs = new SubscriptionService({ store: subsStore, catalog, crm: crmPort, now: () => clock });
  const site = async () => quoteCatalogFromSite(await web.site("published"));
  licensing = new LicensingService({ capabilities: caps, subscriptions: subsStore, crm: crmPort, catalog: site, now: () => clock });
  const deps: OrchestratorDeps = {
    store: orders, crm, crmStore, subscriptions: subs, subscriptionStore: subsStore,
    shadow: new ShadowBillingService({ store: subsStore, crm: crmPort, now: () => clock }),
    catalog, quote: async (r) => quote(await site(), r), licensing, capabilities: caps, platform, payments: provider, now: () => clock,
  };
  svc = new CommercialOrchestrator(deps);
}

const company = async (name: string) => {
  const c = await crm.createCompany({ name }, actor);
  await crm.createContact(c.id, { name: "Ana Laboratorio", email: `ana@${c.id}.example` }, actor);
  return c.id;
};
const pay = async (p: { idempotencyKey: string; providerRef: string | null; amountCents: number; currency: string }) => {
  const body = JSON.stringify({ id: `evt_${key()}`, type: "payment.succeeded", paymentKey: p.idempotencyKey, providerRef: p.providerRef, amountCents: p.amountCents, currency: p.currency, livemode: false });
  return svc.handlePaymentEvent(body, provider.sign(body, Math.floor(clock / 1000)));
};
/** Pedido de laboratorio con pago simulado firmado hasta dejarlo activo. */
async function contract(name: string, items: string[]) {
  const o = (await svc.create({ idempotencyKey: key(), companyId: await company(name), request: { plan: "business", interval: "month", items: items.map((k) => ({ key: k })) } }, actor)).order;
  await svc.accept(o.id, { signatureRef: `firma-${name}`, approvalReason: "Aprobado por producto" }, actor);
  const { payment } = await svc.requestPayment(o.id, actor);
  await pay(payment);
  const done = await svc.must(o.id);
  expect(done.state).toBe("active");
  return done;
}
const held = async (tenantId: string) => (await caps.list(tenantId)).filter((g) => g.status !== "cancelled" && COMMS.includes(g.capabilityId)).map((g) => g.capabilityId).sort();

describe("aprovisionamiento de una contratación NUEVA (tras el corte)", () => {
  beforeEach(async () => build(NEW_ERA));

  it("solo Voice: recibe la centralita (phone), sin voz IA, recepcionista ni WhatsApp, sin concesión manual", async () => {
    const o = await contract("Solo Voice SL", ["connect-voice"]);
    expect(await held(o.tenantId!)).toEqual(["phone"]);
  });
  it("solo Reception AI: recibe reception-ai, sin la centralita (phone) ni Voice", async () => {
    const o = await contract("Solo Reception SL", ["connect-reception-ai"]);
    expect(await held(o.tenantId!)).toEqual(["reception-ai"]);
  });
  it("solo WhatsApp AI: recibe whatsapp-ai, sin Voice ni Reception", async () => {
    const o = await contract("Solo WhatsApp SL", ["connect-whatsapp-ai"]);
    expect(await held(o.tenantId!)).toEqual(["whatsapp-ai"]);
  });
  it("los tres juntos: cada uno concede lo suyo, sin duplicar concesiones al renovar (sincronizar de nuevo)", async () => {
    const o = await contract("Los Tres SL", ["connect-voice", "connect-reception-ai", "connect-whatsapp-ai"]);
    expect(await held(o.tenantId!)).toEqual(["phone", "reception-ai", "whatsapp-ai"]);
    const before = (await caps.list(o.tenantId!)).length;
    clock += 31 * 86_400_000;
    const again = await licensing.apply(o.subscriptionId!, { activate: true, actor });
    expect(again.applied.filter((e) => e.toStatus === "cancelled")).toEqual([]);
    expect((await caps.list(o.tenantId!)).length).toBe(before);
  });
  it("el pack Elephant Connect concede phone, reception-ai y whatsapp-ai (nunca voice-ai), sin duplicar al renovar", async () => {
    const o = await contract("Pack SL", ["connect-pack-communications"]);
    expect(await held(o.tenantId!)).toEqual(["phone", "reception-ai", "whatsapp-ai"]);
    const before = (await caps.list(o.tenantId!)).length;
    clock += 31 * 86_400_000;
    const again = await licensing.apply(o.subscriptionId!, { activate: true, actor });
    expect(again.applied.filter((e) => e.toStatus === "cancelled")).toEqual([]);
    expect((await caps.list(o.tenantId!)).length).toBe(before);
  });
  it("cancelar un módulo no inutiliza los demás", async () => {
    const o = await contract("Baja Parcial SL", ["connect-voice", "connect-reception-ai", "connect-whatsapp-ai"]);
    const detail = await subs.detail(o.subscriptionId!);
    const item = detail.items.find((i) => i.productKey === "connect-reception-ai" && i.effectiveTo === null)!;
    await subs.removeItem(o.subscriptionId!, item.id, { reason: "Baja del módulo" }, (await subs.must(o.subscriptionId!)).version, actor);
    clock += 40 * 86_400_000;
    await licensing.apply(o.subscriptionId!, { activate: true, actor });
    expect(await held(o.tenantId!)).toEqual(["phone", "whatsapp-ai"]);
  });
});

describe("orígenes de los derechos del pack", () => {
  beforeEach(async () => build(NEW_ERA));

  it("cancelar el pack retira lo que él concedía, pero no lo que se tiene por otro origen (concesión del equipo), y no toca a otras empresas", async () => {
    const o = await contract("Pack Baja SL", ["connect-pack-communications"]);
    const other = await contract("Vecina SL", ["connect-pack-communications"]);
    // Concesión administrativa de WhatsApp AI, con su propio origen
    await caps.apply(o.tenantId!, [{ capabilityId: "whatsapp-ai", siteId: COMPANY_WIDE, status: "active", validUntil: null, source: "operator" }], { actor, reason: "concesión de prueba", now: clock });
    const detail = await subs.detail(o.subscriptionId!);
    const item = detail.items.find((i) => i.productKey === "connect-pack-communications" && i.effectiveTo === null)!;
    await subs.removeItem(o.subscriptionId!, item.id, { reason: "Baja del pack" }, (await subs.must(o.subscriptionId!)).version, actor);
    clock += 40 * 86_400_000;
    await licensing.apply(o.subscriptionId!, { activate: true, actor });
    expect(await held(o.tenantId!)).toEqual(["whatsapp-ai"]);
    expect((await caps.list(o.tenantId!)).find((g) => g.capabilityId === "whatsapp-ai" && g.status !== "cancelled")!.source).toBe("operator");
    // Otra empresa con el mismo pack no se ve afectada
    expect(await held(other.tenantId!)).toEqual(["phone", "reception-ai", "whatsapp-ai"]);
  });
  it("repetir la sincronización (evento de facturación repetido) no cambia nada", async () => {
    const o = await contract("Pack Repetido SL", ["connect-pack-communications"]);
    const first = (await caps.list(o.tenantId!)).map((g) => `${g.capabilityId}:${g.status}:${g.source}`).sort();
    for (let i = 0; i < 3; i++) expect((await licensing.apply(o.subscriptionId!, { activate: true, actor })).applied).toEqual([]);
    expect((await caps.list(o.tenantId!)).map((g) => `${g.capabilityId}:${g.status}:${g.source}`).sort()).toEqual(first);
  });
  it("suspender una capacidad del pack no inutiliza las otras", async () => {
    const o = await contract("Pack Susp SL", ["connect-pack-communications"]);
    await caps.apply(o.tenantId!, [{ capabilityId: "phone", siteId: COMPANY_WIDE, status: "suspended", validUntil: null, source: `subscription:${o.subscriptionId}` }], { actor, reason: "suspensión de prueba", now: clock });
    const st = Object.fromEntries((await caps.list(o.tenantId!)).map((g) => [g.capabilityId, g.status]));
    expect([st["phone"], st["reception-ai"], st["whatsapp-ai"]]).toEqual(["suspended", "active", "active"]);
  });
});

describe("derechos históricos", () => {
  it("un contrato anterior al corte conserva voice-ai (no phone) y lo sigue conservando al renovarse después", async () => {
    await build(HISTORIC);
    const o = await contract("Historica SL", ["connect-voice"]);
    expect(await held(o.tenantId!)).toEqual(["voice-ai"]);
    clock = NEW_ERA;
    const r = await licensing.apply(o.subscriptionId!, { activate: true, actor });
    expect(r.applied.filter((e) => e.toStatus === "cancelled")).toEqual([]);
    expect(await held(o.tenantId!)).toEqual(["voice-ai"]);
  });
});

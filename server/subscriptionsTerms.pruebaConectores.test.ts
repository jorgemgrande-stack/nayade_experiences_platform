/**
 * Condiciones particulares aceptadas por un cliente que todavía está EN PRUEBA, con dos Connect de contratación
 * asistida (17/11/2026): Essential 29 € con 14 € de descuento recurrente, Elephant WhatsApp AI y Elephant Campaigns al
 * 100 %. Al aceptar: la prueba termina y se convierte, las licencias del acuerdo se aplican (las de Essential activas;
 * las de los Connect, «contratadas, pendientes de implantación»), se abren sus expedientes de implantación y al iniciar
 * cada expediente se activan solo sus licencias. Nada se cobra (modo sombra). Datos sintéticos en memoria.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { WebAdminService } from "./web/service";
import { MemoryWebStore } from "./web/store";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { seedElephantSource } from "./catalog/seed";
import { productDraft } from "./web/schemas";
import { quoteCatalogFromSite } from "./catalog/snapshot";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { decide } from "./_core/capabilities/model";
import { MemoryTenantLimitStore } from "./_core/limits/store";
import { LicensingService } from "./licensing/service";
import { catalogFromWebStore, crmFromStore } from "./subscriptions/ports";
import { SubscriptionService } from "./subscriptions/service";
import { ShadowBillingService } from "./subscriptions/shadow";
import { MemorySubscriptionStore } from "./subscriptions/store";
import { CommercialTermsService, type LineInput, type TermsInput } from "./commercialTerms/service";
import { MemoryTermsStore } from "./commercialTerms/store";
import { TermsLicences } from "./commercialTerms/licences";
import { TermsAcceptanceService } from "./commercialTerms/acceptance";
import { CrmService } from "./crm/service";
import { MemoryCrmStore } from "./crm/store";
import { MemoryExternalStore } from "./external/store";
import { MemoryTrialStore } from "./trials/store";
import { TrialService } from "./trials/service";
import { TrialScheduler, memoryLock } from "./trials/scheduler";
import { ImplementationService } from "./implementation/service";
import { MemoryImplementationStore } from "./implementation/store";
import { solutionFromWebStore } from "./implementation/ports";
import { addedByTerms, assistedConnectKeys, paidNetOpener } from "./implementation/paidNet";

const A = "operator:ana";
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 10, 5, 10);
const TENANT = "cliente-prueba";
const ESSENTIAL_CAP = "crm-contacts";

let clock: number;
let webStore: MemoryWebStore;
let P: Record<string, number>;
let subsStore: MemorySubscriptionStore;
let subs: SubscriptionService;
let termsStore: MemoryTermsStore;
let caps: MemoryCapabilityStore;
let licensing: LicensingService;
let licences: TermsLicences;
let terms: CommercialTermsService;
let crmStore: MemoryCrmStore;
let crm: CrmService;
let trialStore: MemoryTrialStore;
let trials: TrialService;
let implStore: MemoryImplementationStore;
let implementation: ImplementationService;
let acceptance: TermsAcceptanceService;
let shadow: ShadowBillingService;
let companyId: number;
/** Comprobación de esquema simulada por capacidad (vacía: sin requisitos, como antes). */
let gate: Record<string, { ready: boolean; checked: boolean; missing: Array<{ migration: string; what: string[] }> }> = {};

beforeEach(async () => {
  clock = T0;
  gate = {};
  webStore = new MemoryWebStore();
  const web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock });
  await seedElephantSource(web, webStore);
  // Elephant Campaigns contratable con implantación acompañada (como en production desde la revisión del 08/11/2026)
  const e = (await webStore.getEntry("product", "connect-campaigns"))!;
  const d = productDraft.parse(e.draft);
  const saved = await web.save("product", "connect-campaigns", { draft: productDraft.parse({ ...d, technicalStatus: "partial", catalog: { ...d.catalog, commercialStatus: "on_request" } }), expectedVersion: e.draftVersion }, A);
  await web.publish("product", "connect-campaigns", saved.draftVersion, A);
  P = {};
  for (const key of ["essential", "connect-whatsapp-ai", "connect-campaigns"]) P[key] = (await webStore.listPrices((await webStore.getEntry("product", key))!.id)).find((p) => p.status === "approved" && p.kind === "monthly")!.id;
  crmStore = new MemoryCrmStore();
  crm = new CrmService({ store: crmStore, now: () => clock });
  const c = await crm.createCompany({ name: "Cliente en prueba", legalName: "Cliente en prueba SL" }, A);
  companyId = c.id;
  await crmStore.update("companies", c.id, { tenantId: TENANT });
  await crm.createContact(c.id, { name: "Marta Prueba", email: "marta@cliente-prueba.example", isPrimary: true } as never, A);
  // Como en el plano de control: empresas y contratos del CRM
  const crmPort = crmFromStore(crmStore);
  subsStore = new MemorySubscriptionStore();
  subs = new SubscriptionService({ store: subsStore, catalog: catalogFromWebStore(webStore), crm: crmPort, now: () => clock });
  termsStore = new MemoryTermsStore();
  caps = new MemoryCapabilityStore();
  licensing = new LicensingService({ schemaGate: async (_t, cap) => gate[cap] ?? null, capabilities: caps, subscriptions: subsStore, crm: crmPort, catalog: async () => quoteCatalogFromSite(await web.site("published")), now: () => clock, limits: new MemoryTenantLimitStore() });
  licences = new TermsLicences({ auto: true, licensing, capabilities: caps, subscriptions: subs, subscriptionStore: subsStore, termsStore, companyTenant: async () => TENANT, now: () => clock });
  terms = new CommercialTermsService({ store: termsStore, subscriptions: subs, subscriptionStore: subsStore, catalog: catalogFromWebStore(webStore), crm: crmPort, now: () => clock, afterChange: (sid, actor) => licences.afterChange(sid, actor) });
  trialStore = new MemoryTrialStore();
  trials = new TrialService({ store: trialStore, subscriptions: subsStore, now: () => clock });
  implStore = new MemoryImplementationStore();
  implementation = new ImplementationService({
    store: implStore,
    crm,
    crmStore,
    solution: solutionFromWebStore(webStore),
    notify: async () => ({ queued: true }),
    activateSolution: (sid, key, actor) => licensing.activatePendingSetup(sid, key, { actor }),
    now: () => clock,
  });
  const paidNet = paidNetOpener({ implementation, catalog: catalogFromWebStore(webStore) });
  acceptance = new TermsAcceptanceService({
    terms,
    termsStore,
    subscriptions: subs,
    subscriptionStore: subsStore,
    crm,
    crmStore,
    acceptances: new MemoryExternalStore("test"),
    url: "https://admin.example.test/cp/v1/public/contract-acceptance/condiciones",
    now: () => clock,
    // Como en el plano de control (server/controlPlane/api.ts)
    onActivated: async ({ terms: t, subscriptionId, contractId }) => {
      const added = addedByTerms(t, await termsStore.list({ companyId: t.companyId, status: ["active", "scheduled", "superseded", "expired"] }));
      await paidNet.fromTerms({ companyId: t.companyId, contractId, subscriptionId, productKeys: added, reference: `condiciones #${t.id}` });
      await paidNet.assistedFromTerms({ companyId: t.companyId, contractId, subscriptionId, productKeys: added, reference: `condiciones #${t.id}` });
    },
    trials: { byTenant: (tenantId) => trialStore.byTenant(tenantId), convert: (id, v, sid, actor) => trials.convert(id, v, sid, actor) },
    licences,
  });
  shadow = new ShadowBillingService({ store: subsStore, crm: crmPort, now: () => clock, settle: (sid) => terms.settleDue(sid), onSimulate: (sid) => licences.retryIfPending(sid) });
});

const cat = (key: string): LineInput => ({ kind: "catalog", productKey: key, priceId: P[key] });
/** Essential 29 € − 14 € (recurrente) + WhatsApp AI y Campaigns al 100 % (recurrente): 15,00 € al mes. */
const AGREEMENT = (): TermsInput => ({
  pricingMode: "per_item",
  presentation: "breakdown",
  requiresAcceptance: true,
  reason: "Condiciones particulares negociadas con el cliente en prueba",
  lines: [cat("essential"), cat("connect-whatsapp-ai"), cat("connect-campaigns")],
  adjustments: [
    { line: 0, type: "discount", mode: "amount", value: 1400, recurrence: "recurring" },
    { line: 1, type: "discount", mode: "percent", value: 10_000, recurrence: "recurring" },
    { line: 2, type: "discount", mode: "percent", value: 10_000, recurrence: "recurring" },
  ],
});

/** Prueba gratuita en curso, como la deja el circuito de la prueba: registro activo, suscripción en prueba y licencias. */
async function trialing() {
  const sub = await subs.create({ companyId, tenantId: TENANT, interval: "month", trialDays: 15, plan: { productKey: "essential", priceId: P.essential }, reason: "Prueba gratuita" }, "system:trial");
  await licensing.apply(sub.id, { activate: true, actor: "system:trial", reason: "Prueba gratuita" });
  const trial = await trialStore.insert(
    {
      email: "marta@cliente-prueba.example",
      emailDomain: "cliente-prueba.example",
      companyName: "Cliente en prueba",
      configuration: { plan: "essential", addons: [] },
      state: "active",
      verificationTokenHash: null,
      verificationExpiresAt: null,
      verifiedAt: T0,
      tenantId: TENANT,
      startsAt: T0,
      endsAt: T0 + 15 * DAY,
      extensionsUsed: 0,
      extensionRequestedAt: null,
      extensionReason: null,
      suspendedReason: null,
      convertedSubscriptionId: null,
      idempotencyKey: "prueba-condiciones-conectores",
      ipHash: null,
      createdAt: T0,
    },
    "system:trial",
  );
  return { sub, trial };
}

async function acceptOn(subscriptionId: number) {
  const draft = await terms.createForSubscription(subscriptionId, AGREEMENT(), A);
  const sent = await acceptance.request(draft.id, { signer: { name: "Marta Prueba", email: "marta@cliente-prueba.example" }, expectedRevision: draft.revision }, A);
  const token = sent.url.split("token=")[1];
  const out = await acceptance.accept(token, { name: "Marta Prueba", accept: true }, { ip: null, userAgent: "navegador-de-prueba" });
  return { termsId: draft.id, out };
}

const grant = async (capabilityId: string) => (await caps.list(TENANT)).find((g) => g.capabilityId === capabilityId) ?? null;
const statusOf = async (capabilityId: string) => (await grant(capabilityId))?.status ?? null;
const netOfPeriod = async (subscriptionId: number) => {
  const inv = (await shadow.simulateCurrent(subscriptionId, "system:test")).results.find((r) => r.invoice.kind === "renewal")!.invoice;
  return inv.subtotalCents - inv.discountCents;
};

describe("condiciones con Connect asistido aceptadas durante la prueba", () => {
  it("la prueba termina y se convierte; Essential activo; WhatsApp AI y Campaigns pendientes de implantación con sus expedientes; nada se cobra", async () => {
    const { sub, trial } = await trialing();
    expect(await statusOf(ESSENTIAL_CAP)).toBe("active");
    expect((await grant(ESSENTIAL_CAP))!.validUntil).toBe(sub.trialEnd);
    const { termsId, out } = await acceptOn(sub.id);
    expect(out).toMatchObject({ accepted: true, activated: true });

    // Suscripción: fuera de la prueba, primer periodo desde hoy, en modo sombra y con las partidas del acuerdo
    const after = await subs.must(sub.id);
    expect(after).toMatchObject({ status: "active", trialEnd: null, mode: "shadow", currentPeriodStart: clock, contractId: (await termsStore.get(termsId))!.contractId });
    expect((await subsStore.events(sub.id)).map((e) => e.kind)).toContain("trial_ended");
    const live = (await subsStore.items(sub.id)).filter((i) => i.effectiveTo === null);
    expect(live.map((i) => [i.productKey, i.priceSource]).sort()).toEqual([["connect-campaigns", "contract"], ["connect-whatsapp-ai", "contract"], ["essential", "contract"]]);
    // Registro de la prueba convertido en esta suscripción
    expect(await trialStore.get(trial.id)).toMatchObject({ state: "converted", convertedSubscriptionId: sub.id });
    expect((await termsStore.events({ termsId })).find((e) => e.kind === "trial_ended")).toMatchObject({ syncResult: "applied", after: { subscriptionId: sub.id, trialEnded: true, trialId: trial.id, trialConverted: true } });

    // Licencias del acuerdo: Essential activa y sin caducidad de prueba; los Connect, contratados sin permitir su uso
    expect(await grant(ESSENTIAL_CAP)).toMatchObject({ status: "active", validUntil: null, source: `subscription:${sub.id}` });
    expect(await grant("whatsapp-ai")).toMatchObject({ status: "pending_setup", source: `subscription:${sub.id}` });
    expect(await grant("email-campaigns")).toMatchObject({ status: "pending_setup", source: `subscription:${sub.id}` });
    const grants = await caps.list(TENANT);
    expect(decide(grants, "whatsapp-ai", { write: false, now: clock })).toMatchObject({ allowed: false, status: "pending_setup" });
    expect(decide(grants, ESSENTIAL_CAP, { write: true, now: clock })).toMatchObject({ allowed: true });
    const applied = (await termsStore.events({ termsId })).filter((e) => e.kind === "licences_applied").pop()!;
    expect(applied.after).toMatchObject({ pendingSetup: ["email-campaigns", "whatsapp-ai"] });

    // Expedientes de implantación de los dos Connect, contratados (sin propuesta) y con la suscripción
    const orders = implStore.rows.filter((o) => o.companyId === companyId);
    expect(orders.map((o) => [o.solutionKey, o.status, o.subscriptionId]).sort()).toEqual([
      ["connect-campaigns", "accepted", sub.id],
      ["connect-whatsapp-ai", "accepted", sub.id],
    ]);
    expect(orders.every((o) => (o.requestSnapshot as { source?: string; circuit?: string }).source === "paid" && (o.requestSnapshot as { circuit?: string }).circuit === "custom_terms")).toBe(true);

    // Nada se cobra: sin cobro abierto ni sincronización con Stripe; la cuota negociada es 15,00 €
    expect((await termsStore.events({ termsId })).some((e) => e.kind === "sync" || e.kind.startsWith("billing"))).toBe(false);
    expect((await termsStore.get(termsId))!.summary).toMatchObject({ recurring: { netCents: 1500 } });
    expect(await netOfPeriod(sub.id)).toBe(1500);
  });

  it("repetir la aplicación y renovar mantiene los Connect pendientes y la cuota de 15,00 €; la prueba vencida ya no la vence la tarea", async () => {
    const { sub, trial } = await trialing();
    const { termsId } = await acceptOn(sub.id);
    const before = await caps.list(TENANT);
    expect(await licences.ensure(sub.id, A, { force: true })).toMatchObject({ status: "applied", changed: 0, pendingSetup: ["email-campaigns", "whatsapp-ai"] });
    expect(await licences.afterChange(sub.id)).toMatchObject({ status: "applied", changed: 0 });
    expect(await caps.list(TENANT)).toEqual(before);
    expect(await licences.status(sub.id)).toMatchObject({ plan: { pending: 0, pendingSetup: ["email-campaigns", "whatsapp-ai"] } });

    // Renovación (un mes después): mismas partidas de contrato, misma cuota y licencias sin cambios
    clock = (await subs.must(sub.id)).currentPeriodEnd + 1000;
    await subs.applyRenewals(sub.id, "system:test");
    expect(await netOfPeriod(sub.id)).toBe(1500);
    expect((await subsStore.items(sub.id)).filter((i) => i.effectiveTo === null).every((i) => i.priceSource === "contract")).toBe(true);
    await licences.retryIfPending(sub.id);
    expect(await statusOf("whatsapp-ai")).toBe("pending_setup");
    expect(await statusOf("email-campaigns")).toBe("pending_setup");
    expect(await statusOf(ESSENTIAL_CAP)).toBe("active");
    expect((await termsStore.events({ termsId })).filter((e) => e.kind === "trial_ended")).toHaveLength(1);

    // Pasado el fin original de la prueba, la tarea programada no vence ni avisa a la prueba convertida
    expect(clock).toBeGreaterThan(trial.endsAt!);
    const tick = await new TrialScheduler({ store: trialStore, notify: { expiryNotice: async () => undefined }, lock: memoryLock(), now: () => clock, log: () => undefined, exempt: new Set() }).tick();
    expect(tick).toMatchObject({ expired: 0, noticesQueued: 0, errors: 0 });
    expect((await trialStore.get(trial.id))!.state).toBe("converted");
  });

  it("al iniciar el expediente de WhatsApp AI se activan solo sus licencias; Campaigns sigue pendiente", async () => {
    const { sub } = await trialing();
    await acceptOn(sub.id);
    const wa = implStore.rows.find((o) => o.solutionKey === "connect-whatsapp-ai")!;
    for (const m of await implStore.milestones(wa.id)) if (m.required) await implementation.setMilestoneDone(wa.id, m.id, true, A);
    await implementation.markReady(wa.id, {}, A);
    await implementation.enable(wa.id, A);
    const started = await implementation.communicate(wa.id, A);
    expect(started).toMatchObject({ status: "started", subscriptionId: sub.id });
    expect(await grant("whatsapp-ai")).toMatchObject({ status: "active", source: `subscription:${sub.id}` });
    expect(await statusOf("email-campaigns")).toBe("pending_setup");
    expect(await statusOf(ESSENTIAL_CAP)).toBe("active");
    expect((await implStore.events(wa.id)).some((e) => e.type === "note" && /whatsapp-ai/.test(e.detail ?? ""))).toBe(true);
    // La suscripción no cambia (no se crea otra) y la aplicación de las licencias del acuerdo no vuelve a rebajarla
    expect((await subsStore.list({ companyId })).map((s) => s.id)).toEqual([sub.id]);
    expect(await licences.ensure(sub.id, A, { force: true })).toMatchObject({ status: "applied", changed: 0, pendingSetup: ["email-campaigns"] });
    expect(await statusOf("whatsapp-ai")).toBe("active");
    // Repetir el inicio no cambia nada
    expect(await implementation.start(wa.id, A)).toMatchObject({ status: "started" });
    expect(await licensing.activatePendingSetup(sub.id, "connect-whatsapp-ai", { actor: A })).toMatchObject({ activated: [] });
  });

  it("en una suscripción que no está en prueba la aceptación sigue como antes (sin terminar ni convertir ninguna prueba)", async () => {
    const sub = await subs.create({ companyId, tenantId: TENANT, interval: "month", plan: { productKey: "essential", priceId: P.essential } }, A);
    const { termsId, out } = await acceptOn(sub.id);
    expect(out).toMatchObject({ accepted: true, activated: true });
    const after = await subs.must(sub.id);
    expect(after).toMatchObject({ status: "active", currentPeriodStart: sub.currentPeriodStart, currentPeriodEnd: sub.currentPeriodEnd });
    expect((await subsStore.events(sub.id)).map((e) => e.kind)).not.toContain("trial_ended");
    expect((await termsStore.events({ termsId })).some((e) => e.kind.startsWith("trial_"))).toBe(false);
    expect(await statusOf(ESSENTIAL_CAP)).toBe("active");
    expect(await statusOf("whatsapp-ai")).toBe("pending_setup");
  });

  it("activadas desde el CRM SIN aceptación contractual: sin contrato no hay expediente, así que las licencias quedan activas como siempre", async () => {
    const sub = await subs.create({ companyId, tenantId: TENANT, interval: "month", plan: { productKey: "essential", priceId: P.essential } }, A);
    const draft = await terms.createForSubscription(sub.id, { ...AGREEMENT(), requiresAcceptance: false }, A);
    await terms.activate(draft.id, { expectedRevision: draft.revision, expectedVersion: (await subs.must(sub.id)).version, reason: "Activación desde el CRM" }, A);
    expect(await statusOf("whatsapp-ai")).toBe("active");
    expect(await statusOf("email-campaigns")).toBe("active");
    expect(implStore.rows.filter((o) => o.companyId === companyId)).toHaveLength(0);
  });

  it("aceptadas: el expediente se abre también desde la aplicación de licencias (reintentos), con el contrato del acuerdo", async () => {
    const opened: Array<{ contractId: number | null; productKeys: string[] }> = [];
    licences = new TermsLicences({ auto: true, licensing, capabilities: caps, subscriptions: subs, subscriptionStore: subsStore, termsStore, companyTenant: async () => TENANT, now: () => clock, onPendingSetup: async (i) => void opened.push({ contractId: i.contractId, productKeys: i.productKeys }) });
    // Suscripción ya contratada (sin prueba): la activación del acuerdo aplica las licencias por la vía general
    const sub = await subs.create({ companyId, tenantId: TENANT, interval: "month", plan: { productKey: "essential", priceId: P.essential } }, A);
    const { termsId } = await acceptOn(sub.id);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toEqual({ contractId: (await termsStore.get(termsId))!.contractId, productKeys: ["connect-campaigns", "connect-whatsapp-ai"] });
    // Nada nuevo pendiente: no se vuelve a llamar
    await licences.ensure(sub.id, A, { force: true });
    expect(opened).toHaveLength(1);
  });

  describe("esquema de la empresa incompleto o no comprobable", () => {
    const MISSING = { ready: false, checked: true, missing: [{ migration: "0109_vapi_calls_enlace", what: ["vapi_calls.callOrigin"] }] };
    const startWhatsapp = async () => {
      const { sub } = await trialing();
      await acceptOn(sub.id);
      const wa = implStore.rows.find((o) => o.solutionKey === "connect-whatsapp-ai")!;
      for (const m of await implStore.milestones(wa.id)) if (m.required) await implementation.setMilestoneDone(wa.id, m.id, true, A);
      await implementation.markReady(wa.id, {}, A);
      await implementation.enable(wa.id, A);
      await implementation.communicate(wa.id, A);
      return { sub, wa };
    };
    const notes = async (id: number) => (await implStore.events(id)).filter((e) => e.type === "note").map((e) => e.detail ?? "");

    it("el expediente se inicia, el módulo queda pendiente de preparación técnica con su causa, y el resto sigue operativo", async () => {
      gate["whatsapp-ai"] = MISSING;
      const { sub, wa } = await startWhatsapp();
      const order = (await implStore.get(wa.id))!;
      expect(order.status).toBe("started");
      expect(order.lastError).toMatch(/^Pendiente de preparación técnica: whatsapp-ai/);
      expect(await statusOf("whatsapp-ai")).toBe("pending_setup");
      expect(await statusOf(ESSENTIAL_CAP)).toBe("active");
      expect((await notes(wa.id)).filter((n) => /falta aplicar 0109_vapi_calls_enlace/.test(n))).toHaveLength(1);
      expect((await notes(wa.id)).some((n) => /Licencias activadas/.test(n))).toBe(false);
      // Repetir el inicio sin cambiar nada: ni licencias ni notas ni suscripciones nuevas
      const before = (await implStore.events(wa.id)).length;
      expect(await implementation.start(wa.id, A)).toMatchObject({ status: "started" });
      expect((await implStore.events(wa.id)).length).toBe(before);
      expect((await subsStore.list({ companyId })).map((s) => s.id)).toEqual([sub.id]);
    });

    it("tras aplicar la migración, reintentar activa el módulo una sola vez y limpia el aviso (idempotente)", async () => {
      gate["whatsapp-ai"] = MISSING;
      const { wa } = await startWhatsapp();
      delete gate["whatsapp-ai"];
      const r = await implementation.retryActivation(wa.id, A);
      expect(r.lastError).toBeNull();
      expect(await statusOf("whatsapp-ai")).toBe("active");
      expect((await notes(wa.id)).filter((n) => /Licencias activadas al terminar la implantación: whatsapp-ai/.test(n))).toHaveLength(1);
      const before = (await implStore.events(wa.id)).length;
      await implementation.retryActivation(wa.id, A);
      await implementation.start(wa.id, A);
      expect((await implStore.events(wa.id)).length).toBe(before);
      expect((await caps.list(TENANT)).filter((g) => g.capabilityId === "whatsapp-ai")).toHaveLength(1);
    });

    it("sin poder comprobar el esquema tampoco se declara operativo, y se dice", async () => {
      gate["whatsapp-ai"] = { ready: false, checked: false, missing: [] };
      const { wa } = await startWhatsapp();
      expect(await statusOf("whatsapp-ai")).toBe("pending_setup");
      expect((await notes(wa.id)).some((n) => /no se pudo comprobar el esquema/.test(n))).toBe(true);
      expect((await implStore.get(wa.id))!.lastError).toMatch(/Pendiente de preparación técnica/);
    });

    it("un expediente que no está iniciado no admite el reintento", async () => {
      const { sub } = await trialing();
      await acceptOn(sub.id);
      const wa = implStore.rows.find((o) => o.solutionKey === "connect-whatsapp-ai")!;
      await expect(implementation.retryActivation(wa.id, A)).rejects.toMatchObject({ code: "invalid_state" });
    });
  });

  it("un expediente de implantación ya en curso sin suscripción pasa a ser el de esta contratación (al iniciarse activa sus licencias)", async () => {
    const pre = await implStore.create({ companyId, opportunityId: null, leadRequestId: null, solutionKey: "connect-whatsapp-ai", solutionName: "Elephant WhatsApp AI", requestSnapshot: { source: "panel" }, assigneeId: null, assigneeName: null, queue: "implantacion", createdBy: A, createdAt: clock });
    await implStore.update(pre.id, pre.version, { status: "ready" }, clock);
    const { sub } = await trialing();
    await acceptOn(sub.id);
    const linked = (await implStore.get(pre.id))!;
    expect(linked).toMatchObject({ status: "ready", subscriptionId: sub.id });
    expect((linked.requestSnapshot as { source?: string }).source).toBe("paid");
    expect(implStore.rows.filter((o) => o.solutionKey === "connect-whatsapp-ai")).toHaveLength(1);
    await implementation.enable(pre.id, A);
    expect(await implementation.communicate(pre.id, A)).toMatchObject({ status: "started", subscriptionId: sub.id });
    expect(await statusOf("whatsapp-ai")).toBe("active");
  });

  it("prueba suspendida por el equipo: la aceptación consta, pero la prueba no se termina ni se convierte (queda anotado)", async () => {
    const { sub, trial } = await trialing();
    await trials.suspend(trial.id, trial.version, "Revisión del equipo", A);
    const { termsId, out } = await acceptOn(sub.id);
    expect(out).toMatchObject({ accepted: true });
    expect((await subs.must(sub.id)).status).toBe("trialing");
    expect((await trialStore.get(trial.id))!.state).toBe("suspended");
    expect((await termsStore.events({ termsId })).find((e) => e.kind === "trial_kept")).toMatchObject({ syncResult: "skipped" });
  });

  it("activar licencias pendientes de una suscripción sin plataforma no falla: no hay nada que activar", async () => {
    const sub = await subs.create({ companyId, interval: "month", plan: { productKey: "essential", priceId: P.essential } } as never, A);
    expect(await licensing.activatePendingSetup(sub.id, "connect-whatsapp-ai", { actor: A })).toEqual({ tenantId: null, activated: [], blocked: [] });
  });

  it("solo los productos Connect de contratación asistida abren expediente (ni el plan, ni los directos, ni las ampliaciones)", () => {
    expect(assistedConnectKeys(["essential", "connect-whatsapp-ai", "connect-people", "addon-user-essential", "connect-whatsapp-ai"])).toEqual(["connect-whatsapp-ai"]);
  });
});

describe("condiciones aceptadas durante la prueba con entrada en vigor al terminarla (21/11/2026)", () => {
  const AT_END = (trialEnd: number): TermsInput => ({ ...AGREEMENT(), effectiveFrom: trialEnd });

  it("aceptar NO adelanta nada; al llegar el instante pactado la prueba termina con el periodo de pago empezando ahí, se convierte y se aplican las licencias", async () => {
    const { sub, trial } = await trialing();
    const trialEnd = sub.trialEnd!;
    const draft = await terms.createForSubscription(sub.id, AT_END(trialEnd), A);
    const sent = await acceptance.request(draft.id, { signer: { name: "Marta Prueba", email: "marta@cliente-prueba.example" }, expectedRevision: draft.revision }, A);
    const out = await acceptance.accept(sent.url.split("token=")[1], { name: "Marta Prueba", accept: true }, { ip: null, userAgent: "navegador-de-prueba" });
    expect(out).toMatchObject({ accepted: true });

    // Aceptada y programada: la suscripción SIGUE en prueba; sus licencias, las de la prueba hasta su fin exacto
    expect(await subs.must(sub.id)).toMatchObject({ status: "trialing", trialEnd });
    expect((await termsStore.get(draft.id))!).toMatchObject({ status: "scheduled", acceptanceStatus: "accepted" });
    expect((await grant(ESSENTIAL_CAP))!.validUntil).toBe(trialEnd);
    expect(await grant("whatsapp-ai")).toBeNull();
    expect((await termsStore.events({ termsId: draft.id })).find((e) => e.kind === "trial_kept")).toBeTruthy();
    expect((await trialStore.get(trial.id))!.state).toBe("active");
    // Antes del instante, la tarea no hace nada
    clock = trialEnd - 1;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 0 });
    expect((await subs.must(sub.id)).status).toBe("trialing");

    // Llega el instante (la tarea corre unos minutos tarde): el periodo de pago empieza EXACTAMENTE en el fin de la prueba
    clock = trialEnd + 7 * 60_000;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 1 });
    const after = await subs.must(sub.id);
    expect(after).toMatchObject({ status: "active", trialEnd: null, currentPeriodStart: trialEnd });
    expect(await trialStore.get(trial.id)).toMatchObject({ state: "converted", convertedSubscriptionId: sub.id });
    expect(await grant(ESSENTIAL_CAP)).toMatchObject({ status: "active", validUntil: null, source: `subscription:${sub.id}` });
    expect(await grant("whatsapp-ai")).toMatchObject({ status: "pending_setup" });
    expect((await termsStore.events({ termsId: draft.id })).filter((e) => e.kind === "trial_ended")).toHaveLength(1);
    // Idempotente
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 0 });
    expect((await subs.must(sub.id)).currentPeriodStart).toBe(trialEnd);
  });

  it("unas condiciones aceptadas pero NO vigentes aún (fecha posterior al fin de la prueba) no concluyen la prueba", async () => {
    const { sub } = await trialing();
    const later = sub.trialEnd! + 10 * DAY;
    const draft = await terms.createForSubscription(sub.id, AT_END(later), A);
    const sent = await acceptance.request(draft.id, { signer: { name: "Marta Prueba", email: "marta@cliente-prueba.example" }, expectedRevision: draft.revision }, A);
    await acceptance.accept(sent.url.split("token=")[1], { name: "Marta Prueba", accept: true }, { ip: null, userAgent: "navegador-de-prueba" });
    clock = sub.trialEnd! + 5 * DAY;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 0 });
    expect((await subs.must(sub.id)).status).toBe("trialing");
    clock = later + 1000;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 1 });
    expect((await subs.must(sub.id))).toMatchObject({ status: "active", currentPeriodStart: later });
  });

  it("acuerdo en vigor ANTES del fin de la prueba (caso Quantum): la prueba se mantiene hasta su fin exacto y entonces concluye con el periodo de pago desde ese instante; el acuerdo no cambia", async () => {
    const { sub, trial } = await trialing();
    const early = sub.trialEnd! - 3 * DAY;
    const draft = await terms.createForSubscription(sub.id, AT_END(early), A);
    const sent = await acceptance.request(draft.id, { signer: { name: "Marta Prueba", email: "marta@cliente-prueba.example" }, expectedRevision: draft.revision }, A);
    await acceptance.accept(sent.url.split("token=")[1], { name: "Marta Prueba", accept: true }, { ip: null, userAgent: "navegador-de-prueba" });
    const accepted = JSON.stringify(await termsStore.get(draft.id));
    expect((await subs.must(sub.id)).status).toBe("trialing");
    // Con el acuerdo ya vigente pero la prueba sin terminar, no se concluye (varias veces, sin ruido en el historial)
    clock = early + DAY;
    for (let i = 0; i < 3; i++) expect(await acceptance.concludeDue()).toMatchObject({ concluded: 0 });
    expect((await subs.must(sub.id)).status).toBe("trialing");
    expect((await grant(ESSENTIAL_CAP))!.validUntil).toBe(sub.trialEnd);
    const ev = await termsStore.events({ termsId: draft.id });
    expect(ev.filter((e) => e.kind === "trial_kept")).toHaveLength(1);
    expect(ev.some((e) => e.kind === "trial_due_skipped")).toBe(false);
    // En el instante exacto del fin de la prueba
    clock = sub.trialEnd!;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 1 });
    expect(await subs.must(sub.id)).toMatchObject({ status: "active", trialEnd: null, currentPeriodStart: sub.trialEnd });
    expect(await trialStore.get(trial.id)).toMatchObject({ state: "converted" });
    expect(await grant("whatsapp-ai")).toMatchObject({ status: "pending_setup" });
    // El acuerdo histórico queda intacto (condiciones y fechas); solo cambia cuándo termina la prueba
    const after = (await termsStore.get(draft.id))!;
    expect(after.effectiveFrom).toBe(early);
    expect(after.status).toBe("scheduled");
    expect(JSON.parse(accepted).lines).toEqual(JSON.parse(JSON.stringify(after.lines)));
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 0 });
  });

  it("si la prueba se amplía después de aceptar, el inicio es el NUEVO fin de la prueba (nunca antes)", async () => {
    const { sub } = await trialing();
    const draft = await terms.createForSubscription(sub.id, AT_END(sub.trialEnd!), A);
    const sent = await acceptance.request(draft.id, { signer: { name: "Marta Prueba", email: "marta@cliente-prueba.example" }, expectedRevision: draft.revision }, A);
    await acceptance.accept(sent.url.split("token=")[1], { name: "Marta Prueba", accept: true }, { ip: null, userAgent: "navegador-de-prueba" });
    const newEnd = sub.trialEnd! + 7 * DAY;
    await subs.setTrialEnd(sub.id, { trialEnd: newEnd, reason: "ampliación" }, (await subs.must(sub.id)).version, A);
    clock = sub.trialEnd! + DAY;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 0 });
    expect((await subs.must(sub.id)).status).toBe("trialing");
    clock = newEnd + 60_000;
    expect(await acceptance.concludeDue()).toMatchObject({ concluded: 1 });
    expect(await subs.must(sub.id)).toMatchObject({ status: "active", currentPeriodStart: newEnd });
  });
});

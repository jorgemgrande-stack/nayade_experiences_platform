/**
 * Elephant Connect · Comunicaciones: qué concede de verdad cada contratación (Dirección, 25/12/2026). Voice = centralita (phone);
 * Reception AI = IA de voz; WhatsApp AI = su propia licencia. Los derechos históricos de Voice (voice-ai) no se retiran.
 * Catálogo oficial en memoria; datos sintéticos, sin compras ni cobros.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { BUILTIN_MODULES } from "../_core/modules/builtin";
import { MemoryCommercialEventLog } from "../commercialEvents/log";
import type { CommercialEvent } from "../commercialEvents/types";
import { seedElephantSource } from "../catalog/seed";
import { quoteCatalogFromSite } from "../catalog/snapshot";
import { CrmService } from "../crm/service";
import { MemoryCrmStore } from "../crm/store";
import { LicensingService } from "./service";
import { NotificationDispatcher } from "../notifications/dispatcher";
import { catalogFromWebStore, type CrmPort } from "../subscriptions/ports";
import { addMonthsUTC } from "../subscriptions/pricing";
import { SubscriptionService } from "../subscriptions/service";
import { MemorySubscriptionStore } from "../subscriptions/store";
import { WebAdminService } from "../web/service";
import { MemoryWebStore } from "../web/store";

const A = "operator:ana";
const NEW_ERA = Date.UTC(2027, 0, 15, 10);
const T0 = Date.UTC(2026, 0, 15, 10);
const DAY = 86_400_000;
const month = (n: number) => addMonthsUTC(T0, n, 15);

let clock: number;
let web: WebAdminService;
let webStore: MemoryWebStore;
let store: MemorySubscriptionStore;
let subs: SubscriptionService;
let caps: MemoryCapabilityStore;
let log: MemoryCommercialEventLog;
let licensing: LicensingService;

async function priceOf(key: string, kind: "monthly" | "yearly" = "monthly") {
  const e = (await webStore.getEntry("product", key))!;
  return (await webStore.listPrices(e.id)).find((p) => p.status === "approved" && p.kind === kind)!.id;
}
/** Solo en el catálogo en memoria de la prueba: lo marca contratable. */
async function enable(key: string) {
  const e = (await webStore.getEntry("product", key))!;
  const d = e.draft as Record<string, unknown> & { catalog: Record<string, unknown> };
  const saved = await web.save("product", key, { draft: { ...d, technicalStatus: "partial", catalog: { ...d.catalog, commercialStatus: "on_request" } }, expectedVersion: e.draftVersion }, A);
  await web.publish("product", key, saved.draftVersion, A);
}

beforeEach(async () => {
  clock = T0;
  webStore = new MemoryWebStore();
  web = new WebAdminService({ store: webStore, refs: { moduleIds: BUILTIN_MODULES.map((m) => m.id), planIds: () => null }, now: () => clock });
  await seedElephantSource(web, webStore);
  for (const k of ["connect-whatsapp-ai", "connect-voice", "connect-reception-ai"]) await enable(k);
  const crm: CrmPort = {
    company: async (id) => (id === 1 ? { id: 1, name: "Acme" } : null),
    contract: async (id) => (id === 10 ? { id: 10, reference: "CT-2026-000010", companyId: 1, status: "signed", amountCents: null, currency: "EUR", billingInterval: "year", tenantId: "acme", configuration: null } : null),
  };
  store = new MemorySubscriptionStore();
  caps = new MemoryCapabilityStore();
  log = new MemoryCommercialEventLog("test");
  subs = new SubscriptionService({ store, catalog: catalogFromWebStore(webStore), crm, now: () => clock });
  licensing = new LicensingService({ capabilities: caps, subscriptions: store, crm, catalog: async () => quoteCatalogFromSite(await web.site("published")), now: () => clock, events: log });
});

const create = async (addons: string[]) =>
  subs.create(
    {
      companyId: 1,
      contractId: 10,
      interval: "year",
      plan: { productKey: "essential", priceId: await priceOf("essential", "yearly") },
      addons: await Promise.all(addons.map(async (k) => ({ productKey: k, priceId: await priceOf(k) }))),
    } as never,
    A,
  );
const version = async (id: number) => (await subs.must(id)).version;
const itemOf = async (id: number, key: string) => (await subs.detail(id)).items.find((i) => i.productKey === key && i.effectiveTo === null)!;
const removals = async () => (await log.list({ types: ["subscription.module_removal_effective"] })) as CommercialEvent[];


const held = async () => (await caps.list("acme")).filter((g) => g.status !== "cancelled").map((g) => g.capabilityId).filter((c) => ["phone", "voice-ai", "reception-ai", "whatsapp-ai"].includes(c)).sort();

describe("concesiones de Voice, Reception AI y WhatsApp AI", () => {
  it("una contratación NUEVA de Voice concede la centralita (phone) y no la IA de voz", async () => {
    clock = NEW_ERA;
    const s = await create(["connect-voice"]);
    await licensing.apply(s.id, { activate: true, actor: A });
    expect(await held()).toEqual(["phone"]);
  });
  it("una contratación anterior de Voice conserva voice-ai, también al sincronizar de nuevo más tarde", async () => {
    const s = await create(["connect-voice"]);
    await licensing.apply(s.id, { activate: true, actor: A });
    expect(await held()).toEqual(["voice-ai"]);
    clock = NEW_ERA;
    const r = await licensing.apply(s.id, { activate: true, actor: A });
    expect(r.applied.filter((e) => e.toStatus === "cancelled")).toEqual([]);
    expect(await held()).toEqual(["voice-ai"]);
  });
  it("Reception AI y WhatsApp AI nuevas conceden solo lo suyo", async () => {
    clock = NEW_ERA;
    const r = await create(["connect-reception-ai"]);
    await licensing.apply(r.id, { activate: true, actor: A });
    expect(await held()).toEqual(["reception-ai"]);
  });
  it("WhatsApp AI nueva concede solo whatsapp-ai", async () => {
    clock = NEW_ERA;
    const w = await create(["connect-whatsapp-ai"]);
    await licensing.apply(w.id, { activate: true, actor: A });
    expect(await held()).toEqual(["whatsapp-ai"]);
  });
  it("los tres a la vez: cada licencia es independiente", async () => {
    clock = NEW_ERA;
    const s = await create(["connect-voice", "connect-reception-ai", "connect-whatsapp-ai"]);
    await licensing.apply(s.id, { activate: true, actor: A });
    expect(await held()).toEqual(["phone", "reception-ai", "whatsapp-ai"]);
  });
});

import { adjustCommsCapabilities, COMMS_SPLIT_CUTOFF_MS, continuesHistoricVoice, effectiveProductCapabilities, isHistoricVoice, possibleCommsCapabilities } from "./commsGrants";

describe("regla de correspondencia (unidad)", () => {
  const ctx = (o: Partial<{ effectiveFrom: number; historicSubscription: boolean; holdsVoiceAi: boolean }> = {}) => ({ productKey: "connect-voice", effectiveFrom: COMMS_SPLIT_CUTOFF_MS + 1, historicSubscription: false, holdsVoiceAi: false, ...o });
  it("el catálogo de una Voice nueva concede phone y nunca voice-ai, venga como venga el catálogo guardado", () => {
    expect(effectiveProductCapabilities("connect-voice", ["voice-ai"])).toEqual(["phone"]);
    expect(effectiveProductCapabilities("connect-voice", ["phone"])).toEqual(["phone"]);
    expect(effectiveProductCapabilities("connect-reception-ai", ["reception-ai"])).toEqual(["reception-ai"]);
    expect(effectiveProductCapabilities("connect-whatsapp-ai", ["whatsapp-ai"])).toEqual(["whatsapp-ai"]);
  });
  it("histórico = partida anterior al corte, renovación/cambio/reactivación de un contrato histórico, o voice-ai ya concedida por el mismo origen", () => {
    expect(isHistoricVoice(ctx())).toBe(false);
    expect(isHistoricVoice(ctx({ effectiveFrom: COMMS_SPLIT_CUTOFF_MS - 1 }))).toBe(true);
    expect(isHistoricVoice(ctx({ historicSubscription: true }))).toBe(true);
    expect(isHistoricVoice(ctx({ holdsVoiceAi: true }))).toBe(true);
  });
  it("el corte es anterior a la publicación: una contratación de hoy tras la publicación no es histórica", () => {
    expect(COMMS_SPLIT_CUTOFF_MS).toBeLessThan(Date.parse("2026-12-25T16:00:00Z"));
  });
  it("continuidad: renovación o cambio de plan sin hueco conserva el derecho; tras una cancelación (hueco) la contratación es nueva", () => {
    const D = 86_400_000;
    const old = { productKey: "connect-voice", effectiveFrom: COMMS_SPLIT_CUTOFF_MS - 30 * D, effectiveTo: COMMS_SPLIT_CUTOFF_MS + 5 * D };
    const renewal = { productKey: "connect-voice", effectiveFrom: COMMS_SPLIT_CUTOFF_MS + 5 * D, effectiveTo: null };
    const afterGap = { productKey: "connect-voice", effectiveFrom: COMMS_SPLIT_CUTOFF_MS + 40 * D, effectiveTo: null };
    expect(continuesHistoricVoice([old, renewal], renewal)).toBe(true);
    expect(continuesHistoricVoice([old, renewal, afterGap], renewal)).toBe(true);
    expect(continuesHistoricVoice([old, afterGap], afterGap)).toBe(false);
    expect(continuesHistoricVoice([afterGap], afterGap)).toBe(false);
    // una partida de otro producto no cuenta
    expect(continuesHistoricVoice([{ ...old, productKey: "connect-whatsapp-ai" }, renewal], renewal)).toBe(false);
  });
  it("un contrato histórico recibe voice-ai en lugar de phone; uno nuevo, phone; otros productos no cambian", () => {
    expect([...adjustCommsCapabilities(new Set(["phone"]), ctx({ holdsVoiceAi: true }))]).toEqual(["voice-ai"]);
    expect([...adjustCommsCapabilities(new Set(["phone"]), ctx())]).toEqual(["phone"]);
    expect([...adjustCommsCapabilities(new Set(["whatsapp-ai"]), { ...ctx({ holdsVoiceAi: true }), productKey: "connect-whatsapp-ai" })]).toEqual(["whatsapp-ai"]);
  });
  it("para activar o retirar se consideran las dos posibles de Voice", () => {
    expect([...possibleCommsCapabilities("connect-voice", new Set(["phone"]))].sort()).toEqual(["phone", "voice-ai"]);
  });
});

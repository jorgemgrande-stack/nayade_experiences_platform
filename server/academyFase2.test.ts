/**
 * Elephant Academy transversal · Fase 2 (licencias y Marketplace), SIN precios, compra, Stripe ni guardas encendidas.
 * Datos sintéticos y dobles en memoria: ninguna base, ninguna empresa real.
 * Casos de la matriz de la Fase 1 (§12) que cubre: 1, 2, 3, 4, 6, 7, 10, 12, 13, 14, 15.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ModuleRegistry } from "./_core/modules/registry";
import { MemoryEntitlementStore, ModuleAccess } from "./_core/modules/entitlements";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { capabilityGrantsModule } from "./_core/modules/runtime";
import { TRPC_ROUTER_CAPABILITIES } from "./_core/capabilities/routeGuard";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { _resetCapabilityAccessForTests, configureCapabilityAccess } from "./_core/capabilities/access";
import type { CapabilityGrant } from "./_core/capabilities/model";
import { CAPABILITY_IDS, capability } from "./catalog/capabilities";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { alreadyHeld } from "./licensing/heldCapabilities";
import { buildConnectCatalog } from "./connectMarketplace";
import { connectAction, checkoutViaFor, INCLUDED_IN_PLAN_PRODUCTS } from "../shared/connectMarketplace";
import { runWithTenant } from "./_core/tenant";
import type { PanelCatalogItemView } from "./panelModules";

const NOW = Date.UTC(2026, 10, 29, 12);
const academy = PRODUCTS.find((p) => p.key === "connect-academy")!;

const grant = (tenantId: string, o: Partial<CapabilityGrant> = {}): CapabilityGrant => ({ tenantId, capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:1", updatedAt: NOW, updatedBy: "test", ...o });

/** Ficha del canal tal como la publicaría el catálogo central (sin precio, «Próximamente»). */
const channelItem = (o: Partial<PanelCatalogItemView & { activation: unknown }> = {}) => ({
  key: "connect-academy",
  name: "Elephant Academy",
  family: "connect",
  kind: "module" as const,
  metric: null,
  step: null,
  commercialStatus: "coming_soon" as const,
  capabilities: ["learning"],
  monthly: null,
  purchasable: false,
  ...o,
});
const catalogOf = (...items: ReturnType<typeof channelItem>[]) => ({ items });
const card = (grants: CapabilityGrant[], o: { activation?: unknown; plan?: string; licensedModules?: string[]; item?: Partial<PanelCatalogItemView> } = {}) =>
  buildConnectCatalog(catalogOf(channelItem({ ...(o.item ?? {}), ...(o.activation !== undefined ? { activation: o.activation } : {}) })), grants, NOW, o.plan ?? "business", () => null, { enforcing: true, licensedModules: o.licensedModules })[0];

function moduleAccess(entitlements: MemoryEntitlementStore, caps: MemoryCapabilityStore) {
  configureCapabilityAccess(caps);
  const reg = new ModuleRegistry("1.0.0");
  BUILTIN_MODULES.forEach((m) => reg.register(m));
  return new ModuleAccess(reg, entitlements, { hasCapability: capabilityGrantsModule });
}

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
});
afterEach(() => {
  delete process.env.TENANT_MODE;
  _resetCapabilityAccessForTests();
});

describe("2A · una sola definición técnica: capacidad `learning` = módulo `learning`", () => {
  it("la capacidad existe en el registro y el manifiesto la enlaza; sigue siendo el mismo id de módulo", () => {
    expect(CAPABILITY_IDS).toContain("learning");
    expect(capability("learning")?.name).toBe("Elephant Academy");
    const m = BUILTIN_MODULES.find((x) => x.id === "learning")!;
    expect(m.capability).toBe("learning");
    expect(m.name).toBe("Elephant Academy");
    const r = new ModuleRegistry("1.0.0");
    BUILTIN_MODULES.forEach((x) => r.register(x));
    expect(() => r.validate()).not.toThrow();
  });

  it("NO se mapea en la guarda de capacidades de tRPC (condición para que Quantum no cambie)", () => {
    expect(Object.values(TRPC_ROUTER_CAPABILITIES)).not.toContain("learning");
    expect(Object.keys(TRPC_ROUTER_CAPABILITIES)).not.toContain("learning");
  });

  it("caso 1 · Connect sin Academy: ni módulo ni capacidad, no disponible", async () => {
    const access = moduleAccess(new MemoryEntitlementStore(), new MemoryCapabilityStore());
    await runWithTenant("conn-sin", async () => expect(await access.isModuleAvailable("learning")).toBe(false));
  });

  it("caso 2 · Connect con Academy como complemento (capacidad activa de una suscripción): módulo disponible", async () => {
    const caps = new MemoryCapabilityStore();
    await caps.apply("conn-con", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:7" }], { actor: "t", reason: "t", now: NOW });
    const access = moduleAccess(new MemoryEntitlementStore(), caps);
    await runWithTenant("conn-con", async () => expect(await access.isModuleAvailable("learning")).toBe(true));
  });

  it("caso 3 · Net con Academy incluida: la misma capacidad `learning` concedida por la suscripción de Net abre el módulo", async () => {
    const caps = new MemoryCapabilityStore();
    await caps.apply("net-con", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:net-9" }, { capabilityId: "hotel-net", siteId: "", status: "active", validUntil: null, source: "subscription:net-9" }], { actor: "t", reason: "t", now: NOW });
    const access = moduleAccess(new MemoryEntitlementStore(), caps);
    await runWithTenant("net-con", async () => expect(await access.isModuleAvailable("learning")).toBe(true));
  });

  it("caso 4 · condiciones personalizadas: una partida de catálogo concede la capacidad `learning` (origen subscription:<id>); retirada, se cierra", async () => {
    const caps = new MemoryCapabilityStore();
    const access = moduleAccess(new MemoryEntitlementStore(), caps);
    await caps.apply("pers", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:acuerdo-3" }], { actor: "t", reason: "t", now: NOW });
    await runWithTenant("pers", async () => expect(await access.isModuleAvailable("learning")).toBe(true));
    await caps.apply("pers", [{ capabilityId: "learning", siteId: "", status: "cancelled", validUntil: null, source: "subscription:acuerdo-3" }], { actor: "t", reason: "t", now: NOW });
    const fresh = moduleAccess(new MemoryEntitlementStore(), caps);
    await runWithTenant("pers", async () => expect(await fresh.isModuleAvailable("learning")).toBe(false));
  });

  it("caso 6 · suspendida: la capacidad suspendida no concede el módulo", async () => {
    const caps = new MemoryCapabilityStore();
    await caps.apply("susp", [{ capabilityId: "learning", siteId: "", status: "suspended", validUntil: null, source: "subscription:7" }], { actor: "t", reason: "t", now: NOW });
    const access = moduleAccess(new MemoryEntitlementStore(), caps);
    await runWithTenant("susp", async () => expect(await access.isModuleAvailable("learning")).toBe(false));
  });

  it("caso 10 · aislamiento: la licencia (capacidad o módulo) de una empresa no abre otra", async () => {
    const caps = new MemoryCapabilityStore();
    await caps.apply("emp-a", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:1" }], { actor: "t", reason: "t", now: NOW });
    const ents = new MemoryEntitlementStore();
    ents.grant({ tenantId: "emp-c", moduleId: "learning", validUntil: null, source: "operator" });
    const access = moduleAccess(ents, caps);
    await runWithTenant("emp-a", async () => expect(await access.isModuleAvailable("learning")).toBe(true));
    await runWithTenant("emp-b", async () => expect(await access.isModuleAvailable("learning")).toBe(false));
    await runWithTenant("emp-c", async () => expect(await access.isModuleAvailable("learning")).toBe(true));
    await runWithTenant("emp-d", async () => expect(await access.isModuleAvailable("learning")).toBe(false));
  });

  it("caso 12 · Quantum sin regresión: la fila de módulo del operador sigue abriendo `learning` sin capacidad, con y sin el puente", async () => {
    const ents = new MemoryEntitlementStore();
    ents.grant({ tenantId: "quantum", moduleId: "learning", validUntil: null, source: "operator" });
    const reg = new ModuleRegistry("1.0.0");
    BUILTIN_MODULES.forEach((m) => reg.register(m));
    const sinPuente = new ModuleAccess(reg, ents);
    const conPuente = moduleAccess(ents, new MemoryCapabilityStore());
    for (const a of [sinPuente, conPuente]) {
      await runWithTenant("quantum", async () => expect(await a.isModuleAvailable("learning")).toBe(true));
      await runWithTenant("quantum", async () => expect((await a.activeModules()).includes("learning")).toBe(true));
    }
    // y una fila revocada o caducada no la abre por capacidad inexistente
    ents.revoke("quantum", "learning");
    const tras = moduleAccess(ents, new MemoryCapabilityStore());
    await runWithTenant("quantum", async () => expect(await tras.isModuleAvailable("learning")).toBe(false));
  });
});

describe("2C · ficha «Elephant Academy» en la semilla: Próximamente, sin precio ni compra", () => {
  it("caso 15 · sin precio, sin Price, sin venta en línea: una sola definición con la capacidad `learning`", () => {
    expect(academy.family).toBe("connect");
    expect(academy.prices).toEqual([]);
    expect(academy.draft.catalog.commercialStatus).toBe("coming_soon");
    expect(academy.draft.catalog.capabilities).toEqual(["learning"]);
    expect(academy.draft.catalog.addonFor).toBeNull();
    expect(academy.draft.activation).toEqual({ kind: "module", ref: "learning" });
    // no hay ningún otro producto que conceda la misma capacidad (una sola definición para Connect y Net)
    expect(PRODUCTS.filter((p) => p.draft.catalog.capabilities.includes("learning")).map((p) => p.key)).toEqual(["connect-academy"]);
    // compatible con los planes Core sobre los que se suman Connect y Net
    expect(academy.draft.compatibleWith).toEqual(["essential", "business", "enterprise"]);
  });

  it("los textos no prometen lo que no existe (precio, certificados, SCORM, límites)", () => {
    const txt = JSON.stringify(academy.draft).toLowerCase();
    expect(txt).not.toMatch(/€|\beur\b|certificad(o|os) de|scorm(?! \()/);
    expect(academy.draft.description).toContain("cursos");
    expect(academy.draft.description).toContain("alumnos");
  });

  it("caso 13 · el marketplace muestra Próximamente y NINGÚN botón de compra", () => {
    const c = card([]);
    expect(c.state).toBe("coming_soon");
    expect(c.includedInPlan).toBe(false);
    expect(c.purchasable).toBe(false);
    expect(c.checkoutVia).toBeNull();
    for (const canPurchase of [true, false]) {
      const a = connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase, interestEnabled: false });
      expect(["purchase", "convert", "expand", "request"]).not.toContain(a);
    }
    expect(checkoutViaFor({ kind: c.kind, state: c.state, purchasable: c.purchasable }, { purchaseBlock: null, conversionEnabled: true, conversionPlan: "business" })).toBeNull();
    // con el canal de solicitudes solo «Me interesa»
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: false, canPurchase: true, interestEnabled: true })).toBe("interest");
  });

  it("con la semilla (sin ficha del canal) la tarjeta usa los textos reales y sigue en Próximamente", () => {
    const c = card([]);
    expect(c.contentSource).toBe("seed");
    expect(c.tagline).toContain("academia online");
    expect(c.includes.length).toBeGreaterThan(0);
    expect(c.prices).toEqual([]);
  });
});

describe("2C · «Incluido en tu plan» y sin oferta duplicada", () => {
  it("lista cerrada: solo Academy cambia de etiqueta; el resto de productos conserva «Contratado»", () => {
    expect(INCLUDED_IN_PLAN_PRODUCTS).toEqual(["connect-academy"]);
    const otro = buildConnectCatalog(
      { items: [{ ...channelItem(), key: "connect-people", name: "People", capabilities: ["people-hr"], commercialStatus: "on_request" }] },
      [grant("t", { capabilityId: "people-hr" })],
      NOW,
      "business",
      () => null,
      { enforcing: true },
    )[0];
    expect(otro.state).toBe("active");
    expect(otro.includedInPlan).toBe(false);
  });

  it("casos 3 y 4 · capacidad activa sin pedido propio (plan Net o condiciones personalizadas): «Incluido en tu plan», sin compra", () => {
    const c = card([grant("t", { source: "subscription:net-9" })], { activation: { state: "none" } });
    expect(c.state).toBe("active");
    expect(c.includedInPlan).toBe(true);
    expect(c.reasons.join(" ")).toContain("ya está incluido en tu plan");
    expect(c.purchasable).toBe(false);
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true, interestEnabled: true })).toBe("none");
  });

  it("caso 2 · complemento comprado (pedido propio activo): se muestra «Contratado», no «Incluido»", () => {
    const c = card([grant("t")], { activation: { state: "active" } });
    expect(c.state).toBe("active");
    expect(c.includedInPlan).toBe(false);
  });

  it("sin dato de activación del canal (falla la lectura): estado prudente «Contratado», nunca una oferta", () => {
    const c = card([grant("t")], { activation: null });
    expect(c.state).toBe("active");
    expect(c.includedInPlan).toBe(false);
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true })).toBe("none");
  });

  it("caso 12 (Quantum) · licencia de módulo del equipo sin capacidad: «Incluido en tu plan» y sin Próximamente ni oferta", () => {
    const c = card([], { licensedModules: ["learning"], item: { capabilities: ["learning"] } });
    expect(c.state).toBe("active");
    expect(c.includedInPlan).toBe(true);
    expect(c.reasons.join(" ")).toContain("incluido");
    expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true, interestEnabled: true })).toBe("none");
    // sin licencia de módulo sigue Próximamente
    expect(card([], { licensedModules: [] }).state).toBe("coming_soon");
  });

  it("licencia de módulo con la fila de otra empresa: la lista de módulos es por empresa, no concede a quien no la tiene", () => {
    expect(card([], { licensedModules: ["hotel"] }).state).toBe("coming_soon");
  });

  it("caso 6 · suspendida: incidencia (contactar), nunca «Incluido» ni oferta de compra; solo lectura, igual", () => {
    for (const status of ["suspended", "read_only"] as const) {
      const c = card([grant("t", { status })], { activation: { state: "none" }, licensedModules: ["learning"] });
      expect(c.state).toBe("incident");
      expect(c.includedInPlan).toBe(false);
      expect(connectAction({ state: c.state, kind: c.kind, purchasable: c.purchasable, canPurchase: true })).toBe("contact");
    }
  });
});

describe("casos 7 y 14 · sin dobles suscripciones ni cobros", () => {
  const catalog = { product: async (key: string) => (key === "connect-academy" ? ({ key, name: "Elephant Academy", capabilities: ["learning"] } as never) : null) };
  const NOWMS = NOW;
  it("si el plan, un acuerdo o el equipo ya conceden `learning`, el complemento no se vende (alreadyHeld)", async () => {
    for (const source of ["subscription:net-9", "subscription:acuerdo-3", "operator"]) {
      const store = new MemoryCapabilityStore();
      await store.apply("t1", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source }], { actor: "t", reason: "t", now: NOWMS });
      const held = await alreadyHeld({ capabilities: store, catalog }, "t1", ["connect-academy"], { now: NOWMS });
      expect(held.map((h) => h.key)).toEqual(["connect-academy"]);
    }
  });

  it("otra empresa con la misma capacidad no bloquea la venta (aislamiento); suspendida o cancelada, tampoco cuenta como tenida", async () => {
    const store = new MemoryCapabilityStore();
    await store.apply("emp-a", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:1" }], { actor: "t", reason: "t", now: NOWMS });
    expect(await alreadyHeld({ capabilities: store, catalog }, "emp-b", ["connect-academy"], { now: NOWMS })).toEqual([]);
    const s2 = new MemoryCapabilityStore();
    await s2.apply("t1", [{ capabilityId: "learning", siteId: "", status: "suspended", validUntil: null, source: "subscription:1" }], { actor: "t", reason: "t", now: NOWMS });
    expect(await alreadyHeld({ capabilities: s2, catalog }, "t1", ["connect-academy"], { now: NOWMS })).toEqual([]);
  });

  it("una empresa con la capacidad en dos orígenes mantiene UNA fila por (empresa, capacidad, sede)", async () => {
    const store = new MemoryCapabilityStore();
    await store.apply("t1", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:1" }], { actor: "t", reason: "t", now: NOWMS });
    await store.apply("t1", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:2" }], { actor: "t", reason: "t", now: NOWMS });
    expect((await store.list("t1")).filter((g) => g.capabilityId === "learning")).toHaveLength(1);
  });
});

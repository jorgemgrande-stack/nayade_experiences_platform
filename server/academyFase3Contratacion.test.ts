/**
 * Elephant Academy transversal · Fase 3 (3C): pruebas del MODELO FUTURO de contratación como complemento, con DATOS SINTÉTICOS.
 *
 * Qué es: fija el comportamiento ACTUAL del motor de licencias (LicensingService, alreadyHeld/saleGuard, ModuleAccess, learningAccess)
 * ante los escenarios del diseño (ACADEMY-FASE3-DISENO-TECNICO.md §8): plan con Academy incluida, plan sin ella, complemento,
 * condiciones personalizadas, doble contratación, ausencia de doble cobro, compatibilidad con Net/Connect y Quantum sin cambios.
 *
 * Qué NO es: no hay código de producción nuevo, ni precios, ni Price de Stripe, ni compra, ni banderas encendidas, ni migraciones, ni
 * permisos asignados. Todo en memoria (MemoryCapabilityStore, MemoryEntitlementStore, almacén de suscripciones simulado): ninguna base,
 * ninguna empresa real, ninguna llamada a Stripe (este fichero no importa nada de Stripe).
 *
 * Las pruebas con «HUECO» describen un límite conocido del motor que la PR 3A del diseño resolvería; fijan lo que pasa HOY para que
 * esa PR lo cambie a sabiendas (no son una aprobación del comportamiento).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ModuleRegistry } from "./_core/modules/registry";
import { MemoryEntitlementStore, ModuleAccess } from "./_core/modules/entitlements";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { capabilityGrantsModule } from "./_core/modules/runtime";
import { learningEnforced } from "./_core/modules/routeGuard";
import { TRPC_ROUTER_CAPABILITIES } from "./_core/capabilities/routeGuard";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { _resetCapabilityAccessForTests, configureCapabilityAccess } from "./_core/capabilities/access";
import { decide, type CapabilityGrant } from "./_core/capabilities/model";
import { runWithTenant } from "./_core/tenant";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import type { QuoteCatalog, QuoteCatalogProduct } from "./catalog/quote";
import { LicensingService } from "./licensing/service";
import { alreadyHeld, saleGuard } from "./licensing/heldCapabilities";
import { learningLicenseAllowsWrite } from "./learningAccess";
import type { Subscription, SubscriptionItem } from "./subscriptions/types";

const NOW = Date.UTC(2026, 10, 30, 12);
const DAY = 86_400_000;

// ───────────────────────── catálogo y suscripciones sintéticos ─────────────────────────
const prod = (o: Partial<QuoteCatalogProduct> & { key: string }): QuoteCatalogProduct => ({
  name: o.key,
  family: "connect",
  technicalStatus: "partial",
  commercialStatus: "on_request",
  capabilities: [],
  inherits: null,
  group: null,
  scope: "company",
  bundleOf: [],
  dependencies: [],
  compatibleWith: [],
  quotas: [],
  addonFor: null,
  thirdPartyCosts: null,
  prices: [],
  ...o,
});
/** Catálogo SINTÉTICO (claves ficticias salvo `connect-academy`, que replica la capacidad de la semilla real). */
const CATALOG: QuoteCatalog = {
  version: "sintetico",
  products: [
    prod({ key: "plan-base", family: "core_plan", capabilities: ["crm-contacts", "admin-panel"] }),
    prod({ key: "plan-base-con-academy", family: "core_plan", capabilities: ["crm-contacts", "admin-panel", "learning"] }),
    prod({ key: "connect-academy", capabilities: ["learning"] }),
    prod({ key: "connect-people", capabilities: ["people-hr"] }),
    prod({ key: "net-hotel", family: "net_module", capabilities: ["hotel-net"] }),
    prod({ key: "net-paquete-con-academy", family: "net_bundle", capabilities: [], bundleOf: ["net-hotel", "connect-academy"] }),
    prod({ key: "linea-a-medida", family: "service", capabilities: [] }),
  ],
};

let nextItem = 1;
const item = (subscriptionId: number, productKey: string, o: Partial<SubscriptionItem> = {}): SubscriptionItem => ({
  id: nextItem++,
  subscriptionId,
  family: "extension",
  productKey,
  productName: productKey,
  activationKind: "module",
  activationRef: null,
  priceId: null,
  priceSource: "catalog",
  priceKind: "monthly",
  unitAmountCents: 0,
  unit: null,
  quantity: 1,
  taxRateBp: 2100,
  taxIncluded: false,
  discount: null,
  effectiveFrom: NOW - 30 * DAY,
  effectiveTo: null,
  createdAt: NOW - 30 * DAY,
  createdBy: "test",
  ...o,
} as SubscriptionItem);

/** Mundo en memoria: suscripciones + partidas + licencias. Ninguna persistencia ni Stripe. */
function world() {
  const caps = new MemoryCapabilityStore();
  const subs = new Map<number, Subscription>();
  const items = new Map<number, SubscriptionItem[]>();
  const licensing = new LicensingService({
    capabilities: caps,
    subscriptions: { get: async (id: number) => subs.get(id) ?? null, items: async (id: number) => items.get(id) ?? [] },
    crm: { company: async () => null, contract: async () => null },
    catalog: async () => CATALOG,
    now: () => NOW,
  });
  const addSub = (id: number, tenantId: string, lines: Array<[string, Partial<SubscriptionItem>?]>, status: Subscription["status"] = "active") => {
    subs.set(id, { id, reference: null, companyId: id, contractId: null, tenantId, status, mode: "shadow", currency: "EUR", interval: "month", pendingInterval: null, startedAt: NOW - 30 * DAY, anchorDay: 1, currentPeriodStart: NOW - 10 * DAY, currentPeriodEnd: NOW + 20 * DAY, trialEnd: null, cancelAt: null, canceledAt: null, version: 1, createdAt: NOW - 30 * DAY, createdBy: "test", updatedAt: null, updatedBy: null } as Subscription);
    items.set(id, lines.map(([k, o]) => item(id, k, o)));
  };
  const apply = (id: number) => licensing.apply(id, { activate: true, actor: "test", reason: "sintetico" });
  const learning = async (tenantId: string) => (await caps.list(tenantId)).filter((g) => g.capabilityId === "learning");
  return { caps, subs, items, licensing, addSub, apply, learning };
}

function moduleAccess(entitlements: MemoryEntitlementStore, caps: MemoryCapabilityStore) {
  configureCapabilityAccess(caps);
  const reg = new ModuleRegistry("1.0.0");
  BUILTIN_MODULES.forEach((m) => reg.register(m));
  return new ModuleAccess(reg, entitlements, { hasCapability: capabilityGrantsModule });
}
const learningOpen = (access: ModuleAccess, tenant: string) => runWithTenant(tenant, () => access.isModuleAvailable("learning"));

/**
 * Invariante de «ausencia de doble cobro» (solo para la prueba; no es código de producción): cuántas partidas CON IMPORTE de
 * suscripciones vivas de una empresa conceden `learning`. El diseño exige que sea como mucho 1.
 */
function paidLinesGrantingLearning(w: ReturnType<typeof world>, tenantId: string): number {
  const byKey = new Map(CATALOG.products.map((p) => [p.key, p]));
  const grants = (key: string, depth = 0): boolean => {
    const p = byKey.get(key);
    if (!p || depth > 5) return false;
    return p.capabilities.includes("learning") || (p.inherits ? grants(p.inherits, depth + 1) : false) || p.bundleOf.some((c) => grants(c, depth + 1));
  };
  let n = 0;
  for (const [id, s] of Array.from(w.subs)) {
    if (s.tenantId !== tenantId || s.status === "canceled") continue;
    for (const it of w.items.get(id) ?? []) if (it.effectiveFrom <= NOW && (it.effectiveTo === null || it.effectiveTo > NOW) && it.unitAmountCents > 0 && grants(it.productKey)) n++;
  }
  return n;
}

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  delete process.env.LEARNING_LICENSE_ENFORCED;
  delete process.env.CAPABILITY_ENFORCEMENT;
});
afterEach(() => {
  delete process.env.TENANT_MODE;
  _resetCapabilityAccessForTests();
});

// ───────────────────────── (a) plan con Academy incluida ─────────────────────────
describe("(a) plan con Academy incluida", () => {
  it("el plan que declara `learning` la concede con origen de SU suscripción; sin partida aparte", async () => {
    const w = world();
    w.addSub(1, "t-a", [["plan-base-con-academy", { family: "core_plan", unitAmountCents: 4900 }]]);
    const r = await w.apply(1);
    expect(r.desired.find((d) => d.capabilityId === "learning")).toEqual({ capabilityId: "learning", grantedBy: ["plan-base-con-academy"] });
    const [g] = await w.learning("t-a");
    expect(g).toMatchObject({ status: "active", source: "subscription:1", siteId: "", validUntil: null });
    expect(await learningOpen(moduleAccess(new MemoryEntitlementStore(), w.caps), "t-a")).toBe(true);
    expect(paidLinesGrantingLearning(w, "t-a")).toBe(1); // la línea del plan; ninguna línea adicional de Academy
  });

  it("incluida como partida `connect-academy` a precio 0 dentro de la misma suscripción: mismo derecho que a precio >0 (el importe no concede)", async () => {
    const a = world();
    a.addSub(1, "t-a", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }], ["connect-academy", { unitAmountCents: 0 }]]);
    const b = world();
    b.addSub(1, "t-a", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }], ["connect-academy", { unitAmountCents: 2900 }]]);
    const [ra, rb] = [await a.apply(1), await b.apply(1)];
    expect(ra.changes).toEqual(rb.changes);
    expect(ra.desired).toEqual(rb.desired);
    expect(paidLinesGrantingLearning(a, "t-a")).toBe(0); // a 0 EUR: trazable en factura, no cobra
    expect(paidLinesGrantingLearning(b, "t-a")).toBe(1);
  });

  it("es idempotente: reaplicar no cambia ni crea eventos nuevos", async () => {
    const w = world();
    w.addSub(1, "t-a", [["plan-base-con-academy", { family: "core_plan" }]]);
    await w.apply(1);
    const n = (await w.caps.events("t-a")).length;
    const again = await w.apply(1);
    expect(again.applied).toEqual([]);
    expect((await w.caps.events("t-a")).length).toBe(n);
  });
});

// ───────────────────────── (b) plan sin Academy ─────────────────────────
describe("(b) plan sin Academy", () => {
  it("no concede `learning`: sin fila, módulo cerrado y sin lectura/escritura de capacidad", async () => {
    const w = world();
    w.addSub(1, "t-b", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }]]);
    const r = await w.apply(1);
    expect(r.desired.map((d) => d.capabilityId)).not.toContain("learning");
    expect(await w.learning("t-b")).toEqual([]);
    expect(await learningOpen(moduleAccess(new MemoryEntitlementStore(), w.caps), "t-b")).toBe(false);
    expect(decide(await w.caps.list("t-b"), "learning", { write: false, now: NOW })).toMatchObject({ allowed: false, status: "not_contracted" });
  });

  it("la semilla real: ningún plan Core concede `learning`; solo `connect-academy` (una sola definición)", () => {
    const owners = PRODUCTS.filter((p) => p.draft.catalog.capabilities.includes("learning")).map((p) => p.key);
    expect(owners).toEqual(["connect-academy"]);
    const plans = PRODUCTS.filter((p) => p.key === "essential" || p.key === "business" || p.key === "enterprise");
    expect(plans).toHaveLength(3);
    for (const p of plans) expect(p.draft.catalog.capabilities).not.toContain("learning");
  });
});

// ───────────────────────── (c) Academy como complemento ─────────────────────────
describe("(c) Academy como complemento", () => {
  it("plan + partida `connect-academy`: concede solo `learning` además del plan; al terminar la partida, se cancela esa fila y el plan sigue", async () => {
    const w = world();
    w.addSub(1, "t-c", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }], ["connect-academy", { unitAmountCents: 2900 }]]);
    const r = await w.apply(1);
    expect(r.changes.map((c) => c.capabilityId).sort()).toEqual(["admin-panel", "crm-contacts", "learning"]);
    const access = moduleAccess(new MemoryEntitlementStore(), w.caps);
    expect(await learningOpen(access, "t-c")).toBe(true);
    // baja del complemento: fin de la partida (ya en el pasado) y reaplicar
    w.items.get(1)![1] = { ...w.items.get(1)![1], effectiveTo: NOW - 1 };
    await w.apply(1);
    expect((await w.learning("t-c"))[0].status).toBe("cancelled");
    expect((await w.caps.list("t-c")).filter((g) => g.capabilityId === "crm-contacts")[0].status).toBe("active");
    expect(await learningOpen(moduleAccess(new MemoryEntitlementStore(), w.caps), "t-c")).toBe(false);
  });

  it("contratada pero sin poner en marcha (`activate:false`): la capacidad queda `contracted` y NO abre el módulo", async () => {
    const w = world();
    w.addSub(1, "t-c", [["plan-base", { family: "core_plan" }], ["connect-academy", { unitAmountCents: 2900 }]]);
    await w.licensing.apply(1, { activate: false, actor: "test" });
    expect((await w.learning("t-c"))[0].status).toBe("contracted");
    expect(await learningOpen(moduleAccess(new MemoryEntitlementStore(), w.caps), "t-c")).toBe(false);
  });

  it("suscripción cancelada: la capacidad pasa a `cancelled` y los datos no se tocan (solo cambia la fila de licencia)", async () => {
    const w = world();
    w.addSub(1, "t-c", [["plan-base", { family: "core_plan" }], ["connect-academy"]]);
    await w.apply(1);
    w.subs.set(1, { ...w.subs.get(1)!, status: "canceled" });
    await w.apply(1);
    expect((await w.learning("t-c"))[0].status).toBe("cancelled");
  });

  it("la semilla real sigue sin precio ni compra: el complemento NO es comprable hoy (sin Price, sin Stripe)", () => {
    const academy = PRODUCTS.find((p) => p.key === "connect-academy")!;
    expect(academy.prices).toEqual([]);
    expect(academy.draft.catalog.commercialStatus).toBe("coming_soon");
    expect(academy.draft.compatibleWith).toEqual(["essential", "business", "enterprise"]);
  });
});

// ───────────────────────── (d) condiciones personalizadas ─────────────────────────
describe("(d) condiciones personalizadas por empresa", () => {
  it("cada empresa recibe lo suyo: a una la partida de catálogo, a otra nada; una línea a medida no concede nada", async () => {
    const w = world();
    w.addSub(1, "t-d1", [["plan-base", { family: "core_plan" }], ["connect-academy", { unitAmountCents: 1500, termsId: 5 } as never]]);
    w.addSub(2, "t-d2", [["plan-base", { family: "core_plan" }], ["linea-a-medida", { family: "service", unitAmountCents: 9900, termsId: 6 } as never]]);
    await w.apply(1);
    await w.apply(2);
    expect((await w.learning("t-d1"))[0]).toMatchObject({ status: "active", source: "subscription:1" });
    expect(await w.learning("t-d2")).toEqual([]);
    const access = moduleAccess(new MemoryEntitlementStore(), w.caps);
    expect(await learningOpen(access, "t-d1")).toBe(true);
    expect(await learningOpen(access, "t-d2")).toBe(false);
  });

  it("una partida con fin propio caduca la capacidad en esa fecha (condiciones temporales); pasada la fecha, solo lectura sin operar", async () => {
    const w = world();
    const fin = NOW + 10 * DAY;
    w.addSub(1, "t-d", [["plan-base", { family: "core_plan" }], ["connect-academy", { effectiveTo: fin }]]);
    await w.apply(1);
    const [g] = await w.learning("t-d");
    expect(g).toMatchObject({ status: "active", validUntil: fin });
    expect(decide([g], "learning", { write: true, now: NOW })).toMatchObject({ allowed: true });
    expect(decide([g], "learning", { write: true, now: fin + 1 })).toMatchObject({ allowed: false, status: "expired" });
    expect(decide([g], "learning", { write: false, now: fin + 1 })).toMatchObject({ allowed: true, status: "read_only" });
  });

  it("una licencia suspendida de la empresa no la reactiva el motor al reaplicar con otro origen distinto (no se pisa a un operador)", async () => {
    const w = world();
    await w.caps.apply("t-d", [{ capabilityId: "learning", siteId: "", status: "suspended", validUntil: null, source: "operator" }], { actor: "op", reason: "bloqueo", now: NOW });
    const held = await alreadyHeld({ capabilities: w.caps, catalog: { product: async (k) => (CATALOG.products.find((p) => p.key === k) as never) ?? null } }, "t-d", ["connect-academy"], { now: NOW });
    expect(held).toEqual([]); // suspendida no cuenta como «tenida»: la decisión comercial es de una persona
    expect(decide(await w.caps.list("t-d"), "learning", { write: false, now: NOW })).toMatchObject({ allowed: false, status: "suspended" });
  });
});

// ───────────────────────── (e) prevención de doble contratación ─────────────────────────
describe("(e) prevención de doble contratación", () => {
  const catalogPort = { product: async (k: string) => (CATALOG.products.find((p) => p.key === k) as never) ?? null };

  it("si ya la concede el plan, un acuerdo, otra suscripción o el equipo, el complemento no se vende (alreadyHeld) y el mensaje nombra el origen", async () => {
    for (const source of ["subscription:1", "operator", "trial:3", "acquired:2025"]) {
      const caps = new MemoryCapabilityStore();
      await caps.apply("t-e", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source }], { actor: "t", reason: "t", now: NOW });
      const held = await alreadyHeld({ capabilities: caps, catalog: catalogPort }, "t-e", ["connect-academy"], { now: NOW });
      expect(held.map((h) => h.key)).toEqual(["connect-academy"]);
      expect(held[0].sources).toEqual([source]);
    }
  });

  it("saleGuard (alta o conversión): la prueba de la propia empresa NO bloquea; una suscripción activa con `learning`, sí", async () => {
    const w = world();
    w.addSub(11, "t-e", [["connect-academy"]], "trialing");
    w.addSub(12, "t-e", [["plan-base-con-academy", { family: "core_plan", unitAmountCents: 4900 }]]);
    await w.apply(11);
    const guard = saleGuard({ capabilities: w.caps, catalog: catalogPort, companyOfTenant: async () => 1, subscriptions: { list: async () => Array.from(w.subs.values()).map((s) => ({ id: s.id, status: s.status })) }, now: () => NOW });
    expect(await guard("t-e", ["connect-academy"])).toEqual([]); // solo la prueba (11) la concede: se sustituye en la conversión
    await w.apply(12); // el plan con Academy incluida toma la fila (ver HUECO)
    expect((await guard("t-e", ["connect-academy"])).map((h) => h.key)).toEqual(["connect-academy"]);
  });

  it("aislamiento: lo que tiene otra empresa no bloquea la venta a esta", async () => {
    const caps = new MemoryCapabilityStore();
    await caps.apply("otra", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:1" }], { actor: "t", reason: "t", now: NOW });
    expect(await alreadyHeld({ capabilities: caps, catalog: catalogPort }, "t-e", ["connect-academy"], { now: NOW })).toEqual([]);
  });

  it("HUECO 1 (diseño §4.2): el motor NO impide que una SEGUNDA suscripción conceda `learning`; hay UNA fila y la última aplicada se queda el origen", async () => {
    const w = world();
    w.addSub(1, "t-e", [["plan-base-con-academy", { family: "core_plan", unitAmountCents: 4900 }]]);
    w.addSub(2, "t-e", [["connect-academy", { unitAmountCents: 2900 }]]);
    await w.apply(1);
    await w.apply(2);
    const rows = await w.learning("t-e");
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("subscription:2"); // el plan (1) deja de ser el origen sin avisar
    expect(paidLinesGrantingLearning(w, "t-e")).toBe(2); // dos importes conceden lo mismo: doble cobro posible si nadie lo vigila
  });

  it("HUECO 2 (diseño §4.3): al cancelar la suscripción que quedó como origen, la capacidad se pierde aunque la otra la siga concediendo", async () => {
    const w = world();
    w.addSub(1, "t-e", [["plan-base-con-academy", { family: "core_plan" }]]);
    w.addSub(2, "t-e", [["connect-academy"]]);
    await w.apply(1);
    await w.apply(2);
    w.subs.set(2, { ...w.subs.get(2)!, status: "canceled" });
    await w.apply(2);
    expect((await w.learning("t-e"))[0].status).toBe("cancelled"); // la 1 sigue viva y la empresa se queda sin Academy hasta reaplicar la 1
    await w.apply(1); // el reaplicado la restablece: la recuperación existe, no es automática
    expect((await w.learning("t-e"))[0]).toMatchObject({ status: "active", source: "subscription:1" });
  });
});

// ───────────────────────── (f) ausencia de doble cobro ─────────────────────────
describe("(f) ausencia de doble cobro: incluida frente a complemento", () => {
  it("configuraciones válidas del diseño: como máximo UNA partida con importe concede `learning`", async () => {
    const casos: Array<[string, Array<[string, Partial<SubscriptionItem>?]>, number]> = [
      ["plan con Academy incluida", [["plan-base-con-academy", { family: "core_plan", unitAmountCents: 4900 }]], 1],
      ["plan sin Academy", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }]], 0],
      ["complemento de pago", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }], ["connect-academy", { unitAmountCents: 2900 }]], 1],
      ["incluida a precio 0 en contrato", [["plan-base", { family: "core_plan", unitAmountCents: 4900 }], ["connect-academy", { unitAmountCents: 0 }]], 0],
      ["paquete Net con Academy", [["net-paquete-con-academy", { family: "net_bundle", unitAmountCents: 9900 }]], 1],
    ];
    for (const [name, lines, expected] of casos) {
      const w = world();
      w.addSub(1, "t-f", lines);
      await w.apply(1);
      expect(paidLinesGrantingLearning(w, "t-f"), name).toBe(expected);
      expect(paidLinesGrantingLearning(w, "t-f"), name).toBeLessThanOrEqual(1);
    }
  });

  it("la configuración de riesgo (plan que la incluye + complemento de pago) SÍ es detectada por el invariante: 2 partidas con importe", async () => {
    const w = world();
    w.addSub(1, "t-f", [["plan-base-con-academy", { family: "core_plan", unitAmountCents: 4900 }], ["connect-academy", { unitAmountCents: 2900 }]]);
    await w.apply(1);
    expect(paidLinesGrantingLearning(w, "t-f")).toBe(2);
    // y aun así los derechos no se duplican: una sola fila, un solo origen
    const rows = await w.learning("t-f");
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe("subscription:1");
    // `grantedBy` lista los dos productos que la conceden: es la señal que un informe de conciliación (3B) puede usar
    const plan = await w.licensing.preview(1, { activate: true });
    expect(plan.desired.find((d) => d.capabilityId === "learning")!.grantedBy).toEqual(["connect-academy", "plan-base-con-academy"]);
  });

  it("este banco no llama a Stripe: la semilla no tiene precios de Academy y ningún producto sintético lleva Price", () => {
    expect(PRODUCTS.find((p) => p.key === "connect-academy")!.prices).toEqual([]);
    expect(CATALOG.products.every((p) => p.prices.length === 0)).toBe(true);
  });
});

// ───────────────────────── (g) compatibilidad con Net y Connect ─────────────────────────
describe("(g) compatibilidad con Elephant Net y Connect", () => {
  it("Net + Connect + Academy en la misma empresa: derechos independientes; quitar Academy no toca los demás", async () => {
    const w = world();
    w.addSub(1, "t-g", [["plan-base", { family: "core_plan" }], ["net-hotel", { family: "industry_module" }], ["connect-people"], ["connect-academy"]]);
    await w.apply(1);
    const ids = (await w.caps.list("t-g")).filter((g) => g.status === "active").map((g) => g.capabilityId);
    expect(ids).toEqual(expect.arrayContaining(["hotel-net", "people-hr", "learning", "crm-contacts"]));
    w.items.get(1)![3] = { ...w.items.get(1)![3], effectiveTo: NOW - 1 };
    await w.apply(1);
    const after = Object.fromEntries((await w.caps.list("t-g")).map((g) => [g.capabilityId, g.status]));
    expect(after.learning).toBe("cancelled");
    expect(after["hotel-net"]).toBe("active");
    expect(after["people-hr"]).toBe("active");
  });

  it("paquete Net que incluye Academy: concede `hotel-net` y `learning` por un solo origen (un paquete no duplica derechos)", async () => {
    const w = world();
    w.addSub(1, "t-g", [["plan-base", { family: "core_plan" }], ["net-paquete-con-academy", { family: "net_bundle", unitAmountCents: 9900 }]]);
    const r = await w.apply(1);
    expect(r.desired.find((d) => d.capabilityId === "learning")!.grantedBy).toEqual(["net-paquete-con-academy"]);
    expect((await w.learning("t-g"))).toHaveLength(1);
    expect(await learningOpen(moduleAccess(new MemoryEntitlementStore(), w.caps), "t-g")).toBe(true);
  });

  it("alreadyHeld de un paquete Net con Academy: si la empresa ya tiene `learning` pero no `hotel-net`, el paquete se cobra entero (riesgo aceptado, documentado)", async () => {
    const caps = new MemoryCapabilityStore();
    await caps.apply("t-g", [{ capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:9" }], { actor: "t", reason: "t", now: NOW });
    const catalog = { product: async (k: string) => (CATALOG.products.find((p) => p.key === k) as never) ?? null };
    expect(await alreadyHeld({ capabilities: caps, catalog }, "t-g", ["net-paquete-con-academy"], { now: NOW })).toEqual([]);
    await caps.apply("t-g", [{ capabilityId: "hotel-net", siteId: "", status: "active", validUntil: null, source: "subscription:9" }], { actor: "t", reason: "t", now: NOW });
    expect((await alreadyHeld({ capabilities: caps, catalog }, "t-g", ["net-paquete-con-academy"], { now: NOW })).map((h) => h.key)).toEqual(["net-paquete-con-academy"]);
  });

  it("la licencia de Academy de una empresa no abre ni cierra módulos de Net de otra, y `learning` sigue fuera de la guarda tRPC de capacidades", async () => {
    const w = world();
    w.addSub(1, "t-g", [["connect-academy"]]);
    w.addSub(2, "t-h", [["net-hotel", { family: "industry_module" }]]);
    await w.apply(1);
    await w.apply(2);
    const access = moduleAccess(new MemoryEntitlementStore(), w.caps);
    expect(await learningOpen(access, "t-g")).toBe(true);
    expect(await learningOpen(access, "t-h")).toBe(false);
    expect(Object.values(TRPC_ROUTER_CAPABILITIES)).not.toContain("learning");
  });
});

// ───────────────────────── (h) Quantum sin variación efectiva ─────────────────────────
describe("(h) Quantum: ninguna variación efectiva con las banderas apagadas y sin complemento", () => {
  const quantumState = async (caps: MemoryCapabilityStore) => {
    const ents = new MemoryEntitlementStore();
    ents.grant({ tenantId: "quantum-sint", moduleId: "learning", validUntil: null, source: "operator" });
    const access = moduleAccess(ents, caps);
    return runWithTenant("quantum-sint", async () => ({
      available: await access.isModuleAvailable("learning"),
      active: (await access.activeModules()).includes("learning"),
      capabilityRows: await caps.list("quantum-sint"),
      write: await learningLicenseAllowsWrite(),
      enforced: learningEnforced(),
    }));
  };

  it("banderas apagadas por defecto (el banco las deja sin definir)", () => {
    expect(process.env.LEARNING_LICENSE_ENFORCED).toBeUndefined();
    expect(process.env.CAPABILITY_ENFORCEMENT).toBeUndefined();
    expect(learningEnforced()).toBe(false);
  });

  it("licencia de módulo del operador, sin capacidad: disponible, activo y con escritura permitida", async () => {
    const s = await quantumState(new MemoryCapabilityStore());
    expect(s).toEqual({ available: true, active: true, capabilityRows: [], write: { allowed: true }, enforced: false });
  });

  it("el estado de Quantum es idéntico antes y después de contratar, incluir, suspender o cancelar Academy en OTRAS empresas", async () => {
    const caps = new MemoryCapabilityStore();
    const antes = await quantumState(caps);
    const w = { ...world(), caps };
    // reutiliza el almacén de licencias compartido para que cualquier fuga hacia Quantum fuese visible
    const licensing = new LicensingService({ capabilities: caps, subscriptions: { get: async (id) => w.subs.get(id) ?? null, items: async (id) => w.items.get(id) ?? [] }, crm: { company: async () => null, contract: async () => null }, catalog: async () => CATALOG, now: () => NOW });
    w.addSub(1, "t-a", [["plan-base-con-academy", { family: "core_plan" }]]);
    w.addSub(2, "t-c", [["plan-base", { family: "core_plan" }], ["connect-academy"]]);
    w.addSub(3, "t-d", [["plan-base", { family: "core_plan" }], ["connect-academy", { unitAmountCents: 0 }]]);
    for (const id of [1, 2, 3]) await licensing.apply(id, { activate: true, actor: "test" });
    await caps.apply("t-c", [{ capabilityId: "learning", siteId: "", status: "suspended", validUntil: null, source: "subscription:2" }], { actor: "test", reason: "impago sintético", now: NOW });
    w.subs.set(3, { ...w.subs.get(3)!, status: "canceled" });
    await licensing.apply(3, { activate: true, actor: "test" });
    expect(await caps.list("quantum-sint")).toEqual([]);
    expect(await quantumState(caps)).toEqual(antes);
    // y la guarda de venta no considera «tenido» nada de Quantum ni bloquea por lo de otras empresas
    const catalog = { product: async (k: string) => (CATALOG.products.find((p) => p.key === k) as never) ?? null };
    expect(await alreadyHeld({ capabilities: caps, catalog }, "quantum-sint", ["connect-academy"], { now: NOW })).toEqual([]);
  });

  it("si Quantum tuviese además un complemento (caso fuera de este banco), se comporta como cualquier empresa con capacidad: no es la situación de hoy", async () => {
    // Documenta el límite: con fila de capacidad `learning` suspendida, learningLicenseAllowsWrite SÍ bloquea escritura (#1105). Por eso Quantum no debe recibir fila.
    const caps = new MemoryCapabilityStore();
    await caps.apply("quantum-sint", [{ capabilityId: "learning", siteId: "", status: "suspended", validUntil: null, source: "subscription:99" }], { actor: "t", reason: "t", now: NOW });
    configureCapabilityAccess(caps);
    expect(await runWithTenant("quantum-sint", () => learningLicenseAllowsWrite())).toMatchObject({ allowed: false });
  });
});

// tipos usados solo para el compilador: evita que un cambio de forma de la concesión pase inadvertido
const _shape: Pick<CapabilityGrant, "capabilityId" | "source" | "status"> = { capabilityId: "learning", source: "subscription:1", status: "active" };
void _shape;

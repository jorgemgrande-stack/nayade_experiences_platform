/** Concesiones sin cargo: la regla que las superpone a lo contratado y la sustitución al confirmarse el pago. */
import { describe, it, expect } from "vitest";
import { courtesyState, mergeCapabilities, mergeLimits, type CourtesyGrant } from "./_core/courtesy/model";
import { MemoryCourtesyStore, withCourtesyCapabilities } from "./_core/courtesy/store";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { decide, type CapabilityGrant } from "./_core/capabilities/model";
import { grantsShowPaid } from "./trialPayments";
import { moduleIncluded } from "./quotaPolicyCatalog";
import { CourtesyService } from "./courtesy/service";
import { withCourtesyOrders } from "./courtesy/hooks";

const NOW = Date.UTC(2026, 11, 10, 12);
const DAY = 86_400_000;
const free = (over: Partial<CourtesyGrant> = {}): CourtesyGrant => ({
  id: 7, tenantId: "t", companyId: 1, productKey: "connect-academy", productName: "Elephant Academy", family: "connect", quantity: 1,
  status: "active", setupPending: false, capabilities: ["learning"], limits: [], endsAt: null, reason: "piloto",
  createdBy: "operator:a", createdAt: NOW, updatedBy: "operator:a", updatedAt: NOW, closedReason: null, ...over,
});
const paid = (over: Partial<CapabilityGrant> = {}): CapabilityGrant => ({ tenantId: "t", capabilityId: "learning", siteId: "", status: "active", validUntil: null, source: "subscription:3", updatedAt: NOW, updatedBy: "x", ...over });
const allowed = (grants: CapabilityGrant[], now = NOW) => decide(grants, "learning", { write: true, now }).allowed;

describe("licencias efectivas", () => {
  it("lo pagado manda; retirar o vencer la concesión lo deja intacto", () => {
    for (const g of [free(), free({ status: "revoked" }), free({ endsAt: NOW - 1 })]) {
      expect(mergeCapabilities([paid()], [g], NOW)).toEqual([paid()]);
    }
  });
  it("da acceso donde lo pagado no lo da (prueba vencida, suscripción cancelada)", () => {
    for (const base of [paid({ validUntil: NOW - DAY, source: "trial:1" }), paid({ status: "cancelled" }), paid({ status: "suspended" })]) {
      const [g] = mergeCapabilities([base], [free()], NOW);
      expect(g.source).toBe("courtesy:7");
      expect(allowed([g])).toBe(true);
    }
  });
  it("vencida o retirada no da acceso, pero la empresa no queda «sin licencias»", () => {
    for (const g of [free({ endsAt: NOW - 1 }), free({ status: "revoked" })]) {
      const list = mergeCapabilities([], [g], NOW);
      expect(list).toHaveLength(1);
      expect(allowed(list)).toBe(false);
    }
    expect(courtesyState(free({ endsAt: NOW - 1 }), NOW)).toBe("expired");
  });
  it("pendiente de configuración: concedida pero no operativa", () => {
    expect(mergeCapabilities([], [free({ setupPending: true })], NOW)[0].status).toBe("pending_setup");
  });
  it("cuenta como contratada (no como prueba) y da el cupo propio del producto", () => {
    const list = mergeCapabilities([], [free({ endsAt: NOW + DAY })], NOW);
    expect(grantsShowPaid(list)).toBe(true);
    expect(moduleIncluded(list, "learning_storage_gb", NOW)).toMatchObject({ included: 10 });
  });
  it("el lector del Core suma; el almacén contratado no cambia (los cobros no ven las concesiones)", async () => {
    const base = new MemoryCapabilityStore();
    const store = new MemoryCourtesyStore();
    await store.create({ ...free(), createdAt: NOW });
    expect(await withCourtesyCapabilities(base, store, () => NOW).list("t")).toHaveLength(1);
    expect(await base.list("t")).toEqual([]);
  });
});

describe("límites efectivos", () => {
  const row = (limit: number | null) => [{ metric: "storage_gb" as const, limit, source: "subscription:3", updatedAt: NOW }];
  const pack = free({ id: 8, limits: [{ metric: "storage_gb", mode: "add", value: 20, floor: 5 }] });
  const plan = free({ id: 9, limits: [{ metric: "storage_gb", mode: "plan", value: 50 }] });
  it("una ampliación suma sobre lo contratado o sobre la base del plan", () => {
    expect(mergeLimits(row(25), [pack], NOW)[0].limit).toBe(45);
    expect(mergeLimits([], [pack], NOW)[0].limit).toBe(25);
  });
  it("un plan concedido no se suma al contratado: manda el mayor", () => {
    expect(mergeLimits(row(5), [plan], NOW)[0].limit).toBe(50);
    expect(mergeLimits(row(100), [plan], NOW)[0].limit).toBe(100);
    expect(mergeLimits(row(null), [plan, pack], NOW)[0].limit).toBeNull();
  });
  it("sin concesiones vigentes queda lo contratado", () => {
    expect(mergeLimits(row(25), [free({ ...pack, status: "superseded" }), free({ ...plan, endsAt: NOW - 1 })], NOW)).toEqual(row(25));
  });
});

describe("transición a pago", () => {
  async function world(subStatus: string) {
    const store = new MemoryCourtesyStore();
    await store.create({ ...free(), createdAt: NOW });
    await store.create({ ...free({ productKey: "connect-voice", capabilities: ["comms-voice-agent"] }), createdAt: NOW });
    const service = new CourtesyService({
      store,
      capabilities: new MemoryCapabilityStore(),
      catalog: async () => ({ version: "1", products: [] }),
      crm: { company: async () => ({ id: 1, name: "Piloto", status: "active", tenantId: "t" }), admins: async () => [], log: async () => undefined },
      suggestTenantId: (n) => n,
      // Condiciones personalizadas: la suscripción puede no llevar aún la empresa enlazada
      subscriptions: { get: async () => ({ id: 3, status: subStatus, tenantId: null, companyId: 1 }), items: async () => [{ productKey: "connect-academy", effectiveFrom: 0, effectiveTo: null }] },
      now: () => NOW,
    });
    return { store, service, states: async () => (await store.list("t")).map((g) => g.status) };
  }
  it("sustituye solo la concesión del producto pagado, una sola vez", async () => {
    const w = await world("active");
    expect(await w.service.supersedeBySubscription(3)).toBe(1);
    expect(await w.states()).toEqual(["superseded", "active"]);
    expect(await w.service.supersedeBySubscription(3)).toBe(0);
  });
  it("sin suscripción activa (oferta enviada o aceptada sin cobrar) no toca nada", async () => {
    for (const status of ["trialing", "pending", "canceled"]) {
      const w = await world(status);
      expect(await w.service.supersedeBySubscription(3)).toBe(0);
      expect(await w.states()).toEqual(["active", "active"]);
    }
  });
  it("un pedido solo sustituye con el PAGO confirmado, no con una aprobación administrativa", async () => {
    const calls: number[] = [];
    const hook = withCourtesyOrders(undefined, { service: { supersedeBySubscription: async (id: number) => (calls.push(id), 0) } });
    const event = (kind: string, action = "activate") => ({ action, detail: null, order: { subscriptionId: 3, confirmation: { kind } } }) as unknown as Parameters<typeof hook>[0];
    await hook(event("admin_approval"));
    await hook(event("payment", "suspend"));
    await hook(event("payment"));
    expect(calls).toEqual([3]);
  });
});

/** De dónde sale cada acceso de una empresa (fichas del CRM). Solo lectura: no decide permisos, los explica. */
import { describe, it, expect } from "vitest";
import { BUILTIN_MODULES } from "./_core/modules/builtin";
import { tenantModules } from "./_core/modules/catalog";
import type { Entitlement } from "./_core/modules/entitlements";
import type { CapabilityGrant } from "./_core/capabilities/model";
import type { CourtesyGrant } from "./_core/courtesy/model";
import type { QuoteCatalogProduct } from "./catalog/quote";
import { accessOrigins, withCapabilityModules, type AccessOriginsInput } from "./licensing/accessOrigins";

const NOW = Date.UTC(2026, 11, 10);
const DAY = 86_400_000;

const product = (key: string, family: string, capabilities: string[]) => ({ key, name: key.toUpperCase(), family, capabilities, inherits: null, bundleOf: [] }) as unknown as QuoteCatalogProduct;
const catalog = new Map(
  [product("business", "core_plan", ["crm"]), product("connect-academy", "connect", ["learning"]), product("connect-people", "connect", ["people-hr"])].map((p) => [p.key, p]),
);

const grant = (capabilityId: string, source: string, over: Partial<CapabilityGrant> = {}): CapabilityGrant => ({ tenantId: "t", capabilityId, siteId: "", status: "active", validUntil: null, source, updatedAt: NOW, updatedBy: "x", ...over });
const free = (id: number, productKey: string, family: string, capabilities: string[], over: Partial<CourtesyGrant> = {}): CourtesyGrant => ({
  id, tenantId: "t", companyId: 1, productKey, productName: productKey.toUpperCase(), family, quantity: 1, status: "active", setupPending: false, capabilities, limits: [], endsAt: null,
  reason: "Piloto", createdBy: "x", createdAt: NOW, updatedBy: "x", updatedAt: NOW, closedReason: null, ...over,
});
const licence = (moduleId: string, over: Partial<Entitlement> = {}): Entitlement => ({ tenantId: "t", moduleId, status: "active", validUntil: null, source: "operator", ...over });

const explain = (over: Partial<AccessOriginsInput>) => accessOrigins({ manifests: BUILTIN_MODULES, entitlements: [], grants: [], courtesy: [], subscriptions: [], catalog, now: NOW, ...over });
const subscription = { id: 8, reference: "SUB-8", status: "active" as const, lines: [{ productKey: "business", quantity: 1 }, { productKey: "connect-people", quantity: 1 }] };

describe("origen de cada acceso", () => {
  it("distingue lo incluido en la base, lo comprado aparte y lo activado por el equipo", () => {
    const r = explain({ subscriptions: [subscription], grants: [grant("crm", "subscription:8"), grant("people-hr", "subscription:8")], entitlements: [licence("learning")] });
    expect(r.plans).toEqual([{ key: "business", name: "BUSINESS", origin: "purchased", reference: "SUB-8", validUntil: null }]);
    expect(r.modules.commerce).toEqual(["base"]);
    expect(r.modules.learning).toEqual(["team"]);
    expect(r.modules.hotel).toEqual([]);
    expect(r.extensions.map((x) => [x.key, x.origin])).toEqual([["connect-people", "purchased"], ["learning", "team"]]);
  });

  it("una capacidad del plan sale como «incluida en el plan»; fuera del plan, como comprada", () => {
    const withAcademy = { ...subscription, lines: [{ productKey: "business", quantity: 1 }, { productKey: "connect-academy", quantity: 1 }] };
    expect(explain({ subscriptions: [withAcademy], grants: [grant("learning", "subscription:8")] }).modules.learning).toEqual(["purchased"]);
    const inPlan = new Map(catalog).set("business", product("business", "core_plan", ["crm", "learning"]));
    expect(explain({ catalog: inPlan, subscriptions: [subscription], grants: [grant("learning", "subscription:8")] }).modules.learning).toEqual(["plan"]);
  });

  it("lo concedido sin cargo se identifica, con su vencimiento y sus cuotas", () => {
    const endsAt = NOW + 30 * DAY;
    const r = explain({
      courtesy: [
        free(1, "business", "core_plan", ["crm"], { endsAt, limits: [{ metric: "users" } as CourtesyGrant["limits"][number]] }),
        free(2, "connect-academy", "connect", ["learning"]),
      ],
      grants: [grant("crm", "courtesy:1", { validUntil: endsAt }), grant("learning", "courtesy:2")],
    });
    expect(r.plans).toEqual([{ key: "business", name: "BUSINESS", origin: "courtesy", reference: null, validUntil: endsAt }]);
    expect(r.modules.learning).toEqual(["courtesy"]);
    expect(r.extensions).toEqual([expect.objectContaining({ key: "connect-academy", origin: "courtesy" })]);
    expect(r.courtesyLimits).toEqual(["users"]);
  });

  it("lo vencido o retirado no cuenta", () => {
    const r = explain({ courtesy: [free(1, "business", "core_plan", ["crm"], { endsAt: NOW - DAY }), free(2, "connect-academy", "connect", ["learning"], { status: "revoked" })] });
    expect(r).toMatchObject({ plans: [], extensions: [], courtesyLimits: [] });
  });

  it("un módulo sin licencia propia está activo si su capacidad está concedida, sin nada que suspender o retirar", () => {
    const entries = tenantModules(BUILTIN_MODULES, [], NOW);
    const state = (list: ReturnType<typeof withCapabilityModules>) => list.find((e) => e.id === "learning")!;
    expect(state(withCapabilityModules(entries, BUILTIN_MODULES, [], NOW)).state).not.toBe("active");
    expect(state(withCapabilityModules(entries, BUILTIN_MODULES, [grant("learning", "courtesy:2", { validUntil: NOW + DAY })], NOW))).toMatchObject({
      state: "active", viaCapability: true, validUntil: new Date(NOW + DAY).toISOString(),
    });
    // Con licencia de módulo vigente, la fila no cambia
    const licensed = tenantModules(BUILTIN_MODULES, [licence("learning")], NOW);
    expect(state(withCapabilityModules(licensed, BUILTIN_MODULES, [grant("learning", "courtesy:2")], NOW)).viaCapability).toBeUndefined();
  });
});

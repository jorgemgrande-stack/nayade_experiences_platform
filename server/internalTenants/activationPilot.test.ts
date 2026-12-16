import { describe, expect, it, vi } from "vitest";
import { InternalActivationError, InternalActivationService, type CourtesyPort } from "./activation";
import { MemoryInternalTenantStore } from "./store";

vi.mock("./pilots", () => {
  const p = { key: "soon-pilot", scope: "Prueba controlada de la empresa propia.", reviewedAt: "2026-12-16" };
  return { INTERNAL_PILOTS: [p], pilotOf: (k: string) => (k === "soon-pilot" ? p : null), isInternalPilot: (k: string) => k === "soon-pilot" };
});

const actor = { type: "operator", id: "root" } as const;
const prod = (key: string, over: Record<string, unknown> = {}): any => ({ key, name: key, family: "connect", technicalStatus: "planned", commercialStatus: "coming_soon", capabilities: ["copilot-advanced"], inherits: null, group: null, scope: "company", bundleOf: [], dependencies: [], compatibleWith: [], quotas: [], addonFor: null, thirdPartyCosts: null, prices: [], ...over });
const catalog: any = { version: "t", products: [prod("soon-pilot"), prod("soon-other", { capabilities: ["multichannel"] })] };

function setup() {
  const grants: any[] = [];
  const port: CourtesyPort = {
    async context() {
      return { plan: null, grants: grants.map((g) => ({ ...g })), products: catalog.products.map((p: any) => ({ key: p.key, name: p.name, family: p.family, needsSetup: false, pack: null })) } as any;
    },
    async grantDirect(_c, i) {
      const g = { id: grants.length + 1, productKey: i.productKey, productName: i.productName, state: "active", setupPending: false, endsAt: null, reason: i.reason, capabilities: i.capabilities };
      grants.push(g);
      return { grant: { ...g } as any };
    },
    async revoke() { throw new Error("no"); },
    async markOperational() { throw new Error("no"); },
  };
  const designations = new MemoryInternalTenantStore();
  return designations.designate({ tenantId: "t", licenseClass: "corporate_internal", companyId: 7, reason: "uso propio", actor: "x", at: 1 }).then(() => ({ svc: new InternalActivationService({ designations, courtesy: port, catalog: async () => catalog }), grants }));
}

describe("piloto interno: independiente de la disponibilidad comercial", () => {
  it("un producto «Próximamente» revisado ofrece «Activar piloto interno» sin cambiar su estado comercial", async () => {
    const { svc } = await setup();
    const m = (await svc.marketplace("t")).items;
    expect(m.find((i) => i.key === "soon-pilot")).toMatchObject({ action: "activate_pilot", actionLabel: "Activar piloto interno", commercialStatus: "coming_soon", pilot: { reviewedAt: "2026-12-16" } });
    expect(m.find((i) => i.key === "soon-other")).toMatchObject({ action: "none", pilot: null });
  });
  it("el servidor rechaza activar un producto en desarrollo que no es piloto, y activa el piloto sin activar nada automáticamente", async () => {
    const { svc, grants } = await setup();
    expect(grants.length).toBe(0);
    await expect(svc.activate("t", "soon-other", {}, actor)).rejects.toBeInstanceOf(InternalActivationError);
    expect((await svc.activate("t", "soon-pilot", {}, actor)).changed).toBe(true);
    expect(grants.map((g) => g.productKey)).toEqual(["soon-pilot"]);
    expect((await svc.preview("t", "soon-pilot")).preview.warnings.join(" ")).toContain("Piloto interno");
  });
});

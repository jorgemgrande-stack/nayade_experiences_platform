import { describe, expect, it } from "vitest";
import { InternalActivationError, InternalActivationService, type CourtesyPort } from "./activation";
import { MemoryInternalTenantStore } from "./store";

const actor = { type: "operator", id: "root" } as const;
const prod = (key: string, over: Record<string, unknown> = {}): any => ({ key, name: key.toUpperCase(), family: "connect", technicalStatus: "partial", commercialStatus: "on_request", capabilities: [], inherits: null, group: null, scope: "company", bundleOf: [], dependencies: [], compatibleWith: [], quotas: [], addonFor: null, thirdPartyCosts: null, prices: [], ...over });
const catalog = { version: "t", products: [prod("essential", { family: "core_plan", technicalStatus: "available", commercialStatus: "available" }), prod("voice", { dependencies: ["essential"], thirdPartyCosts: "Minutos aparte" }), prod("soon", { technicalStatus: "planned", commercialStatus: "coming_soon" })] };

/** Cortesías en memoria: misma regla de duplicados y revocación que el sistema real. */
function fakeCourtesy() {
  const grants: any[] = [];
  const port: CourtesyPort = {
    async context() {
      return { plan: grants.some((g) => g.productKey === "essential" && g.state === "active") ? "essential" : null, grants: grants.map((g) => ({ ...g })), products: catalog.products.filter((p) => p.technicalStatus !== "never").map((p) => ({ key: p.key, name: p.name, family: p.family, needsSetup: p.key === "voice", pack: null })) };
    },
    async preview(_c, i) {
      const p = catalog.products.find((x) => x.key === i.productKey)!;
      const blockers = p.dependencies.filter((d: string) => !grants.some((g) => g.productKey === d && g.state === "active")).map((d: string) => `Requiere antes «${d}».`);
      return { blockers } as any;
    },
    async grant(_c, i) {
      if (grants.some((g) => g.productKey === i.productKey && g.state === "active")) throw new Error("dup");
      const g = { id: grants.length + 1, productKey: i.productKey, productName: i.productKey.toUpperCase(), state: "active", setupPending: i.productKey === "voice", endsAt: i.endsAt, reason: i.reason };
      grants.push(g);
      return { grant: { ...g } as any };
    },
    async revoke(id) {
      const g = grants.find((x) => x.id === id)!;
      g.state = "revoked";
      return { ...g } as any;
    },
    async markOperational(id) {
      const g = grants.find((x) => x.id === id)!;
      g.setupPending = false;
      return { ...g } as any;
    },
  };
  return { port, grants };
}

async function setup(companyId: number | null = 7) {
  const designations = new MemoryInternalTenantStore();
  await designations.designate({ tenantId: "t", licenseClass: "corporate_internal", companyId, reason: "uso propio", actor: "x", at: 1 });
  const c = fakeCourtesy();
  return { svc: new InternalActivationService({ designations, courtesy: c.port, catalog: async () => catalog as any }), ...c };
}
const item = async (svc: InternalActivationService, key: string) => (await svc.marketplace("t")).items.find((i) => i.key === key)!;

describe("Elephant Connect corporativo: activación directa", () => {
  it("nada está activado por defecto y cada producto muestra seis estados distintos", async () => {
    const { svc, grants } = await setup();
    const m = await svc.marketplace("t");
    expect(grants.length).toBe(0);
    expect(m.items.every((i) => i.states.license === "none" && !i.states.operational)).toBe(true);
    expect(await item(svc, "essential")).toMatchObject({ action: "activate", states: { catalog: true, technical: "available", right: true, license: "none", configured: null, operational: false } });
    expect(await item(svc, "voice")).toMatchObject({ action: "see_requirements", blockers: ["Requiere antes «essential»."] });
    expect(await item(svc, "soon")).toMatchObject({ action: "none", actionLabel: "En desarrollo" });
  });
  it("activa, abre la dependencia, exige reconocer costes externos y es idempotente", async () => {
    const { svc, grants } = await setup();
    expect((await svc.activate("t", "essential", {}, actor)).changed).toBe(true);
    expect((await svc.activate("t", "essential", {}, actor)).changed).toBe(false);
    expect(grants.length).toBe(1);
    await expect(svc.activate("t", "voice", {}, actor)).rejects.toMatchObject({ code: "invalid_input" });
    await svc.activate("t", "voice", { acknowledgeExternalCosts: true }, actor);
    expect(await item(svc, "voice")).toMatchObject({ action: "complete_setup", states: { license: "active", configured: false, operational: false } });
    await svc.markOperational("t", "voice", actor);
    expect(await item(svc, "voice")).toMatchObject({ action: "open", states: { configured: true, operational: true } });
  });
  it("no activa productos en desarrollo", async () => {
    const { svc } = await setup();
    await expect(svc.activate("t", "soon", {}, actor)).rejects.toMatchObject({ code: "invalid_state" });
  });
  it("desactiva respetando dependencias y permite reactivar", async () => {
    const { svc } = await setup();
    await svc.activate("t", "essential", {}, actor);
    await svc.activate("t", "voice", { acknowledgeExternalCosts: true }, actor);
    await expect(svc.deactivate("t", "essential", "prueba de desactivación", actor)).rejects.toMatchObject({ code: "conflict" });
    const off = await svc.deactivate("t", "voice", "prueba de desactivación", actor);
    expect(off.dataKept).toBe(true);
    expect(await item(svc, "voice")).toMatchObject({ action: "reactivate", states: { license: "revoked" } });
    expect((await svc.activate("t", "voice", { acknowledgeExternalCosts: true }, actor)).changed).toBe(true);
    expect((await item(svc, "voice")).states.license).toBe("active");
  });
  it("sin ficha enlazada no hay activación, solo un aviso; sin designación vigente no hay nada", async () => {
    const { svc } = await setup(null);
    expect(await svc.marketplace("t")).toMatchObject({ companyId: null, items: [] });
    await expect(svc.activate("t", "essential", {}, actor)).rejects.toBeInstanceOf(InternalActivationError);
    await expect(svc.marketplace("otra")).rejects.toMatchObject({ code: "invalid_state" });
  });
});

describe("menú dinámico y contrato de módulos", () => {
  it("cada módulo del contrato apunta a una pantalla que existe en la navegación del panel", async () => {
    const { INTERNAL_MODULES } = await import("./modules");
    const { TASK_NAV } = await import("../../shared/adminNav");
    const hrefs = new Set<string>();
    for (const s of TASK_NAV) for (const i of s.items as any[]) { hrefs.add(i.href); for (const c of i.children ?? []) hrefs.add(c.href); }
    for (const m of INTERNAL_MODULES) expect(hrefs.has(m.href), m.id).toBe(true);
    expect(new Set(INTERNAL_MODULES.map((m) => m.id)).size).toBe(INTERNAL_MODULES.length);
  });
  it("un módulo aparece al activar su licencia y desaparece al desactivarla", async () => {
    const { activeInternalModules } = await import("./modules");
    expect(activeInternalModules(new Set()).length).toBe(0);
    expect(activeInternalModules(new Set(["cms-pages-forms", "cms-editor"])).map((m) => m.id)).toEqual(["studio"]);
    expect(activeInternalModules(new Set(["cms-editor"])).length).toBe(0);
  });
  it("la navegación sale de las licencias activas de la empresa interna", async () => {
    const { svc, grants } = await setup();
    expect(await svc.navigation("t")).toEqual([]);
    await svc.activate("t", "essential", {}, actor);
    grants[0].capabilities = ["cms-pages-forms", "cms-editor"];
    expect((await svc.navigation("t")).map((m) => m.id)).toEqual(["studio"]);
    grants[0].state = "revoked";
    expect(await svc.navigation("t")).toEqual([]);
  });
});

describe("destino tras entrar en el panel", () => {
  it("solo admite rutas del propio panel", async () => {
    const { safeAdminPath } = await import("../_core/support/session");
    expect(safeAdminPath("/admin/studio")).toBe("/admin/studio");
    expect(safeAdminPath("/admin")).toBe("/admin");
    for (const bad of ["//evil.example", "https://evil.example", "/administrador", "/admin/../etc", "/admin//x", "/x", "", undefined, "/admin/a?b=1", "/admin/%2e%2e"]) expect(safeAdminPath(bad), String(bad)).toBeNull();
  });
});

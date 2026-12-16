import { describe, expect, it } from "vitest";
import { InternalActivationError, InternalActivationService, type CourtesyPort } from "./activation";
import { MemoryInternalTenantStore } from "./store";

const actor = { type: "operator", id: "root" } as const;
const prod = (key: string, over: Record<string, unknown> = {}): any => ({ key, name: key.toUpperCase(), family: "connect", technicalStatus: "partial", commercialStatus: "on_request", capabilities: [], inherits: null, group: null, scope: "company", bundleOf: [], dependencies: [], compatibleWith: [], quotas: [], addonFor: null, thirdPartyCosts: null, prices: [], ...over });
const catalog = {
  version: "t",
  products: [
    prod("essential", { family: "core_plan", technicalStatus: "available", commercialStatus: "available", capabilities: ["crm-contacts", "cms-editor", "cms-pages-forms", "shop-store", "bill-invoices"] }),
    prod("voice", { capabilities: ["voice-ai"], thirdPartyCosts: "Minutos aparte" }),
    prod("people", { capabilities: ["people-hr"] }),
    prod("voice-plus", { capabilities: ["reception-ai"], dependencies: ["voice"] }),
    prod("needs-plan", { capabilities: ["tax-filings"], dependencies: ["essential"] }),
    prod("soon", { technicalStatus: "planned", commercialStatus: "coming_soon", capabilities: ["copilot-advanced"] }),
  ],
};

/** Cortesías en memoria: misma regla de duplicados y revocación que el sistema real. */
function fakeCourtesy() {
  const grants: any[] = [];
  const port: CourtesyPort = {
    async context() {
      return { plan: null, grants: grants.map((g) => ({ ...g })), products: catalog.products.map((p) => ({ key: p.key, name: p.name, family: p.family, needsSetup: p.key === "voice", pack: null })) } as any;
    },
    async grantDirect(_c, i) {
      if (grants.some((g) => g.productKey === i.productKey && g.state === "active")) throw new Error("dup");
      const g = { id: grants.length + 1, productKey: i.productKey, productName: i.productName, state: "active", setupPending: i.needsSetup, endsAt: null, reason: i.reason, capabilities: i.capabilities };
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
  it("nada está activado por defecto; no se ofrecen planes base y cada producto muestra seis estados", async () => {
    const { svc, grants } = await setup();
    const m = await svc.marketplace("t");
    expect(grants.length).toBe(0);
    expect(m.items.every((i) => i.states.license === "none" && !i.states.operational)).toBe(true);
    expect(m.items.find((i) => i.family === "core_plan")).toBeUndefined();
    expect(await item(svc, "internal-studio")).toMatchObject({ action: "activate", states: { catalog: true, technical: "partial", right: true, license: "none", configured: null, operational: false } });
    expect(await item(svc, "voice-plus")).toMatchObject({ action: "see_requirements", blockers: ["Requiere antes «VOICE»."] });
    expect(await item(svc, "needs-plan")).toMatchObject({ action: "activate_pilot", blockers: [] });
    expect(await item(svc, "soon")).toMatchObject({ action: "none", actionLabel: "En desarrollo" });
  });
  it("Studio concede solo sus dos capacidades; un conector no necesita plan base ni Studio", async () => {
    const { svc, grants } = await setup();
    await svc.activate("t", "internal-studio", {}, actor);
    expect(grants[0].capabilities).toEqual(["cms-blog", "cms-domain", "cms-editor", "cms-pages-forms", "cms-seo", "web-multilang"]);
    // Independencia: ni tienda, ni CRM, ni facturación, ni SEO Control (producto aparte)
    for (const c of grants[0].capabilities) expect(c).not.toMatch(/^(shop|crm|bill|seo-control)/);
    await svc.activate("t", "people", {}, actor);
    expect(grants[1].capabilities).toEqual(["people-hr"]);
    await svc.activate("t", "needs-plan", {}, actor);
    expect(grants[2].capabilities).toEqual(["tax-filings"]);
  });
  it("activa, exige reconocer costes externos y es idempotente; las dependencias entre módulos se respetan", async () => {
    const { svc, grants } = await setup();
    expect((await svc.activate("t", "internal-studio", {}, actor)).changed).toBe(true);
    expect((await svc.activate("t", "internal-studio", {}, actor)).changed).toBe(false);
    expect(grants.length).toBe(1);
    await expect(svc.activate("t", "voice-plus", {}, actor)).rejects.toMatchObject({ code: "invalid_state" });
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
  it("no ofrece planes base: activar «essential» no existe", async () => {
    const { svc } = await setup();
    await expect(svc.activate("t", "essential", {}, actor)).rejects.toMatchObject({ code: "not_found" });
  });
  it("desactiva respetando dependencias y permite reactivar", async () => {
    const { svc } = await setup();
    await svc.activate("t", "voice", { acknowledgeExternalCosts: true }, actor);
    await svc.activate("t", "voice-plus", {}, actor);
    await expect(svc.deactivate("t", "voice", "prueba de desactivación", actor)).rejects.toMatchObject({ code: "conflict" });
    await svc.deactivate("t", "voice-plus", "prueba de desactivación", actor);
    const off = await svc.deactivate("t", "voice", "prueba de desactivación", actor);
    expect(off.dataKept).toBe(true);
    expect(await item(svc, "voice")).toMatchObject({ action: "reactivate", states: { license: "revoked" } });
    expect((await svc.activate("t", "voice", { acknowledgeExternalCosts: true }, actor)).changed).toBe(true);
    expect((await item(svc, "voice")).states.license).toBe("active");
  });
  it("sin ficha enlazada no hay activación, solo un aviso; sin designación vigente no hay nada", async () => {
    const { svc } = await setup(null);
    expect(await svc.marketplace("t")).toMatchObject({ companyId: null, items: [] });
    await expect(svc.activate("t", "internal-studio", {}, actor)).rejects.toBeInstanceOf(InternalActivationError);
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
    await svc.activate("t", "internal-studio", {}, actor);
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

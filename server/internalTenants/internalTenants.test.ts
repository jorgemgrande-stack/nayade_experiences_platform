import { describe, expect, it } from "vitest";
import { InternalTenantError, InternalTenantService } from "./service";
import { MemoryInternalTenantStore } from "./store";
import { withoutInternalCompanies } from "./exclusion";
import { revenueMetrics } from "../revenue/metrics";

const actor = { type: "operator", id: "root" } as const;
const tenants = (status = "active"): any => ({ getTenant: async (id: string) => (id === "t-interna" || id === "t-cliente" ? { id, status } : null) });
const make = (status?: string) => {
  const store = new MemoryInternalTenantStore();
  const audit: string[] = [];
  const svc = new InternalTenantService({ store, tenants: tenants(status), audit: async (_t, _a, action) => void audit.push(action), now: () => 1000 });
  return { store, svc, audit };
};

describe("designación de empresa corporativa interna", () => {
  it("designa con motivo, es idempotente y queda auditada", async () => {
    const { svc, store, audit } = make();
    const a = await svc.designate("t-interna", { reason: "Uso propio de la compañía" }, actor);
    expect(a.changed).toBe(true);
    expect((await svc.designate("t-interna", { reason: "Otra vez, por si acaso" }, actor)).changed).toBe(false);
    expect([...(await store.ids())]).toEqual(["t-interna"]);
    expect(audit).toEqual(["internal_tenant.designated"]);
    expect((await store.events("t-interna")).length).toBe(1);
  });
  it("exige motivo, empresa existente y no archivada", async () => {
    const { svc } = make();
    await expect(svc.designate("t-interna", { reason: "no" }, actor)).rejects.toBeInstanceOf(InternalTenantError);
    await expect(svc.designate("no-existe", { reason: "motivo válido" }, actor)).rejects.toMatchObject({ code: "not_found" });
    await expect(make("archived").svc.designate("t-interna", { reason: "motivo válido" }, actor)).rejects.toMatchObject({ code: "invalid_state" });
  });
  it("se revoca y se puede volver a designar, conservando el historial", async () => {
    const { svc, store } = make();
    await svc.designate("t-interna", { reason: "Uso propio" }, actor);
    await svc.revoke("t-interna", "Deja de ser interna", actor);
    expect((await store.ids()).size).toBe(0);
    await expect(svc.revoke("t-interna", "Otra vez revocada", actor)).rejects.toMatchObject({ code: "invalid_state" });
    await svc.designate("t-interna", { reason: "Vuelve a serlo" }, actor);
    expect((await store.ids()).has("t-interna")).toBe(true);
    expect((await store.events("t-interna")).map((e) => e.action)).toEqual(["designated", "revoked", "designated"]);
  });
});

describe("las métricas comerciales no se alteran por empresas internas", () => {
  const ext = (id: number, companyId: number, amountCents: number): any => ({ id, companyId, serviceName: "S", status: "active", amountCents, currency: "eur", firstChargeAt: 0, currentPeriodStart: 1, currentPeriodEnd: 9e15, graceUntil: null, lastInvoiceId: null, updatedAt: 1 });
  const base = [ext(1, 10, 5000), ext(2, 20, 9900)];
  const metrics = (rows: any[]) => revenueMetrics({ external: rows, events: new Map(), now: 2, windowDays: 30 });

  it("sin empresas internas el resultado es idéntico", async () => {
    const store = new MemoryInternalTenantStore();
    const rows = await withoutInternalCompanies(base, store, async (c) => (c === 20 ? "t-interna" : "t-cliente"));
    expect(metrics(rows)).toEqual(metrics(base));
  });
  it("designar o revocar una empresa interna no cambia MRR, ARR ni clientes de pago de los demás", async () => {
    const store = new MemoryInternalTenantStore();
    const svc = new InternalTenantService({ store, tenants: tenants(), now: () => 1 });
    const of = async (c: number) => (c === 20 ? "t-interna" : "t-cliente");
    const antes = metrics(await withoutInternalCompanies(base, store, of));
    await svc.designate("t-interna", { reason: "Uso propio" }, actor);
    const interna = metrics(await withoutInternalCompanies(base, store, of));
    expect(antes.mrrCents).toBe(14900);
    expect(interna.mrrCents).toBe(5000);
    expect(interna.arrCents).toBe(60000);
    expect(interna.payingCompanies).toBe(1);
    await svc.revoke("t-interna", "Deja de ser interna", actor);
    expect(metrics(await withoutInternalCompanies(base, store, of))).toEqual(antes);
  });
  it("el lector ausente (módulo sin montar) no filtra nada", async () => {
    expect(await withoutInternalCompanies(base, undefined, async () => "t-interna")).toEqual(base);
  });
});

describe("panel comercial del CRM", () => {
  it("la empresa interna no cuenta como cliente, plataforma ni prospecto", async () => {
    const { CrmService } = await import("../crm/service");
    const { MemoryCrmStore } = await import("../crm/store");
    const store = new MemoryCrmStore();
    const internal = new MemoryInternalTenantStore();
    const crm = new CrmService({ store, internal });
    const own = await crm.createCompany({ name: "Propia" }, "op");
    const cli = await crm.createCompany({ name: "Cliente" }, "op");
    await store.update("companies", own.id, { tenantId: "t-propia" });
    await store.update("companies", cli.id, { tenantId: "t-cliente" });
    const before = (await crm.dashboard()).metrics;
    expect(before.customersWithPlatform).toBe(2);
    await internal.designate({ tenantId: "t-propia", licenseClass: "corporate_internal", reason: "uso propio", actor: "x", at: 1 });
    expect((await crm.dashboard()).metrics.customersWithPlatform).toBe(1);
    await internal.revoke({ tenantId: "t-propia", reason: "revocada", actor: "x", at: 2 });
    expect((await crm.dashboard()).metrics).toEqual(before);
  });
});

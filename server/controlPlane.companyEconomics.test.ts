/**
 * Agregado económico por empresa para los listados (`GET /cp/v1/revenue/companies`): contratado y facturación propia
 * separados, «sin dato» como null (nunca 0), permisos con los roles reales y entrada acotada. Datos sintéticos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { buildCompanyEconomics, CONTRACT_SCAN, RISK_DAYS } from "./revenue/companyEconomics";
import type { Contract } from "./crm/types";
import { MemoryCrmStore } from "./crm/store";
import { CrmService } from "./crm/service";
import { MemoryInvoicingStore } from "./invoicing/store";
import { lineOf, totals } from "./invoicing/rules";
import type { NewInvoice } from "./invoicing/types";
import { createControlPlaneApp } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { ROLE_SCOPES } from "./controlPlane/operatorRoles";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";

const T = Date.UTC(2026, 10, 1);

const contract = (p: Partial<Contract>): Contract => ({ id: 1, companyId: 1, status: "active", amountCents: 5000, currency: "EUR", billingInterval: "month", endDate: null, renewalDate: null, autoRenew: true, noticeDays: 30, ...p }) as Contract;

describe("agregado por empresa", () => {
  it("sin contratos ni facturas no hay cifras: null con su motivo, nunca 0", () => {
    const [row] = buildCompanyEconomics({ companyIds: [9], contracts: [], totals: [] });
    expect(row).toEqual({ companyId: 9, contracted: null, contractedUnavailable: "no_data", billing: null, billingUnavailable: "no_data", nextRenewal: null, renewalRisk: null });
    expect(buildCompanyEconomics({ companyIds: [9], contracts: [], totals: null })[0].billingUnavailable).toBe("not_mounted");
  });

  it("otra moneda o lectura incompleta de contratos: no se suma", () => {
    const [usd] = buildCompanyEconomics({ companyIds: [1], contracts: [contract({ currency: "USD" })], totals: [{ companyId: 1, currency: "USD", kind: "invoice", status: "issued", paymentStatus: "paid", count: 1, baseCents: 100 }] });
    expect(usd).toMatchObject({ contracted: null, contractedUnavailable: "other_currency", billing: null, billingUnavailable: "other_currency" });
    const many = Array.from({ length: CONTRACT_SCAN }, (_, n) => contract({ id: n }));
    expect(buildCompanyEconomics({ companyIds: [1], contracts: many, totals: [] })[0]).toMatchObject({ contracted: null, contractedUnavailable: "incomplete", nextRenewal: null });
  });

  it("solo cuentan firmados y activos; la renovación más próxima es un dato", () => {
    const [row] = buildCompanyEconomics({
      companyIds: [1],
      contracts: [
        contract({ id: 1, renewalDate: T + 20 }),
        contract({ id: 2, status: "signed", amountCents: 60_000, billingInterval: "year", endDate: T + 10, autoRenew: false, noticeDays: null }),
        contract({ id: 3, status: "draft", renewalDate: T }),
        contract({ id: 4, billingInterval: null, amountCents: 900 }),
        contract({ id: 5, companyId: 2 }),
      ],
      totals: [],
    });
    expect(row.contracted).toEqual({ contracts: 3, monthlyCents: 5000, yearlyCents: 60_000, otherContracts: 1 });
    expect(row.nextRenewal).toEqual({ at: T + 10, autoRenew: false, noticeDays: null });
  });

  describe("riesgo de renovación (60 días o menos sin renovación automática, o cobro fallido)", () => {
    const DAY = 86_400_000;
    const failed = { companyId: 1, currency: "EUR", kind: "invoice", status: "issued", paymentStatus: "failed", count: 1, baseCents: 100 } as const;
    const risk = (contracts: Contract[], totals: Parameters<typeof buildCompanyEconomics>[0]["totals"] = []) => buildCompanyEconomics({ companyIds: [1], contracts, totals, now: T })[0].renewalRisk;

    it("sin contratos vigentes o con lectura incompleta no se valora: null", () => {
      expect(risk([])).toBeNull();
      expect(risk([contract({ status: "draft", autoRenew: false, endDate: T + DAY })])).toBeNull();
      expect(risk([contract({ status: "ended", autoRenew: false, endDate: T + DAY })], [failed])).toBeNull();
      expect(risk(Array.from({ length: CONTRACT_SCAN }, (_, n) => contract({ id: n, autoRenew: false, endDate: T })))).toBeNull();
    });

    it("vence o renueva en 60 días o menos sin renovación automática: en riesgo; a 61 días o con renovación automática, no", () => {
      expect(risk([contract({ autoRenew: false, renewalDate: T + RISK_DAYS * DAY })])).toEqual({ atRisk: true, reasons: ["renewal_soon"] });
      expect(risk([contract({ autoRenew: false, renewalDate: null, endDate: T + 3 * DAY })])).toEqual({ atRisk: true, reasons: ["renewal_soon"] });
      expect(risk([contract({ autoRenew: false, renewalDate: T - DAY })])).toEqual({ atRisk: true, reasons: ["renewal_soon"] }); // ya vencida
      expect(risk([contract({ autoRenew: false, renewalDate: T + RISK_DAYS * DAY + 1 })])).toEqual({ atRisk: false, reasons: [] });
      expect(risk([contract({ autoRenew: true, renewalDate: T + DAY })])).toEqual({ atRisk: false, reasons: [] });
      expect(risk([contract({ autoRenew: false, renewalDate: null, endDate: null })])).toEqual({ atRisk: false, reasons: [] });
      // Basta con que uno de los vigentes esté cerca
      expect(risk([contract({ id: 1, autoRenew: true, renewalDate: T + DAY }), contract({ id: 2, autoRenew: false, endDate: T + 30 * DAY })])!.atRisk).toBe(true);
    });

    it("un cobro fallido pone en riesgo aunque la renovación esté lejos; ambos motivos se acumulan", () => {
      expect(risk([contract({ autoRenew: true, renewalDate: T + 300 * DAY })], [failed])).toEqual({ atRisk: true, reasons: ["failed_payment"] });
      expect(risk([contract({ autoRenew: false, renewalDate: T + DAY })], [failed])).toEqual({ atRisk: true, reasons: ["renewal_soon", "failed_payment"] });
      // Un cobro fallido en otra moneda deja la facturación sin dato: no se cuenta como motivo
      expect(risk([contract({ autoRenew: true })], [{ ...failed, currency: "USD" }])).toEqual({ atRisk: false, reasons: [] });
      // Pendiente sin fallo no es riesgo
      expect(risk([contract({ autoRenew: true })], [{ ...failed, paymentStatus: "pending" }])).toEqual({ atRisk: false, reasons: [] });
    });
  });
});

describe("GET /cp/v1/revenue/companies", () => {
  let server: http.Server;
  let port: number;
  let a: number;
  let b: number;
  const store = new MemoryInvoicingStore();
  const token = (role: string) => `agregado-${role}-token-aaaaaaaaaaaaaaaaaaaa`;
  const roles = ["sales", "support", "readonly", "admin", "superadmin"] as const;

  beforeAll(async () => {
    const reg = new MemoryTenantRegistryStore();
    const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    const crmStore = new MemoryCrmStore();
    const crm = new CrmService({ store: crmStore });
    a = (await crm.createCompany({ name: "Sintética A SL" }, "operator:test")).id;
    b = (await crm.createCompany({ name: "Sintética B SL" }, "operator:test")).id;
    const c = await crm.createContract({ companyId: a, amountCents: 5200, currency: "EUR", billingInterval: "month" }, "operator:test");
    await crmStore.update("contracts", c.id, { status: "active" });
    const draft = (n: number, cents: number, paymentStatus: NewInvoice["paymentStatus"]): NewInvoice => {
      const lines = [lineOf(1, "Cuota", 1, cents, 2100)];
      return { sourceKey: `k:${n}`, kind: "invoice", paymentStatus, companyId: a, billingRef: "charge:1", paymentRef: null, originalInvoiceId: null, operationDate: "2026-11-01", periodStart: null, periodEnd: null, periodLabel: null, currency: "EUR", ...totals(lines), customer: null, notes: null, createdBy: "operator:test", createdAt: T, lines };
    };
    await store.insertDraft(draft(1, 1000, "paid"));
    await store.insertDraft(draft(2, 200, "pending"));
    await store.insertDraft(draft(3, 30, "failed"));
    for (const r of store.rows) r.status = "issued";
    await store.insertDraft(draft(4, 99_999, "pending")); // se queda en borrador: no cuenta
    server = http.createServer(
      createControlPlaneApp({
        tokens: roles.map((r) => ({ id: `rol-${r}`, sha256: hashToken(token(r)), scopes: [...ROLE_SCOPES[r]] })),
        registry: new TenantRegistryService(reg, () => ring),
        reader: reg,
        entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
        quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
        platformTarget: "edge.example.com",
        crm: { service: crm, store: crmStore },
        invoicing: { store, issueEnabled: false, seriesCode: "EB" },
      }),
    );
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });

  const call = (path: string, bearer: string) =>
    new Promise<{ status: number; json: any }>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path: `/cp/v1${path}`, headers: { authorization: `Bearer ${bearer}` } }, (res) => {
          let body = "";
          res.on("data", (x) => (body += x));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, json: body ? JSON.parse(body) : null }));
        })
        .on("error", reject);
    });

  it("exige crm:read y billing:read: Soporte recibe 403 sin cifras", async () => {
    for (const r of roles) {
      const res = await call(`/revenue/companies?ids=${a}`, token(r));
      const allowed = ROLE_SCOPES[r].includes("billing:read");
      expect(res.status, r).toBe(allowed ? 200 : 403);
      if (!allowed) expect(JSON.stringify(res.json)).not.toMatch(/Cents/);
    }
    expect((await call(`/revenue/companies?ids=${a}`, "token-inventado-xxxxxxxxxxxxxxxxxxxx")).status).toBe(401);
  });

  it("cifras separadas por empresa y «sin dato» para la que no tiene nada", async () => {
    const res = await call(`/revenue/companies?ids=${a},${b},${a}`, token("sales"));
    expect(res.json).toMatchObject({ available: true, currency: "EUR", invoicingMode: "test" });
    expect(res.json.companies).toHaveLength(2);
    expect(res.json.companies[0]).toMatchObject({
      companyId: a,
      contracted: { contracts: 1, monthlyCents: 5200, yearlyCents: 0 },
      billing: { invoices: 3, invoicedCents: 1230, collectedCents: 1000, pendingCents: 230, pendingCount: 2, failedCount: 1 },
      // Contrato vigente con un cobro fallido: en riesgo por ese motivo (sin fecha de renovación, no por cercanía)
      renewalRisk: { atRisk: true, reasons: ["failed_payment"] },
    });
    expect(res.json.basis.renewalRisk).toMatch(/60 días/);
    expect(res.json.companies[1]).toMatchObject({ companyId: b, contracted: null, billing: null, billingUnavailable: "no_data", renewalRisk: null });
  });

  it("entrada acotada: sin ids, con basura o con más de 100 se rechaza", async () => {
    for (const q of ["", "?ids=", "?ids=1;2", "?ids=-1", `?ids=${Array.from({ length: 101 }, (_, n) => n + 1).join(",")}`]) {
      expect((await call(`/revenue/companies${q}`, token("admin"))).status, q).toBe(400);
    }
  });
});

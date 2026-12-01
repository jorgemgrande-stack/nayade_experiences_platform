/**
 * Servicio externo (recurrente y operación) sobre una empresa que YA tiene plataforma (fila 56, punto 2; Core #1142)
 * contra MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL; BD propia `f56d_externo_plataforma` creada y borrada aquí,
 * con todas las migraciones del CRM). Las versiones sin MySQL son external/service.test.ts y external/operations.test.ts.
 * Aquí se comprueba lo que depende del almacén real: sin confirmación no queda ninguna fila (ni contratación, ni
 * contrato, ni evento); con confirmación y motivo, la confirmación persiste en `external_subscription_events` /
 * `external_operation_events` (`no_duplicate_plan_confirmed`, actor y motivo) y la nota en `crm_activities`.
 * Sin Stripe. Datos sintéticos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";
import { CrmService } from "../crm/service";
import { MysqlCrmStore } from "../crm/mysqlStore";
import { ChargeService, MemoryChargeStore } from "../invoicing/charges";
import { MemoryInvoicingStore } from "../invoicing/store";
import { ExternalOperationsService, type OpLine } from "./operations";
import { MysqlOperationStore } from "./operationsStore";
import { ExternalService } from "./service";
import { MysqlExternalStore } from "./store";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "f56d_externo_plataforma";
const T = Date.UTC(2026, 9, 27, 9);
const urls = { acceptance: "https://admin.example/a", setupSuccess: "https://admin.example/ok", setupCancel: "https://admin.example/ko", portalReturn: "https://admin.example" };
const INPUT = { service: { key: "skinet", name: "SkiNet" }, amountCents: 100_000, taxRateBp: 2100, firstChargeDate: "2026-11-01", conditions: "Condiciones del servicio de prueba suficientemente largas." };
const REASON = "Infraestructura externa gestionada; el plan Essential no la incluye";
const fixed = (key: string, concept: string, quantity: number, unitCents: number): OpLine => ({ key, concept, category: "service", pricing: "fixed", quantity, unitCents });
const INFRA = { kind: "infrastructure" as const, title: "Infraestructura gestionada", taxRateBp: 2100, billingDay: 1, dueDays: 10, startPeriod: "2026-11", recipientEmail: "it@cliente.example", lines: [fixed("srv", "Servidor dedicado", 1, 30_000)] };

describe.skipIf(!URL_)("servicio externo sobre una empresa con plataforma, con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let crmStore: MysqlCrmStore;
  let crm: CrmService;
  let store: MysqlExternalStore;
  let svc: ExternalService;
  let opStore: MysqlOperationStore;
  let ops: ExternalOperationsService;
  let mixta: number;
  let sola: number;
  const q = async (sql: string, p: unknown[] = []) => (await pool.query<mysql.RowDataPacket[]>(sql, p))[0];
  // mysql2 devuelve las columnas JSON ya convertidas
  const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
  const n = async (sql: string, p: unknown[] = []) => Number((await q(sql, p))[0].n);

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    const { migrations, errors } = loadMigrations(path.resolve(__dirname, "../../db/crm/migrations"));
    if (errors.length) throw new Error(errors.join("; "));
    for (const m of migrations) for (const s of splitStatements(m.up)) await pool.query(s);
    crmStore = new MysqlCrmStore(pool);
    crm = new CrmService({ store: crmStore, now: () => T });
    store = new MysqlExternalStore(pool, "test");
    svc = new ExternalService({ store, crm, crmStore, mode: "test", namespace: "f56d", urls, now: () => T });
    // Empresa con plataforma (tenantId lo fija la activación; aquí se anota directamente) y empresa sin ella
    const fiscal = { legalName: "MIXTA F56D SL", taxId: "B00000000", address: "Calle Falsa 1", postalCode: "18001", city: "Granada", country: "ES" };
    mixta = (await crm.createCompany({ name: "Mixta F56D SL", ...fiscal, taxId: "B00000001" }, "operator:test")).id;
    await crmStore.update("companies", mixta, { tenantId: "t-mixta-f56d" });
    sola = (await crm.createCompany({ name: "Sola F56D SL", ...fiscal, taxId: "B00000002" }, "operator:test")).id;
    // Operaciones: almacén MySQL; cargos y facturas en memoria (no son objeto de esta prueba)
    const company = async (id: number) => {
      const c = await crmStore.get("companies", id);
      return c ? { id: c.id, name: c.name, legalName: c.legalName, taxId: c.taxId, address: c.address, postalCode: c.postalCode, city: c.city, country: c.country, tenantId: c.tenantId, billingEmail: c.billingEmail, email: c.email } : null;
    };
    const invoices = new MemoryInvoicingStore();
    const charges = new ChargeService({ charges: new MemoryChargeStore(), invoices, company, now: () => T });
    opStore = new MysqlOperationStore(pool, "test");
    ops = new ExternalOperationsService({ store: opStore, company, charges, invoices, namespace: "f56d", now: () => T });
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("recurrente: sin confirmación no queda ninguna fila; con confirmación y motivo persisten la contratación, los dos eventos y la nota de la empresa", async () => {
    await expect(svc.create({ companyId: mixta, ...INPUT }, "operator:test")).rejects.toMatchObject({ code: "invalid_state", message: expect.stringMatching(/ya es cliente de Elephant Core/) });
    await expect(svc.create({ companyId: mixta, ...INPUT, confirmNoDuplicatePlan: true, confirmReason: "   " }, "operator:test")).rejects.toMatchObject({ code: "invalid_input" });
    expect(await n("SELECT COUNT(*) AS n FROM external_subscriptions WHERE company_id = ?", [mixta])).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM crm_contracts WHERE company_id = ?", [mixta])).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM crm_activities WHERE entity_type = 'company' AND entity_id = ? AND summary LIKE '%no duplica el plan%'", [mixta])).toBe(0);

    const x = await svc.create({ companyId: mixta, ...INPUT, confirmNoDuplicatePlan: true, confirmReason: REASON }, "operator:ana");
    expect((await q("SELECT company_id, contract_id, status FROM external_subscriptions WHERE id = ?", [x.id]))[0]).toMatchObject({ company_id: mixta, contract_id: x.contractId, status: "awaiting_acceptance" });
    expect(await n("SELECT COUNT(*) AS n FROM crm_contracts WHERE id = ? AND company_id = ?", [x.contractId, mixta])).toBe(1);
    const ev = await q("SELECT kind, actor, detail_json FROM external_subscription_events WHERE external_id = ? ORDER BY id", [x.id]);
    const created = ev.find((e) => e.kind === "created")!;
    expect(json(created.detail_json)).toMatchObject({ contractId: x.contractId, tenantId: "t-mixta-f56d", noDuplicatePlanConfirmed: true });
    const confirmed = ev.find((e) => e.kind === "no_duplicate_plan_confirmed")!;
    expect(confirmed.actor).toBe("operator:ana");
    expect(json(confirmed.detail_json)).toEqual({ tenantId: "t-mixta-f56d", reason: REASON });
    // Nota en la ficha de la empresa (crm_activities) y la del contrato de siempre
    const notes = (await crmStore.list("activities", { entityType: "company", entityId: mixta })).map((a) => a.summary);
    expect(notes.filter((s) => /no duplica el plan/.test(s) && /t-mixta-f56d/.test(s) && s.includes(REASON))).toHaveLength(1);
    expect((await crmStore.list("activities", { entityType: "contract", entityId: x.contractId })).some((a) => /Servicio externo SkiNet/.test(a.summary))).toBe(true);
    // Lo lee también el servicio desde el almacén real
    expect((await svc.detail(x.id)).events.map((e) => e.kind)).toEqual(["created", "no_duplicate_plan_confirmed"]);

    // Sin plataforma: el campo se ignora y no deja rastro
    const y = await svc.create({ companyId: sola, ...INPUT, confirmNoDuplicatePlan: true, confirmReason: "No hace falta" }, "operator:test");
    expect(await n("SELECT COUNT(*) AS n FROM external_subscription_events WHERE external_id = ? AND kind = 'no_duplicate_plan_confirmed'", [y.id])).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM crm_activities WHERE entity_type = 'company' AND entity_id = ? AND summary LIKE '%no duplica el plan%'", [sola])).toBe(0);
  }, 60_000);

  it("operación de infraestructura: sin confirmación no queda ninguna fila; con confirmación persisten la operación y sus eventos", async () => {
    await expect(ops.create({ ...INFRA, companyId: mixta }, "operator:ana")).rejects.toMatchObject({ code: "invalid_state" });
    await expect(ops.create({ ...INFRA, companyId: mixta, confirmNoDuplicatePlan: true, confirmReason: "ok" }, "operator:ana")).rejects.toMatchObject({ code: "invalid_input" });
    expect(await n("SELECT COUNT(*) AS n FROM external_operations WHERE company_id = ?", [mixta])).toBe(0);

    const r = await ops.create({ ...INFRA, companyId: mixta, confirmNoDuplicatePlan: true, confirmReason: REASON }, "operator:ana");
    expect(await n("SELECT COUNT(*) AS n FROM external_operations WHERE id = ? AND company_id = ?", [r.operation.id, mixta])).toBe(1);
    const ev = await q("SELECT kind, actor, detail_json FROM external_operation_events WHERE operation_id = ? ORDER BY id", [r.operation.id]);
    expect(json(ev.find((e) => e.kind === "created")!.detail_json)).toMatchObject({ kind: "infrastructure", tenantId: "t-mixta-f56d", noDuplicatePlanConfirmed: true });
    const confirmed = ev.find((e) => e.kind === "no_duplicate_plan_confirmed")!;
    expect(confirmed.actor).toBe("operator:ana");
    expect(json(confirmed.detail_json)).toEqual({ tenantId: "t-mixta-f56d", reason: REASON });

    const plain = await ops.create({ ...INFRA, companyId: sola }, "operator:ana");
    expect(await n("SELECT COUNT(*) AS n FROM external_operation_events WHERE operation_id = ? AND kind = 'no_duplicate_plan_confirmed'", [plain.operation.id])).toBe(0);
  }, 60_000);
});

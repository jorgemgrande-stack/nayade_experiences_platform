/**
 * Baja asistida de un servicio externo cobrado en Stripe (fila 56, punto 4; Core #1144) contra MySQL real (opt-in,
 * REGISTRY_TEST_DATABASE_URL; BD propia `f56d_baja_externos` creada y borrada aquí, con todas las migraciones del CRM).
 * La versión sin MySQL es bajaFinPeriodo.test.ts. Aquí se comprueba lo que depende del almacén real: el evento
 * `cancellation_requested` queda en `external_subscription_events` con su `ref` y la clave única
 * `uq_external_event_ref` hace idempotente la repetición; la contratación y el contrato del CRM no cambian hasta que
 * Stripe confirma; la confirmación persiste `canceled` en ambas tablas y la nota en `crm_activities`.
 * Doble de Stripe (`FakeStripeGateway`): nunca se toca Stripe real. Datos sintéticos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";
import { CrmService } from "../crm/service";
import { MysqlCrmStore } from "../crm/mysqlStore";
import type { GwSubscription } from "../stripe/gateway";
import { FakeStripeGateway } from "../stripe/testing";
import { ExternalService } from "./service";
import { MysqlExternalStore, type NewExternal } from "./store";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "f56d_baja_externos";
const T = Date.UTC(2027, 0, 10, 8);
const PERIOD_END = Math.floor(Date.UTC(2027, 1, 1, 7) / 1000);
const urls = { acceptance: "https://admin.example/a", setupSuccess: "https://admin.example/ok", setupCancel: "https://admin.example/ko", portalReturn: "https://admin.example" };
const REASON = "El cliente no renueva el servicio gestionado";

describe.skipIf(!URL_)("baja asistida de un servicio externo con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let crmStore: MysqlCrmStore;
  let crm: CrmService;
  let store: MysqlExternalStore;
  let gw: FakeStripeGateway;
  let svc: ExternalService;
  const q = async (sql: string, p: unknown[] = []) => (await pool.query<mysql.RowDataPacket[]>(sql, p))[0];
  // mysql2 devuelve las columnas JSON ya convertidas
  const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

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
    gw = new FakeStripeGateway();
    svc = new ExternalService({ store, crm, crmStore, gateway: gw, mode: "test", namespace: "f56d", urls, now: () => T });
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  /** Contratación activa en Stripe (ids ficticios) con su contrato activo en el CRM, como las deja el alta real. */
  async function world(tag: string) {
    const company = await crm.createCompany({ name: `Externa Baja ${tag} SL` }, "operator:test");
    const contract = await crm.createContract({ companyId: company.id, amountCents: 100_000, currency: "EUR", billingInterval: "month" }, "operator:test");
    await crmStore.update("contracts", contract.id, { status: "active" });
    const sub = `sub_f56d_${tag}`;
    const base: NewExternal = {
      contractId: contract.id, companyId: company.id, serviceKey: "skinet", serviceName: "SkiNet", amountCents: 100_000, currency: "EUR", taxRateBp: 2100, interval: "month", intervalCount: 1,
      durationPeriods: null, endsAt: null, baseAmountCents: null, adjustment: null, billingDay: 1, billingHour: 8, timezone: "Europe/Madrid", graceDays: 5, firstChargeAt: Date.UTC(2026, 10, 1, 7),
      externalRef: `sintetico:baja:${tag}`, status: "active", stripeCustomerId: `cus_f56d_${tag}`, stripeSetupSessionId: null, stripePaymentMethodId: "pm_x", stripeSubscriptionId: sub, stripeTestClockId: null,
      lastInvoiceId: null, lastInvoiceStatus: null, currentPeriodStart: Date.UTC(2027, 0, 1, 7), currentPeriodEnd: PERIOD_END * 1000, graceUntil: null, decisionReason: null, createdBy: "operator:test", createdAt: T,
    };
    const x = await store.insert(base);
    const gwSub: GwSubscription = { id: sub, customerId: base.stripeCustomerId!, status: "active", cancelAt: null, cancelAtPeriodEnd: false, currentPeriodEnd: PERIOD_END, latestInvoiceId: null, priceIds: [], metadata: { es_external_id: String(x.id), es_env: "f56d" } };
    gw.subscriptions.set(sub, gwSub);
    const eventRows = () => q("SELECT kind, ref, actor, detail_json FROM external_subscription_events WHERE external_id = ? ORDER BY id", [x.id]);
    const status = async () => String((await q("SELECT status FROM external_subscriptions WHERE id = ?", [x.id]))[0].status);
    const contractStatus = async () => String((await q("SELECT status FROM crm_contracts WHERE id = ?", [contract.id]))[0].status);
    const notes = async () => (await crmStore.list("activities", { entityType: "contract", entityId: contract.id })).map((a) => a.summary);
    return { x, sub, gwSub, contract, eventRows, status, contractStatus, notes };
  }

  it("programa el fin al final del periodo pagado: el evento persiste con su ref, repetirlo no duplica (clave única) y nada cambia hasta que Stripe confirma", async () => {
    const w = await world("a");
    const r = await svc.requestCancellation(w.x.id, REASON, "operator:ana");
    expect(r).toMatchObject({ effectiveAt: PERIOD_END * 1000, repeated: false });
    expect(gw.calls.filter((c) => c.op.startsWith("subscriptions.update(cancel_at_period_end)") && c.key === `ext-cancel-f56d-${w.x.id}`)).toHaveLength(1);
    expect(gw.calls.some((c) => /refund|credit/i.test(c.op))).toBe(false);

    // Persistido en external_subscription_events con la referencia de la suscripción
    let ev = await w.eventRows();
    expect(ev.map((e) => [e.kind, e.ref, e.actor])).toEqual([["cancellation_requested", `cancel:${w.sub}`, "operator:ana"]]);
    expect(json(ev[0].detail_json)).toMatchObject({ reason: REASON, effectiveAt: PERIOD_END * 1000, refund: false, proration: false });
    // La contratación y el contrato del CRM siguen activos en la base de datos
    expect(await w.status()).toBe("active");
    expect(await w.contractStatus()).toBe("active");
    expect((await w.notes()).filter((s) => /Baja del servicio externo SkiNet solicitada/.test(s) && /1\/2\/2027/.test(s) && /sin reembolso/.test(s))).toHaveLength(1);
    // La ficha, leída del almacén real, expone la baja pendiente
    expect((await svc.detail(w.x.id)).pendingCancellation).toMatchObject({ requestedAt: T, effectiveAt: PERIOD_END * 1000, reason: REASON, actor: "operator:ana" });

    // Repetida: uq_external_event_ref (external_id, kind, ref) deja una sola fila; sin segunda llamada efectiva ni nota
    const again = await svc.requestCancellation(w.x.id, "Otro motivo que llega después", "operator:bea");
    expect(again.repeated).toBe(true);
    ev = await w.eventRows();
    expect(ev).toHaveLength(1);
    expect((await w.notes()).filter((s) => /Baja del servicio externo/.test(s))).toHaveLength(1);
    expect(Number((await q("SELECT COUNT(*) AS n FROM external_subscription_events WHERE external_id = ? AND kind = 'cancellation_requested'", [w.x.id]))[0].n)).toBe(1);
  }, 60_000);

  it("el webhook de Stripe confirma el fin: `canceled` persiste en la contratación, el contrato queda `cancelled` y el webhook repetido no añade filas", async () => {
    const w = await world("b");
    await svc.requestCancellation(w.x.id, REASON, "operator:ana");
    expect(await svc.handleSubscription({ ...w.gwSub, status: "canceled", cancelAtPeriodEnd: true, cancelAt: PERIOD_END })).toBe("active → canceled");
    expect(await w.status()).toBe("canceled");
    expect(await w.contractStatus()).toBe("cancelled");
    const ev = await w.eventRows();
    expect(ev.map((e) => [e.kind, e.ref, e.actor])).toEqual([
      ["cancellation_requested", `cancel:${w.sub}`, "operator:ana"],
      ["canceled", `stripe:${w.sub}`, "system:stripe"],
    ]);
    expect(json(ev[1].detail_json)).toMatchObject({ by: "stripe", requested: true, from: "active" });
    expect((await svc.detail(w.x.id)).pendingCancellation).toBeNull();
    expect((await w.notes()).some((s) => /Baja del servicio externo SkiNet efectiva/.test(s))).toBe(true);
    // Mismo webhook otra vez: sin cambios y sin filas nuevas
    expect(await svc.handleSubscription({ ...w.gwSub, status: "canceled" })).toMatch(/^Sin cambios/);
    expect(await w.eventRows()).toHaveLength(2);
    // Y una baja sobre lo ya cancelado se rechaza sin escribir nada
    await expect(svc.requestCancellation(w.x.id, REASON, "operator:ana")).rejects.toMatchObject({ code: "invalid_state" });
    expect(await w.eventRows()).toHaveLength(2);
  }, 60_000);

  it("una cancelación hecha desde Stripe sin solicitud previa también persiste (`requested: false`) y cierra el contrato", async () => {
    const w = await world("c");
    await svc.handleSubscription({ ...w.gwSub, status: "canceled" });
    const ev = await w.eventRows();
    expect(ev.map((e) => e.kind)).toEqual(["canceled"]);
    expect(json(ev[0].detail_json)).toMatchObject({ by: "stripe", requested: false });
    expect(await w.status()).toBe("canceled");
    expect(await w.contractStatus()).toBe("cancelled");
  }, 60_000);

  it("la cancelación directa de lo que ya cobra sigue rechazada (409) y no escribe nada; el otro modo no ve la contratación", async () => {
    const w = await world("d");
    await expect(svc.cancel(w.x.id, "Motivo suficiente", "operator:ana")).rejects.toMatchObject({ code: "invalid_state", message: expect.stringMatching(/baja asistida/) });
    expect(await w.eventRows()).toHaveLength(0);
    expect(await w.status()).toBe("active");
    expect(await new MysqlExternalStore(pool, "live").get(w.x.id)).toBeNull();
  }, 60_000);
});

/**
 * Pedidos de dominio contra MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL): migraciones del CRM completas, unicidad
 * de dominio retenido y de clave de pedido, y cambio optimista.
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";
import { MysqlDomainOrderStore, MysqlDomainRenewalStore } from "./domainOrdersMysql";
import type { NewDomainOrder } from "./domainOrders";
import { MysqlCenterStateStore } from "../domainCenter/io";
import { MysqlDomainServiceStore, MysqlMailRenewalStore } from "./domainServicesMysql";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "es_domain_orders_test";
const DIR = path.resolve(__dirname, "../../db/crm/migrations");

describe.skipIf(!URL_)("pedidos de dominio (MySQL)", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    pool = mysql.createPool({ uri: u.toString(), connectionLimit: 4 });
    const ddl = fs.readFileSync(path.resolve(__dirname, "../../db/crm/0000_crm.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const s of ddl.split(/;\s*(?:\r?\n|$)/).map((x) => x.trim()).filter(Boolean)) await pool.query(s);
    const all = loadMigrations(DIR).migrations;
    expect(all.map((m) => m.id)).toEqual(expect.arrayContaining(["0054_domain_orders", "0055_domain_renewals", "0056_domain_services", "0057_domain_center", "0058_domain_service_terms"]));
    for (const m of all) for (const s of splitStatements(m.up)) await pool.query(s);
  }, 120_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  const order = (over: Partial<NewDomainOrder> = {}): NewDomainOrder => ({
    tenantId: "t1-uno", orderKey: "clave-0001", domain: "a.es", tld: "es", simulated: true, netCents: 1900, renewalNetCents: 1900, providerCostCents: 975, requestedBy: "user:1", createdAt: 1000,
    registrant: { holderType: "person", firstName: "Ana", lastName: "Prueba", email: "ana@example.test", phone: "+34.600000000", address: "Calle 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" },
    ...over,
  });

  it("correo y traslados: uno vivo por dominio y tipo, clave única, DNS guardados y cambio optimista", async () => {
    const store = new MysqlDomainServiceStore(pool, "test");
    const base = { tenantId: "t1-uno", orderKey: "serv-0001", kind: "transfer" as const, domain: "b.es", tld: "es", simulated: true, registrant: order().registrant, netCents: 1900, renewalNetCents: 1900, providerCostCents: 470, nameservers: ["ns1.example", "ns2.example"], requestedBy: "user:1", acceptance: null, createdAt: 1000 };
    const a = await store.insert(base);
    expect(a.service).toMatchObject({ status: "awaiting_payment", version: 1, nameservers: ["ns1.example", "ns2.example"], registrant: { firstName: "Ana" }, dns: null });
    expect(await store.insert(base)).toMatchObject({ created: false, service: { id: a.service.id } });
    const acceptance = { version: "mail-0123456789abcdef", locale: "es" as const, title: "Condiciones", lines: ["Precio: 54,45 €"], general: "Generales", links: [{ label: "Términos", url: "https://www.bigelephant.es/terminos-y-condiciones" }], accept: "Acepto", acceptedAt: 1234 };
    const signed = await store.insert({ ...base, orderKey: "serv-firma", kind: "mail", domain: "firmado.es", acceptance });
    expect((await store.get(signed.service.id))!.acceptance).toEqual(acceptance);
    await expect(store.insert({ ...base, tenantId: "t2-dos", orderKey: "serv-0002" })).rejects.toMatchObject({ code: "domain_taken" });
    // Otro tipo sobre el mismo dominio sí se puede
    const mail = await store.insert({ ...base, orderKey: "serv-0003", kind: "mail", registrant: null, nameservers: [] });
    expect(mail.created).toBe(true);
    const dns = { state: "pending_confirmation" as const, current: [], next: [{ host: "@", value: "mail.b.es", priority: 10 }] };
    expect(await store.update(mail.service.id, 1, { status: "active", dns, expiresAt: 9_000_000, autorenewOffAt: 5 }, 2000)).toMatchObject({ status: "active", dns, expiresAt: 9_000_000, version: 2 });
    expect(await store.update(mail.service.id, 1, { status: "review" }, 3000)).toBeNull();
    await store.update(a.service.id, 1, { status: "refund_required", transferState: "REJECTED" }, 3000);
    expect((await store.insert({ ...base, tenantId: "t2-dos", orderKey: "serv-0002" })).created).toBe(true);
    expect(await store.list({ tenantId: "t1-uno" })).toHaveLength(3);
    expect(await new MysqlDomainServiceStore(pool, "live").list()).toEqual([]);
    const renewals = new MysqlMailRenewalStore(pool, "test");
    const cycle = { serviceId: mail.service.id, tenantId: "t1-uno", domain: "b.es", simulated: true, expiresAt: 9_000_000, netCents: 4000, createdAt: 10 };
    const first = await renewals.open(cycle);
    expect(await renewals.open(cycle)).toMatchObject({ id: first.id, status: "upcoming", version: 1 });
    expect(await renewals.update(first.id, 1, { status: "renewing", attemptedAt: 20, notice30At: 15 }, 20)).toMatchObject({ status: "renewing", attemptedAt: 20, version: 2 });
    expect(await renewals.update(first.id, 1, { status: "renewed" }, 30)).toBeNull();
    expect(await renewals.list({ serviceId: mail.service.id, statuses: ["renewing"] })).toHaveLength(1);
  });

  it("centro de dominios: ajustes y resoluciones por entorno; la primera resolución se conserva", async () => {
    const store = new MysqlCenterStateStore(pool, "test");
    expect(await store.get("balance")).toBeNull();
    await store.set("balance", { totalCents: 100 }, 1);
    await store.set("balance", { totalCents: 200 }, 2);
    await store.set("balance_was_low", false, 3);
    expect(await store.get("balance")).toEqual({ totalCents: 200 });
    expect(await store.get("balance_was_low")).toBe(false);
    await store.resolve("refund_pending:order:1", "ana", "hecho", 10, { key: "refund_pending:order:1", title: "Devolución pendiente" } as never);
    await store.resolve("refund_pending:order:1", "otro", null, 20, null);
    expect((await store.resolutions()).get("refund_pending:order:1")).toEqual({ at: 10, by: "ana", note: "hecho", incident: { key: "refund_pending:order:1", title: "Devolución pendiente" } });
    expect(await new MysqlCenterStateStore(pool, "live").get("balance")).toBeNull();
  });

  it("una sola compra viva por dominio y por clave; al terminar sin registrar se libera; cambio optimista", async () => {
    const store = new MysqlDomainOrderStore(pool, "test");
    const a = await store.insert(order());
    expect(a.created).toBe(true);
    expect(a.order).toMatchObject({ status: "awaiting_payment", version: 1, registrant: { firstName: "Ana" } });
    expect(await store.insert(order())).toMatchObject({ created: false, order: { id: a.order.id } });
    await expect(store.insert(order({ tenantId: "t2-dos", orderKey: "clave-0002" }))).rejects.toMatchObject({ code: "domain_taken" });

    const paid = await store.update(a.order.id, 1, { paymentRef: "sim:paid:1" }, 2000);
    expect(paid).toMatchObject({ version: 2, paymentRef: "sim:paid:1" });
    expect(await store.update(a.order.id, 1, { status: "registering" }, 3000)).toBeNull();
    // Pasar a «registrando» sigue reteniendo el dominio
    await store.update(a.order.id, 2, { status: "registering", attemptedAt: 3000 }, 3000);
    await expect(store.insert(order({ tenantId: "t2-dos", orderKey: "clave-0002" }))).rejects.toMatchObject({ code: "domain_taken" });
    await store.update(a.order.id, 3, { status: "refund_required", detail: "registrar_rejected" }, 4000);
    expect((await store.insert(order({ tenantId: "t2-dos", orderKey: "clave-0002" }))).created).toBe(true);

    expect(await store.list({ tenantId: "t1-uno" })).toHaveLength(1);
    expect(await store.list({ statuses: ["awaiting_payment"] })).toHaveLength(1);
    expect(await store.list({ updatedSince: 3500, statuses: ["refund_required"] })).toHaveLength(1);
    expect(await new MysqlDomainOrderStore(pool, "live").list()).toEqual([]);

    // Renovaciones: un registro por vencimiento y cambio optimista; caducidad y autorrenovación en el pedido
    const renewals = new MysqlDomainRenewalStore(pool, "test");
    const cycle = { orderId: a.order.id, tenantId: "t1-uno", domain: "a.es", simulated: true, expiresAt: 5_000_000, netCents: 1900, createdAt: 10 };
    const first = await renewals.open(cycle);
    expect(await renewals.open(cycle)).toMatchObject({ id: first.id, status: "upcoming", version: 1 });
    expect(await renewals.update(first.id, 1, { status: "paid", paidAt: 20 }, 20)).toMatchObject({ status: "paid", version: 2 });
    expect(await renewals.update(first.id, 1, { status: "renewed" }, 30)).toBeNull();
    expect(await renewals.list({ orderId: a.order.id })).toHaveLength(1);
    const cur = (await store.get(a.order.id))!;
    expect(await store.update(cur.id, cur.version, { expiresAt: 9_000_000, autorenewOffAt: 40, autorenewOffBy: "op" }, 40)).toMatchObject({ expiresAt: 9_000_000, autorenewOffBy: "op" });
  });
});

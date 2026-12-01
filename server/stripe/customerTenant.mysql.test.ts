/**
 * `tenant_id` del Customer hacia delante contra MySQL real (opt-in, REGISTRY_TEST_DATABASE_URL; BD propia
 * `f56b_customer_tenant` creada y borrada aquí, con todas las migraciones del CRM): la clave única
 * `uq_stripe_customer_tenant` es la que impide que dos Customers compartan tenant, también entre modos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { loadMigrations, splitStatements } from "../../scripts/db/migrationLib";
import { MysqlStripeStore } from "./store";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "f56b_customer_tenant";
const now = Date.UTC(2026, 11, 1, 12);

describe.skipIf(!URL_)("tenant_id del Customer hacia delante con MySQL real", () => {
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let test: MysqlStripeStore;
  let live: MysqlStripeStore;
  const ids: number[] = [];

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
    for (const name of ["Externo Primero SL", "SaaS Previo SL", "Tercera SL", "Live Sin Tenant SL"]) {
      const [c] = (await pool.query("INSERT INTO crm_companies (name, created_at) VALUES (?, ?)", [name, now])) as unknown as [{ insertId: number }];
      ids.push(c.insertId);
    }
    test = new MysqlStripeStore(pool, "test");
    live = new MysqlStripeStore(pool, "live");
  }, 180_000);

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin?.end();
  });

  it("completa el tenant vacío; no cambia el anotado; la clave única impide robar el de otro Customer (también de otro modo)", async () => {
    const [ext, saas, tercera, liveCo] = ids;
    await test.linkCustomer({ companyId: ext, tenantId: null, stripeCustomerId: "cus_test_ext", now });
    await test.linkCustomer({ companyId: saas, tenantId: "t-saas-previo", stripeCustomerId: "cus_test_saas", now });
    await test.linkCustomer({ companyId: tercera, tenantId: null, stripeCustomerId: "cus_test_tercera", now });
    await live.linkCustomer({ companyId: liveCo, tenantId: null, stripeCustomerId: "cus_live_sin", now });

    expect(await test.attachCustomerTenant(ext, "externo-primero-sl", now)).toBe("attached");
    const [rows] = await pool.query<mysql.RowDataPacket[]>("SELECT tenant_id, updated_at FROM stripe_customers WHERE company_id = ?", [ext]);
    expect(rows[0]).toMatchObject({ tenant_id: "externo-primero-sl", updated_at: now });
    expect(await test.attachCustomerTenant(ext, "externo-primero-sl", now + 1)).toBe("already");
    expect(await test.attachCustomerTenant(ext, "otro", now + 1)).toBe("other_tenant");

    // Ya anotado: no se toca
    expect(await test.attachCustomerTenant(saas, "t-nuevo", now)).toBe("other_tenant");
    // Otro Customer ya usa ese tenant (uq_stripe_customer_tenant): no se roba y la fila sigue vacía
    expect(await test.attachCustomerTenant(tercera, "t-saas-previo", now)).toBe("taken");
    expect(await test.attachCustomerTenant(tercera, "externo-primero-sl", now)).toBe("taken");
    expect((await test.customerByCompany(tercera))?.tenantId).toBeNull();
    // La clave única abarca ambos modos: el Customer de live tampoco puede tomar un tenant de pruebas
    expect(await live.attachCustomerTenant(liveCo, "externo-primero-sl", now)).toBe("taken");
    expect(await live.attachCustomerTenant(liveCo, "live-sin-tenant-sl", now)).toBe("attached");
    // Desde el modo de pruebas la empresa de live no tiene Customer
    expect(await test.attachCustomerTenant(liveCo, "x", now)).toBe("no_customer");
    expect(await test.attachCustomerTenant(999_999, "x", now)).toBe("no_customer");

    // Sin relleno de datos existentes: las filas que no se han activado siguen como estaban
    const [all] = await pool.query<mysql.RowDataPacket[]>("SELECT company_id, tenant_id FROM stripe_customers ORDER BY company_id");
    expect(all.map((r) => [Number(r.company_id), r.tenant_id])).toEqual([
      [ext, "externo-primero-sl"],
      [saas, "t-saas-previo"],
      [tercera, null],
      [liveCo, "live-sin-tenant-sl"],
    ]);
  }, 60_000);
});

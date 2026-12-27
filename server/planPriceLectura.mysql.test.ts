/**
 * Usuario de solo lectura del catálogo publicado con MySQL real (opt-in con REGISTRY_TEST_DATABASE_URL). Crea una base «CRM» de
 * prueba con las tablas web_entries y web_prices (esquema de db/crm/migrations/0004), el usuario, las vistas y comprueba:
 * SELECT funciona (solo lo publicado), INSERT/UPDATE/DELETE/DDL se deniegan, la tabla real y una columna no concedida se deniegan,
 * es idempotente, detecta permisos de más y borrar el usuario lo revierte todo. Nombres propios y contraseña aleatoria; sin secretos.
 */
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generatePassword, planPriceProbeOk, runPlanPriceRevert, runPlanPriceSetup, type SetupOptions } from "../scripts/deploy/planPriceLectura";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("usuario de solo lectura del catálogo con MySQL real", () => {
  const u = new URL(URL_ ?? "mysql://x@127.0.0.1:3306/x");
  const tag = crypto.randomBytes(4).toString("hex");
  const crmDb = `pp_crm_${tag}`;
  const viewDb = `pp_view_${tag}`;
  const user = `plan_price_ro_${tag}`;
  const password = generatePassword();
  let admin: mysql.Pool;
  const opts = (apply: boolean, pw: string | undefined = password): SetupOptions => ({ admin, crmDb, viewDb, user, conn: { host: u.hostname, port: Number(u.port || 3306) }, password: pw, apply });
  const clean = async () => {
    await admin.query(`DROP USER IF EXISTS '${user}'@'%'`);
    await admin.query(`DROP DATABASE IF EXISTS \`${viewDb}\``);
    await admin.query(`DROP DATABASE IF EXISTS \`${crmDb}\``);
  };
  const login = () => mysql.createConnection({ host: u.hostname, port: Number(u.port || 3306), user, password, database: viewDb });

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, connectionLimit: 2, multipleStatements: true });
    await clean();
    await admin.query(`CREATE DATABASE \`${crmDb}\` CHARACTER SET utf8mb4`);
    await admin.query(`USE \`${crmDb}\`; 
      CREATE TABLE web_entries (id INT AUTO_INCREMENT PRIMARY KEY, kind VARCHAR(30) NOT NULL, entry_key VARCHAR(80) NOT NULL, family VARCHAR(20) NULL, sort_order INT NOT NULL DEFAULT 0,
        publication VARCHAR(20) NOT NULL DEFAULT 'draft', draft JSON NOT NULL, draft_version INT NOT NULL DEFAULT 1, published JSON NULL, published_version INT NULL,
        created_at BIGINT NOT NULL, created_by VARCHAR(100) NOT NULL, updated_at BIGINT NOT NULL, updated_by VARCHAR(100) NOT NULL, published_at BIGINT NULL, published_by VARCHAR(100) NULL);
      CREATE TABLE web_prices (id INT AUTO_INCREMENT PRIMARY KEY, entry_id INT NOT NULL, kind VARCHAR(20) NOT NULL, amount_cents BIGINT NOT NULL, currency CHAR(3) NOT NULL DEFAULT 'EUR',
        unit VARCHAR(40) NULL, tax_rate_bp INT NOT NULL, tax_included TINYINT(1) NOT NULL DEFAULT 0, status VARCHAR(20) NOT NULL DEFAULT 'draft', note VARCHAR(300) NULL,
        created_at BIGINT NOT NULL, created_by VARCHAR(100) NOT NULL, approved_at BIGINT NULL, approved_by VARCHAR(100) NULL, retired_at BIGINT NULL, retired_by VARCHAR(100) NULL);
      INSERT INTO web_entries (kind, entry_key, family, publication, draft, published, created_at, created_by, updated_at, updated_by) VALUES
        ('product','publicado','core_plan','published','{"interno":"borrador-secreto"}','{"name":"Publicado"}',1,'ana',1,'ana'),
        ('product','borrador','core_plan','draft','{"interno":"borrador-secreto"}',NULL,1,'ana',1,'ana');
      INSERT INTO web_prices (entry_id, kind, amount_cents, tax_rate_bp, status, note, created_at, created_by) VALUES
        (1,'monthly',2900,2100,'approved','nota interna del precio',1,'ana'),(1,'monthly',9900,2100,'draft','precio sin aprobar',1,'ana'),
        (2,'monthly',777,2100,'approved','precio aprobado de una entrada en borrador',1,'ana');`);
  });
  afterAll(async () => {
    await clean();
    await admin?.end();
  });

  it("la simulación no crea nada", async () => {
    const r = await runPlanPriceSetup(opts(false));
    expect(r).toMatchObject({ viewDb: "would_create", views: "would_create", user: "would_create", grants: "would_apply", probe: null });
    const [d] = await admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [viewDb]);
    expect(d).toHaveLength(0);
    const [x] = await admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM mysql.user WHERE User = ?", [user]);
    expect(x).toHaveLength(0);
  });

  it("exige una contraseña fuerte para aplicar", async () => {
    await expect(runPlanPriceSetup(opts(true, "corta"))).rejects.toThrow(/demasiado corta/);
  });

  it("aplica: SELECT funciona y todo lo demás se deniega; los permisos efectivos son solo SELECT sobre las dos vistas", async () => {
    const r = await runPlanPriceSetup(opts(true));
    expect(r).toMatchObject({ viewDb: "created", views: "created", user: "created", grants: "applied" });
    expect(r.probe).toEqual({ selectEntries: true, selectPrices: true, insertDenied: true, updateDenied: true, deleteDenied: true, ddlDenied: true, baseTableDenied: true, excludedColumnDenied: true });
    expect(planPriceProbeOk(r)).toBe(true);
    expect(r.effectiveGrants).toEqual(expect.arrayContaining([`SELECT sobre ${viewDb}.web_entries`, `SELECT sobre ${viewDb}.web_prices`]));
    expect(r.effectiveGrants!.filter((g) => !g.startsWith("USAGE"))).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain(password);
  });

  it("con el propio usuario: solo ve lo publicado y sin columnas privadas; escribir, borrar, DDL y la tabla real, no", async () => {
    const c = await login();
    try {
      const [e] = await c.query<mysql.RowDataPacket[]>("SELECT * FROM web_entries ORDER BY id");
      expect(e.map((r) => r.entry_key)).toEqual(["publicado"]);
      expect(Object.keys(e[0])).not.toContain("draft");
      expect(Object.keys(e[0])).not.toContain("created_by");
      expect(JSON.stringify(e)).not.toContain("borrador-secreto");
      const [p] = await c.query<mysql.RowDataPacket[]>("SELECT * FROM web_prices");
      // El precio aprobado (777) de la entrada en borrador NO se ve; el borrador de precio tampoco
      expect(p.map((r) => Number(r.amount_cents))).toEqual([2900]);
      const [hidden] = await c.query<mysql.RowDataPacket[]>("SELECT 1 FROM web_prices WHERE entry_id = 2 OR amount_cents = 777");
      expect(hidden).toHaveLength(0);
      expect(Object.keys(p[0])).not.toContain("note");
      expect(Object.keys(p[0])).not.toContain("created_by");
      const fails = async (sql: string, code: RegExp) => { await expect(c.query(sql)).rejects.toMatchObject({ code: expect.stringMatching(code) }); };
      await fails("INSERT INTO web_prices (id) VALUES (900)", /ER_(TABLEACCESS_DENIED_ERROR|NONUPDATEABLE_TABLE)/);
      await fails("UPDATE web_prices SET status = 'retired'", /ER_(TABLEACCESS_DENIED_ERROR|NONUPDATEABLE_TABLE)/);
      await fails("DELETE FROM web_entries", /ER_(TABLEACCESS_DENIED_ERROR|NONUPDATEABLE_TABLE)/);
      await fails("CREATE TABLE x (a INT)", /ER_(DBACCESS_DENIED_ERROR|TABLEACCESS_DENIED_ERROR)/);
      await fails("DROP VIEW web_entries", /ER_(TABLEACCESS_DENIED_ERROR|DBACCESS_DENIED_ERROR)/);
      await fails(`SELECT * FROM \`${crmDb}\`.web_entries`, /ER_TABLEACCESS_DENIED_ERROR/);
      await fails("SELECT draft FROM web_entries", /ER_BAD_FIELD_ERROR/);
      await fails("SELECT note FROM web_prices", /ER_BAD_FIELD_ERROR/);
      await fails("SELECT 1 FROM mysql.user LIMIT 1", /ER_(TABLEACCESS_DENIED_ERROR|DBACCESS_DENIED_ERROR)/);
      await fails("GRANT SELECT ON *.* TO 'x'@'%'", /ER_/);
    } finally {
      await c.end();
    }
  });

  it("la vista sigue al CRM: un precio aprobado nuevo aparece; un borrador no", async () => {
    await admin.query(`INSERT INTO \`${crmDb}\`.web_prices (entry_id, kind, amount_cents, tax_rate_bp, status, created_at, created_by) VALUES (1,'yearly',29000,2100,'approved',2,'ana'),(1,'yearly',1,2100,'draft',2,'ana')`);
    // Al publicar la entrada 2, su precio aprobado aparece; al despublicarla, desaparece
    await admin.query(`UPDATE \`${crmDb}\`.web_entries SET publication = 'published' WHERE id = 2`);
    const c2 = await login();
    try {
      expect((await c2.query<mysql.RowDataPacket[]>("SELECT amount_cents FROM web_prices WHERE entry_id = 2"))[0].map((r) => Number(r.amount_cents))).toEqual([777]);
    } finally {
      await c2.end();
    }
    await admin.query(`UPDATE \`${crmDb}\`.web_entries SET publication = 'draft' WHERE id = 2`);
    const c = await login();
    try {
      const [p] = await c.query<mysql.RowDataPacket[]>("SELECT amount_cents FROM web_prices ORDER BY id");
      expect(p.map((r) => Number(r.amount_cents))).toEqual([2900, 29000]);
    } finally {
      await c.end();
    }
  });

  it("es idempotente y la simulación posterior informa de que está todo en su sitio", async () => {
    const again = await runPlanPriceSetup(opts(true));
    expect(again).toMatchObject({ viewDb: "exists", views: "exists", user: "exists", grants: "ok" });
    expect(planPriceProbeOk(again)).toBe(true);
    expect(await runPlanPriceSetup(opts(false))).toMatchObject({ user: "exists", grants: "ok" });
  });

  it("detecta permisos de más y no los toca", async () => {
    await admin.query(`GRANT INSERT ON \`${viewDb}\`.web_prices TO '${user}'@'%'`);
    const r = await runPlanPriceSetup(opts(true));
    expect(r.grants).toBe("excess");
    expect(r.probe).toBeNull();
    await admin.query(`REVOKE INSERT ON \`${viewDb}\`.web_prices FROM '${user}'@'%'`);
    expect((await runPlanPriceSetup(opts(false))).grants).toBe("ok");
  });

  it("la reversión borra usuario, vistas y base; las tablas del CRM quedan intactas", async () => {
    const sim = await runPlanPriceRevert({ admin, crmDb, viewDb, user, apply: false });
    expect(sim).toMatchObject({ user: "exists", views: ["web_entries", "web_prices"], dropDatabase: "yes", applied: false });
    expect((await admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM mysql.user WHERE User = ?", [user]))[0]).toHaveLength(1);
    expect(await runPlanPriceRevert({ admin, crmDb, viewDb, user, apply: true })).toMatchObject({ applied: true });
    expect((await admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM mysql.user WHERE User = ?", [user]))[0]).toHaveLength(0);
    expect((await admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [viewDb]))[0]).toHaveLength(0);
    await expect(login()).rejects.toMatchObject({ code: "ER_ACCESS_DENIED_ERROR" });
    const [rows] = await admin.query<mysql.RowDataPacket[]>(`SELECT COUNT(*) AS n FROM \`${crmDb}\`.web_entries`);
    expect(Number(rows[0].n)).toBe(2);
    expect(await runPlanPriceRevert({ admin, crmDb, viewDb, user, apply: true })).toMatchObject({ user: "absent", dropDatabase: "absent" });
  });

  it("la reversión no borra una base de proyección con objetos ajenos", async () => {
    await runPlanPriceSetup(opts(true));
    await admin.query(`CREATE TABLE \`${viewDb}\`.ajena (x INT)`);
    expect(await runPlanPriceRevert({ admin, crmDb, viewDb, user, apply: true })).toMatchObject({ dropDatabase: "no_other_objects", applied: true });
    const [t] = await admin.query<mysql.RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?", [viewDb]);
    expect(t.map((r) => r.TABLE_NAME)).toEqual(["ajena"]);
  });
});

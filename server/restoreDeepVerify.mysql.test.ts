/**
 * Verificación profunda de la restauración y aislamiento de la base restaurada (MySQL real, opt-in, datos sintéticos).
 * Cada caso restaura la misma copia en una base desechable, la corrompe de UNA forma y exige que se detecte.
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:testroot@127.0.0.1:3317/registry_test \
 *     pnpm vitest run server/restoreDeepVerify.mysql.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";
import { backupDatabase, compareWithManifest, restoreBackup, type BackupManifest } from "./_core/ops/backup";
import { checkRestoredIsolation, type IsolationRegistry } from "./_core/ops/restoreIsolation";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

const SCHEMA = `
CREATE TABLE clientes (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(190) NOT NULL,
  \`señal\` VARCHAR(80) NOT NULL DEFAULT 'Año 1 €' COMMENT 'Señal en € (niño, café)',
  estado VARCHAR(20) NOT NULL DEFAULT 'activo',
  saldo DECIMAL(12,2) NOT NULL DEFAULT 0,
  ratio FLOAT,
  meta JSON,
  foto BLOB,
  marca BIT(8),
  legado VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_spanish_ci,
  codigo VARCHAR(20) COLLATE utf8mb4_bin,
  doble DECIMAL(12,2) GENERATED ALWAYS AS (saldo * 2) STORED,
  alta TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_email (email),
  KEY ix_estado (estado, saldo),
  CONSTRAINT chk_estado CHECK (estado IN ('activo', 'baja', 'señal €')),
  CONSTRAINT chk_saldo CHECK (saldo >= 0)
) COMMENT='Clientes con eñes y €';
CREATE TABLE pedidos (
  id INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  importe DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id)
);
CREATE TABLE vacia (id INT PRIMARY KEY);
`;
const TRIGGER = "CREATE TRIGGER pedidos_guard BEFORE DELETE ON pedidos FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No se borra: señal de 5 €'";

describe.skipIf(!URL_)("verificación profunda de la restauración", () => {
  const run = crypto.randomBytes(3).toString("hex");
  const SRC = `es_deep_src_${run}`;
  const made: string[] = [];
  let admin: mysql.Connection;
  let dir: string;
  let manifest: BackupManifest;
  const dsnFor = (db: string) => {
    const u = new URL(URL_!);
    u.pathname = `/${db}`;
    return u.toString();
  };
  const createDb = async (db: string) => {
    made.push(db);
    await admin.query(`CREATE DATABASE \`${db}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    return dsnFor(db);
  };
  const exec = async (dsn: string, statements: string[]) => {
    const c = await mysql.createConnection({ uri: dsn, multipleStatements: true });
    try {
      for (const s of statements) await c.query(s);
    } finally {
      await c.end();
    }
  };
  let n = 0;
  const restored = async () => {
    const db = `es_deep_r${++n}_${run}`;
    const dsn = await createDb(db);
    await restoreBackup(dsn, path.join(dir, manifest.file));
    return { db, dsn };
  };
  const damaged = async (...statements: string[]) => {
    const { dsn } = await restored();
    await exec(dsn, statements);
    const report = await compareWithManifest(dsn, manifest);
    expect(report.ok).toBe(false);
    return report.problems.join("\n");
  };

  beforeAll(async () => {
    admin = await mysql.createConnection({ uri: URL_! });
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "es-deep-"));
    const src = await createDb(SRC);
    await exec(src, [SCHEMA]);
    const c = await mysql.createConnection({ uri: src });
    const insert = "INSERT INTO clientes (email, `señal`, saldo, ratio, meta, foto, marca, legado, codigo) VALUES (?,?,?,?,?,?,?,?,?)";
    await c.query(insert, ["a@example.test", "Niño, café y corazón: 30 €", "10.50", 16777216, '{"grande":12345678901234567890,"ñ":"€"}', Buffer.from([0, 1, 2, 255]), Buffer.from([170]), "peña", "Ab"]);
    await c.query(insert, ["b@example.test", "Straße «Ó» 😀", "0.00", 1.2345678, "null", null, null, null, "aB"]);
    await c.query(insert, ["c@example.test", "tercero", "7.00", 0.1, '"texto suelto"', Buffer.alloc(0), null, "x", null]);
    await c.query("INSERT INTO pedidos (cliente_id, importe) VALUES (1, 5), (2, 6), (3, 7)");
    // Disparador creado en modo estricto: el restaurado debe conservarlo
    await c.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_DATE'");
    await c.query(TRIGGER);
    await c.end();
    manifest = await backupDatabase(src, { tenantId: "t-deep", outDir: dir });
  }, 120_000);

  afterAll(async () => {
    for (const db of made) await admin?.query(`DROP DATABASE IF EXISTS \`${db}\``);
    await admin?.query("DROP USER IF EXISTS 'deep_otro'@'%'");
    await admin?.end();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("una restauración fiel pasa: JSON, FLOAT, binarios, latin1, acentos, eñes, € y sql_mode del trigger", async () => {
    const { db, dsn } = await restored();
    const report = await compareWithManifest(dsn, manifest);
    expect(report.problems).toEqual([]);
    expect(report.checks).toMatchObject({ tables: 3, triggers: 1, foreignKeys: 1, checks: 2, primaryKeys: 3, uniqueKeys: 1, autoIncrementColumns: 2, orphanRows: 0 });
    expect(report.checks!.euroValues).toBeGreaterThanOrEqual(2);
    expect(report.checks!.enyeValues).toBeGreaterThanOrEqual(2);
    expect(report.checks!.accentedValues).toBeGreaterThanOrEqual(1);
    expect(report.checks!.binaryValues).toBeGreaterThanOrEqual(3);
    expect(report.checks!.nonAsciiDefinitions).toBeGreaterThanOrEqual(2);
    expect(report.checks!.indexesRead).toBeGreaterThanOrEqual(5);

    const c = await mysql.createConnection({ uri: dsn });
    const [rows] = await c.query<mysql.RowDataPacket[]>("SELECT CAST(meta AS CHAR) AS m, CAST(ratio AS DOUBLE) AS r FROM clientes ORDER BY id");
    expect(rows.map((r) => r.m)).toEqual(['{"ñ": "€", "grande": 12345678901234567890}', "null", '"texto suelto"']);
    expect(rows[0].r).toBe(16777216);
    const [t] = await c.query<mysql.RowDataPacket[]>("SELECT SQL_MODE AS m FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?", [db]);
    expect(t[0].m).toBe("STRICT_TRANS_TABLES,NO_ZERO_DATE");
    await expect(c.query("DELETE FROM pedidos")).rejects.toThrow("señal de 5 €");
    await c.end();
    // La huella y el informe no llevan datos de filas
    expect(JSON.stringify([manifest.fingerprint, report])).not.toMatch(/example\.test|corazón|texto suelto/);
  }, 120_000);

  const cases: Array<[string, string[], RegExp]> = [
    ["tabla que falta", ["DROP TABLE vacia"], /Falta la tabla vacia/],
    ["tabla de más", ["CREATE TABLE intrusa (id INT PRIMARY KEY)"], /Sobra la tabla intrusa/],
    ["columna que falta", ["ALTER TABLE clientes DROP COLUMN codigo"], /clientes: columnas o tipos distintos/],
    ["tipo cambiado", ["ALTER TABLE pedidos MODIFY importe DECIMAL(14,4) NOT NULL"], /pedidos: columnas o tipos distintos/],
    ["valor por defecto sin €", ["ALTER TABLE clientes ALTER COLUMN `señal` SET DEFAULT 'Año 1 ?'"], /clientes: columnas o tipos distintos/],
    ["collation de columna", ["ALTER TABLE clientes MODIFY codigo VARCHAR(20) COLLATE utf8mb4_unicode_ci"], /clientes: columnas o tipos distintos/],
    ["collation de la tabla", ["ALTER TABLE vacia COLLATE utf8mb4_bin"], /vacia: motor, collation u opciones/],
    ["comentario de tabla estropeado", ["ALTER TABLE clientes COMMENT='Clientes con eÃ±es'"], /clientes: motor, collation u opciones/],
    ["collation de la base", ["ALTER DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_bin"], /Base: charset o collation/],
    ["índice que falta", ["ALTER TABLE clientes DROP INDEX ix_estado"], /clientes: índices distintos/],
    ["clave primaria que falta", ["ALTER TABLE vacia DROP PRIMARY KEY"], /vacia: claves o restricciones distintas/],
    ["UNIQUE degradado a índice simple", ["ALTER TABLE clientes DROP INDEX uq_email, ADD KEY uq_email (email)"], /clientes: claves o restricciones distintas/],
    ["clave foránea que falta", ["ALTER TABLE pedidos DROP FOREIGN KEY fk_cliente"], /pedidos: claves o restricciones distintas/],
    ["clave foránea con otra regla", ["ALTER TABLE pedidos DROP FOREIGN KEY fk_cliente", "ALTER TABLE pedidos ADD CONSTRAINT fk_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id) ON DELETE CASCADE"], /pedidos: claves o restricciones distintas/],
    ["CHECK que falta", ["ALTER TABLE clientes DROP CHECK chk_saldo"], /clientes: claves o restricciones distintas/],
    ["CHECK desactivado", ["ALTER TABLE clientes ALTER CHECK chk_saldo NOT ENFORCED"], /clientes: claves o restricciones distintas/],
    ["trigger que falta", ["DROP TRIGGER pedidos_guard"], /Falta el trigger pedidos_guard/],
    ["trigger sin la eñe", ["DROP TRIGGER pedidos_guard", "SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_DATE'", TRIGGER.replace("señal", "senal")], /Trigger pedidos_guard: definición/],
    ["trigger con otro sql_mode", ["DROP TRIGGER pedidos_guard", "SET SESSION sql_mode = ''", TRIGGER], /Trigger pedidos_guard: definición, sql_mode/],
    ["autoincremental movido", ["ALTER TABLE pedidos AUTO_INCREMENT = 900"], /pedidos: siguiente valor autoincremental distinto/],
    ["fila borrada", ["SET FOREIGN_KEY_CHECKS=0", "DELETE FROM clientes WHERE id = 3"], /clientes: (2 filas|contenido distinto)/],
    ["huérfana", ["SET FOREIGN_KEY_CHECKS=0", "UPDATE pedidos SET cliente_id = 999 WHERE id = 1"], /integridad referencial distinta en fk_cliente/],
    ["eñe perdida en un dato", ["UPDATE clientes SET `señal` = REPLACE(`señal`, 'ñ', 'n') WHERE id = 1"], /clientes: contenido distinto/],
    ["€ convertido en ?", ["UPDATE clientes SET `señal` = REPLACE(`señal`, '€', '?') WHERE id = 1"], /clientes: contenido distinto/],
    ["byte binario cambiado", ["UPDATE clientes SET foto = X'000102FE' WHERE id = 1"], /clientes: contenido distinto/],
    ["binario vacío convertido en NULL", ["UPDATE clientes SET foto = NULL WHERE id = 3"], /clientes: contenido distinto/],
    ["null de JSON convertido en NULL", ["UPDATE clientes SET meta = NULL WHERE id = 2"], /clientes: contenido distinto/],
    ["FLOAT redondeado a 6 cifras", ["UPDATE clientes SET ratio = 16777200 WHERE id = 1"], /clientes: contenido distinto/],
    ["vista añadida", ["CREATE VIEW v_extra AS SELECT id FROM clientes"], /Sobra la vista v_extra/],
    ["rutina añadida", ["CREATE PROCEDURE p_extra() SELECT 1"], /Sobra la rutina PROCEDURE p_extra/],
    ["evento añadido", ["CREATE EVENT e_extra ON SCHEDULE EVERY 1 DAY DISABLE DO SELECT 1"], /Sobra el evento e_extra/],
  ];
  it.each(cases)("detecta: %s", async (_name, statements, expected) => {
    expect(await damaged(...statements)).toMatch(expected);
  }, 120_000);

  it("una vista o rutina del origen que la copia no incluye no se da por restaurada", async () => {
    const src = await createDb(`es_deep_vista_${run}`);
    await exec(src, ["CREATE TABLE t (id INT PRIMARY KEY)", "CREATE VIEW v AS SELECT id FROM t", "CREATE FUNCTION f() RETURNS INT DETERMINISTIC RETURN 1"]);
    const m = await backupDatabase(src, { tenantId: "t-vista", outDir: dir });
    const dsn = await createDb(`es_deep_vista_r_${run}`);
    await restoreBackup(dsn, path.join(dir, m.file));
    const report = await compareWithManifest(dsn, m);
    expect(report.ok).toBe(false);
    expect(report.problems.join("\n")).toMatch(/Falta la vista v /);
    expect(report.problems.join("\n")).toMatch(/Falta la rutina FUNCTION f /);
  }, 120_000);

  it("un trigger creado en un lote (con «;» final en su cuerpo) no es una diferencia", async () => {
    const src = await createDb(`es_deep_lote_${run}`);
    await exec(src, ["CREATE TABLE t (id INT PRIMARY KEY); CREATE TRIGGER g BEFORE DELETE ON t FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no';\nSELECT 1"]);
    const m = await backupDatabase(src, { tenantId: "t-lote", outDir: dir });
    const dsn = await createDb(`es_deep_lote_r_${run}`);
    await restoreBackup(dsn, path.join(dir, m.file));
    expect((await compareWithManifest(dsn, m)).problems).toEqual([]);
  }, 120_000);

  it("sin huella: una copia anterior se comprueba como antes; una huella ilegible no verifica", async () => {
    const { dsn } = await restored();
    const { fingerprint: _f, ...old } = manifest;
    void _f;
    expect(await compareWithManifest(dsn, old)).toMatchObject({ ok: true, checks: null });
    const broken = await compareWithManifest(dsn, { ...manifest, fingerprint: null });
    expect(broken.ok).toBe(false);
    expect(broken.problems.join()).toContain("no verificable");
  }, 120_000);

  describe("aislamiento de la base restaurada", () => {
    const registry = (active: Record<string, string>): IsolationRegistry => ({
      listTenants: async () => Object.keys(active).map((id) => ({ id, status: "active" })),
      getActiveDsn: async (id) => active[id],
    });
    const check = (db: string, active: Record<string, string> = { "big-elephant": dsnFor(SRC) }) =>
      checkRestoredIsolation({ adminUrl: URL_!, database: db, restoredUser: "esr_sintetico", registry: registry(active) });

    it("recién restaurada está aislada", async () => {
      const { db } = await restored();
      expect(await check(db)).toMatchObject({ ok: true, problems: [], tenantsChecked: 1, events: 0, routines: 0, triggers: 1, otherConnections: 0, otherGrants: 0 });
    }, 120_000);

    it("detecta que una empresa la tiene como activa, o que no se puede saber", async () => {
      const { db, dsn } = await restored();
      expect((await check(db, { otra: dsn })).problems.join()).toContain("La empresa otra tiene la base restaurada como activa");
      const r = await checkRestoredIsolation({ adminUrl: URL_!, database: db, restoredUser: "x", registry: { listTenants: async () => [{ id: "z", status: "active" }], getActiveDsn: async () => Promise.reject(new Error("clave")) } });
      expect(r.ok).toBe(false);
    }, 120_000);

    it("detecta eventos, rutinas, vistas, permisos ajenos, conexiones y referencias a otra base", async () => {
      const { db, dsn } = await restored();
      await exec(dsn, [
        "CREATE EVENT e_envio ON SCHEDULE EVERY 1 DAY DISABLE DO SELECT 1",
        "CREATE PROCEDURE p() SELECT 1",
        "CREATE VIEW v AS SELECT id FROM clientes",
        `CREATE TRIGGER fuera AFTER INSERT ON vacia FOR EACH ROW INSERT INTO \`${SRC}\`.vacia VALUES (NEW.id)`,
      ]);
      await admin.query("CREATE USER IF NOT EXISTS 'deep_otro'@'%' IDENTIFIED BY 'Sintetica-1234'");
      await admin.query(`GRANT SELECT ON \`${db}\`.* TO 'deep_otro'@'%'`);
      const open = await mysql.createConnection({ uri: dsn });
      try {
        const r = await check(db);
        expect(r.ok).toBe(false);
        const all = r.problems.join("\n");
        for (const text of ["eventos MySQL", "rutinas", "vistas", "permisos de otros usuarios", "conexiones ajenas", "hace referencia a otra base"]) expect(all).toContain(text);
      } finally {
        await open.end();
        await admin.query(`REVOKE SELECT ON \`${db}\`.* FROM 'deep_otro'@'%'`);
      }
    }, 120_000);
  });
});

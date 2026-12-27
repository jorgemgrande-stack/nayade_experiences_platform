/**
 * Interbloqueos DENTRO del pool (opt-in, REGISTRY_TEST_DATABASE_URL): quien retiene una conexión (GET_LOCK o transacción)
 * y necesita otra del mismo pool. Pool de 4 conexiones, como el de cada empresa en multiempresa, y tantas operaciones a la
 * vez como conexiones, con las funciones reales sobre MySQL y el esquema completo. Si el pool se atasca, la prueba falla
 * a los pocos segundos con «ATASCO» (los pools de mysql2 esperarían para siempre).
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import path from "node:path";
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { sql } from "drizzle-orm";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = `pool_autobloqueos_${crypto.randomBytes(3).toString("hex")}`;
const SIZE = 4;
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** `p`, o «ATASCO» si no termina: las esperas con límite de estas rutas son de 10 s o más. */
async function sinAtasco<T>(p: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_r, reject) => (t = setTimeout(() => reject(new Error("ATASCO: el pool se ha interbloqueado")), 8_000)))]);
  } finally {
    clearTimeout(t);
  }
}

describe.skipIf(!URL_)("pools: quien retiene una conexión y pide otra no los interbloquea", () => {
  let admin: mysql.Pool;
  const before = { url: process.env.DATABASE_URL, size: process.env.DB_POOL_CONNECTIONS, mode: process.env.TENANT_MODE };

  const registry = () => import("./_core/dbRegistry");
  const tenantDb = async () => (await (await import("./db")).getDb())!;
  /** Otra consulta por el pool: lo que hacen por dentro los servicios llamados. */
  const otra = async () => void (await (await tenantDb()).execute(sql`SELECT 1`));
  const count = async (q: string, params: unknown[] = []) => Number(((await admin.query<mysql.RowDataPacket[]>(q, params))[0][0] as { n: number }).n);

  beforeAll(async () => {
    const root = mysql.createPool({ uri: URL_!, connectionLimit: 1 });
    await root.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    await root.end();
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    const { MysqlSchemaApplier } = await import("./_core/provisioning/mysqlAdapters");
    await new MysqlSchemaApplier({ baselinePath: path.resolve(__dirname, "../db/baseline/0000_baseline.sql"), migrationsDir: process.env.TEST_MIGRATIONS_DIR ?? path.resolve(__dirname, "../db/migrations") }).apply(u.toString());
    admin = mysql.createPool({ uri: u.toString(), connectionLimit: 2 });
    process.env.DATABASE_URL = u.toString();
    process.env.DB_POOL_CONNECTIONS = String(SIZE);
    delete process.env.TENANT_MODE;

    // Datos mínimos (sql_mode vacío: las columnas sin interés toman su valor implícito)
    const seed = await mysql.createConnection({ uri: u.toString() });
    await seed.query("SET SESSION sql_mode = ''");
    await seed.query("INSERT INTO experiences (id, slug, title, basePrice) VALUES (1, 'programa', 'Programa', '100.00')");
    await seed.query("INSERT INTO product_editions (id, experience_id, label, starts_at, timezone, status) VALUES (1, 1, 'Otoño', ?, 'Europe/Madrid', 'open')", [Date.UTC(2036, 10, 1)]);
    for (const i of range(SIZE)) {
      await seed.query("INSERT INTO edition_enrollments (id, edition_id, name, email, seats, status) VALUES (?, 1, ?, ?, 1, 'solicitada')", [i, `Persona ${i}`, `p${i}@ejemplo.example`]);
    }
    for (const i of range(SIZE + 1)) {
      await seed.query(
        `INSERT INTO reservations (id, product_id, product_name, booking_date, people, amount_total, amount_paid, customer_name, customer_email, status, status_reservation,
           merchant_order, extras_json, stay_check_in, stay_check_out)
         VALUES (?, 1, 'Habitación', '2036-05-01', 2, 10000, 10000, ?, 'h@ejemplo.example', 'paid', 'EN_CURSO', ?, '{"type":"hotel"}', '2036-05-01', '2036-05-03')`,
        [i, i > SIZE ? "FALLA" : `Huésped ${i}`, `ORD-${i}`],
      );
    }
    for (const i of range(SIZE)) await seed.query("INSERT INTO static_pages (slug, title, isPublished) VALUES (?, ?, 0)", [`pagina-${i}`, `Página ${i}`]);
    await seed.end();
  }, 300_000);

  // Cada prueba estrena pool: un atasco de la anterior no la arrastra
  beforeEach(async () => {
    (await registry())._resetRegistryForTests();
    await otra(); // el pool ya creado: el acceso síncrono y el asíncrono comparten el mismo
  });

  afterAll(async () => {
    (await registry())._resetRegistryForTests();
    process.env.DATABASE_URL = before.url;
    if (before.size === undefined) delete process.env.DB_POOL_CONNECTIONS;
    else process.env.DB_POOL_CONNECTIONS = before.size;
    if (before.mode !== undefined) process.env.TENANT_MODE = before.mode;
    await admin?.query(`DROP DATABASE IF EXISTS ${DB}`).catch(() => undefined);
    await admin?.end();
  }, 60_000);

  it("Studio: guardar a la vez tantas páginas como conexiones", async () => {
    const { savePageDraft } = await import("./pageBuilderDb");
    const block = { id: "t1", type: "text", data: { title: "Hola", html: "<p>Hola</p>", align: "left" } };
    const out = await sinAtasco(Promise.all(range(SIZE).map((i) => savePageDraft(`pagina-${i}`, [block]))));
    expect(out.every((r) => r.success)).toBe(true);
  }, 30_000);

  it("Studio: tantas operaciones de bloques globales como conexiones", async () => {
    const { sqlGlobalsRepo } = await import("./studioGlobalBlocksSqlRepo");
    const out = await sinAtasco(Promise.all(range(SIZE).map((i) => sqlGlobalsRepo().withLock(`global-${i}`, async () => (await otra(), i)))));
    expect(out).toEqual(range(SIZE));
  }, 30_000);

  it("Inscripciones: preparar a la vez tantos presupuestos como conexiones", async () => {
    const { prepareEnrollmentQuote } = await import("./enrollmentCommerceDb");
    const { createLead } = await import("./db");
    const { generateDocumentNumber } = await import("./documentNumbers");
    let quote = 0;
    const deps = {
      actor: { id: 1, name: "Prueba" },
      createLead: async (input: Parameters<typeof createLead>[0]) => ({ id: (await createLead(input)).id }),
      createQuote: async () => ({ quoteId: ++quote, quoteNumber: await generateDocumentNumber("presupuesto", "prueba") }),
    };
    const out = await sinAtasco(Promise.all(range(SIZE).map((i) => prepareEnrollmentQuote(i, deps))));
    expect(out.map((r) => r.created)).toEqual(range(SIZE).map(() => true));
  }, 30_000);

  it("Hotel: cerrar a la vez tantos folios como conexiones, con numeración correlativa", async () => {
    const { closeFolio } = await import("./hotelFolioDb");
    const out = await sinAtasco(Promise.all(range(SIZE).map((i) => closeFolio({ reservationId: i, userId: 1 }))));
    const seq = out.map((r) => Number(r.invoiceNumber!.split("-").pop())).sort((a, b) => a - b);
    expect(seq).toEqual(range(SIZE));
    expect(await count("SELECT COUNT(*) AS n FROM invoices")).toBe(SIZE);
  }, 30_000);

  it("Hotel: un cierre que falla al grabar la factura no consume número", async () => {
    const { closeFolio } = await import("./hotelFolioDb");
    const current = () => count("SELECT COALESCE(MAX(current_number), 0) AS n FROM document_counters WHERE document_type = 'factura'");
    const was = await current();
    await admin.query("CREATE TRIGGER falla_factura BEFORE INSERT ON invoices FOR EACH ROW BEGIN IF NEW.clientName = 'FALLA' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo de prueba'; END IF; END");
    try {
      await expect(closeFolio({ reservationId: SIZE + 1, userId: 1 })).rejects.toThrow();
    } finally {
      await admin.query("DROP TRIGGER falla_factura");
    }
    expect(await current()).toBe(was);
  }, 30_000);

  it("Cobros por transferencia: tantos cerrojos de factura como conexiones, y dos de la misma en serie", async () => {
    const { mysqlKeyedLock } = await import("./finance/ownInvoices");
    const pool = mysql.createPool({ uri: process.env.DATABASE_URL!, connectionLimit: SIZE });
    const lock = mysqlKeyedLock(pool);
    let dentro = 0;
    let maximo = 0;
    await sinAtasco(Promise.all(range(SIZE).map((i) => lock(`fin-${DB}-${i}`, async () => void (await pool.query("SELECT 1"))))));
    await sinAtasco(Promise.all(range(SIZE * 2).map(() => lock(`fin-${DB}-misma`, async () => {
      maximo = Math.max(maximo, ++dentro);
      await pool.query("SELECT SLEEP(0.02)");
      dentro--;
    }))));
    expect(maximo).toBe(1);
    await pool.end();
  }, 30_000);

  it("el cupo es COMÚN: distintos tipos de retenedor juntos tampoco agotan el pool", async () => {
    const { savePageDraft } = await import("./pageBuilderDb");
    const { sqlGlobalsRepo } = await import("./studioGlobalBlocksSqlRepo");
    const { mysqlPaymentStore } = await import("./paymentsConnect/store");
    const { withSaleKeyLock, withTenantLock } = await import("./tpvSaleIdempotency");
    const { mysqlAdvisoryLock } = await import("./trials/scheduler");
    const { getCurrentPoolSync } = await registry();
    const tarea = async () => {
      const release = await mysqlAdvisoryLock(getCurrentPoolSync()!).acquire(`tarea-${DB}`);
      try {
        await otra();
      } finally {
        await release?.();
      }
    };
    await sinAtasco(Promise.all([
      savePageDraft("pagina-1", []),
      savePageDraft("pagina-2", []),
      sqlGlobalsRepo().withLock("mezcla", otra),
      mysqlPaymentStore().withAccountLock!(`cuenta-${DB}`, otra),
      withSaleKeyLock(`venta-mezcla-1`, otra),
      withSaleKeyLock(`venta-mezcla-2`, otra),
      // Anidado, como el cargo de un alquiler: el exterior espera hueco para el interior sin atascarse
      withTenantLock("ski_charge", "1", 15, "ocupado", () => withSaleKeyLock("venta-anidada", otra)),
      tarea(),
    ]));
  }, 30_000);
});

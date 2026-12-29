/**
 * Consultas SQL REALMENTE ejecutadas en la base de la empresa por las llamadas que Admin 3.x añade al panel, contadas por
 * MySQL (performance_schema, por esquema). Laboratorio: dos empresas sintéticas en el MySQL efímero de CI.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { startEssentialApp, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("Admin 3.1 · consultas SQL ejecutadas", () => {
  let ess: EssentialApp;
  let admin: string;
  /** Conexión de la prueba (no la de la aplicación): la única que lee performance_schema. */
  let root: mysql.Connection;
  let schema: string;

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "admin31sql");
    admin = await ess.login("a", "admin");
    root = await mysql.createConnection({ uri: URL_! });
    schema = (await ess.sql<{ d: string }>("a", "SELECT DATABASE() AS d"))[0].d;
  }, 240_000);

  afterAll(async () => {
    await root?.end();
    await ess?.close();
  });

  /** Sentencias ejecutadas en la base de la empresa «a», sin contar las de esta propia lectura. */
  const statements = async () => {
    const [rows] = await root.query("SELECT DIGEST_TEXT AS t, COUNT_STAR AS n FROM performance_schema.events_statements_summary_by_digest WHERE SCHEMA_NAME = ?", [schema]);
    return new Map((rows as Array<{ t: string | null; n: number | string }>).filter((r) => r.t).map((r) => [r.t!, Number(r.n)]));
  };
  const measure = async (run: () => Promise<{ status: number; text: string }>) => {
    await run(); // calienta cachés de identidad y sesión
    const before = await statements();
    const res = await run();
    const after = await statements();
    const delta: Array<{ sql: string; n: number }> = [];
    for (const [t, n] of after) if (n > (before.get(t) ?? 0)) delta.push({ sql: t.slice(0, 140), n: n - (before.get(t) ?? 0) });
    return { status: res.status, total: delta.reduce((a, b) => a + b.n, 0), delta };
  };

  it("mide favoritos y el resumen por canal frente a una llamada que ya existía", async () => {
    const calls: Array<[string, unknown]> = [["auth.me", undefined], ["navFavorites.get", undefined], ["knowledge.summary", undefined], ["knowledge.channels", undefined],
      // Resumen de Elephant Academy (Admin 3.0): la pantalla nueva reutiliza estas lecturas, que ya existían.
      ["coreHome.academy", { days: 30 }], ["learning.admin.courses", undefined], ["learning.admin.enrollments", undefined], ["learning.admin.pendingOrders", undefined], ["learning.admin.pendingQuotes", undefined]];
    const out: Record<string, number> = {};
    for (const [proc, input] of calls) {
      const r = await measure(() => ess.q("a", proc, input, admin));
      out[proc] = r.total;
      console.log(`[SQL] ${proc}: ${r.total} (HTTP ${r.status})`);
      if (["auth.me", "navFavorites.get", "knowledge.summary", "knowledge.channels"].includes(proc)) expect(r.status, proc).toBe(200);
      for (const d of r.delta) console.log(`[SQL]   ${d.n}× ${d.sql}`);
    }
    // Favoritos: una lectura propia sobre la sesión; el resumen por canal no multiplica las lecturas del resumen general.
    expect(out["navFavorites.get"] - out["auth.me"]).toBeLessThanOrEqual(1);
    expect(out["knowledge.channels"]).toBeLessThanOrEqual(out["knowledge.summary"] + 1);
  }, 120_000);
});

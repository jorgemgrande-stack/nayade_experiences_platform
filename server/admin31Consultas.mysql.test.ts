/**
 * Consultas SQL REALMENTE ejecutadas en la base de la empresa por las llamadas que Admin 3.x añade al panel, contadas por
 * MySQL (registro general, por el usuario de esa empresa: incluye las sentencias preparadas). Laboratorio: dos empresas sintéticas en el MySQL efímero de CI.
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
  /** Usuario MySQL de la empresa «a»: propio de esta prueba, así que no se cuela el trabajo de otras. */
  let tenantUser: string;
  let previous: { general_log: number; log_output: string };

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "admin31sql");
    // Knowledge va incluido con las funciones de IA: la empresa de prueba las tiene contratadas
    for (const cap of ["whatsapp-ai", "reception-ai"]) await ess.setCapability("a", cap, "active");
    admin = await ess.login("a", "admin");
    root = await mysql.createConnection({ uri: URL_! });
    tenantUser = (await ess.sql<{ u: string }>("a", "SELECT SUBSTRING_INDEX(CURRENT_USER(), '@', 1) AS u"))[0].u;
    const [vars] = await root.query("SELECT @@global.general_log AS general_log, @@global.log_output AS log_output");
    previous = (vars as Array<typeof previous>)[0];
    await root.query("SET GLOBAL log_output = 'TABLE'");
    await root.query("SET GLOBAL general_log = 1");
  }, 240_000);

  afterAll(async () => {
    if (previous) {
      await root.query("SET GLOBAL general_log = ?", [previous.general_log]);
      await root.query("SET GLOBAL log_output = ?", [previous.log_output]);
    }
    await root?.end();
    await ess?.close();
  });

  /** Sentencias que la empresa «a» envía a MySQL durante una llamada. */
  const measure = async (run: () => Promise<{ status: number; text: string }>) => {
    await run(); // calienta cachés de identidad y sesión
    await root.query("TRUNCATE TABLE mysql.general_log");
    const res = await run();
    const [rows] = await root.query(
      "SELECT LEFT(CONVERT(argument USING utf8mb4), 140) AS t, COUNT(*) AS n FROM mysql.general_log WHERE user_host LIKE CONCAT(?, '[%') AND command_type IN ('Query', 'Execute') GROUP BY t",
      [tenantUser],
    );
    const delta = (rows as Array<{ t: string; n: number | string }>).map((r) => ({ sql: r.t, n: Number(r.n) }));
    return { status: res.status, total: delta.reduce((x, d) => x + d.n, 0), delta };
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
    // La medición tiene que ver algo: un cero generalizado significa que no está contando
    expect(out["knowledge.summary"]).toBeGreaterThan(0);
    expect(out["learning.admin.courses"]).toBeGreaterThan(0);
    // Favoritos: una lectura propia sobre la sesión; el resumen por canal no multiplica las lecturas del resumen general.
    expect(out["navFavorites.get"] - out["auth.me"]).toBeLessThanOrEqual(1);
    expect(out["knowledge.channels"]).toBeLessThanOrEqual(out["knowledge.summary"] + 1);
  }, 120_000);
});

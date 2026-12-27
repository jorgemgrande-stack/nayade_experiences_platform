import { describe, expect, it } from "vitest";
import { readDbStatus } from "./controlPlane/dbStatus";

const rows = [
  { User: "root", Host: "10.0.0.1:5000", db: "es_a", Command: "Sleep", Time: 30, Info: null },
  { User: "root", Host: "10.0.0.1:5001", db: "es_a", Command: "Sleep", Time: 90 },
  { User: "plan_price_ro", Host: "10.0.0.2:41000", db: "plan_price_catalog", Command: "Query", Time: 1, Info: "SELECT * FROM x WHERE email = 'persona@ejemplo.com'" },
];

describe("db-status (solo lectura)", () => {
  it("agrupa sin exponer direcciones ni consultas, y solo lee", async () => {
    const sqls: string[] = [];
    const r = await readDbStatus({
      async query(sql) {
        sqls.push(sql);
        if (sql === "SHOW GLOBAL VARIABLES") return [{ Variable_name: "max_connections", Value: "151" }, { Variable_name: "datadir", Value: "/x" }];
        if (sql === "SHOW GLOBAL STATUS") return [{ Variable_name: "Threads_connected", Value: "12" }];
        if (sql === "SHOW FULL PROCESSLIST") return rows;
        return [{ n: 0, maxSegundos: 0 }];
      },
    });
    expect(r.variables).toEqual({ max_connections: "151" });
    expect(r.conexiones).toMatchObject({ total: 3, porOrigen: { "origen-1": 2, "origen-2": 1 }, porOrden: { Sleep: 2, Query: 1 } });
    const out = JSON.stringify(r);
    expect(out).not.toMatch(/10\.0\.0|persona@|SELECT/);
    expect(sqls.every((s) => /^(SHOW|SELECT)\b/.test(s))).toBe(true);
  });

  it("distingue «no disponible» de «sin conexiones»", async () => {
    const r = await readDbStatus({ async query() { throw Object.assign(new Error("secreto"), { code: "ER_CON_COUNT_ERROR" }); } });
    expect(r.conexiones).toBe("no disponible (ER_CON_COUNT_ERROR)");
    expect(JSON.stringify(r)).not.toContain("secreto");
  });
});

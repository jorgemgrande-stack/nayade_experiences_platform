/**
 * QA D2 (solo pruebas): proceso «réplica». Lee órdenes JSON por stdin y contesta una línea JSON por orden, usando la MISMA base
 * MySQL que las demás réplicas. No arranca el servidor ni toca pagos. Variables: PLAN_AUTH_DB_URL.
 */
import readline from "node:readline";
import mysql from "mysql2/promise";
import { MysqlWebStore } from "../web/store";
import { WebAdminService } from "../web/service";
import { PlanCatalogAuthority } from "./planCatalogAuthority";

const pool = mysql.createPool({ uri: process.env.PLAN_AUTH_DB_URL!, connectionLimit: 3 });
const svc = new WebAdminService({ store: new MysqlWebStore(pool), refs: { moduleIds: [], planIds: () => null } });
const authority = new PlanCatalogAuthority(() => svc.site("published"), { ttlMs: 600_000 });

type Cmd = { id: number; op: "read" | "tariff" | "exit"; plan?: string; kind?: "monthly" | "yearly"; seen?: string };
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  const c = JSON.parse(line) as Cmd;
  try {
    if (c.op === "exit") { await pool.end(); process.exit(0); }
    if (c.op === "read") { const p = await authority.read(); console.log(JSON.stringify({ id: c.id, ok: true, pid: process.pid, version: p.version, plans: p.plans.map((x) => x.key) })); return; }
    const t = await authority.tariffForContract(c.plan!, c.kind!, { seenVersion: c.seen });
    console.log(JSON.stringify({ id: c.id, ok: true, pid: process.pid, amountCents: t.amountCents, version: t.catalogVersion }));
  } catch (e) {
    console.log(JSON.stringify({ id: c.id, ok: false, pid: process.pid, code: (e as { code?: string }).code ?? "error", message: (e as Error).message }));
  }
});
console.log(JSON.stringify({ ready: true, pid: process.pid }));

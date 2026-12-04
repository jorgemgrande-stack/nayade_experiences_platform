/**
 * Resumen del negocio del Inicio con una BD simulada (server/coreHomeSummaryDb.ts):
 *  - cada bloque solo con su capacidad (sin ella, null: no se enseña);
 *  - un error de lectura deja ESE bloque «no disponible» y el resto sigue (nunca un 0 inventado);
 *  - las consultas excluyen pruebas con señal verificable: `is_test` en oportunidades y correos de dominio reservado;
 *  - los cobros se piden por fecha efectiva (`paid_at`) y los sin fecha salen como cobertura parcial.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const dialect = new MySqlDialect();
const state = { caps: new Set<string>(), sqls: [] as string[], failOn: null as RegExp | null, rows: {} as Record<string, unknown[]> };

function answer(s: string): unknown[] {
  if (state.failOn && state.failOn.test(s)) throw Object.assign(new Error("conexión perdida"), { code: "PROTOCOL_CONNECTION_LOST" });
  for (const [k, v] of Object.entries(state.rows)) if (new RegExp(k).test(s)) return v;
  return [];
}
// El select de drizzle acaba en un `then` sobre la consulta preparada; se simula con un objeto encadenable
function chain(): any {
  const q: any = {};
  for (const m of ["select", "from", "where", "orderBy", "limit", "leftJoin", "innerJoin"]) q[m] = () => q;
  q.then = (res: (v: unknown[]) => unknown, rej?: (e: unknown) => unknown) => {
    try {
      const built = q.__sql ?? "";
      return Promise.resolve(res(answer(built)));
    } catch (e) {
      return rej ? Promise.resolve(rej(e)) : Promise.reject(e);
    }
  };
  return q;
}

vi.mock("./_core/capabilities/access", () => ({ getCapabilityAccess: () => ({ check: async (cap: string) => ({ allowed: state.caps.has(cap) }) }) }));
vi.mock("./db", () => ({
  getDb: async () => ({
    select: (cols: Record<string, unknown>) => {
      const q = chain();
      q.from = () => q;
      q.innerJoin = () => q;
      q.where = (w: any) => {
        try {
          q.__sql = dialect.sqlToQuery(w).sql;
        } catch {
          q.__sql = String(w);
        }
        q.__sql = `${Object.keys(cols).join(",")} | ${q.__sql}`;
        state.sqls.push(q.__sql);
        return q;
      };
      return q;
    },
  }),
}));

const NOW = Date.UTC(2036, 10, 18, 9, 0);

beforeEach(() => {
  state.caps = new Set(["shop-orders", "bill-invoices", "crm-quotes", "crm-contacts", "crm-leads"]);
  state.sqls = [];
  state.failOn = null;
  state.rows = {};
});

describe("resumen del negocio", () => {
  it("sin ninguna capacidad: todo null y ninguna consulta", async () => {
    state.caps = new Set();
    const { homeSummary } = await import("./coreHomeSummaryDb");
    const s = await homeSummary(30, NOW);
    expect(s).toMatchObject({ collected: null, receivable: null, requests: null, paidOrdersInProgress: null, awaitingQuotes: null, newClients: null });
    expect(state.sqls).toEqual([]);
  });

  it("cobros: por paid_at en los dos tramos, sin correos de prueba; los sin fecha quedan como cobertura parcial", async () => {
    state.caps = new Set(["shop-orders"]);
    state.rows = { "merchantOrder": [
      { id: 1, merchantOrder: "A1", paidAt: NOW - 3_600_000, createdAt: NOW - 86_400_000, amountPaid: 4900, amountTotal: 4900 },
      { id: 2, merchantOrder: "A1", paidAt: NOW - 3_600_000, createdAt: NOW - 86_400_000, amountPaid: 100, amountTotal: 100 },
      { id: 3, merchantOrder: "B2", paidAt: null, createdAt: NOW - 3_600_000, amountPaid: 1000, amountTotal: 1000 },
    ] };
    const { homeSummary } = await import("./coreHomeSummaryDb");
    const s = await homeSummary(7, NOW);
    expect(s.collected?.status).toBe("partial");
    expect(s.collected?.data).toMatchObject({ amount: 50, count: 1, coverage: { withoutPaidAt: 1 } });
    const q = state.sqls.find((x) => x.includes("merchantOrder"))!;
    expect(q).toMatch(/paid_at/);
    expect(q).toMatch(/SUBSTRING_INDEX/); // correos de dominio reservado fuera
    expect(q).not.toMatch(/COALESCE\(`reservations`\.`paid_at`/); // sin sustituir por la fecha de creación
    expect(s.receivable).toBeNull();
  });

  it("un bloque que falla sale «no disponible» y los demás siguen", async () => {
    state.failOn = /LIKE 'web%'/; // solo las lecturas de solicitudes
    state.rows = { "n": [{ n: 2, total: "300" }] };
    const { homeSummary } = await import("./coreHomeSummaryDb");
    const s = await homeSummary(30, NOW);
    expect(s.requests?.status).toBe("unavailable");
    expect(s.requests?.data).toBeNull();
    expect(s.awaitingQuotes).toEqual({ status: "ok", data: { count: 2, amount: 300 } });
  });

  it("solicitudes: las de formularios web, recibidas en el periodo y sin responder, siempre sin pruebas", async () => {
    state.caps = new Set(["crm-leads"]);
    state.rows = { "^id \\| .*opportunityStatus": [{ id: 1 }, { id: 2 }, { id: 3 }], "^id \\| .*createdAt": [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }] };
    const { homeSummary } = await import("./coreHomeSummaryDb");
    const s = await homeSummary(30, NOW);
    expect(s.requests).toEqual({ status: "ok", data: { received: 4, unattended: 3 } });
    expect(s.funnel).toBeNull(); // sin presupuestos contratados no hay etapas que seguir
    for (const q of state.sqls) {
      expect(q).toMatch(/is_test/);
      expect(q).toMatch(/LIKE 'web%'/);
      expect(q).toMatch(/UPPER/); // las pruebas firmadas por la plataforma tampoco cuentan
    }
  });
});

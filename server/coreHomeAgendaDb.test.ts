/**
 * Agenda del Inicio (server/coreHomeAgendaDb.ts): solo con catálogo; sin la migración de convocatorias, vacía; el total
 * sale de un COUNT sin límite (no del recorte); agrupación por producto; «siguiente» cuando la ventana está vacía.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const dialect = new MySqlDialect();
const state = { licensed: true, missing: false, editions: [] as Array<Record<string, unknown>>, next: null as Record<string, unknown> | null, sqls: [] as string[] };
const NOW = Date.UTC(2036, 10, 18, 9, 0);
const DAY = 86_400_000;

vi.mock("./_core/capabilities/access", () => ({ getCapabilityAccess: () => ({ check: async (cap: string) => ({ allowed: state.licensed && cap === "shop-catalog" }) }) }));
vi.mock("./db", () => ({
  getDb: async () => ({
    execute: async (q: any) => {
      const { sql: s } = dialect.sqlToQuery(q);
      state.sqls.push(s);
      if (state.missing) throw Object.assign(new Error("Table 'x.product_editions' doesn't exist"), { code: "ER_NO_SUCH_TABLE" });
      if (/COUNT\(\*\)/.test(s)) return [[{ n: 137 }]];
      if (/e\.starts_at >= /.test(s)) return [state.next ? [state.next] : []];
      return [state.editions];
    },
  }),
}));

const ed = (id: number, experience_id: number, offset: number, over: Record<string, unknown> = {}) => ({ id, experience_id, label: `Ed ${id}`, status: "open", starts_at: NOW + offset, ends_at: null, timezone: "Europe/Madrid", capacity: null, reserved: 0, title: `P${experience_id}`, ...over });

beforeEach(() => {
  state.licensed = true;
  state.missing = false;
  state.editions = [];
  state.next = null;
  state.sqls = [];
});

describe("agenda del Inicio", () => {
  it("sin catálogo: null sin consultas", async () => {
    state.licensed = false;
    const { homeAgenda } = await import("./coreHomeAgendaDb");
    expect(await homeAgenda(NOW)).toBeNull();
    expect(state.sqls).toEqual([]);
  });
  it("sin la migración de convocatorias: agenda vacía, no rota", async () => {
    state.missing = true;
    const { homeAgenda } = await import("./coreHomeAgendaDb");
    expect(await homeAgenda(NOW)).toMatchObject({ total: 0, groups: [], nextAfter: null });
  });
  it("agrupa por producto y el total viene del COUNT, no de la lista", async () => {
    state.editions = [ed(1, 24, DAY), ed(2, 24, 2 * DAY), ed(3, 24, 3 * DAY), ed(9, 1, 1.5 * DAY, { capacity: 10, reserved: 4 })];
    const { homeAgenda } = await import("./coreHomeAgendaDb");
    const a = await homeAgenda(NOW);
    expect(a?.total).toBe(137);
    expect(a?.groups.map((g) => [g.experienceId, g.count, g.next.editionId])).toEqual([[24, 3, 1], [1, 1, 9]]);
    expect(a?.groups[1].next).toMatchObject({ capacity: 10, reserved: 4 });
    expect(a?.groups[0].href).toBe("/admin/productos?convocatorias=24");
    expect(a?.nextAfter).toBeNull();
    expect(state.sqls[0]).toMatch(/status NOT IN \('draft', 'cancelled'\)/);
    expect(state.sqls[1]).toMatch(/ORDER BY e\.starts_at ASC, e\.id ASC LIMIT \?/);
  });
  it("ventana vacía: ofrece la siguiente convocatoria publicada", async () => {
    state.next = { id: 50, experience_id: 7, label: "Primavera", starts_at: NOW + 20 * DAY, timezone: "Europe/Madrid", title: "Retiro" };
    const { homeAgenda } = await import("./coreHomeAgendaDb");
    const a = await homeAgenda(NOW);
    expect(a?.groups).toEqual([]);
    expect(a?.nextAfter).toMatchObject({ editionId: 50, productTitle: "Retiro", href: "/admin/productos?convocatorias=7" });
  });
});

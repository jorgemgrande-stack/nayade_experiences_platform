/**
 * Bloque de Academy del Inicio (server/coreHomeAcademyDb.ts):
 *  - solo con el módulo `learning` disponible en servidor Y rol de administración; si no, null (ni consultas);
 *  - sin las tablas del aula cada cifra sale «no disponible» (nunca 0);
 *  - definiciones: alumno activo = matrícula activa en ventana; nuevas en el periodo; vencen en 7 días; cursos publicados;
 *    almacenamiento con cuota solo si existe.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const dialect = new MySqlDialect();
const state = { available: true, missing: false, limitGb: null as number | null, sqls: [] as string[] };
const missing = () => Object.assign(new Error("Table 'x.learning_enrollments' doesn't exist"), { code: "ER_NO_SUCH_TABLE" });

vi.mock("./_core/modules/runtime", () => ({ getModuleAccess: () => ({ isModuleAvailable: async () => state.available }) }));
vi.mock("./_core/files/limits", () => ({ learningStorageLimit: async () => (state.limitGb == null ? null : { limitGb: state.limitGb, source: "plan", enforcement: "hard" }) }));
vi.mock("./db", () => ({
  getDb: async () => ({
    execute: async (q: any) => {
      const { sql: s } = dialect.sqlToQuery(q);
      state.sqls.push(s);
      if (state.missing && /learning_/.test(s)) throw missing();
      if (/COUNT\(DISTINCT user_id\)/.test(s)) return [[{ n: 24 }]];
      if (/SUM\(source = 'demo'\)/.test(s)) return [[{ n: 6, demo: 1 }]];
      if (/ends_at <= /.test(s)) return [[{ n: 2 }]];
      if (/learning_courses/.test(s)) return [[{ n: 3 }]];
      if (/stored_objects/.test(s)) return [[{ b: 3.2 * 1024 ** 3, files: 40 }]];
      return [[]];
    },
  }),
}));

const NOW = Date.UTC(2036, 10, 18, 9, 0);

beforeEach(() => {
  state.available = true;
  state.missing = false;
  state.limitGb = null;
  state.sqls = [];
});

describe("Academy en el Inicio", () => {
  it("sin módulo disponible: null y ninguna consulta", async () => {
    state.available = false;
    const { homeAcademy } = await import("./coreHomeAcademyDb");
    expect(await homeAcademy({ role: "admin" }, 30, NOW)).toBeNull();
    expect(state.sqls).toEqual([]);
  });
  it("sin rol de administración: null aunque el módulo esté disponible", async () => {
    const { homeAcademy } = await import("./coreHomeAcademyDb");
    expect(await homeAcademy({ role: "agente" }, 30, NOW)).toBeNull();
    expect(state.sqls).toEqual([]);
  });
  it("con módulo y administración: cifras con sus definiciones y almacenamiento sin tope", async () => {
    const { homeAcademy } = await import("./coreHomeAcademyDb");
    const a = await homeAcademy({ role: "admin" }, 30, NOW);
    expect(a).toMatchObject({
      activeStudents: { status: "ok", data: { count: 24 } },
      newEnrollments: { status: "ok", data: { count: 6, demo: 1 } },
      expiring: { status: "ok", data: { count: 2, days: 7 } },
      publishedCourses: { status: "ok", data: { count: 3 } },
      storage: { status: "ok", data: { files: 40, limitBytes: null } },
      href: "/admin/formacion",
    });
    const active = state.sqls.find((s) => /COUNT\(DISTINCT user_id\)/.test(s))!;
    expect(active).toMatch(/status = 'active' AND starts_at <= .* AND \(ends_at IS NULL OR ends_at > /);
    expect(state.sqls.find((s) => /stored_objects/.test(s))).toMatch(/learning-content.*'pending', 'active'/);
  });
  it("con cuota: limitBytes en bytes", async () => {
    state.limitGb = 10;
    const { homeAcademy } = await import("./coreHomeAcademyDb");
    const a = await homeAcademy({ role: "admin" }, 7, NOW);
    expect(a?.storage?.data?.limitBytes).toBe(10 * 1024 ** 3);
  });
  it("sin las tablas del aula: cada cifra «no disponible», el bloque sigue existiendo", async () => {
    state.missing = true;
    const { homeAcademy } = await import("./coreHomeAcademyDb");
    const a = await homeAcademy({ role: "admin" }, 30, NOW);
    expect(a?.activeStudents).toEqual({ status: "unavailable", data: null, note: "home.source.unavailable" });
    expect(a?.publishedCourses.status).toBe("unavailable");
    expect(a?.storage?.status).toBe("ok");
  });
});

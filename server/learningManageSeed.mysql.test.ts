/**
 * Verificación (opt-in, REGISTRY_TEST_DATABASE_URL, MySQL desechable) de la siembra de `learning.manage`:
 * antes/después de sembrar NADIE gana ni pierde acceso. Bases temporales creadas y borradas por la prueba; usuarios sintéticos.
 * La siembra escribe como mucho UNA fila de rbac_permissions; todo lo demás es solo lectura.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
let current: unknown = null;
vi.mock("./db", () => ({ getDb: async () => current }));

const root = path.resolve(__dirname, "..");
const mig = (f: string) => fs.readFileSync(path.join(root, "drizzle", f), "utf8").split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);

describe.skipIf(!URL_)("learning.manage: siembra idempotente sin efecto sobre accesos", () => {
  const names: string[] = [];
  let admin: mysql.Connection;
  const open = async (withRbac: boolean) => {
    const name = `lm_seed_${crypto.randomBytes(5).toString("hex")}`;
    names.push(name);
    await admin.query(`CREATE DATABASE \`${name}\``);
    const u = new URL(URL_!);
    u.pathname = `/${name}`;
    const conn = await mysql.createConnection({ uri: u.toString() });
    if (withRbac) {
      for (const f of ["0069_rbac_roles.sql", "0070_rbac_permissions.sql"]) for (const s of mig(f)) await conn.query(s);
      await conn.query(mig("0071_rbac_user_roles.sql")[0]); // solo la tabla (sin la copia desde users)
    }
    return conn;
  };
  beforeAll(async () => { admin = await mysql.createConnection({ uri: URL_! }); });
  afterAll(async () => { for (const n of names) await admin.query(`DROP DATABASE IF EXISTS \`${n}\``); await admin.end(); });

  const exec = (c: mysql.Connection) => ({ query: (s: string, p?: unknown[]) => c.query(s, p) as Promise<[unknown, unknown?]> });
  const q = async (c: mysql.Connection, s: string, p: unknown[] = []) => ((await c.query(s, p)) as [any[]])[0];

  // id de usuario sintético y rol heredado
  const USERS: Record<string, [number, string]> = {
    admin_rbac: [1, "admin"], admin_sin_filas: [2, "admin"], gestor_settings: [3, "agente"], admin_limitado: [4, "admin"],
    agente: [5, "agente"], alumno: [6, "user"], gestor_segundo: [7, "agente"],
  };

  async function vector(c: mysql.Connection) {
    current = drizzle(c);
    const { checkRbacOrLegacy, getUserPermissions } = await import("./_core/rbac");
    const { hasLearningManage, authorizeLearningWrite } = await import("./learningAccess");
    const out: Record<string, any> = {};
    for (const [k, [id, role]] of Object.entries(USERS)) {
      out[k] = {
        entraAdministracion: await checkRbacOrLegacy(id, role, "settings.manage", ["admin"]),
        learningManage: await hasLearningManage({ id, role }),
        escribe: (await authorizeLearningWrite({ id, role })).allowed,
        permisos: await getUserPermissions(id, role).catch(() => "RBAC_NO_DISPONIBLE"),
      };
    }
    return out;
  }

  async function seedUsers(c: mysql.Connection) {
    const role = async (key: string) => Number((await q(c, "SELECT id FROM rbac_roles WHERE `key`=?", [key]))[0].id);
    const perm = async (key: string) => Number((await q(c, "SELECT id FROM rbac_permissions WHERE `key`=?", [key]))[0].id);
    await c.query("INSERT INTO rbac_roles (`key`,`name`,`is_legacy`,`sort_order`) VALUES ('gestor_settings','Gestor',0,50),('limitado','Limitado',0,51)");
    for (const p of ["settings.manage", "crm.view"]) await c.query("INSERT INTO rbac_role_permissions (role_id, permission_id) VALUES (?,?)", [await role("gestor_settings"), await perm(p)]);
    await c.query("INSERT INTO rbac_role_permissions (role_id, permission_id) VALUES (?,?)", [await role("limitado"), await perm("crm.view")]);
    const ur = async (uid: number, r: string) => c.query("INSERT INTO rbac_user_roles (user_id, role_id) VALUES (?,?)", [uid, await role(r)]);
    await ur(1, "admin"); await ur(3, "gestor_settings"); await ur(4, "limitado"); await ur(5, "agente"); await ur(7, "gestor_settings");
  }
  const snapshot = async (c: mysql.Connection) => ({
    rolePerms: await q(c, "SELECT role_id, permission_id FROM rbac_role_permissions ORDER BY 1,2"),
    userRoles: await q(c, "SELECT user_id, role_id FROM rbac_user_roles ORDER BY 1,2"),
    roles: await q(c, "SELECT id, `key`, is_active FROM rbac_roles ORDER BY id"),
    permsExceptNew: await q(c, "SELECT id, `key` FROM rbac_permissions WHERE `key` <> 'learning.manage' ORDER BY id"),
  });

  it("base con RBAC: antes y después de sembrar, el vector de acceso de cada usuario es idéntico; nada se asigna", async () => {
    const c = await open(true);
    await seedUsers(c);
    const { planLearningManageSeed, applyLearningManageSeed } = await import("./learningManageSeed");
    const before = await vector(c);
    const snapBefore = await snapshot(c);
    expect(await planLearningManageSeed(exec(c))).toEqual({ state: "to_insert", missingTables: [] });
    expect(await q(c, "SELECT 1 FROM rbac_permissions WHERE `key`='learning.manage'")).toHaveLength(0); // la simulación no escribe
    expect((await applyLearningManageSeed(exec(c))).inserted).toBe(true);
    expect(await vector(c)).toEqual(before);
    expect(await snapshot(c)).toEqual(snapBefore);
    // Resultados de partida (documentados): solo la administración escribe; el gestor con settings.manage lee pero no escribe
    expect(before).toMatchObject({
      admin_rbac: { entraAdministracion: true, escribe: true },
      admin_sin_filas: { escribe: true },
      gestor_settings: { entraAdministracion: true, learningManage: false, escribe: false },
      admin_limitado: { entraAdministracion: false, escribe: false },
      agente: { entraAdministracion: false, escribe: false },
      alumno: { entraAdministracion: false, escribe: false },
    });
    // Idempotente: otra vez no inserta; una sola fila; sin asignaciones a ningún rol
    expect((await applyLearningManageSeed(exec(c))).inserted).toBe(false);
    expect(await q(c, "SELECT module, action FROM rbac_permissions WHERE `key`='learning.manage'")).toEqual([{ module: "learning", action: "manage" }]);
    expect(await q(c, "SELECT 1 FROM rbac_role_permissions rp JOIN rbac_permissions p ON p.id=rp.permission_id WHERE p.`key`='learning.manage'")).toHaveLength(0);
    await c.end();
  });

  it("solo una asignación EXPLÍCITA posterior cambia algo, y únicamente para quien la recibe", async () => {
    const c = await open(true);
    await seedUsers(c);
    const { applyLearningManageSeed } = await import("./learningManageSeed");
    await applyLearningManageSeed(exec(c));
    const before = await vector(c);
    await c.query("INSERT INTO rbac_role_permissions (role_id, permission_id) SELECT r.id, p.id FROM rbac_roles r, rbac_permissions p WHERE r.`key`='gestor_settings' AND p.`key`='learning.manage'");
    const after = await vector(c);
    expect(after.gestor_settings.escribe).toBe(true);
    expect(after.gestor_segundo.escribe).toBe(true);
    for (const k of ["admin_rbac", "admin_sin_filas", "admin_limitado", "agente", "alumno"]) expect(after[k]).toEqual(before[k]);
    await c.end();
  });

  it("base sin tablas rbac_* (empresas y production): no hace nada, no crea tablas y los accesos no cambian", async () => {
    const c = await open(false);
    const { planLearningManageSeed, applyLearningManageSeed } = await import("./learningManageSeed");
    const before = await vector(c);
    expect((await planLearningManageSeed(exec(c))).state).toBe("tables_absent");
    expect(await applyLearningManageSeed(exec(c))).toMatchObject({ state: "tables_absent", inserted: false });
    expect(Number((await q(c, "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()"))[0].n)).toBe(0);
    expect(await vector(c)).toEqual(before);
    expect(before).toMatchObject({ admin_rbac: { escribe: true, permisos: "RBAC_NO_DISPONIBLE" }, gestor_settings: { escribe: false }, alumno: { escribe: false } });
    await c.end();
  });

  it("la definición sembrada coincide con la del manifiesto del módulo", async () => {
    const { BUILTIN_MODULES } = await import("./_core/modules/builtin");
    const { LEARNING_MANAGE_KEY, applyLearningManageSeed } = await import("./learningManageSeed");
    const m = BUILTIN_MODULES.find((x) => x.id === "learning")!.permissions!.find((p) => p.key === LEARNING_MANAGE_KEY)!;
    const c = await open(true);
    await applyLearningManageSeed(exec(c));
    expect((await q(c, "SELECT description FROM rbac_permissions WHERE `key`=?", [LEARNING_MANAGE_KEY]))[0].description).toBe(m.description);
    await c.end();
  });
});

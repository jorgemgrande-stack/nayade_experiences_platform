/**
 * Una base restaurada no debe poder generar comunicaciones, tareas, cobros ni actuaciones externas. Todo lo que
 * actúa en la plataforma llega a una base a través del registro de empresas, así que se comprueba (solo lectura):
 *  - ninguna empresa del registro la tiene como base activa (ningún trabajo la recorre);
 *  - MySQL no puede ejecutar nada en ella por su cuenta: sin eventos, rutinas ni vistas, y nadie la usa;
 *  - sus disparadores y claves foráneas no salen de ella;
 *  - ningún otro usuario tiene permisos concedidos expresamente sobre ella (las concesiones de plataforma con
 *    comodín, que abarcan cualquier base, se cuentan aparte).
 * Si algo no se puede comprobar, la base NO se da por aislada.
 */
import mysql from "mysql2/promise";

export interface IsolationReport {
  ok: boolean;
  problems: string[];
  /** Empresas del registro revisadas. */
  tenantsChecked: number;
  events: number;
  routines: number;
  triggers: number;
  otherConnections: number;
  otherGrants: number;
  /** Concesiones de plataforma con comodín que también la abarcan (informativo). */
  wildcardGrants: number;
  eventScheduler: string;
}

export interface IsolationRegistry {
  listTenants(): Promise<Array<{ id: string; status: string }>>;
  getActiveDsn(tenantId: string): Promise<string | null>;
}

const databaseOf = (dsn: string) => decodeURIComponent(new URL(dsn).pathname.slice(1));

export async function checkRestoredIsolation(i: { adminUrl: string; database: string; restoredUser: string; registry: IsolationRegistry }): Promise<IsolationReport> {
  const problems: string[] = [];
  let tenantsChecked = 0;
  for (const t of await i.registry.listTenants()) {
    if (t.status === "deleted") continue;
    try {
      const dsn = await i.registry.getActiveDsn(t.id);
      tenantsChecked++;
      if (dsn && databaseOf(dsn) === i.database) problems.push(`La empresa ${t.id} tiene la base restaurada como activa`);
    } catch {
      problems.push(`No se puede leer la base activa de ${t.id}: aislamiento sin comprobar`);
    }
  }

  const report: IsolationReport = { ok: false, problems, tenantsChecked, events: 0, routines: 0, triggers: 0, otherConnections: 0, otherGrants: 0, wildcardGrants: 0, eventScheduler: "desconocido" };
  const conn = await mysql.createConnection({ uri: i.adminUrl });
  try {
    const rows = async (sql: string, params: unknown[] = []) => (await conn.query<mysql.RowDataPacket[]>(sql, params))[0];
    const events = (await rows("SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? OR LOCATE(?, EVENT_DEFINITION) > 0", [i.database, i.database])).length;
    if (events) problems.push(`Hay ${events} eventos MySQL sobre la base restaurada`);
    const routines = (await rows("SELECT ROUTINE_NAME FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ?", [i.database])).length;
    if (routines) problems.push(`La base restaurada tiene ${routines} rutinas`);
    if ((await rows("SELECT 1 FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? OR LOCATE(?, VIEW_DEFINITION) > 0", [i.database, `\`${i.database}\``])).length) {
      problems.push("Hay vistas sobre la base restaurada");
    }
    const triggers = await rows("SELECT TRIGGER_NAME AS n, ACTION_STATEMENT AS body FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ?", [i.database]);
    for (const t of triggers) {
      // Referencia calificada a una base de la plataforma distinta de la propia
      for (const m of Array.from(String(t.body).matchAll(/`?\b(es_[a-z0-9_]+)`?\s*\./gi))) {
        if (m[1].toLowerCase() !== i.database.toLowerCase()) problems.push(`El trigger ${t.n} hace referencia a otra base`);
      }
    }
    const outside = await rows("SELECT DISTINCT TABLE_NAME AS t FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_SCHEMA IS NOT NULL AND REFERENCED_TABLE_SCHEMA <> ?", [i.database, i.database]);
    for (const r of outside) problems.push(`${r.t}: clave foránea hacia otra base`);
    // Las conexiones propias recién cerradas pueden tardar un instante en desaparecer
    let otherConnections = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      otherConnections = (await rows("SELECT ID FROM information_schema.PROCESSLIST WHERE DB = ? AND ID <> CONNECTION_ID()", [i.database])).length;
      if (!otherConnections) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (otherConnections) problems.push(`Hay ${otherConnections} conexiones ajenas sobre la base restaurada`);
    // Db en mysql.db es un patrón (puede llevar % y _)
    const grants = await rows("SELECT Db FROM mysql.db WHERE ? LIKE Db AND User <> ?", [i.database, i.restoredUser]);
    // Sin comodín «%» ni «_» sin escapar = concedido expresamente sobre esta base
    const otherGrants = grants.filter((g) => String(g.Db).replace(/\\(.)/g, "$1") === i.database).length;
    if (otherGrants) problems.push(`Hay ${otherGrants} permisos de otros usuarios sobre la base restaurada`);
    const [s] = await rows("SELECT @@event_scheduler AS v");
    Object.assign(report, { events, routines, triggers: triggers.length, otherConnections, otherGrants, wildcardGrants: grants.length - otherGrants, eventScheduler: String(s.v) });
  } catch (e) {
    problems.push(`No se pudo comprobar el aislamiento (${(e as { code?: string }).code ?? "error"})`);
  } finally {
    await conn.end().catch(() => undefined);
  }
  return { ...report, ok: problems.length === 0, tenantsChecked };
}

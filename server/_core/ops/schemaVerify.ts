/**
 * Verificación (SOLO LECTURA) de que el esquema de una empresa tiene lo que declaran las migraciones a partir de
 * `from` (por defecto 0106): historial con la misma huella, tablas, columnas, índices, restricciones y el texto de
 * las reglas CHECK. Lo esperado se deduce de los propios ficheros SQL, así que una migración nueva (p. ej. la de
 * pagos) queda cubierta sin tocar este módulo. Una sentencia que no sepa interpretar es un problema: nunca se da
 * por verificado lo que no se ha comprobado.
 * Las retenidas (`-- held:`) no se exigen salvo que se nombren en `includeHeld`; si la empresa ya la tiene anotada en
 * su historial, se comprueba como cualquier otra.
 */
import mysql from "mysql2/promise";
import { applicableMigrations, loadMigrations, splitStatements, type Migration } from "../../../scripts/db/migrationLib";

export const VERIFY_FROM = 106;

export interface TableExpectation {
  columns: Map<string, { type?: string; notNull?: boolean }>;
  indexes: Set<string>;
  /** Nombre → literales que debe contener la regla (vacío: basta con que exista). */
  constraints: Map<string, string[]>;
}

export interface Expectation {
  tables: Map<string, TableExpectation>;
  unrecognized: string[];
}

const bare = (s: string) => s.replace(/`/g, "");

/** Quita comentarios `--` fuera de comillas. */
function stripComments(sql: string): string {
  return sql.replace(/('(?:[^'\\]|\\.|'')*')|--[^\n]*/g, (_m, str) => str ?? "");
}

/** Divide por comas de primer nivel (fuera de paréntesis y comillas). */
export function splitTopLevel(body: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === "\\") {
        cur += c + (body[++i] ?? "");
        continue;
      }
      if (c === "'") quote = false;
    } else if (c === "'") quote = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const literals = (s: string) => Array.from(s.matchAll(/'((?:[^'\\]|\\.)*)'/g), (m) => m[1]);
const columnType = (rest: string) => /^[a-z]+(?:\([^)]*\))?/i.exec(rest.trim())?.[0].toLowerCase().replace(/\s+/g, "");

export function expectedSchema(migrations: Pick<Migration, "id" | "up">[]): Expectation {
  const tables = new Map<string, TableExpectation>();
  const unrecognized: string[] = [];
  const table = (name: string) => {
    let t = tables.get(name);
    if (!t) tables.set(name, (t = { columns: new Map(), indexes: new Set(), constraints: new Map() }));
    return t;
  };
  /** Cláusula de tabla (en CREATE o tras ADD): índice, restricción o clave primaria. */
  const keyClause = (t: TableExpectation, clause: string): boolean => {
    let m: RegExpExecArray | null;
    if ((m = /^CONSTRAINT\s+`?(\w+)`?\s+(CHECK|UNIQUE|FOREIGN\s+KEY|PRIMARY\s+KEY)/i.exec(clause))) {
      t.constraints.set(m[1], /^CHECK$/i.test(m[2]) ? literals(clause) : []);
      return true;
    }
    if ((m = /^(?:UNIQUE\s+(?:KEY|INDEX)?|KEY|INDEX|FULLTEXT\s+(?:KEY|INDEX)?)\s*`?(\w+)`?\s*\(/i.exec(clause))) {
      t.indexes.add(m[1]);
      return true;
    }
    if (/^PRIMARY\s+KEY/i.test(clause)) {
      t.indexes.add("PRIMARY");
      return true;
    }
    return /^(FOREIGN\s+KEY|CHECK)\b/i.test(clause);
  };

  for (const mig of migrations) {
    for (const raw of splitStatements(mig.up)) {
      const stmt = stripComments(raw).trim();
      if (!stmt) continue;
      const unknown = () => unrecognized.push(`${mig.id}: ${stmt.slice(0, 60).replace(/\s+/g, " ")}`);
      let m: RegExpExecArray | null;
      if ((m = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\(([\s\S]*)\)[^)]*$/i.exec(stmt))) {
        const t = table(m[1]);
        for (const clause of splitTopLevel(m[2])) {
          if (keyClause(t, clause)) continue;
          const col = /^`?(\w+)`?\s+([\s\S]+)$/.exec(clause);
          if (!col) unknown();
          else t.columns.set(col[1], { type: columnType(col[2]) });
        }
      } else if ((m = /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+`?(\w+)`?\s+ON\s+`?(\w+)`?/i.exec(stmt))) {
        table(m[2]).indexes.add(m[1]);
      } else if ((m = /^ALTER\s+TABLE\s+`?(\w+)`?\s+([\s\S]+)$/i.exec(stmt))) {
        const t = table(m[1]);
        for (const clause of splitTopLevel(m[2])) {
          let c: RegExpExecArray | null;
          if (/^(ALGORITHM|LOCK)\s*=/i.test(clause)) continue;
          if ((c = /^DROP\s+(?:CHECK|CONSTRAINT)\s+`?(\w+)`?$/i.exec(clause))) t.constraints.delete(c[1]);
          else if ((c = /^DROP\s+(?:INDEX|KEY)\s+`?(\w+)`?$/i.exec(clause))) t.indexes.delete(c[1]);
          else if ((c = /^MODIFY\s+(?:COLUMN\s+)?`?(\w+)`?\s+([\s\S]+)$/i.exec(clause)))
            t.columns.set(c[1], { type: columnType(c[2]), notNull: /\bNOT\s+NULL\b/i.test(c[2]) });
          else if ((c = /^ADD\s+([\s\S]+)$/i.exec(clause))) {
            if (keyClause(t, c[1])) continue;
            const col = /^(?:COLUMN\s+)?`?(\w+)`?\s+([\s\S]+)$/i.exec(c[1]);
            if (!col) unknown();
            else t.columns.set(col[1], { type: columnType(col[2]) });
          } else unknown();
        }
      } else unknown();
    }
  }
  return { tables, unrecognized };
}

export interface SchemaVerification {
  ok: boolean;
  from: number;
  migrations: number;
  tables: number;
  problems: string[];
}

export async function verifyTenantSchema(dsn: string, migrationsDir: string, opts: { from?: number; includeHeld?: readonly string[] } = {}): Promise<SchemaVerification> {
  const from = opts.from ?? VERIFY_FROM;
  const conn = await mysql.createConnection({ uri: dsn });
  try {
    const rows = async (sql: string, params: unknown[] = []) => (await conn.query(sql, params))[0] as Array<Record<string, unknown>>;
    const applied = new Map((await rows("SELECT id, checksum FROM __elephant_migrations").catch(() => [])).map((r) => [String(r.id), String(r.checksum)]));
    const list = loadMigrations(migrationsDir).migrations.filter((m) => m.number >= from);
    // Regla común de las retenidas (migrationLib): las ya aplicadas, más las nombradas expresamente
    const required = applicableMigrations(list, [...Array.from(applied.keys()), ...(opts.includeHeld ?? [])]);
    const expected = expectedSchema(required);
    const problems = expected.unrecognized.map((s) => `sin comprobar (sentencia no reconocida) ${s}`);
    for (const m of required) {
      if (!applied.has(m.id)) problems.push(`migración sin aplicar: ${m.id}`);
      else if (applied.get(m.id) !== m.checksum) problems.push(`huella distinta en el historial: ${m.id}`);
    }
    for (const [name, t] of Array.from(expected.tables)) {
      const cols = new Map(
        (await rows("SELECT COLUMN_NAME c, COLUMN_TYPE t, IS_NULLABLE n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [name])).map((r) => [
          String(r.c),
          { type: String(r.t).toLowerCase(), notNull: r.n === "NO" },
        ]),
      );
      if (!cols.size) {
        problems.push(`falta la tabla ${name}`);
        continue;
      }
      for (const [col, want] of Array.from(t.columns)) {
        const got = cols.get(col);
        if (!got) problems.push(`falta la columna ${name}.${col}`);
        // Solo se compara el tipo cuando la longitud es significativa (texto de longitud fija o variable)
        else if (want.type && /^(var)?char\(/.test(want.type) && got.type !== want.type) problems.push(`${name}.${col} es ${got.type} y debía ser ${want.type}`);
        else if (want.notNull && !got.notNull) problems.push(`${name}.${col} admite NULL`);
      }
      const idx = new Set((await rows("SELECT DISTINCT INDEX_NAME i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?", [name])).map((r) => String(r.i)));
      for (const i of Array.from(t.indexes)) if (!idx.has(i)) problems.push(`falta el índice ${name}.${bare(i)}`);
      if (!t.constraints.size) continue;
      const cons = new Map(
        (
          await rows(
            `SELECT t.CONSTRAINT_NAME n, c.CHECK_CLAUSE cl FROM information_schema.TABLE_CONSTRAINTS t
             LEFT JOIN information_schema.CHECK_CONSTRAINTS c ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
             WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = ?`,
            [name],
          )
        ).map((r) => [String(r.n), String(r.cl ?? "")]),
      );
      for (const [c, values] of Array.from(t.constraints)) {
        const clause = cons.get(c);
        if (clause === undefined) problems.push(`falta la restricción ${name}.${c}`);
        else for (const v of values) if (!clause.includes(`${v}\\'`) && !clause.includes(`'${v}'`)) problems.push(`la regla ${c} no admite «${v}»`);
      }
    }
    return { ok: problems.length === 0, from, migrations: required.length, tables: expected.tables.size, problems };
  } finally {
    await conn.end().catch(() => undefined);
  }
}

/**
 * Verificación profunda de una copia restaurada. La MISMA lectura («huella») se hace al copiar (dentro de la
 * transacción de lectura del volcado) y sobre la base restaurada; después se comparan:
 *  - base: charset y collation por defecto;
 *  - tablas: columnas y tipos, índices, claves y restricciones (PK, FK, UNIQUE, CHECK), opciones, SHOW CREATE
 *    normalizado, siguiente autoincremental;
 *  - contenido: SHA-256 de los bytes de cada fila (suma independiente del orden), además de CHECKSUM TABLE;
 *  - integridad referencial (huérfanos por clave foránea), disparadores (definición, sql_mode, charset y
 *    collation), vistas, rutinas y eventos;
 *  - compatibilidad con el programa: lectura de las columnas que declara y totales por estado, con el mismo
 *    resultado que en el origen.
 * La huella y el informe solo llevan nombres de objetos, recuentos y resúmenes SHA-256: ningún dato de filas.
 */
import crypto from "node:crypto";
import type mysqlCore from "mysql2";
import type mysql from "mysql2/promise";
import { getTableColumns, is } from "drizzle-orm";
import { getTableConfig, MySqlTable } from "drizzle-orm/mysql-core";
import * as appSchema from "../../../drizzle/schema";
import * as blogSchema from "../../../drizzle/blogSchema";
import * as studioSchema from "../../../drizzle/studioGlobalBlocksSchema";

export interface TableFingerprint {
  columns: string;
  indexes: string;
  constraints: string;
  options: string;
  ddl: string;
  autoIncrement: number | null;
  content: string;
  rows: number;
  /** Filas sin padre por clave foránea. */
  orphans: Record<string, number>;
}

export interface Fingerprint {
  version: 1;
  database: { charset: string; collation: string };
  tables: Record<string, TableFingerprint>;
  triggers: Record<string, string>;
  views: string[];
  routines: string[];
  events: string[];
  /** Consulta representativa → `ok:<resumen>` o `error:<código>`. */
  queries: Record<string, string>;
  totals: {
    columns: number;
    indexes: number;
    primaryKeys: number;
    foreignKeys: number;
    uniqueKeys: number;
    checks: number;
    autoIncrementColumns: number;
    nonAsciiValues: number;
    accentedValues: number;
    enyeValues: number;
    euroValues: number;
    binaryValues: number;
    binaryBytes: number;
    nonAsciiDefinitions: number;
    /** Datos + índices según information_schema. */
    databaseBytes: number;
  };
}

type Row = Record<string, unknown>;

const q = (id: string) => "`" + id.replace(/`/g, "``") + "`";
const sha = (v: unknown) => crypto.createHash("sha256").update(typeof v === "string" ? v : JSON.stringify(v)).digest("hex").slice(0, 32);
const nonAscii = (s: string) => /[^\x00-\x7f]/.test(s);

const BINARY_TYPES = new Set(["binary", "varbinary", "tinyblob", "blob", "mediumblob", "longblob", "bit", "geometry"]);
const ACCENTED = /[áéíóúàèìòùäëïöüâêîôûçÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÇß]/;

/** SHOW CREATE TABLE comparable: sin el siguiente autoincremental (se compara aparte) ni el charset que ya implica la collation. */
export function normalizeTableDdl(ddl: string): string {
  return ddl.replace(/\sAUTO_INCREMENT=\d+/, "").replace(/ CHARACTER SET \w+(?= COLLATE )/g, "");
}

export const ddlAutoIncrement = (ddl: string): number | null => {
  const m = /\n\)[^\n]*\sAUTO_INCREMENT=(\d+)/.exec(ddl);
  return m ? Number(m[1]) : null;
};

/** Cuerpo de disparador o vista sin el nombre de la base en la que vive. */
const unqualify = (text: string, db: string) => text.split(`${q(db)}.`).join("");

async function rowsOf(conn: mysql.Connection, sql: string, params: unknown[] = []): Promise<Row[]> {
  const [rows] = await conn.query<mysql.RowDataPacket[]>(sql, params);
  return rows as unknown as Row[];
}

function group(rows: Row[]): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const t = String(r.t);
    const { t: _t, ...rest } = r;
    void _t;
    const list = out.get(t);
    if (list) list.push(rest);
    else out.set(t, [rest]);
  }
  return out;
}

/** Resumen del contenido: suma (mod 2^256) del SHA-256 de cada fila con sus bytes tal como los entrega MySQL. */
async function tableContent(
  raw: mysqlCore.Connection,
  db: string,
  table: string,
  columns: Array<{ name: string; type: string }>,
  totals: Fingerprint["totals"],
): Promise<{ content: string; rows: number }> {
  // FLOAT como texto redondea a 6 cifras: se lee como DOUBLE para comparar el valor real
  const select = columns.map((c) => (c.type === "float" ? `CAST(${q(c.name)} AS DOUBLE)` : q(c.name))).join(",");
  const stream = raw
    .query({ sql: `SELECT ${select} FROM ${q(db)}.${q(table)}`, rowsAsArray: true, typeCast: ((field: { buffer(): Buffer | null }) => field.buffer()) as never })
    .stream({ highWaterMark: 200 });
  const mod = BigInt(1) << BigInt(256);
  let sum = BigInt(0);
  let rows = 0;
  for await (const row of stream as AsyncIterable<Array<Buffer | null>>) {
    const h = crypto.createHash("sha256");
    for (let i = 0; i < columns.length; i++) {
      const v = row[i];
      if (v === null) {
        h.update("N;");
        continue;
      }
      h.update(`${v.length}:`);
      h.update(v);
      if (BINARY_TYPES.has(columns[i].type)) {
        totals.binaryValues++;
        totals.binaryBytes += v.length;
      } else if (v.some((b) => b > 0x7f)) {
        const s = v.toString("utf8");
        totals.nonAsciiValues++;
        if (ACCENTED.test(s)) totals.accentedValues++;
        if (/[ñÑ]/.test(s)) totals.enyeValues++;
        if (s.includes("€")) totals.euroValues++;
      }
    }
    sum = (sum + BigInt("0x" + h.digest("hex"))) % mod;
    rows++;
  }
  return { content: sum.toString(16).padStart(64, "0"), rows };
}

/** Tablas que declara el programa, con sus columnas. */
function programTables(): Array<{ name: string; columns: Array<{ name: string; sqlType: string }> }> {
  const out = new Map<string, Array<{ name: string; sqlType: string }>>();
  for (const mod of [appSchema, blogSchema, studioSchema] as Array<Record<string, unknown>>) {
    for (const v of Object.values(mod)) {
      if (!is(v, MySqlTable)) continue;
      out.set(
        getTableConfig(v).name,
        Object.values(getTableColumns(v)).map((c) => ({ name: c.name, sqlType: c.getSQLType().toLowerCase() })),
      );
    }
  }
  return Array.from(out, ([name, columns]) => ({ name, columns })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Consultas de lectura como las del programa; solo las de tablas que existen en la base. */
async function representativeQueries(conn: mysql.Connection, db: string, present: Set<string>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const run = async (id: string, sql: string, keepResult: boolean) => {
    try {
      const rows = await rowsOf(conn, sql);
      out[id] = `ok:${keepResult ? sha(rows) : ""}`;
    } catch (e) {
      out[id] = `error:${(e as { code?: string }).code ?? "desconocido"}`;
    }
  };
  for (const t of programTables()) {
    if (!present.has(t.name)) continue;
    const from = `${q(db)}.${q(t.name)}`;
    // Las columnas que el programa pide al leer la tabla
    await run(`columnas:${t.name}`, `SELECT ${t.columns.map((c) => q(c.name)).join(",")} FROM ${from} LIMIT 1`, false);
    const state = t.columns.find((c) => c.name === "status" || c.name === "estado");
    if (!state) continue;
    const sums = t.columns.filter((c) => c.sqlType.startsWith("decimal") || /amount|total/i.test(c.name)).filter((c) => /^(decimal|int|bigint)/.test(c.sqlType));
    await run(
      `totales:${t.name}`,
      `SELECT ${q(state.name)} AS s, COUNT(*) AS n${sums.map((c, i) => `, SUM(${q(c.name)}) AS v${i}`).join("")} FROM ${from} GROUP BY ${q(state.name)} ORDER BY ${q(state.name)}`,
      true,
    );
  }
  return out;
}

/**
 * Lee la huella de `db`. `ddl`: SHOW CREATE TABLE ya emitidos en el volcado (al copiar), para comparar la
 * restauración con lo que de verdad se volcó.
 */
export async function readFingerprint(conn: mysql.Connection, db: string, ddl?: Map<string, string>): Promise<Fingerprint> {
  const raw = (conn as unknown as { connection: mysqlCore.Connection }).connection;
  await conn.query("SET SESSION time_zone = '+00:00'");
  await conn.query("SET SESSION information_schema_stats_expiry = 0");

  const [schema] = await rowsOf(conn, "SELECT DEFAULT_CHARACTER_SET_NAME AS cs, DEFAULT_COLLATION_NAME AS co FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [db]);
  if (!schema) throw new Error("La base no existe o no se puede leer");
  const tables = await rowsOf(
    conn,
    "SELECT TABLE_NAME AS t, ENGINE AS e, TABLE_COLLATION AS co, TABLE_COMMENT AS cm, CREATE_OPTIONS AS op, COALESCE(DATA_LENGTH,0) + COALESCE(INDEX_LENGTH,0) AS b FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME",
    [db],
  );
  const columns = group(
    await rowsOf(
      conn,
      `SELECT TABLE_NAME AS t, COLUMN_NAME AS name, DATA_TYPE AS type, COLUMN_TYPE AS fullType, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def, EXTRA AS extra,
              CHARACTER_SET_NAME AS cs, COLLATION_NAME AS co, GENERATION_EXPRESSION AS gen, COLUMN_COMMENT AS cm
       FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`,
      [db],
    ),
  );
  const indexes = group(
    await rowsOf(
      conn,
      `SELECT TABLE_NAME AS t, INDEX_NAME AS name, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS seq, COLUMN_NAME AS col, SUB_PART AS sub, COLLATION AS dir,
              INDEX_TYPE AS type, IS_VISIBLE AS visible, EXPRESSION AS expr
       FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
      [db],
    ),
  );
  const constraints = group(
    await rowsOf(
      conn,
      `SELECT tc.TABLE_NAME AS t, tc.CONSTRAINT_NAME AS name, tc.CONSTRAINT_TYPE AS type, tc.ENFORCED AS enforced, cc.CHECK_CLAUSE AS clause,
              rc.UPDATE_RULE AS onUpdate, rc.DELETE_RULE AS onDelete
       FROM information_schema.TABLE_CONSTRAINTS tc
       LEFT JOIN information_schema.CHECK_CONSTRAINTS cc ON tc.CONSTRAINT_TYPE = 'CHECK' AND cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
       LEFT JOIN information_schema.REFERENTIAL_CONSTRAINTS rc ON tc.CONSTRAINT_TYPE = 'FOREIGN KEY' AND rc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND rc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME AND rc.TABLE_NAME = tc.TABLE_NAME
       WHERE tc.TABLE_SCHEMA = ? ORDER BY tc.TABLE_NAME, tc.CONSTRAINT_TYPE, tc.CONSTRAINT_NAME`,
      [db],
    ),
  );
  const fkRows = await rowsOf(
    conn,
    `SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS name, COLUMN_NAME AS col, REFERENCED_TABLE_SCHEMA AS rs, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc
     FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = ? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
    [db],
  );
  const fks = new Map<string, Map<string, Row[]>>();
  for (const r of fkRows) {
    const byName = fks.get(String(r.t)) ?? new Map<string, Row[]>();
    byName.set(String(r.name), [...(byName.get(String(r.name)) ?? []), r]);
    fks.set(String(r.t), byName);
  }

  const totals: Fingerprint["totals"] = {
    columns: 0, indexes: 0, primaryKeys: 0, foreignKeys: 0, uniqueKeys: 0, checks: 0, autoIncrementColumns: 0,
    nonAsciiValues: 0, accentedValues: 0, enyeValues: 0, euroValues: 0, binaryValues: 0, binaryBytes: 0, nonAsciiDefinitions: 0, databaseBytes: 0,
  };
  const out: Fingerprint["tables"] = {};
  for (const tb of tables) {
    const t = String(tb.t);
    const cols = columns.get(t) ?? [];
    const idx = indexes.get(t) ?? [];
    const cons = constraints.get(t) ?? [];
    const keys = Array.from(fks.get(t) ?? []);
    let create = ddl?.get(t);
    if (create === undefined) create = String((await rowsOf(conn, `SHOW CREATE TABLE ${q(db)}.${q(t)}`))[0]["Create Table"]);
    totals.databaseBytes += Number(tb.b);
    totals.columns += cols.length;
    totals.autoIncrementColumns += cols.filter((c) => String(c.extra).includes("auto_increment")).length;
    totals.indexes += new Set(idx.map((i) => i.name)).size;
    for (const c of cons) {
      if (c.type === "PRIMARY KEY") totals.primaryKeys++;
      else if (c.type === "FOREIGN KEY") totals.foreignKeys++;
      else if (c.type === "UNIQUE") totals.uniqueKeys++;
      else if (c.type === "CHECK") totals.checks++;
    }
    if (nonAscii(create)) totals.nonAsciiDefinitions++;

    const orphans: Record<string, number> = {};
    for (const [name, parts] of keys) {
      const on = parts.map((p) => `p.${q(String(p.rc))} = c.${q(String(p.col))}`).join(" AND ");
      const notNull = parts.map((p) => `c.${q(String(p.col))} IS NOT NULL`).join(" AND ");
      const parent = `${q(String(parts[0].rs))}.${q(String(parts[0].rt))}`;
      const [r] = await rowsOf(conn, `SELECT COUNT(*) AS n FROM ${q(db)}.${q(t)} c LEFT JOIN ${parent} p ON ${on} WHERE ${notNull} AND p.${q(String(parts[0].rc))} IS NULL`);
      orphans[name] = Number(r.n);
    }
    const content = await tableContent(raw, db, t, cols.map((c) => ({ name: String(c.name), type: String(c.type).toLowerCase() })), totals);
    out[t] = {
      columns: sha(cols),
      indexes: sha(idx),
      // La base a la que apunta una clave foránea se expresa como «la propia» para que no dependa del nombre
      constraints: sha([cons, keys.map(([name, parts]) => [name, parts.map((p) => [p.col, p.rs === db ? "" : p.rs, p.rt, p.rc])])]),
      options: sha([tb.e, tb.co, tb.cm, tb.op]),
      ddl: sha(normalizeTableDdl(create)),
      autoIncrement: ddlAutoIncrement(create),
      content: content.content,
      rows: content.rows,
      orphans,
    };
  }

  const triggers: Record<string, string> = {};
  for (const r of await rowsOf(
    conn,
    `SELECT TRIGGER_NAME AS n, EVENT_OBJECT_TABLE AS t, ACTION_TIMING AS timing, EVENT_MANIPULATION AS event, ACTION_ORDER AS ord, ACTION_STATEMENT AS body,
            SQL_MODE AS mode, CHARACTER_SET_CLIENT AS cs, COLLATION_CONNECTION AS co, DATABASE_COLLATION AS dco
     FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = ? ORDER BY TRIGGER_NAME`,
    [db],
  )) {
    // Un disparador creado dentro de un lote conserva el «;» final; creado suelto, no. Hace lo mismo
    const body = unqualify(String(r.body), db).replace(/[;\s]+$/, "");
    if (nonAscii(body)) totals.nonAsciiDefinitions++;
    triggers[String(r.n)] = sha([r.t, r.timing, r.event, Number(r.ord), body, r.mode, r.cs, r.co, r.dco]);
  }
  const names = async (sql: string) => (await rowsOf(conn, sql, [db])).map((r) => String(r.n));

  return {
    version: 1,
    database: { charset: String(schema.cs), collation: String(schema.co) },
    tables: out,
    triggers,
    views: await names("SELECT TABLE_NAME AS n FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME"),
    routines: await names("SELECT CONCAT(ROUTINE_TYPE, ' ', ROUTINE_NAME) AS n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = ? ORDER BY 1"),
    events: await names("SELECT EVENT_NAME AS n FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME"),
    queries: await representativeQueries(conn, db, new Set(Object.keys(out))),
    totals,
  };
}

const TABLE_ASPECTS = [
  ["columns", "columnas o tipos distintos"],
  ["indexes", "índices distintos"],
  ["constraints", "claves o restricciones distintas"],
  ["options", "motor, collation u opciones distintas"],
  ["ddl", "definición (SHOW CREATE) distinta"],
  ["autoIncrement", "siguiente valor autoincremental distinto"],
  ["content", "contenido distinto"],
] as const;

export function compareFingerprints(source: Fingerprint, restored: Fingerprint): string[] {
  const problems: string[] = [];
  if (source.database.charset !== restored.database.charset || source.database.collation !== restored.database.collation) {
    problems.push(`Base: charset o collation distintos (${restored.database.collation}, esperada ${source.database.collation})`);
  }
  for (const [t, a] of Object.entries(source.tables)) {
    const b = restored.tables[t];
    if (!b) {
      problems.push(`Falta la tabla ${t}`);
      continue;
    }
    for (const [key, text] of TABLE_ASPECTS) if (a[key] !== b[key]) problems.push(`${t}: ${text}`);
    for (const fk of Array.from(new Set([...Object.keys(a.orphans), ...Object.keys(b.orphans)]))) {
      if (a.orphans[fk] !== b.orphans[fk]) problems.push(`${t}: integridad referencial distinta en ${fk} (${b.orphans[fk] ?? "sin clave"} huérfanas, esperadas ${a.orphans[fk] ?? "sin clave"})`);
    }
  }
  for (const t of Object.keys(restored.tables)) if (!source.tables[t]) problems.push(`Sobra la tabla ${t}`);

  const set = (label: string, a: string[], b: string[]) => {
    for (const n of a) if (!b.includes(n)) problems.push(`Falta ${label} ${n} (la copia no lo incluye)`);
    for (const n of b) if (!a.includes(n)) problems.push(`Sobra ${label} ${n}`);
  };
  set("el trigger", Object.keys(source.triggers), Object.keys(restored.triggers));
  for (const [n, h] of Object.entries(source.triggers)) if (restored.triggers[n] && restored.triggers[n] !== h) problems.push(`Trigger ${n}: definición, sql_mode o collation distintos`);
  set("la vista", source.views, restored.views);
  set("la rutina", source.routines, restored.routines);
  set("el evento", source.events, restored.events);
  for (const [id, result] of Object.entries(source.queries)) {
    if (result.startsWith("ok:") && restored.queries[id] !== result) problems.push(`Consulta del programa ${id}: resultado distinto del origen`);
  }
  return problems;
}

/** Cada índice de la base restaurada se puede recorrer y contiene todas las filas. */
export async function checkIndexes(conn: mysql.Connection, db: string, fingerprint: Fingerprint): Promise<{ checked: number; problems: string[] }> {
  const rows = await rowsOf(
    conn,
    "SELECT DISTINCT TABLE_NAME AS t, INDEX_NAME AS i FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND INDEX_TYPE = 'BTREE' ORDER BY 1, 2",
    [db],
  );
  const problems: string[] = [];
  let checked = 0;
  for (const r of rows) {
    const t = String(r.t);
    try {
      const [c] = await rowsOf(conn, `SELECT COUNT(*) AS n FROM ${q(db)}.${q(t)} FORCE INDEX (${q(String(r.i))})`);
      checked++;
      const expected = fingerprint.tables[t]?.rows;
      if (expected !== undefined && Number(c.n) !== expected) problems.push(`${t}: el índice ${r.i} no cubre todas las filas`);
    } catch (e) {
      problems.push(`${t}: el índice ${r.i} no se puede usar (${(e as { code?: string }).code ?? "error"})`);
    }
  }
  return { checked, problems };
}

/** El siguiente autoincremental queda por encima de lo ya guardado (un alta nueva no chocaría). */
export async function checkAutoIncrement(conn: mysql.Connection, db: string, fingerprint: Fingerprint): Promise<string[]> {
  const rows = await rowsOf(conn, "SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND EXTRA LIKE '%auto_increment%'", [db]);
  const problems: string[] = [];
  for (const r of rows) {
    const t = String(r.t);
    const [m] = await rowsOf(conn, `SELECT CAST(MAX(${q(String(r.c))}) AS CHAR) AS m FROM ${q(db)}.${q(t)}`);
    if (m.m === null) continue;
    const next = fingerprint.tables[t]?.autoIncrement;
    if (next === null || next === undefined || next <= Number(m.m)) problems.push(`${t}: el siguiente autoincremental no supera el máximo guardado`);
  }
  return problems;
}

/** Resumen para el registro: solo recuentos. */
export function summarize(f: Fingerprint, indexesRead: number) {
  const ids = Object.entries(f.queries);
  return {
    tables: Object.keys(f.tables).length,
    ...f.totals,
    triggers: Object.keys(f.triggers).length,
    views: f.views.length,
    routines: f.routines.length,
    events: f.events.length,
    collation: f.database.collation,
    orphanRows: Object.values(f.tables).reduce((n, t) => n + Object.values(t.orphans).reduce((a, b) => a + b, 0), 0),
    indexesRead,
    queries: ids.length,
    queriesFailingAtSource: ids.filter(([, r]) => !r.startsWith("ok:")).map(([id]) => id).slice(0, 20),
  };
}

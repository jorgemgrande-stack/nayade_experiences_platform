/**
 * Usuario de SOLO LECTURA para el catálogo publicado que lee la ruta de precios por plan (server/web/planPriceConnections.ts,
 * variable PLAN_PRICE_CATALOG_DB_URL del servicio core). Mínimo privilegio, sin reutilizar jamás la credencial de escritura del CRM:
 *
 *  - NO se concede nada sobre las tablas `web_*` del CRM. Se crea una base de PROYECCIÓN (`plan_price_catalog`) con dos VISTAS que
 *    se llaman igual que las tablas que lee `MysqlWebStore` (`web_entries`, `web_prices`) y solo exponen las columnas y filas
 *    del catálogo publicado. El código de la ruta no cambia: `SELECT * FROM web_entries` resuelve a la vista.
 *    (Un GRANT por columnas sobre la tabla real no sirve: `MysqlWebStore` hace `SELECT *` y MySQL lo rechaza si falta una columna.)
 *  - El usuario `plan_price_ro` tiene `GRANT SELECT` SOLO sobre esas dos vistas: ni otras tablas, ni GRANT OPTION, ni DDL.
 *  - La contraseña se genera en el job, se enmascara y vive solo en `MySQL.ES_PLAN_PRICE_RO_PASSWORD` (Railway); la variable del core
 *    la lleva por REFERENCIA, así que ni el valor de la contraseña ni la URL completa pasan por GitHub ni se imprimen.
 *
 * Este fichero tiene dos partes: funciones PURAS (sentencias, listas cerradas, URL, enmascarado; con prueba unitaria) y, al final,
 * las funciones con efectos sobre MySQL (`runPlanPriceSetup`/`runPlanPriceRevert`), que solo escriben con `apply: true`.
 * Las órdenes `plan-price-reader[-revert]` de server/controlPlane/backupJob.ts las ejecutan dentro de la red privada de Railway
 * (restore-drill) y `scripts/deploy/esRailway.ts plan-price` gestiona las variables de Railway.
 */
import crypto from "node:crypto";
import mysql from "mysql2/promise";

export const PLAN_PRICE_USER = "plan_price_ro";
export const PLAN_PRICE_HOST = "%";
export const PLAN_PRICE_VIEW_DB = "plan_price_catalog";
export const PLAN_PRICE_PASSWORD_VAR = "ES_PLAN_PRICE_RO_PASSWORD";
export const PLAN_PRICE_URL_VAR = "PLAN_PRICE_CATALOG_DB_URL";
export const PLAN_PRICE_CORE_SERVICE = "core";
/** Interruptores de las dos rutas (en el core). Se fijan en una acción aparte, con skipDeploys. */
export const PLAN_PRICE_ROUTE_FLAGS = ["PLAN_PRICE_ROUTE", "QUOTE_CATALOG_ROUTE"] as const;

/** Una tabla del CRM que lee el catálogo publicado y su proyección. LISTA CERRADA: es el único sitio donde se enumeran. */
export interface PlanPriceSource {
  /** Tabla real del CRM y nombre de la vista (mismo nombre: `MysqlWebStore` consulta `web_entries` y `web_prices`). */
  table: string;
  /** Columnas expuestas por la vista (las que `site("published")` necesita; el resto del mapeo de filas recibe `undefined`). */
  columns: readonly string[];
  /**
   * Filtro de filas de la vista: solo lo que `WebAdminService.site("published")` ya trata como visible. `{crmDb}` se sustituye por la base
   * del CRM. Los precios además se limitan a entradas publicadas (un precio aprobado de una entrada en borrador no se expone).
   */
  where: string;
  /** Columnas NO expuestas y por qué (documentación y prueba: no pueden aparecer en `columns`). */
  excluded: Readonly<Record<string, string>>;
}

export const PLAN_PRICE_SOURCES: readonly PlanPriceSource[] = [
  {
    table: "web_entries",
    columns: ["id", "kind", "entry_key", "family", "sort_order", "publication", "published", "published_version", "published_at"],
    where: "publication = 'published'",
    excluded: {
      draft: "borrador sin publicar (puede llevar texto interno o precios aún no aprobados)",
      draft_version: "versión del borrador, interno",
      created_at: "metadato editorial interno",
      created_by: "identidad de quien edita (dato interno)",
      updated_at: "metadato editorial interno",
      updated_by: "identidad de quien edita (dato interno)",
      published_by: "identidad de quien publica (dato interno)",
    },
  },
  {
    table: "web_prices",
    columns: ["id", "entry_id", "kind", "amount_cents", "currency", "unit", "tax_rate_bp", "tax_included", "status"],
    where: "status = 'approved' AND entry_id IN (SELECT id FROM {crmDb}.web_entries WHERE publication = 'published')",
    excluded: {
      note: "nota interna del precio (texto libre de uso interno)",
      created_at: "metadato interno",
      created_by: "identidad de quien crea el precio (dato interno)",
      approved_at: "metadato interno",
      approved_by: "identidad de quien aprueba (dato interno)",
      retired_at: "metadato interno",
      retired_by: "identidad de quien retira (dato interno)",
      approved_slot: "columna generada de integridad (índice único), sin uso público",
    },
  },
];

/** Tablas de la lista cerrada (CRM). `web_entry_versions` y `web_events` NO se leen en la ruta de lectura y NO se conceden. */
export const planPriceTables = (): string[] => PLAN_PRICE_SOURCES.map((s) => s.table);

const IDENT = /^[A-Za-z0-9_$-]{1,64}$/;
const USERNAME = /^[a-z][a-z0-9_]{0,31}$/;
const HOSTPART = /^[A-Za-z0-9_.%:-]{1,60}$/;
export function assertIdent(name: string, what = "identificador"): string {
  if (!IDENT.test(name)) throw new Error(`${what} no válido`);
  return name;
}
export const quoteIdent = (name: string) => "`" + assertIdent(name) + "`";

export interface PlanPriceNames {
  crmDb: string;
  viewDb?: string;
  user?: string;
  host?: string;
}
function names(n: PlanPriceNames) {
  const user = n.user ?? PLAN_PRICE_USER;
  const host = n.host ?? PLAN_PRICE_HOST;
  if (!USERNAME.test(user)) throw new Error("usuario no válido");
  if (!HOSTPART.test(host)) throw new Error("host no válido");
  const viewDb = n.viewDb ?? PLAN_PRICE_VIEW_DB;
  assertIdent(viewDb, "base de proyección");
  assertIdent(n.crmDb, "base del CRM");
  if (viewDb === n.crmDb) throw new Error("la base de proyección no puede ser la del CRM");
  return { user, host, viewDb, crmDb: n.crmDb, account: `'${user}'@'${host}'` };
}

export interface Statement {
  sql: string;
  /** `password`: la contraseña va como parámetro `?`, NUNCA en el texto SQL. */
  params?: "password"[];
}

/** Filtro de filas con la base del CRM ya sustituida (identificador validado y entre comillas). */
export const whereOf = (s: PlanPriceSource, crmDb: string): string => s.where.split("{crmDb}").join(quoteIdent(crmDb));

/** Vista de proyección de una tabla (sin parámetros; los identificadores están validados). */
export function viewSql(n: PlanPriceNames, s: PlanPriceSource): string {
  const { viewDb, crmDb } = names(n);
  const cols = s.columns.map(quoteIdent).join(", ");
  return `CREATE OR REPLACE SQL SECURITY DEFINER VIEW ${quoteIdent(viewDb)}.${quoteIdent(s.table)} AS SELECT ${cols} FROM ${quoteIdent(crmDb)}.${quoteIdent(s.table)} WHERE ${whereOf(s, crmDb)}`;
}

/** Sentencias de alta, en orden. `userExists` decide CREATE USER o ALTER USER (misma contraseña: idempotente). */
export function setupStatements(n: PlanPriceNames, userExists: boolean): Statement[] {
  const { viewDb, account } = names(n);
  return [
    { sql: `CREATE DATABASE IF NOT EXISTS ${quoteIdent(viewDb)} CHARACTER SET utf8mb4` },
    ...PLAN_PRICE_SOURCES.map((s) => ({ sql: viewSql(n, s) })),
    { sql: `${userExists ? "ALTER" : "CREATE"} USER ${account} IDENTIFIED BY ?`, params: ["password" as const] },
    ...PLAN_PRICE_SOURCES.map((s) => ({ sql: `GRANT SELECT ON ${quoteIdent(viewDb)}.${quoteIdent(s.table)} TO ${account}` })),
  ];
}

/** Sentencias de reversión: usuario y vistas (la base solo si queda sin nada más: lo decide `runPlanPriceRevert`). */
export function revertStatements(n: PlanPriceNames, dropDatabase: boolean): Statement[] {
  const { viewDb, account } = names(n);
  return [
    { sql: `DROP USER IF EXISTS ${account}` },
    ...PLAN_PRICE_SOURCES.map((s) => ({ sql: `DROP VIEW IF EXISTS ${quoteIdent(viewDb)}.${quoteIdent(s.table)}` })),
    ...(dropDatabase ? [{ sql: `DROP DATABASE IF EXISTS ${quoteIdent(viewDb)}` }] : []),
  ];
}

/** ¿Los permisos del usuario son exactamente SELECT sobre las dos vistas? (resultado de SHOW GRANTS) */
export function planPriceGrantsState(grants: string[], n: Pick<PlanPriceNames, "viewDb"> = {}): "ok" | "missing" | "excess" {
  const viewDb = (n.viewDb ?? PLAN_PRICE_VIEW_DB).toUpperCase();
  const norm = grants.map((g) => g.replace(/`/g, "").replace(/\s+/g, " ").trim().toUpperCase());
  const wanted = new Set(PLAN_PRICE_SOURCES.map((s) => `${viewDb}.${s.table.toUpperCase()}`));
  const seen = new Set<string>();
  for (const g of norm) {
    if (/^GRANT USAGE ON \*\.\* TO /.test(g) && !g.includes("WITH GRANT OPTION")) continue;
    const m = /^GRANT (.+) ON ([A-Z0-9_$-]+\.[A-Z0-9_$-]+) TO .+$/.exec(g);
    if (!m || g.includes("WITH GRANT OPTION") || m[1].trim() !== "SELECT" || !wanted.has(m[2])) return "excess";
    seen.add(m[2]);
  }
  return seen.size === wanted.size ? "ok" : "missing";
}

/** Permisos efectivos para imprimir: solo `privilegio sobre objeto` (sin la parte `TO usuario` ni nada con contraseña). */
export function grantsForDisplay(grants: string[]): string[] {
  return grants.map((g) => {
    const m = /^GRANT (.+?) ON (\S+) TO /i.exec(g.replace(/`/g, ""));
    return m ? `${m[1]} sobre ${m[2]}` : "(permiso no reconocido)";
  });
}

// ── Contraseña, enmascarado y URL ────────────────────────────────────────────────────────────────────────────────────────

/** Contraseña aleatoria fuerte (256 bits, 43 caracteres base64url). Nunca se imprime. */
export function generatePassword(random: (n: number) => Buffer = crypto.randomBytes): string {
  return random(32).toString("base64url");
}

/**
 * Orden de GitHub Actions que oculta un valor en los registros siguientes. Solo se emite DENTRO de GitHub Actions (la línea la
 * consume el ejecutor y no aparece en el registro); fuera, devuelve null para no escribir nunca el secreto en un terminal.
 */
export function maskCommand(secret: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return env.GITHUB_ACTIONS === "true" && secret ? `::add-mask::${secret}` : null;
}

/** Referencia de Railway a una variable de otro servicio: `${{MySQL.NOMBRE}}`. */
export const railwayRef = (service: string, name: string) => "${{" + service + "." + name + "}}";

/** Partes no secretas de una URL de base de datos (host, puerto, base). Nunca devuelve usuario ni contraseña. */
export function parseDbUrl(url: string): { host: string; port: number; database: string } {
  const u = new URL(url);
  if (u.protocol !== "mysql:") throw new Error("la URL del CRM no es mysql://");
  const database = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (!u.hostname || !database) throw new Error("la URL del CRM no trae host o base");
  return { host: u.hostname, port: Number(u.port || 3306), database: assertIdent(database, "base del CRM") };
}

/** ¿Es un host interno de la red privada de Railway? (nunca el proxy TCP público) */
export const isRailwayPrivateHost = (host: string) => /\.railway\.internal$/i.test(host);

/**
 * Valor de PLAN_PRICE_CATALOG_DB_URL: la contraseña va por REFERENCIA de Railway (`passwordRef`), no en claro. Con `password` literal
 * (solo pruebas) se codifica para URL.
 */
export function composeCatalogUrl(o: { host: string; port: number; database?: string; user?: string; passwordRef?: string; password?: string }): string {
  const user = o.user ?? PLAN_PRICE_USER;
  const pw = o.passwordRef ?? (o.password !== undefined ? encodeURIComponent(o.password) : null);
  if (pw === null) throw new Error("falta la contraseña (referencia o valor)");
  if (!USERNAME.test(user) || !HOSTPART.test(o.host)) throw new Error("usuario o host no válidos");
  return `mysql://${user}:${pw}@${o.host}:${o.port}/${assertIdent(o.database ?? PLAN_PRICE_VIEW_DB, "base de proyección")}`;
}

/** Quita de un texto cualquier aparición de los secretos indicados (defensa en profundidad antes de imprimir). */
export function redact(text: string, secrets: Array<string | undefined>): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join("***");
  return out;
}

/** Texto de la simulación: SOLO qué haría (usuario, vistas, columnas, servicio y nombre de variable). Sin valores secretos. */
export function describePlan(n: PlanPriceNames, mode: "apply" | "revert"): string[] {
  const { user, host, viewDb, crmDb } = names(n);
  const lines: string[] = [];
  if (mode === "apply") {
    lines.push(`Usuario MySQL de solo lectura: ${user}@${host} (contraseña aleatoria de 43 caracteres, generada en el job, enmascarada, no se muestra)`);
    lines.push(`Base de proyección: ${viewDb} (vistas sobre ${crmDb}); permisos: GRANT SELECT únicamente sobre estas vistas, sin GRANT OPTION ni DDL`);
    for (const s of PLAN_PRICE_SOURCES) {
      lines.push(`  vista ${viewDb}.${s.table} ← ${crmDb}.${s.table} WHERE ${whereOf(s, crmDb)}`);
      lines.push(`    columnas concedidas: ${s.columns.join(", ")}`);
      lines.push(`    columnas excluidas: ${Object.keys(s.excluded).join(", ")}`);
    }
    lines.push(`Contraseña: variable ${PLAN_PRICE_PASSWORD_VAR} del servicio MySQL de Railway y referencia en restore-drill`);
    lines.push(`Variable ${PLAN_PRICE_URL_VAR} del servicio ${PLAN_PRICE_CORE_SERVICE} (host interno de Railway, contraseña por referencia; skipDeploys: no se redespliega)`);
  } else {
    lines.push(`Eliminar la variable ${PLAN_PRICE_URL_VAR} del servicio ${PLAN_PRICE_CORE_SERVICE} (sin redespliegue)`);
    lines.push(`Eliminar el usuario MySQL ${user}@${host} y las vistas ${viewDb}.${PLAN_PRICE_SOURCES.map((s) => s.table).join(", ")} (la base ${viewDb} solo si queda vacía)`);
    lines.push(`Eliminar la variable ${PLAN_PRICE_PASSWORD_VAR} de MySQL y de restore-drill`);
    lines.push(`No toca las tablas del CRM ni ningún dato`);
  }
  return lines;
}

// ── Efectos sobre MySQL (solo con apply) ────────────────────────────────────────────────────────────────────────────────

export interface PlanPriceResult {
  crmTables: "ok";
  viewDb: "exists" | "created" | "would_create";
  views: "exists" | "created" | "would_create";
  user: "exists" | "created" | "would_create";
  grants: "ok" | "applied" | "would_apply" | "excess";
  /** Permisos efectivos del usuario tras crearlo (solo privilegio y objeto). */
  effectiveGrants?: string[];
  probe: { selectEntries: boolean; selectPrices: boolean; insertDenied: boolean; updateDenied: boolean; deleteDenied: boolean; ddlDenied: boolean; baseTableDenied: boolean; excludedColumnDenied: boolean } | null;
}

const denied = (e: unknown) => /denied|ER_TABLEACCESS_DENIED|ER_DBACCESS_DENIED|ER_COLUMNACCESS_DENIED|ER_SPECIFIC_ACCESS|ER_BAD_FIELD|Unknown column/i.test(String((e as { code?: string }).code ?? "") + String((e as Error).message ?? ""));

export interface SetupOptions extends PlanPriceNames {
  admin: mysql.Pool;
  /** Dónde se conecta la sonda con el propio usuario. */
  conn: { host: string; port: number };
  password: string | undefined;
  apply: boolean;
}

export async function runPlanPriceSetup(o: SetupOptions): Promise<PlanPriceResult> {
  const nm = names(o);
  if (o.apply && (!o.password || o.password.length < 32)) throw new Error(`${PLAN_PRICE_PASSWORD_VAR} no está definida o es demasiado corta (mínimo 32 caracteres)`);
  const [crm] = await o.admin.query<mysql.RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [nm.crmDb]);
  const have = new Set(crm.map((r) => String(r.TABLE_NAME)));
  const missing = planPriceTables().filter((t) => !have.has(t));
  if (missing.length) throw new Error(`la base del CRM no tiene las tablas ${missing.join(", ")} en este servidor: no se hace nada`);
  const [dbs] = await o.admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [nm.viewDb]);
  const hasDb = dbs.length > 0;
  const [vs] = hasDb ? await o.admin.query<mysql.RowDataPacket[]>("SELECT TABLE_NAME FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?", [nm.viewDb]) : [[] as mysql.RowDataPacket[]];
  const hasViews = planPriceTables().every((t) => vs.some((r) => String(r.TABLE_NAME) === t));
  const [usr] = await o.admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM mysql.user WHERE User = ? AND Host = ?", [nm.user, nm.host]);
  const hasUser = usr.length > 0;
  const showGrants = async () => (await o.admin.query<mysql.RowDataPacket[]>(`SHOW GRANTS FOR ${nm.account}`))[0].map((r) => String(Object.values(r)[0]));
  const current = hasUser ? await showGrants() : [];
  const gState = hasUser ? planPriceGrantsState(current, { viewDb: nm.viewDb }) : "missing";
  if (gState === "excess") return { crmTables: "ok", viewDb: hasDb ? "exists" : "would_create", views: hasViews ? "exists" : "would_create", user: "exists", grants: "excess", effectiveGrants: grantsForDisplay(current), probe: null };
  if (!o.apply) return { crmTables: "ok", viewDb: hasDb ? "exists" : "would_create", views: hasViews ? "exists" : "would_create", user: hasUser ? "exists" : "would_create", grants: gState === "ok" ? "ok" : "would_apply", ...(hasUser ? { effectiveGrants: grantsForDisplay(current) } : {}), probe: null };
  for (const st of setupStatements(o, hasUser)) await o.admin.query(st.sql, st.params ? st.params.map(() => o.password) : undefined);
  const after = await showGrants();
  const probe = await mysql.createConnection({ host: o.conn.host, port: o.conn.port, user: nm.user, password: o.password, database: nm.viewDb });
  try {
    const attempt = async (sql: string) => {
      try {
        await probe.query(sql);
        return false;
      } catch (e) {
        return denied(e);
      }
    };
    const ok = async (sql: string) => {
      try {
        await probe.query(sql);
        return true;
      } catch {
        return false;
      }
    };
    const res = {
      selectEntries: await ok("SELECT * FROM web_entries LIMIT 1"),
      selectPrices: await ok("SELECT * FROM web_prices LIMIT 1"),
      insertDenied: await attempt("INSERT INTO web_prices (id) VALUES (999999999)"),
      updateDenied: await attempt("UPDATE web_prices SET status = 'retired' WHERE id = 999999999"),
      deleteDenied: await attempt("DELETE FROM web_prices WHERE id = 999999999"),
      ddlDenied: await attempt("CREATE TABLE sonda_no_debe_existir (x INT)"),
      baseTableDenied: await attempt(`SELECT 1 FROM ${quoteIdent(nm.crmDb)}.web_entries LIMIT 1`),
      excludedColumnDenied: await attempt("SELECT draft FROM web_entries LIMIT 1"),
    };
    return { crmTables: "ok", viewDb: hasDb ? "exists" : "created", views: hasViews ? "exists" : "created", user: hasUser ? "exists" : "created", grants: planPriceGrantsState(after, { viewDb: nm.viewDb }) === "ok" ? (gState === "ok" ? "ok" : "applied") : "excess", effectiveGrants: grantsForDisplay(after), probe: res };
  } finally {
    await probe.end().catch(() => undefined);
  }
}

export const planPriceProbeOk = (r: PlanPriceResult) => r.grants !== "excess" && !!r.probe && Object.values(r.probe).every(Boolean);

export interface RevertOptions extends PlanPriceNames {
  admin: mysql.Pool;
  apply: boolean;
}
export interface RevertResult {
  user: "exists" | "absent";
  views: string[];
  dropDatabase: "yes" | "no_other_objects" | "absent";
  applied: boolean;
}

export async function runPlanPriceRevert(o: RevertOptions): Promise<RevertResult> {
  const nm = names(o);
  const [usr] = await o.admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM mysql.user WHERE User = ? AND Host = ?", [nm.user, nm.host]);
  const [objs] = await o.admin.query<mysql.RowDataPacket[]>("SELECT TABLE_NAME, TABLE_TYPE FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?", [nm.viewDb]);
  const ours = new Set(planPriceTables());
  const others = objs.filter((r) => !(String(r.TABLE_TYPE) === "VIEW" && ours.has(String(r.TABLE_NAME))));
  const [dbs] = await o.admin.query<mysql.RowDataPacket[]>("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [nm.viewDb]);
  const dropDatabase = dbs.length === 0 ? "absent" : others.length ? "no_other_objects" : "yes";
  const res: RevertResult = { user: usr.length ? "exists" : "absent", views: objs.filter((r) => String(r.TABLE_TYPE) === "VIEW" && ours.has(String(r.TABLE_NAME))).map((r) => String(r.TABLE_NAME)), dropDatabase, applied: false };
  if (!o.apply) return res;
  for (const st of revertStatements(o, dropDatabase === "yes")) await o.admin.query(st.sql);
  return { ...res, applied: true };
}

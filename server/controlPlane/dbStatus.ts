/**
 * dbStatus.ts — foto de SOLO LECTURA de las conexiones del servidor MySQL compartido (orden `db-status` del job de operación).
 *
 * Solo recuentos: variables y contadores del servidor y la lista de procesos AGRUPADA por usuario, base, orden y origen.
 * Nunca sale el texto de una consulta (puede llevar datos personales) ni una dirección IP (cada origen se numera).
 */
export interface ProcessRow {
  User?: string | null;
  Host?: string | null;
  db?: string | null;
  Command?: string | null;
  Time?: number | string | null;
  State?: string | null;
}

export interface DbStatusReader {
  query(sql: string): Promise<Array<Record<string, unknown>>>;
}

export const STATUS_NAMES = [
  "Threads_connected", "Threads_running", "Threads_created", "Max_used_connections", "Max_used_connections_time",
  "Connection_errors_max_connections", "Aborted_connects", "Aborted_clients", "Connections", "Uptime", "Innodb_row_lock_current_waits",
] as const;
export const VARIABLE_NAMES = ["max_connections", "wait_timeout", "interactive_timeout", "innodb_buffer_pool_size", "max_user_connections"] as const;

export function groupProcesses(rows: ProcessRow[]) {
  const origins = new Map<string, string>();
  const originOf = (host: string | null | undefined) => {
    const ip = String(host ?? "").replace(/:\d+$/, "") || "local";
    if (!origins.has(ip)) origins.set(ip, `origen-${origins.size + 1}`);
    return origins.get(ip)!;
  };
  const groups = new Map<string, { origen: string; usuario: string; base: string; orden: string; n: number; maxSegundos: number }>();
  for (const r of rows) {
    const g = { origen: originOf(r.Host), usuario: String(r.User ?? "-"), base: String(r.db ?? "-"), orden: String(r.Command ?? "-") };
    const key = `${g.origen}|${g.usuario}|${g.base}|${g.orden}`;
    const cur = groups.get(key) ?? { ...g, n: 0, maxSegundos: 0 };
    cur.n++;
    cur.maxSegundos = Math.max(cur.maxSegundos, Number(r.Time) || 0);
    groups.set(key, cur);
  }
  const sum = (by: "origen" | "usuario" | "base" | "orden") => {
    const out: Record<string, number> = {};
    for (const g of Array.from(groups.values())) out[g[by]] = (out[g[by]] ?? 0) + g.n;
    return out;
  };
  return {
    total: rows.length,
    porOrigen: sum("origen"),
    porUsuario: sum("usuario"),
    porBase: sum("base"),
    porOrden: sum("orden"),
    grupos: Array.from(groups.values()).sort((a, b) => b.n - a.n || b.maxSegundos - a.maxSegundos).slice(0, 40),
  };
}

async function safe<T>(fn: () => Promise<T>): Promise<T | string> {
  try {
    return await fn();
  } catch (e) {
    // Nunca el mensaje completo: basta el código para distinguir «sin permiso» de «sin conexiones»
    return `no disponible (${(e as { code?: string }).code ?? "error"})`;
  }
}

export async function readDbStatus(db: DbStatusReader) {
  const pick = async (sql: string, names: readonly string[]) => {
    const rows = await db.query(sql);
    const out: Record<string, string> = {};
    for (const r of rows) if (names.includes(String(r.Variable_name))) out[String(r.Variable_name)] = String(r.Value);
    return out;
  };
  return {
    variables: await safe(() => pick("SHOW GLOBAL VARIABLES", VARIABLE_NAMES)),
    estado: await safe(() => pick("SHOW GLOBAL STATUS", STATUS_NAMES)),
    conexiones: await safe(async () => groupProcesses((await db.query("SHOW FULL PROCESSLIST")) as ProcessRow[])),
    transaccionesAbiertas: await safe(async () => {
      const [r] = await db.query("SELECT COUNT(*) AS n, COALESCE(MAX(TIMESTAMPDIFF(SECOND, trx_started, NOW())), 0) AS maxSegundos FROM information_schema.INNODB_TRX");
      return { n: Number(r?.n ?? 0), maxSegundos: Number(r?.maxSegundos ?? 0) };
    }),
  };
}

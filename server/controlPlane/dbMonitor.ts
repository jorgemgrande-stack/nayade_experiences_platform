/**
 * dbMonitor.ts — vigilancia de las conexiones del MySQL compartido (incidencia P1 del 27/12: «Too many connections»).
 *
 * Una sola conexión de administración PROPIA y permanente por servidor (abierta antes de que haga falta, para poder mirar
 * también cuando está lleno) y tres lecturas ligeras por muestra. Cada muestra deja una línea en los registros (histórico),
 * queda en memoria (24 h) y, si se cruza un umbral, abre una incidencia deduplicada en el centro de incidencias.
 * Solo recuentos: nunca consultas, direcciones ni datos.
 *
 *  - 70 % ocupación: aviso en el panel · 85 % y 95 %: críticas (además, correo al equipo).
 *  - 70 y 85 exigen dos muestras seguidas; 95 y los rechazos avisan a la primera.
 *  - Desde el 70 % se muestrea cada 15 s en lugar de cada 60 s.
 */
import type { IncidentService, Severity } from "../_core/ops/incidents";
import { groupProcesses, type ProcessRow } from "./dbStatus";

export interface MonitorConnection {
  query(sql: string): Promise<Array<Record<string, unknown>>>;
  close(): Promise<void>;
}

export interface DbSample {
  at: number;
  server: string;
  max: number;
  connected: number;
  running: number;
  pct: number;
  maxUsed: number;
  /** Diferencias respecto a la muestra anterior, por minuto; `null` en la primera o tras reiniciar MySQL. */
  newPerMin: number | null;
  abortedPerMin: number | null;
  rejected: number | null;
  queriesPerSec: number | null;
  slowQueries: number | null;
  bufferPoolFreePct: number | null;
  active: number;
  idle: number;
  byUser: Record<string, number>;
  byDatabase: Record<string, number>;
  /** Lo que tardó la lectura: sirve de señal de carga del servidor. */
  readMs: number;
}

export const LEVELS: ReadonlyArray<{ pct: number; severity: Severity; needs: number }> = [
  { pct: 95, severity: "critical", needs: 1 },
  { pct: 85, severity: "critical", needs: 2 },
  { pct: 70, severity: "warning", needs: 2 },
];
const CLEAR_AFTER = 5;
const HISTORY = 1440;
const NAMES = ["Threads_connected", "Threads_running", "Max_used_connections", "Connections", "Aborted_clients", "Connection_errors_max_connections", "Uptime", "Questions", "Slow_queries", "Innodb_buffer_pool_pages_total", "Innodb_buffer_pool_pages_free"];

export interface DbMonitorOptions {
  server: string;
  connect: () => Promise<MonitorConnection>;
  incidents?: Pick<IncidentService, "raise" | "autoResolve">;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
  normalMs?: number;
  busyMs?: number;
}

export function createDbMonitor(o: DbMonitorOptions) {
  const now = o.now ?? Date.now;
  const log = o.log ?? ((event, data) => console.log(JSON.stringify({ ctx: "DbMonitor", event, ...data })));
  const history: DbSample[] = [];
  const streak = new Map<number, number>();
  const calm = new Map<number, number>();
  const raised = new Set<string>();
  let conn: MonitorConnection | null = null;
  let previous: { at: number; status: Record<string, number> } | null = null;
  let lastError: { at: number; code: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const key = (what: string | number) => `db.connections.${what}:${o.server}`;

  async function read(): Promise<DbSample> {
    conn ??= await o.connect();
    const t0 = now();
    const statusRows = await conn.query("SHOW GLOBAL STATUS");
    const [variable] = await conn.query("SHOW GLOBAL VARIABLES LIKE 'max_connections'");
    const processes = groupProcesses((await conn.query("SHOW FULL PROCESSLIST")) as ProcessRow[]);
    const at = now();
    const status: Record<string, number> = {};
    for (const r of statusRows) if (NAMES.includes(String(r.Variable_name))) status[String(r.Variable_name)] = Number(r.Value);
    const max = Number(variable?.Value) || 0;
    // Con el reinicio de MySQL los contadores vuelven a cero: no se compara con la muestra anterior
    const before = previous && status.Uptime >= previous.status.Uptime ? previous : null;
    const delta = (n: string) => (before ? status[n] - before.status[n] : null);
    const seconds = before ? Math.max(1, (at - before.at) / 1000) : 0;
    const per = (n: string, unit: number) => (before ? Math.round(((status[n] - before.status[n]) / seconds) * unit * 10) / 10 : null);
    previous = { at, status };
    const idle = processes.porOrden.Sleep ?? 0;
    const pages = status.Innodb_buffer_pool_pages_total;
    return {
      at,
      server: o.server,
      max,
      connected: status.Threads_connected,
      running: status.Threads_running,
      pct: max ? Math.round((status.Threads_connected / max) * 1000) / 10 : 0,
      maxUsed: status.Max_used_connections,
      newPerMin: per("Connections", 60),
      abortedPerMin: per("Aborted_clients", 60),
      rejected: delta("Connection_errors_max_connections"),
      queriesPerSec: per("Questions", 1),
      slowQueries: delta("Slow_queries"),
      bufferPoolFreePct: pages ? Math.round((status.Innodb_buffer_pool_pages_free / pages) * 1000) / 10 : null,
      active: processes.total - idle,
      idle,
      byUser: processes.porUsuario,
      byDatabase: processes.porBase,
      readMs: at - t0,
    };
  }

  async function raise(what: string | number, severity: Severity, title: string, details: Record<string, string | number>) {
    raised.add(key(what));
    await o.incidents?.raise({ dedupeKey: key(what), kind: "db.connections", severity, title, details });
  }

  async function evaluate(s: DbSample) {
    const top = Object.entries(s.byUser).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([u, n]) => `${u}=${n}`).join(" ");
    const details = { conexiones: s.connected, maximo: s.max, porcentaje: s.pct, principales: top };
    for (const level of LEVELS) {
      const over = s.pct >= level.pct;
      streak.set(level.pct, over ? (streak.get(level.pct) ?? 0) + 1 : 0);
      // Histéresis: se cierra tras varias muestras claramente por debajo, no al primer descenso
      calm.set(level.pct, s.pct < level.pct - 5 ? (calm.get(level.pct) ?? 0) + 1 : 0);
      if (over && streak.get(level.pct)! >= level.needs) await raise(level.pct, level.severity, `MySQL ${o.server}: conexiones al ${level.pct} % o más`, details);
      else if (calm.get(level.pct)! >= CLEAR_AFTER) raised.delete(key(level.pct));
    }
    if ((s.rejected ?? 0) > 0) {
      calm.set(0, 0);
      await raise("rejected", "critical", `MySQL ${o.server}: conexiones rechazadas por saturación`, { ...details, rechazadas: s.rejected! });
    } else {
      calm.set(0, (calm.get(0) ?? 0) + 1);
      if (calm.get(0)! >= CLEAR_AFTER) raised.delete(key("rejected"));
    }
    // Solo se cierran las de ESTE servidor que ya no se observan; las de otros servidores se conservan
    if (raised.size === 0) await o.incidents?.autoResolve(new Set(), "db.connections");
  }

  async function sample(): Promise<DbSample | null> {
    try {
      const s = await read();
      history.push(s);
      if (history.length > HISTORY) history.shift();
      lastError = null;
      log("sample", { ...s });
      await evaluate(s).catch(() => log("incident_failed", { server: o.server }));
      return s;
    } catch (e) {
      const code = (e as { code?: string }).code ?? "error";
      lastError = { at: now(), code };
      log("sample_failed", { server: o.server, code });
      await conn?.close().catch(() => undefined);
      conn = null;
      previous = null;
      if (code === "ER_CON_COUNT_ERROR") await raise("rejected", "critical", `MySQL ${o.server}: sin conexiones disponibles`, { codigo: code }).catch(() => undefined);
      return null;
    }
  }

  function schedule() {
    const busy = (history.at(-1)?.pct ?? 0) >= 70 || lastError !== null;
    timer = setTimeout(() => void sample().finally(() => timer && schedule()), busy ? (o.busyMs ?? 15_000) : (o.normalMs ?? 60_000));
    timer.unref?.();
  }

  return {
    sample,
    start() {
      if (timer) return;
      void sample();
      schedule();
    },
    async stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      await conn?.close().catch(() => undefined);
      conn = null;
    },
    snapshot: (limit = 240) => ({ server: o.server, latest: history.at(-1) ?? null, history: history.slice(-limit), lastError, thresholds: LEVELS.map((l) => l.pct) }),
  };
}

export type DbMonitor = ReturnType<typeof createDbMonitor>;

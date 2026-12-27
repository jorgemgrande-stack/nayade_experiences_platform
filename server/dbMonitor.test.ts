import { describe, expect, it, vi } from "vitest";
import { createDbMonitor } from "./controlPlane/dbMonitor";

function harness() {
  const state = { connected: 12, connections: 1000, aborted: 900, rejected: 0, uptime: 100, fail: null as string | null };
  let at = 0;
  const raise = vi.fn(async () => ({}) as never);
  const autoResolve = vi.fn(async () => 0);
  const monitor = createDbMonitor({
    server: "mysql-1",
    now: () => at,
    log: () => undefined,
    incidents: { raise, autoResolve },
    connect: async () => ({
      close: async () => undefined,
      query: async (sql: string) => {
        if (state.fail) throw Object.assign(new Error("x"), { code: state.fail });
        if (sql.includes("VARIABLES")) return [{ Variable_name: "max_connections", Value: "151" }];
        if (sql.includes("PROCESSLIST")) return [{ User: "es_core", Host: "10.0.0.1:1", db: "es_t", Command: "Sleep", Time: 3 }];
        return Object.entries({ Threads_connected: state.connected, Threads_running: 2, Max_used_connections: 152, Connections: state.connections, Aborted_clients: state.aborted, Connection_errors_max_connections: state.rejected, Uptime: state.uptime })
          .map(([Variable_name, v]) => ({ Variable_name, Value: String(v) }));
      },
    }),
  });
  const tick = async () => {
    at += 60_000;
    state.uptime += 60;
    return monitor.sample();
  };
  const keys = () => raise.mock.calls.map((c) => (c as unknown as [{ dedupeKey: string }])[0].dedupeKey);
  return { state, monitor, tick, raise, autoResolve, keys };
}

describe("monitor de conexiones MySQL", () => {
  it("calcula ritmos por minuto y no avisa con la ocupación normal", async () => {
    const h = harness();
    expect((await h.tick())!.newPerMin).toBeNull();
    h.state.connections += 72;
    h.state.aborted += 70;
    const s = (await h.tick())!;
    expect(s).toMatchObject({ pct: 7.9, newPerMin: 72, abortedPerMin: 70, rejected: 0, idle: 1, active: 0, byUser: { es_core: 1 } });
    expect(h.raise).not.toHaveBeenCalled();
  });

  it("70 y 85 exigen dos muestras; 95 avisa a la primera", async () => {
    const h = harness();
    h.state.connected = 130;
    await h.tick();
    expect(h.keys()).toEqual([]);
    await h.tick();
    expect(h.keys()).toEqual(["db.connections.85:mysql-1", "db.connections.70:mysql-1"]);
    h.state.connected = 150;
    await h.tick();
    expect(h.keys()).toContain("db.connections.95:mysql-1");
  });

  it("avisa de los rechazos y cierra solo tras cinco muestras tranquilas", async () => {
    const h = harness();
    await h.tick();
    h.state.rejected = 40;
    await h.tick();
    expect(h.keys()).toEqual(["db.connections.rejected:mysql-1"]);
    h.autoResolve.mockClear();
    for (let i = 0; i < 4; i++) await h.tick();
    expect(h.autoResolve).not.toHaveBeenCalled();
    await h.tick();
    expect(h.autoResolve).toHaveBeenCalledWith(new Set(), "db.connections");
  });

  it("si no puede conectar por saturación lo registra y lo marca crítico", async () => {
    const h = harness();
    h.state.fail = "ER_CON_COUNT_ERROR";
    expect(await h.tick()).toBeNull();
    expect(h.keys()).toEqual(["db.connections.rejected:mysql-1"]);
    expect(h.monitor.snapshot().lastError?.code).toBe("ER_CON_COUNT_ERROR");
  });
});

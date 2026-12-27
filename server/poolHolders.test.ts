/**
 * Cupo de retenedores por pool (_core/poolHolders) con un pool FALSO de tamaño finito, que como mysql2 hace esperar sin
 * límite a quien pide una conexión de más. La reproducción sobre MySQL real está en poolAutobloqueos.mysql.test.ts.
 */
import { describe, it, expect } from "vitest";
import type mysql from "mysql2/promise";
import { withConnectionHolder, withNamedLock } from "./_core/poolHolders";

function fakePool(limit: number, opts: { releaseFails?: boolean } = {}) {
  let used = 0;
  const queue: Array<() => void> = [];
  const stats = { destroyed: 0, released: 0, used: () => used };
  const free = () => {
    const next = queue.shift();
    if (next) next();
    else used--;
  };
  const getConnection = async () => {
    if (used < limit) used++;
    else await new Promise<void>((r) => queue.push(r));
    return {
      query: async (q: string) => {
        if (opts.releaseFails && q.startsWith("SELECT RELEASE_LOCK")) throw new Error("conexión rota");
        return [[{ ok: 1 }]];
      },
      release: () => void (stats.released++, free()),
      destroy: () => void (stats.destroyed++, free()),
    };
  };
  return { pool: { pool: { config: { connectionLimit: limit } }, getConnection } as unknown as mysql.Pool, stats };
}

const sql = { get: "SELECT GET_LOCK(?, ?) AS ok", release: "SELECT RELEASE_LOCK(?)", params: ["x"] };
const busy = () => new Error("ocupado");
const use = async (pool: mysql.Pool) => (await pool.getConnection()).release();
const pause = () => new Promise((r) => setTimeout(r, 5));

describe("cupo de retenedores por pool", () => {
  it("sin cupo, el pool falso se interbloquea como el real", async () => {
    const { pool } = fakePool(4);
    const naive = Promise.all(
      Array.from({ length: 4 }, async () => {
        const held = await pool.getConnection();
        await pause();
        await use(pool);
        held.release();
      }),
    );
    const out = await Promise.race([naive.then(() => "terminado"), new Promise((r) => setTimeout(() => r("atascado"), 200))]);
    expect(out).toBe("atascado");
  });

  it("bloqueos y transacciones comparten el cupo y siempre queda una conexión libre", async () => {
    const { pool, stats } = fakePool(4);
    let max = 0;
    const work = async () => {
      await pause();
      max = Math.max(max, stats.used());
      await use(pool);
    };
    const lock = (i: number) => withNamedLock(pool, sql, { key: `lock-${i}`, waitMs: 2000, busy }, work);
    const tx = (i: number) =>
      withConnectionHolder(pool, { key: `tx-${i}`, waitMs: 2000, busy }, async () => {
        const held = await pool.getConnection();
        try {
          await work();
        } finally {
          held.release();
        }
      });
    await Promise.all([...Array.from({ length: 8 }, (_, i) => lock(i)), ...Array.from({ length: 8 }, (_, i) => tx(i))]);
    expect(max).toBeLessThanOrEqual(3);
    expect(stats.used()).toBe(0);
  });

  it("la espera tiene límite: si no hay hueco, falla sin ejecutar nada", async () => {
    const { pool } = fakePool(2);
    let done!: () => void;
    const first = withNamedLock(pool, sql, { key: "a", waitMs: 1000, busy }, () => new Promise<void>((r) => (done = r)));
    let ran = false;
    await expect(withNamedLock(pool, sql, { key: "b", waitMs: 30, busy }, async () => void (ran = true))).rejects.toThrow("ocupado");
    expect(ran).toBe(false);
    done();
    await first;
  });

  it("una conexión que no puede soltar el bloqueo se destruye, no vuelve al pool", async () => {
    const { pool, stats } = fakePool(4, { releaseFails: true });
    await withNamedLock(pool, sql, { key: "a", waitMs: 100, busy }, async () => undefined);
    expect(stats).toMatchObject({ destroyed: 1, released: 0 });
  });
});

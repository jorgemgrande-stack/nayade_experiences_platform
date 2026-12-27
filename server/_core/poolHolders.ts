/**
 * Quien RETIENE una conexión de un pool mientras necesita OTRA del mismo pool (un bloqueo con nombre GET_LOCK, o una
 * transacción que por dentro llama a servicios que usan el pool) puede dejarlo interbloqueado: los pools de mysql2 no
 * tienen límite de espera y, con tantos retenedores como conexiones, todos esperan la segunda para siempre.
 *
 * La regla, por POOL (cada empresa tiene el suyo) y COMÚN a todos los tipos de retenedor (si cada uno llevara su propio
 * cupo, juntos volverían a agotar el pool): como mucho `conexiones − 1` retenedores a la vez, así siempre queda una libre
 * para que alguno termine. Vale mientras ningún retenedor necesite dos conexiones de trabajo a la vez. Toda espera tiene
 * límite. Con un pool de una sola conexión no hay reparto posible.
 *
 * El cupo es por proceso; entre procesos sigue mandando el bloqueo de MySQL.
 */
import type mysql from "mysql2/promise";

/** Semáforo en memoria con cola FIFO y espera con límite (false si se agota). */
export class Gate {
  active = 0;
  private waiters: Array<{ wake: () => void }> = [];
  constructor(readonly capacity: number) {}
  get idle() {
    return this.active === 0 && this.waiters.length === 0;
  }
  async enter(deadline: number): Promise<boolean> {
    if (this.active < this.capacity) {
      this.active++;
      return true;
    }
    return new Promise<boolean>((resolve) => {
      const w = { wake: () => (clearTimeout(t), resolve(true)) };
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((x) => x !== w);
        resolve(false);
      }, Math.max(0, deadline - Date.now()));
      this.waiters.push(w);
    });
  }
  /** El hueco pasa al primero de la cola (sin bajar `active`) o queda libre. */
  leave() {
    const next = this.waiters.shift();
    if (next) next.wake();
    else this.active--;
  }
}

const gates = new WeakMap<object, Map<string, Gate>>();
const NO_POOL = {};

export function poolConnectionLimit(pool: unknown): number {
  const n = Number((pool as { pool?: { config?: { connectionLimit?: unknown } } } | null)?.pool?.config?.connectionLimit);
  return Number.isInteger(n) && n > 0 ? n : 4;
}

/** Entra en la cola `id` de ese pool. Devuelve cómo salir, o null si se agota la espera. */
export async function enterGate(pool: unknown, id: string, capacity: number, deadline: number): Promise<(() => void) | null> {
  const key = (pool ?? NO_POOL) as object;
  let byId = gates.get(key);
  if (!byId) gates.set(key, (byId = new Map()));
  let gate = byId.get(id);
  if (!gate) byId.set(id, (gate = new Gate(capacity)));
  if (!(await gate.enter(deadline))) return null;
  return () => {
    gate.leave();
    if (gate.idle && byId.get(id) === gate) byId.delete(id);
  };
}

/** Hueco del cupo común de retenedores del pool. Se pide ANTES de coger la conexión que se va a retener. */
export function enterHolderSlot(pool: unknown, deadline: number): Promise<(() => void) | null> {
  return enterGate(pool, "holders", Math.max(1, poolConnectionLimit(pool) - 1), deadline);
}

export interface HolderOptions {
  /** Quienes comparten clave hacen cola en memoria, sin retener ninguna conexión. */
  key: string;
  waitMs: number;
  /** Error si se agota la espera: `fn` no se ha ejecutado. */
  busy: () => Error;
}

/** Ejecuta `fn`, que retiene una conexión de `pool` y necesita otras, dentro del cupo común. */
export async function withConnectionHolder<T>(pool: unknown, o: HolderOptions, fn: (deadline: number) => Promise<T>): Promise<T> {
  const deadline = Date.now() + o.waitMs;
  const leaveKey = await enterGate(pool, `k:${o.key}`, 1, deadline);
  if (!leaveKey) throw o.busy();
  try {
    const leaveSlot = await enterHolderSlot(pool, deadline);
    if (!leaveSlot) throw o.busy();
    try {
      return await fn(deadline);
    } finally {
      leaveSlot();
    }
  } finally {
    leaveKey();
  }
}

export interface NamedLockSql {
  /** `SELECT GET_LOCK(<nombre>, ?) AS ok`: el último parámetro son los segundos de espera. */
  get: string;
  /** `SELECT RELEASE_LOCK(<nombre>)` */
  release: string;
  /** Parámetros del nombre. */
  params: unknown[];
}

/**
 * `fn` con un bloqueo con nombre de MySQL tomado en una conexión propia, dentro del cupo común del pool. Una conexión que
 * no pudo soltar el bloqueo no vuelve al pool: al cerrarla, MySQL lo libera.
 */
export function withNamedLock<T>(pool: Pick<mysql.Pool, "getConnection">, lock: NamedLockSql, o: HolderOptions, fn: () => Promise<T>): Promise<T> {
  return withConnectionHolder(pool, o, async (deadline) => {
    const conn = await pool.getConnection();
    let released = true;
    try {
      const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      const [rows] = await conn.query<mysql.RowDataPacket[]>(lock.get, [...lock.params, seconds]);
      if (Number(rows[0]?.ok) !== 1) throw o.busy();
      try {
        return await fn();
      } finally {
        released = await conn.query(lock.release, lock.params).then(() => true, () => false);
      }
    } finally {
      if (released) conn.release();
      else conn.destroy();
    }
  });
}

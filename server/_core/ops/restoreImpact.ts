/**
 * Qué se PERDERÍA al cambiar una empresa a una copia restaurada: filas que la base actual tiene y la copia no
 * (nuevas o modificadas después de la copia) y filas que volverían a aparecer. SOLO LECTURA (dos bases del mismo
 * servidor). No fusiona ni traspasa nada: mezclar reservas, cobros y facturas a mano entre dos bases no es seguro.
 */
import mysql from "mysql2/promise";

/** Tablas cuyos cambios son cobros, facturas, reservas o avisos: se destacan en el informe. */
export const CRITICAL_TABLES = /pay|redsys|stripe|invoice|transaction|reservation|booking|quote|installment|contribution|tpv|cash|order|mail|notification|alert|inbox|outbox|effect|webhook|event|whatsapp|call|lead/i;

export interface TableImpact {
  table: string;
  /** Filas de la base actual que la copia no tiene. */
  added: number;
  /** Filas presentes en ambas con contenido distinto. */
  changed: number;
  /** Filas de la copia que ya no están en la base actual (reaparecerían). */
  deleted: number;
  critical: boolean;
}

export interface RestoreImpact {
  /** Total de filas afectadas (added + changed + deleted). Es la cifra que hay que aceptar para conmutar. */
  total: number;
  critical: number;
  tables: TableImpact[];
}

const q = (id: string) => "`" + id.replace(/`/g, "``") + "`";

export async function restoreImpact(adminUrl: string, live: string, restored: string): Promise<RestoreImpact> {
  const conn = await mysql.createConnection({ uri: adminUrl });
  try {
    const rows = async (sql: string, params: unknown[] = []) => (await conn.query(sql, params))[0] as Array<Record<string, unknown>>;
    const count = async (sql: string) => Number((await rows(sql))[0].n);
    const columns = async (db: string) => {
      const out = new Map<string, { cols: string[]; pk: string[] }>();
      for (const r of await rows(
        `SELECT c.TABLE_NAME t, c.COLUMN_NAME c, c.COLUMN_KEY k FROM information_schema.COLUMNS c
         JOIN information_schema.TABLES tb ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME AND tb.TABLE_TYPE = 'BASE TABLE'
         WHERE c.TABLE_SCHEMA = ? ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`,
        [db],
      )) {
        const t = out.get(String(r.t)) ?? { cols: [], pk: [] };
        t.cols.push(String(r.c));
        if (r.k === "PRI") t.pk.push(String(r.c));
        out.set(String(r.t), t);
      }
      return out;
    };
    const a = await columns(live);
    const b = await columns(restored);
    if (!a.size) throw new Error("La base actual no tiene tablas o no se puede leer");
    const tables: TableImpact[] = [];
    for (const table of Array.from(new Set(Array.from(a.keys()).concat(Array.from(b.keys())))).sort()) {
      if (table.startsWith("__elephant_migrations")) continue;
      const L = `${q(live)}.${q(table)}`;
      const R = `${q(restored)}.${q(table)}`;
      let added = 0;
      let changed = 0;
      let deleted = 0;
      const x = a.get(table);
      const y = b.get(table);
      if (!y) added = await count(`SELECT COUNT(*) n FROM ${L}`);
      else if (!x) deleted = await count(`SELECT COUNT(*) n FROM ${R}`);
      else {
        const common = x.cols.filter((c) => y.cols.includes(c));
        const same = (c: string) => `CAST(l.${q(c)} AS BINARY) <=> CAST(r.${q(c)} AS BINARY)`;
        // Sin clave primaria no se puede emparejar: la fila se compara entera
        const key = x.pk.length && x.pk.every((c) => y.cols.includes(c)) ? x.pk : common;
        const on = key.map(same).join(" AND ");
        added = await count(`SELECT COUNT(*) n FROM ${L} l WHERE NOT EXISTS (SELECT 1 FROM ${R} r WHERE ${on})`);
        deleted = await count(`SELECT COUNT(*) n FROM ${R} r WHERE NOT EXISTS (SELECT 1 FROM ${L} l WHERE ${on})`);
        if (key === x.pk) changed = await count(`SELECT COUNT(*) n FROM ${L} l JOIN ${R} r ON ${x.pk.map((c) => `l.${q(c)} = r.${q(c)}`).join(" AND ")} WHERE NOT (${common.map(same).join(" AND ")})`);
      }
      if (added || changed || deleted) tables.push({ table, added, changed, deleted, critical: CRITICAL_TABLES.test(table) });
    }
    const sum = (t: TableImpact) => t.added + t.changed + t.deleted;
    return { total: tables.reduce((n, t) => n + sum(t), 0), critical: tables.filter((t) => t.critical).reduce((n, t) => n + sum(t), 0), tables };
  } finally {
    await conn.end().catch(() => undefined);
  }
}

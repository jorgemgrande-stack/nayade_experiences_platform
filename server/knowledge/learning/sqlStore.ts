/** Persistencia de «Mejoras sugeridas» en la BD de la empresa en curso (tablas de db/migrations/0118_knowledge_suggestions.sql). */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../../_core/dbRegistry";
import { isMissingTable } from "../store";
import {
  IMPROVEMENT_STATES, IMPROVEMENT_TYPES, ImprovementsNotInstalled,
  type AuditRow, type Improvement, type ImprovementState, type ImprovementStore, type ImprovementType, type NewImprovement,
} from "./improvements";

type Row = Record<string, any>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0];
const json = <T>(v: unknown, fb: T): T => { if (v == null) return fb; if (typeof v !== "string") return v as T; try { return JSON.parse(v) as T; } catch { return fb; } };
const n = (v: unknown) => (v == null ? null : Number(v));

function toImprovement(r: Row): Improvement {
  return {
    id: Number(r.id),
    type: (IMPROVEMENT_TYPES as readonly string[]).includes(r.type) ? r.type : "employee",
    fingerprint: String(r.fingerprint), title: String(r.title ?? ""), question: r.question ?? null, detail: r.detail ?? null,
    refEntryId: r.ref_entry_id == null ? null : String(r.ref_entry_id).includes(":") ? String(r.ref_entry_id) : `k:${r.ref_entry_id}`,
    occurrences: Number(r.occurrences ?? 0), distinctActors: Number(r.distinct_actors ?? 0), byOutcome: json(r.by_outcome, {}), lang: r.lang ?? null,
    origin: ["rules", "signals", "employee"].includes(r.origin) ? r.origin : "rules",
    state: (IMPROVEMENT_STATES as readonly string[]).includes(r.state) ? r.state : "pending_review",
    entryId: n(r.entry_id), createdBy: n(r.created_by), decidedBy: n(r.decided_by), decidedAt: n(r.decided_at), createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
  };
}

export class TenantDbImprovementStore implements ImprovementStore {
  private async exec<T>(fn: (db: NonNullable<Awaited<ReturnType<typeof getTenantDatabase>>>) => Promise<T>): Promise<T> {
    const db = await getTenantDatabase();
    if (!db) throw new Error("Base de datos no disponible");
    try { return await fn(db); } catch (e) { if (isMissingTable(e)) throw new ImprovementsNotInstalled(); throw e; }
  }

  list(f: { type?: ImprovementType; state?: ImprovementState } = {}) {
    return this.exec(async (db) => {
      const type = f.type ?? null; const state = f.state ?? null;
      return rowsOf(await db.execute(sql`SELECT * FROM knowledge_suggestions WHERE (${type} IS NULL OR type = ${type}) AND (${state} IS NULL OR state = ${state}) ORDER BY occurrences DESC, id LIMIT 500`)).map(toImprovement);
    });
  }
  get(id: number) { return this.exec(async (db) => { const r = rowsOf(await db.execute(sql`SELECT * FROM knowledge_suggestions WHERE id = ${id}`))[0]; return r ? toImprovement(r) : null; }); }
  insertIfNew(i: NewImprovement, at: number) {
    return this.exec(async (db) => {
      const refNum = i.refEntryId && /^k:(\d+)$/.test(i.refEntryId) ? Number(i.refEntryId.slice(2)) : null;
      const res: any = await db.execute(sql`
        INSERT IGNORE INTO knowledge_suggestions (type, fingerprint, title, question, detail, ref_entry_id, occurrences, distinct_actors, by_outcome, lang, origin, state, created_by, created_at, updated_at)
        VALUES (${i.type}, ${i.fingerprint}, ${i.title}, ${i.question}, ${i.detail}, ${refNum}, ${i.occurrences}, ${i.distinctActors}, ${JSON.stringify(i.byOutcome)}, ${i.lang}, ${i.origin}, 'pending_review', ${i.createdBy}, ${at}, ${at})`);
      return Number(res[0]?.affectedRows) > 0 ? Number(res[0].insertId) : null;
    });
  }
  updateCounts(fingerprint: string, c: { occurrences: number; distinctActors: number; byOutcome: Record<string, number> }, at: number) {
    return this.exec(async (db) => { await db.execute(sql`UPDATE knowledge_suggestions SET occurrences = ${c.occurrences}, distinct_actors = ${c.distinctActors}, by_outcome = ${JSON.stringify(c.byOutcome)}, updated_at = ${at} WHERE fingerprint = ${fingerprint} AND state = 'pending_review'`); });
  }
  edit(id: number, p: { title: string; question: string | null; detail: string | null }, at: number) {
    return this.exec(async (db) => { const r: any = await db.execute(sql`UPDATE knowledge_suggestions SET title = ${p.title}, question = ${p.question}, detail = ${p.detail}, updated_at = ${at} WHERE id = ${id} AND state = 'pending_review'`); return Number(r[0]?.affectedRows) > 0; });
  }
  decide(id: number, state: "approved" | "dismissed", actor: number | null, at: number) {
    return this.exec(async (db) => { const r: any = await db.execute(sql`UPDATE knowledge_suggestions SET state = ${state}, decided_by = ${actor}, decided_at = ${at}, updated_at = ${at} WHERE id = ${id} AND state = 'pending_review'`); return Number(r[0]?.affectedRows) > 0; });
  }
  setEntry(id: number, entryId: number) { return this.exec(async (db) => { await db.execute(sql`UPDATE knowledge_suggestions SET entry_id = ${entryId} WHERE id = ${id}`); }); }
  reopen(id: number) { return this.exec(async (db) => { await db.execute(sql`UPDATE knowledge_suggestions SET state = 'pending_review', decided_by = NULL, decided_at = NULL WHERE id = ${id}`); }); }
  isMuted(fingerprint: string) { return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT 1 AS x FROM knowledge_suggestion_mutes WHERE fingerprint = ${fingerprint}`)).length > 0); }
  audit(id: number, a: AuditRow) { return this.exec(async (db) => { await db.execute(sql`INSERT INTO knowledge_suggestion_audit (suggestion_id, action, actor, at, detail) VALUES (${id}, ${a.action}, ${a.actor}, ${a.at}, ${a.detail})`); }); }
  auditOf(id: number) {
    return this.exec(async (db) => rowsOf(await db.execute(sql`SELECT action, actor, at, detail FROM knowledge_suggestion_audit WHERE suggestion_id = ${id} ORDER BY id`)).map((r) => ({ action: r.action, actor: n(r.actor), at: Number(r.at), detail: r.detail ?? null })));
  }
}

/**
 * Consumo de llamadas: lectura, reconciliación y revisión sobre el registro persistido (zadarma_call_usage + su historial).
 *
 * La cifra vigente de cada llamada se escribe en la MISMA transacción que su aviso (ver `processCallEvent`), así que ya no hay hueco
 * entre «llamada confirmada» y «consumo registrado». Esto añade lo demás:
 *  - totales por periodo calculados SIEMPRE desde el registro (reproducibles, no desde el contador en memoria);
 *  - `reconcile`: idempotente. Rellena lo anterior a esta función, comprueba que cada cifra vigente es la suma de su historial,
 *    lista los conflictos abiertos y, si se le da el contador en memoria, informa de la deriva SIN corregir nada por su cuenta;
 *  - `review`: la decisión humana sobre un conflicto queda en el historial con quién y cuándo.
 *
 * Solo cantidades (llamadas y segundos). Ni importes ni facturación: nada de aquí alimenta cobros.
 */
import type { UsageTotals } from "../../shared/zadarmaCallUsage";
import type { ZadarmaDeps } from "./deps";
import type { UsageAudit, UsageLogRow, UsageRow } from "./store";

export interface UsageConflict { callKey: string; acceptedSeconds: number; candidateSeconds: number | null; acceptedVersion: number | null; candidateVersion: number | null }
export interface ReconcileResult {
  period: { from: string | null; to: string | null };
  totals: UsageTotals;
  conflicts: UsageConflict[];
  /** Llamadas terminadas anteriores a esta función que no tenían registro y se han rellenado en esta pasada. */
  backfilled: number;
  /** Cifras vigentes que no coinciden con la suma de su historial. Debe estar siempre vacío. */
  integrity: UsageAudit[];
  /** Contador en memoria menos registro (solo si se aportó). Informativo: no se corrige nada. */
  drift: { calls: number; seconds: number } | null;
}

export function totalsOf(rows: UsageRow[]): UsageTotals {
  const conflictCalls = rows.filter((r) => r.status === "conflict").map((r) => r.callKey);
  return { calls: rows.length, seconds: rows.reduce((a, r) => a + r.seconds, 0), openConflicts: conflictCalls.length, conflictCalls };
}
const conflictOf = (r: UsageRow): UsageConflict => ({ callKey: r.callKey, acceptedSeconds: r.seconds, candidateSeconds: r.conflictSeconds, acceptedVersion: r.version, candidateVersion: r.conflictVersion });

export class CallUsageService {
  constructor(private readonly d: Pick<ZadarmaDeps, "store">) {}

  /** Consumo del periodo [from, to) desde el registro persistido. */
  async report(f: { from?: string; to?: string } = {}): Promise<{ totals: UsageTotals; conflicts: UsageConflict[] }> {
    const rows = await this.d.store.usageRows(f);
    return { totals: totalsOf(rows), conflicts: rows.filter((r) => r.status === "conflict").map(conflictOf) };
  }

  /** Idempotente: repetirla sin avisos nuevos no cambia nada (la segunda vez `backfilled` es 0). */
  async reconcile(f: { from?: string; to?: string; counter?: { calls: number; seconds: number } } = {}): Promise<ReconcileResult> {
    const backfilled = await this.d.store.backfillUsage();
    const rows = await this.d.store.usageRows({ from: f.from, to: f.to });
    const totals = totalsOf(rows);
    const integrity = await this.d.store.usageAudit();
    return {
      period: { from: f.from ?? null, to: f.to ?? null },
      totals,
      conflicts: rows.filter((r) => r.status === "conflict").map(conflictOf),
      backfilled,
      integrity,
      drift: f.counter ? { calls: f.counter.calls - totals.calls, seconds: f.counter.seconds - totals.seconds } : null,
    };
  }

  /** Cierra un conflicto: quedarse con la cifra vigente o adoptar la candidata. Queda en el historial con quién la tomó. */
  async review(callKey: string, choose: "accepted" | "candidate", actor: number | null) {
    return this.d.store.reviewUsage(callKey, choose, actor);
  }

  history(callKey: string): Promise<UsageLogRow[]> {
    return this.d.store.usageLog(callKey);
  }
}

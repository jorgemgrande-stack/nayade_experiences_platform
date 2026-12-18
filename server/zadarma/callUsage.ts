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
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";
import { meterMinutesAdjustment } from "./usageMeter";
import type { UsageAudit, UsageLogRow, UsageRow } from "./store";

/** Una lectura de la duración con su procedencia (qué la trajo y cuándo). */
export interface UsageReading {
  seconds: number;
  version: number | null;
  /** Qué la trajo: aviso del proveedor, recuento del histórico o una revisión. */
  source: UsageLogRow["source"];
  /** Huella corta del aviso (no es un dato personal): permite localizarlo en el historial. */
  noticeRef: string | null;
  at: string;
}
/** Un conflicto abierto tal y como lo ve quien lo revisa: las dos lecturas y el rastro de esa llamada. */
export interface UsageConflictView {
  callKey: string;
  direction: UsageRow["direction"];
  occurredAt: string | null;
  /** Cifra que cuenta ahora en el consumo. */
  accepted: UsageReading;
  /** Cifra discrepante que espera decisión. */
  candidate: UsageReading;
  /** Para resolver: la resolución solo vale si el conflicto sigue siendo este. */
  revision: number;
  history: UsageLogRow[];
}
export const REASON_MIN = 8;
export const REASON_MAX = 500;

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

export interface UsageFigures { inbound: { calls: number; seconds: number }; outbound: { calls: number; seconds: number }; calls: number; seconds: number; openConflicts: number }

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

  /**
   * Cifras del periodo [from, to) por empresa, SIEMPRE desde el registro persistido (fuente de verdad), por sentido de la llamada.
   * Es lo que debe coincidir con los minutos y llamadas medidos en el Resource Manager.
   */
  async figures(f: { from?: string; to?: string } = {}): Promise<UsageFigures> {
    const rows = await this.d.store.usageRows(f);
    const part = (dir: string) => { const r = rows.filter((x) => x.direction === dir); return { calls: r.length, seconds: r.reduce((a, x) => a + x.seconds, 0) }; };
    return { inbound: part("in"), outbound: part("out"), calls: rows.length, seconds: rows.reduce((a, x) => a + x.seconds, 0), openConflicts: rows.filter((x) => x.status === "conflict").length };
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

  history(callKey: string): Promise<UsageLogRow[]> {
    return this.d.store.usageLog(callKey);
  }

  /** Conflictos abiertos de ESTA empresa con las dos lecturas y su procedencia, para revisarlos desde el panel. */
  async conflicts(): Promise<UsageConflictView[]> {
    const rows = await this.d.store.usageRows({ onlyConflicts: true });
    const out: UsageConflictView[] = [];
    for (const r of rows) {
      const log = await this.d.store.usageLog(r.callKey);
      const reading = (l: UsageLogRow | undefined, fallback: { seconds: number; version: number | null }): UsageReading => ({
        seconds: l?.seconds ?? fallback.seconds, version: l?.version ?? fallback.version, source: l?.source ?? "webhook", noticeRef: l?.eventHash ? l.eventHash.slice(0, 10) : null, at: l?.createdAt ?? r.occurredAt ?? "",
      });
      const applied = [...log].reverse().find((l) => l.outcome === "first" || l.outcome === "raised" || l.outcome === "lowered" || l.outcome === "resolved");
      const conflicting = [...log].reverse().find((l) => l.outcome === "conflict");
      out.push({
        callKey: r.callKey, direction: r.direction, occurredAt: r.occurredAt, revision: r.revision, history: log,
        accepted: reading(applied, { seconds: r.seconds, version: r.version }),
        candidate: reading(conflicting, { seconds: r.conflictSeconds ?? r.seconds, version: r.conflictVersion }),
      });
    }
    return out.sort((a, b) => (b.occurredAt ?? "").localeCompare(a.occurredAt ?? ""));
  }

  /** Últimas resoluciones: quién, cuándo, qué decidió y por qué. */
  reviews(limit = 50): Promise<UsageLogRow[]> {
    return this.d.store.usageReviews(Math.min(Math.max(limit, 1), 200));
  }

  /**
   * Resuelve un conflicto: motivo obligatorio, solo si sigue siendo el que se estaba viendo y una única vez aunque lo intenten
   * dos personas a la vez. Solo cambia la cifra de consumo informativo; no genera cobros.
   */
  async resolve(f: { callKey: string; choose: "accepted" | "candidate"; reason: string; expectedRevision: number; by: { id: number | null; name: string | null } }) {
    const reason = f.reason.trim();
    if (reason.length < REASON_MIN) throw new ZadarmaServiceError("invalid_input", `Indica el motivo de la decisión (al menos ${REASON_MIN} caracteres).`);
    if (reason.length > REASON_MAX) throw new ZadarmaServiceError("invalid_input", `El motivo es demasiado largo (máximo ${REASON_MAX} caracteres).`);
    const direction = (await this.d.store.usageRows({ onlyConflicts: true })).find((x) => x.callKey === f.callKey)?.direction;
    const r = await this.d.store.reviewUsage(f.callKey, f.choose, { id: f.by.id, name: f.by.name?.slice(0, 160) ?? null }, reason, f.expectedRevision);
    if (r.ok) {
      // El registro manda: el ajuste de minutos medidos se emite una sola vez (la resolución es única por revisión) y con su signo
      if (direction === "in" || direction === "out") meterMinutesAdjustment(direction, r.decision.deltaSeconds);
      return r.decision;
    }
    if (r.reason === "not_found") throw new ZadarmaServiceError("not_found", "Esa llamada no tiene consumo registrado.");
    if (r.reason === "not_in_conflict") throw new ZadarmaServiceError("conflict", "Este conflicto ya está resuelto (puede que lo haya resuelto otra persona). Actualiza la lista.");
    throw new ZadarmaServiceError("conflict", "El conflicto cambió mientras lo revisabas. Actualiza la lista y vuelve a mirarlo.");
  }
}

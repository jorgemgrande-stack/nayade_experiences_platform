/**
 * Consumo de llamadas: decisión pura y auditable sobre cada observación de duración que llega del proveedor.
 *
 * Qué resuelve: la duración de una llamada puede llegar repetida, desordenada, corregida al alza o a la baja. El contador en memoria
 * no puede ser la fuente de verdad (se pierde al reiniciar y no distingue una corrección de un duplicado), así que cada empresa guarda
 * UN registro vigente por llamada y un historial solo de añadir con cada observación y lo que se decidió.
 *
 * Regla de fondo: solo se cambia la cifra vigente cuando el ORDEN es fiable. Orden fiable = el proveedor aporta una versión
 * (número creciente que él mismo asigna). Zadarma NO documenta ninguna en sus avisos de llamada: hoy `version` es siempre `null` y,
 * si dos avisos de la misma llamada difieren, se conserva el conflicto para revisión y NO se inventa el consumo (ni se toma el mayor,
 * ni el último en llegar). Una versión fiable posterior —o una decisión de revisión— lo resuelve.
 *
 * Solo cantidades (llamadas y segundos). Nada de importes, tarifas ni facturación.
 */

export type UsageStatus = "ok" | "conflict";

/** Cifra vigente de una llamada. */
export interface UsageState {
  /** Segundos contestados vigentes (0 si no se contestó). */
  seconds: number;
  /** Versión del proveedor de la cifra vigente; `null` = el proveedor no la dio. */
  version: number | null;
  status: UsageStatus;
  /** Cifra candidata discrepante que espera revisión (solo con `status = conflict`). */
  conflictSeconds: number | null;
  conflictVersion: number | null;
}

export interface UsageObservation {
  seconds: number;
  version: number | null;
  /**
   * Zadarma envía un aviso de fin POR CADA extensión que sonó (mismo pbx_call_id): la que contesta trae «answered» con la duración y
   * las demás «cancel»/«no answer» con 0 s. `false` = aviso de un intento sin respuesta: cuenta la llamada pero NUNCA discrepa ni pisa
   * la cifra contestada; `true` = aviso de la parte contestada, que sustituye al 0 de los intentos sin respuesta. Sin dato (undefined)
   * rige la regla general.
   */
  answered?: boolean;
}

export type UsageOutcome =
  | "first"      // primera observación de la llamada: cuenta la llamada y sus segundos
  | "same"       // misma cifra: duplicado o confirmación (no cambia el consumo)
  | "raised"     // corrección al alza con versión fiable posterior
  | "lowered"    // corrección a la baja con versión fiable posterior
  | "stale"      // versión anterior a la vigente: se ignora (queda en el historial)
  | "conflict"   // cifra distinta sin orden fiable: se conserva para revisión, el consumo no cambia
  | "resolved";  // un conflicto abierto lo cierra una versión fiable posterior o una decisión de revisión

export interface UsageDecision {
  outcome: UsageOutcome;
  next: UsageState;
  /** Cambio de segundos en el consumo (negativo = corrección a la baja). */
  deltaSeconds: number;
  /** 1 solo en la primera observación de la llamada. */
  deltaCalls: number;
}

const nonNeg = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
const ver = (v: number | null | undefined): number | null => (v == null || !Number.isFinite(v) || v < 0 ? null : Math.floor(v));
export const normalizeObservation = (o: UsageObservation): UsageObservation => ({ seconds: nonNeg(o.seconds), version: ver(o.version), ...(o.answered === undefined ? {} : { answered: o.answered }) });

const clean = (seconds: number, version: number | null): UsageState => ({ seconds, version, status: "ok", conflictSeconds: null, conflictVersion: null });

export function decideUsage(current: UsageState | null, raw: UsageObservation): UsageDecision {
  const obs = normalizeObservation(raw);
  if (!current) return { outcome: "first", next: clean(obs.seconds, obs.version), deltaSeconds: obs.seconds, deltaCalls: 1 };

  const keep = (outcome: UsageOutcome, next: UsageState = current): UsageDecision => ({ outcome, next, deltaSeconds: 0, deltaCalls: 0 });
  const move = (outcome: UsageOutcome): UsageDecision => ({ outcome, next: clean(obs.seconds, obs.version), deltaSeconds: obs.seconds - current.seconds, deltaCalls: 0 });
  const conflictWith = (): UsageDecision => keep("conflict", { ...current, status: "conflict", conflictSeconds: obs.seconds, conflictVersion: obs.version });

  // Intento sin respuesta de una llamada ya observada: no aporta cifra nueva (no discrepa ni pisa lo contestado).
  if (raw.answered === false) return keep("same");
  // La parte contestada sustituye al 0 que dejaron los intentos sin respuesta (sin versión, sería un falso conflicto).
  if (raw.answered === true && current.status === "ok" && current.seconds === 0 && obs.seconds > 0) return move("raised");

  const top = Math.max(current.version ?? -1, current.conflictVersion ?? -1);
  if (current.status === "conflict") {
    if (obs.version != null) {
      if (obs.version > top) return move("resolved");
      return keep("stale");
    }
    return obs.seconds === current.seconds ? keep("same") : conflictWith();
  }

  if (obs.version != null && current.version != null) {
    if (obs.version < current.version) return keep("stale");
    if (obs.version === current.version) return obs.seconds === current.seconds ? keep("same") : conflictWith();
    if (obs.seconds === current.seconds) return keep("same", clean(current.seconds, obs.version));
    return move(obs.seconds > current.seconds ? "raised" : "lowered");
  }
  // Falta la versión en uno de los dos lados: no se sabe cuál es posterior.
  if (obs.seconds === current.seconds) return keep("same", current.version == null && obs.version != null ? clean(current.seconds, obs.version) : current);
  return conflictWith();
}

/** Decisión de revisión sobre un conflicto abierto: quedarse con la cifra vigente o adoptar la candidata. */
export function resolveUsage(current: UsageState, choose: "accepted" | "candidate"): UsageDecision {
  if (current.status !== "conflict") return { outcome: "same", next: current, deltaSeconds: 0, deltaCalls: 0 };
  if (choose === "accepted") return { outcome: "resolved", next: clean(current.seconds, current.version), deltaSeconds: 0, deltaCalls: 0 };
  const seconds = current.conflictSeconds ?? current.seconds;
  return { outcome: "resolved", next: clean(seconds, current.conflictVersion ?? current.version), deltaSeconds: seconds - current.seconds, deltaCalls: 0 };
}

export interface UsageTotals { calls: number; seconds: number; openConflicts: number; conflictCalls: string[] }

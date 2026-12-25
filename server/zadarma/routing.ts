/**
 * Centralita efectiva (solo lectura) y vista previa de cambios.
 *
 * - Lee del proveedor el reparto que hay HOY (menús y escenarios) con las lecturas documentadas; no modifica nada.
 * - Calcula la diferencia con el reparto OBJETIVO acordado, sin aplicarlo: aplicar el cambio real se hace solo con la persona
 *   responsable delante (prueba conjunta), nunca desde aquí.
 * - No asume que el número de escenario del panel de Zadarma sea el id de la API: se muestran los ids tal como los devuelve la API.
 * - Lo que la API no permite leer (horarios, festivos, nombres de extensión) se declara «no verificable», no se rellena.
 */
import { ZadarmaError, type IvrScenarioInfo } from "./client";
import { ZadarmaServiceError, assertRealActions, type ZadarmaDeps } from "./deps";

export interface RoutingTarget {
  /** Nivel 1: extensiones que suenan a la vez, durante `firstSeconds`. */
  first: string[]; firstSeconds: number;
  /** Nivel 2: extensión de Elea, tras `firstSeconds` sin respuesta humana. */
  second: string[];
}
export const defaultTarget = (humans: string[] = ["100", "101"], ai = "103", seconds = 20): RoutingTarget => ({ first: humans, firstSeconds: seconds, second: [ai] });

export type DiffStatus = "same" | "different" | "unknown";
export interface DiffRow { field: "first" | "second" | "secondDelay"; current: string | null; target: string; status: DiffStatus }

const setKey = (xs: string[]) => [...xs].sort().join(",");

/** Compara el escenario «sin pulsar» (-1) que hay con el objetivo. Sin escenario legible: todo «unknown» (no se afirma nada). */
export function diffAgainstTarget(scenarios: IvrScenarioInfo[] | null, t: RoutingTarget): { rows: DiffRow[]; scenarioId: string | null } {
  const tgt = { first: t.first.join(", "), second: t.second.join(", "), delay: String(t.firstSeconds) };
  if (!scenarios) return { scenarioId: null, rows: [{ field: "first", current: null, target: tgt.first, status: "unknown" }, { field: "secondDelay", current: null, target: tgt.delay, status: "unknown" }, { field: "second", current: null, target: tgt.second, status: "unknown" }] };
  const s = scenarios.find((x) => x.pushButton === -1) ?? null;
  if (!s) return { scenarioId: null, rows: [{ field: "first", current: "—", target: tgt.first, status: "different" }, { field: "secondDelay", current: "—", target: tgt.delay, status: "different" }, { field: "second", current: "—", target: tgt.second, status: "different" }] };
  const row = (field: DiffRow["field"], cur: string | null, target: string, same: boolean): DiffRow => ({ field, current: cur, target, status: same ? "same" : "different" });
  return {
    scenarioId: s.id,
    rows: [
      row("first", s.first.join(", ") || "—", tgt.first, setKey(s.first) === setKey(t.first)),
      row("secondDelay", s.secondDelay === null ? "—" : String(s.secondDelay), tgt.delay, s.secondDelay === t.firstSeconds),
      row("second", s.second.join(", ") || "—", tgt.second, setKey(s.second) === setKey(t.second)),
    ],
  };
}

export class RoutingService {
  constructor(private readonly d: ZadarmaDeps) {}

  /** Centralita efectiva leída del proveedor + vista previa de diferencias con el objetivo. Solo lectura. */
  async effective(target: RoutingTarget = defaultTarget()) {
    assertRealActions(this.d, "La lectura de la centralita de Zadarma", "webphone_key");
    try {
      const api = await this.d.api();
      const menus = await api.ivrMenus();
      const scenarios: Record<string, IvrScenarioInfo[]> = {};
      for (const m of menus) scenarios[m.id] = await api.ivrScenarios(m.id);
      const main = menus[0] ? scenarios[menus[0].id] : null;
      return {
        source: "provider" as const,
        menus: menus.map((m) => ({ ...m, scenarios: scenarios[m.id] ?? [] })),
        target,
        diff: diffAgainstTarget(main ?? null, target),
        notVerifiable: ["workingHours", "holidays", "extensionNames", "panelScenarioNumber"] as const,
        applied: false as const,
      };
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }
}

/**
 * Centralita efectiva (solo lectura) y vista previa de cambios.
 *
 * - Lee del proveedor el reparto que hay HOY (menús y escenarios) con las lecturas documentadas; no modifica nada.
 * - Calcula la diferencia con el reparto OBJETIVO acordado, sin aplicarlo: aplicar el cambio real se hace solo con la persona
 *   responsable delante (prueba conjunta), nunca desde aquí.
 * - No asume que el número de escenario del panel de Zadarma sea el id de la API: se muestran los ids tal como los devuelve la API.
 * - Lo que la API no permite leer (horarios, festivos, nombres de extensión) se declara «no verificable», no se rellena.
 */
import { PROVIDER_CAPABILITIES, type PhoneOperation, type Support } from "../../shared/phoneCapabilities";
import { canApply, EMPTY_DRAFT, eleaSeconds, planChanges, validateDraft, type RoutingDraft } from "../../shared/phoneRouting";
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

/**
 * Menú principal y escenario «sin pulsar» (-1) que gestiona la entrada. NO se toma «el primero de la lista»: es el único menú que
 * tiene ese escenario; con varios candidatos, el único activo; si sigue habiendo duda, null (y no se escribe nada).
 */
export function pickMainMenu<M extends { id: string; active: boolean | null }>(menus: M[], byMenu: Record<string, IvrScenarioInfo[]>): { menu: M; scenario: IvrScenarioInfo } | null {
  const cands = menus.flatMap((m) => { const sc = (byMenu[m.id] ?? []).find((x) => x.pushButton === -1); return sc ? [{ menu: m, scenario: sc }] : []; });
  if (cands.length === 1) return cands[0];
  const active = cands.filter((c) => c.menu.active === true);
  return active.length === 1 ? active[0] : null;
}

/** Capacidades del laboratorio (proveedor simulado): permite ensayar la aplicación de reparto, nunca el horario (que el proveedor no ofrece). */
const LAB_CAPS: Record<PhoneOperation, Support> = { ...PROVIDER_CAPABILITIES.zadarma, routingWrite: "yes" };

/** Lo que se puede deducir del escenario «sin pulsar» leído del proveedor; lo que no se lee queda con el valor por defecto. */
export function draftFromScenario(s: IvrScenarioInfo | null): RoutingDraft | null {
  if (!s) return null;
  return { ...EMPTY_DRAFT, first: { extensions: s.first, ringSeconds: s.secondDelay ?? EMPTY_DRAFT.first.ringSeconds, simultaneous: true }, elea: { ...EMPTY_DRAFT.elea, enabled: s.second.length > 0, extension: s.second[0] ?? null } };
}

export class RoutingService {
  constructor(private readonly d: ZadarmaDeps) {}

  private async known(): Promise<string[]> {
    const saved = (await this.d.store.pbxConfig())?.config as { extensions?: Array<{ number: string }>; webPhone?: { extension?: string | null; userExtensions?: Record<string, string> } } | undefined;
    const set = new Set<string>((saved?.extensions ?? []).map((e) => String(e.number)));
    if (saved?.webPhone?.extension) set.add(saved.webPhone.extension);
    return Array.from(set);
  }
  async draft(): Promise<RoutingDraft | null> { return this.d.store.getSetting<RoutingDraft>("routingDraft"); }

  /** Guarda el borrador interno. NO toca el proveedor ni la configuración vigente. */
  async saveDraft(next: RoutingDraft, actor: number | null) {
    const problems = validateDraft(next, await this.known());
    if (problems.length) throw new ZadarmaServiceError("invalid_input", `Borrador no válido: ${problems[0].field} (${problems[0].code}).`);
    const saved: RoutingDraft = { ...next, updatedAt: this.d.now().toISOString(), updatedBy: actor };
    await this.d.store.setSetting("routingDraft", saved);
    return saved;
  }

  private caps(): Record<PhoneOperation, Support> { return this.d.mode() === "simulated" ? LAB_CAPS : PROVIDER_CAPABILITIES.zadarma; }

  /** Validación previa y comparación con la configuración actual (la leída del proveedor si se puede; si no, el último borrador). */
  async preview(next: RoutingDraft) {
    const problems = validateDraft(next, await this.known());
    let current: RoutingDraft | null = null;
    let currentSource: "provider" | "draft" | "none" = "none";
    try {
      const eff = await this.effective();
      const found = pickMainMenu(eff.menus, Object.fromEntries(eff.menus.map((m) => [m.id, m.scenarios])));
      current = draftFromScenario(found?.scenario ?? null);
      if (current) currentSource = "provider";
    } catch { /* sin lectura posible (simulado o cerrado): se compara con el borrador guardado */ }
    if (!current) { current = await this.draft(); if (current) currentSource = "draft"; }
    const plan = planChanges(current, next, "zadarma", this.caps());
    return { problems, plan, currentSource, canApply: problems.length === 0 && canApply(plan), mode: this.d.mode() };
  }

  /**
   * Aplicación controlada: solo con borrador válido y TODOS los cambios aplicables según las capacidades verificadas del proveedor.
   * Con el proveedor real exige además la autorización de aplicación de la empresa. Hoy ninguna operación real está verificada:
   * en producción esto responde «bloqueado» y no escribe nada.
   */
  async apply(next: RoutingDraft, actor: number | null) {
    const pv = await this.preview(next);
    if (pv.problems.length) throw new ZadarmaServiceError("invalid_input", "El borrador tiene errores: corrígelos antes de aplicar.");
    if (!pv.canApply) throw new ZadarmaServiceError("precondition", "Hay cambios que el proveedor aún no permite aplicar de forma verificada. Se guarda como borrador; nada se ha cambiado.");
    if (this.d.mode() !== "simulated") assertRealActions(this.d, "La aplicación del reparto de la centralita", "pbx_apply");
    const api = await this.d.api();
    const menus = await api.ivrMenus();
    const byMenu: Record<string, IvrScenarioInfo[]> = {};
    for (const m of menus) byMenu[m.id] = await api.ivrScenarios(m.id);
    const sc = pickMainMenu(menus, byMenu)?.scenario;
    if (!sc) throw new ZadarmaServiceError("precondition", "No se identifica con certeza el menú principal y su escenario «sin pulsar»: no se cambia nada.");
    const numbers = [
      ...next.first.extensions.map((n) => ({ number: n, delay: 0, duration: next.first.ringSeconds })),
      ...(next.elea.enabled && next.elea.extension ? [{ number: next.elea.extension, delay: next.first.ringSeconds, duration: eleaSeconds(next) }] : []),
    ];
    try { await api.editScenario(sc.id, { title: sc.title ?? undefined, numbers }); } catch (e) { throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e; }
    await this.saveDraft(next, actor);
    return { applied: true as const, scenarioId: sc.id, numbers };
  }

  /** Centralita efectiva leída del proveedor + vista previa de diferencias con el objetivo. Solo lectura. */
  async effective(target: RoutingTarget = defaultTarget()) {
    assertRealActions(this.d, "La lectura de la centralita de Zadarma", "webphone_key");
    try {
      const api = await this.d.api();
      const menus = await api.ivrMenus();
      const scenarios: Record<string, IvrScenarioInfo[]> = {};
      for (const m of menus) scenarios[m.id] = await api.ivrScenarios(m.id);
      const found = pickMainMenu(menus, scenarios);
      const main = found ? scenarios[found.menu.id] : null;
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

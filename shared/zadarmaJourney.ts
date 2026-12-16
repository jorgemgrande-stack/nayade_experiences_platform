/**
 * Recorrido de Telefonía en Elephant Connect (diez pasos) con el modelo de programa de socios: la empresa se registra ella misma
 * en el proveedor con el enlace de socio de Big Elephant y contrata directamente. Funciones puras: el estado de cada paso se
 * DEDUCE de hechos, nunca se guarda aparte (así no se desincroniza).
 *
 *  1 Activar Telefonía · 2 Elegir cuenta (existente o nueva) · 3 Explorar catálogo y tarifas · 4 Registro oficial con el enlace
 *  de socio (solo cuenta nueva) · 5 Contratar directamente en el proveedor (solo cuenta nueva) · 6 Volver a Elephant ·
 *  7 Vincular la cuenta · 8 Sincronizar números · 9 Configurar servicios · 10 Comprobar el estado operativo.
 *
 * El enlace de socio solo atribuye el registro: NO da permisos de API ni comisiones sobre cuentas que ya existían.
 */

export const JOURNEY_STEP_IDS = ["activate", "choose_account", "catalog", "register", "contract", "return", "link", "sync_numbers", "configure", "status"] as const;
export type JourneyStepId = (typeof JOURNEY_STEP_IDS)[number];

export const JOURNEY_LABELS: Record<JourneyStepId, string> = {
  activate: "Activar Telefonía",
  choose_account: "Elegir cuenta existente o nueva",
  catalog: "Explorar numeración y tarifas",
  register: "Registrarte en el proveedor",
  contract: "Contratar en el proveedor",
  return: "Volver a Elephant",
  link: "Vincular tu cuenta",
  sync_numbers: "Sincronizar tus números",
  configure: "Configurar los servicios",
  status: "Comprobar el estado operativo",
};

export type JourneyStepState = "done" | "current" | "todo" | "skipped" | "blocked";

export interface JourneyFacts {
  /** La empresa tiene abierto algún módulo de telefonía (licencia) y la integración está encendida. */
  activated: boolean;
  activationReason: string | null;
  accountPath: "existing" | "create" | null;
  catalogViewed: boolean;
  /** Ya se le entregó el enlace de registro del programa de socios. */
  registrationLinkIssued: boolean;
  /** Ha confirmado que ya se registró y contrató en el proveedor. */
  contractedOnProvider: boolean;
  linked: boolean;
  /** Números detectados activos, o un número propio suficiente para los servicios elegidos. */
  numbersReady: boolean;
  /** Se ha lanzado la sincronización (o hay números ya traídos). */
  numbersChecked: boolean;
  servicesSelected: number;
  servicesAssigned: number;
  servicesReady: number;
  blockingIssues: number;
}

export interface JourneyStep { id: JourneyStepId; n: number; label: string; state: JourneyStepState; optional: boolean; note: string | null }

export function journey(f: JourneyFacts): JourneyStep[] {
  const create = f.accountPath === "create";
  // «Aplica» = el paso forma parte del recorrido de esta persona. Los de registro solo existen si la cuenta es nueva.
  const defs: Array<{ id: JourneyStepId; applies: boolean; done: boolean; optional?: boolean; note?: string | null }> = [
    { id: "activate", applies: true, done: f.activated, note: f.activated ? null : f.activationReason },
    { id: "choose_account", applies: true, done: f.accountPath !== null || f.linked },
    { id: "catalog", applies: true, done: f.catalogViewed || f.linked, optional: true, note: "Compara países, numeración y tarifas antes de decidir." },
    { id: "register", applies: create, done: f.registrationLinkIssued || f.contractedOnProvider || f.linked, note: "Te registras tú mismo en el proveedor: la cuenta es tuya." },
    { id: "contract", applies: create, done: f.contractedOnProvider || f.linked, note: "Contratas directamente en el proveedor; Elephant no contrata por ti." },
    { id: "return", applies: create, done: f.linked || (f.contractedOnProvider && f.registrationLinkIssued), note: null },
    { id: "link", applies: true, done: f.linked, note: "Con las claves de tu cuenta; quedan guardadas cifradas en tu empresa." },
    { id: "sync_numbers", applies: true, done: f.linked && f.numbersChecked && f.numbersReady },
    { id: "configure", applies: true, done: f.servicesSelected > 0 && f.servicesAssigned >= f.servicesSelected },
    { id: "status", applies: true, done: f.servicesSelected > 0 && f.servicesReady >= f.servicesSelected && f.blockingIssues === 0 },
  ];
  let currentTaken = false;
  return defs.map((d, i): JourneyStep => {
    const base = { id: d.id, n: i + 1, label: JOURNEY_LABELS[d.id], optional: !!d.optional, note: d.note ?? null };
    if (!d.applies) return { ...base, state: "skipped" };
    if (d.id === "activate" && !d.done) {
      currentTaken = true;
      return { ...base, state: "blocked" };
    }
    if (d.done) return { ...base, state: "done" };
    if (!currentTaken) {
      currentTaken = true;
      return { ...base, state: "current" };
    }
    return { ...base, state: "todo" };
  });
}

/** El paso en el que está la persona (o null si todo está hecho). */
export const currentStep = (steps: readonly JourneyStep[]): JourneyStep | null => steps.find((s) => s.state === "current" || s.state === "blocked") ?? null;

/** Cómo se agrupan los diez pasos en las pantallas del asistente (un paso de pantalla puede cubrir varios del recorrido). */
export const FLOW_GROUPS = [
  { id: "cuenta", journey: ["choose_account"] },
  { id: "catalogo", journey: ["catalog"] },
  { id: "registro", journey: ["register", "contract", "return"] },
  { id: "vinculacion", journey: ["link"] },
  { id: "numeros", journey: ["sync_numbers"] },
  { id: "servicios", journey: ["configure"] },
  { id: "comprobacion", journey: ["status"] },
] as const satisfies ReadonlyArray<{ id: string; journey: readonly JourneyStepId[] }>;
export type FlowGroupId = (typeof FLOW_GROUPS)[number]["id"];

/** Estado de un paso de pantalla (done · todo · error · later) a partir de los pasos del recorrido que cubre. */
export function flowState(steps: readonly JourneyStep[], ids: readonly JourneyStepId[]): "done" | "todo" | "error" | "later" {
  const mine = steps.filter((s) => ids.includes(s.id));
  if (mine.some((s) => s.state === "blocked")) return "error";
  if (mine.every((s) => s.state === "done" || s.state === "skipped")) return "done";
  return mine.some((s) => s.state === "current") ? "todo" : "later";
}

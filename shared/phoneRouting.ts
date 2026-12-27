/**
 * Reparto de llamadas previsto (borrador interno) de Elephant Phone: validación, resumen de cambios y qué se puede aplicar.
 * Funciones puras: sirven al servidor (validar, guardar, previsualizar) y a la pantalla (avisos al editar).
 *
 * Un borrador NO cambia la centralita real. Aplicar solo es posible para las operaciones que el proveedor soporta de forma
 * verificada (ver PROVIDER_CAPABILITIES); el resto queda «bloqueado» con su motivo.
 */
import { PROVIDER_CAPABILITIES, type PhoneOperation, type PhoneProviderId, type Support } from "./phoneCapabilities";

export type Fallback = "voicemail" | "extension" | "hangup";
export interface FallbackRule { action: Fallback | "elea"; destination: string | null }
export interface RoutingDraft {
  mainNumber: string | null;
  /** Nivel 1: a quién suena primero. */
  first: { extensions: string[]; ringSeconds: number; simultaneous: boolean };
  /** Atención por Elea al no contestar nadie, y qué hacer si Elea falla. */
  elea: { enabled: boolean; extension: string | null; ifFails: FallbackRule; /** Duración del segundo tramo (Elea). Sin valor: ELEA_DEFAULT_SECONDS (la configuración existente no cambia). */ ringSeconds?: number };
  /** Horario comercial en la zona de la empresa. */
  schedule: { days: number[]; from: string; to: string };
  holidays: string[];
  offHours: FallbackRule;
  busy: FallbackRule;
  noAnswer: FallbackRule;
  updatedAt?: string | null;
  updatedBy?: number | null;
}
/** Duración del segundo tramo hasta la aceptación real (el escenario objetivo acordado usa ELEA_TARGET_SECONDS). */
export const ELEA_DEFAULT_SECONDS = 30;
export const ELEA_TARGET_SECONDS = 60;
export const eleaSeconds = (d: Pick<RoutingDraft, "elea">): number => d.elea.ringSeconds ?? ELEA_DEFAULT_SECONDS;
export const EMPTY_DRAFT: RoutingDraft = {
  mainNumber: null,
  first: { extensions: [], ringSeconds: 20, simultaneous: true },
  elea: { enabled: false, extension: null, ifFails: { action: "voicemail", destination: null } },
  schedule: { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" },
  holidays: [],
  offHours: { action: "voicemail", destination: null },
  busy: { action: "voicemail", destination: null },
  noAnswer: { action: "voicemail", destination: null },
};

const EXT = /^\d{3,4}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export interface Problem { field: string; code: "required" | "invalid" | "unknown_extension" | "duplicate" | "range" | "conflict" }

/** Valida el borrador contra las extensiones que existen en la empresa. Devuelve los problemas (vacío = válido). */
export function validateDraft(d: RoutingDraft, known: string[]): Problem[] {
  const p: Problem[] = [];
  const has = (e: string) => known.includes(e);
  if (!d.first.extensions.length) p.push({ field: "first.extensions", code: "required" });
  const seen = new Set<string>();
  for (const e of d.first.extensions) {
    if (!EXT.test(e)) p.push({ field: "first.extensions", code: "invalid" });
    else if (!has(e)) p.push({ field: "first.extensions", code: "unknown_extension" });
    if (seen.has(e)) p.push({ field: "first.extensions", code: "duplicate" });
    seen.add(e);
  }
  if (!Number.isInteger(d.first.ringSeconds) || d.first.ringSeconds < 5 || d.first.ringSeconds > 60) p.push({ field: "first.ringSeconds", code: "range" });
  if (d.elea.enabled) {
    if (!d.elea.extension || !EXT.test(d.elea.extension)) p.push({ field: "elea.extension", code: "required" });
    else {
      if (!has(d.elea.extension)) p.push({ field: "elea.extension", code: "unknown_extension" });
      if (d.first.extensions.includes(d.elea.extension)) p.push({ field: "elea.extension", code: "conflict" });
    }
    // Si Elea falla debe haber una alternativa segura distinta de «seguir con Elea».
    if (d.elea.ringSeconds !== undefined && (!Number.isInteger(d.elea.ringSeconds) || d.elea.ringSeconds < 5 || d.elea.ringSeconds > 120)) p.push({ field: "elea.ringSeconds", code: "range" });
    if (d.elea.ifFails.action === "elea") p.push({ field: "elea.ifFails", code: "invalid" });
  }
  if (!d.schedule.days.length || d.schedule.days.some((x) => !Number.isInteger(x) || x < 0 || x > 6)) p.push({ field: "schedule.days", code: "invalid" });
  if (!TIME.test(d.schedule.from) || !TIME.test(d.schedule.to)) p.push({ field: "schedule.time", code: "invalid" });
  else if (d.schedule.from >= d.schedule.to) p.push({ field: "schedule.time", code: "range" });
  for (const h of d.holidays) if (!DATE.test(h)) p.push({ field: "holidays", code: "invalid" });
  if (new Set(d.holidays).size !== d.holidays.length) p.push({ field: "holidays", code: "duplicate" });
  for (const [f, r] of [["offHours", d.offHours], ["busy", d.busy], ["noAnswer", d.noAnswer], ["elea.ifFails", d.elea.ifFails]] as const) {
    if (r.action === "extension") {
      if (!r.destination || !EXT.test(r.destination)) p.push({ field: `${f}.destination`, code: "required" });
      else if (!has(r.destination)) p.push({ field: `${f}.destination`, code: "unknown_extension" });
    }
    if (r.action === "elea" && !d.elea.enabled && f !== "elea.ifFails") p.push({ field: `${f}.action`, code: "conflict" });
  }
  return p;
}

export type ChangeKind = "ring_first" | "ring_delay" | "elea_level" | "schedule" | "holidays" | "off_hours" | "busy" | "no_answer" | "elea_fallback";
export interface PlannedChange { kind: ChangeKind; operation: PhoneOperation; status: "applicable" | "blocked"; reason: "unverified" | "no" | null }

/** Operación del proveedor que necesita cada tipo de cambio. */
const OPERATION_FOR: Record<ChangeKind, PhoneOperation> = {
  ring_first: "routingWrite", ring_delay: "routingWrite", elea_level: "routingWrite", elea_fallback: "routingWrite",
  schedule: "scheduleWrite", holidays: "scheduleWrite", off_hours: "scheduleWrite", busy: "routingWrite", no_answer: "routingWrite",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Cambios que implica pasar de `current` (borrador guardado, o vacío) a `next`, y si el proveedor permite aplicar cada uno. */
export function planChanges(current: RoutingDraft | null, next: RoutingDraft, provider: PhoneProviderId = "zadarma", caps: Record<PhoneOperation, Support> = PROVIDER_CAPABILITIES[provider]): PlannedChange[] {
  const cur = current ?? EMPTY_DRAFT;
  const kinds: ChangeKind[] = [];
  if (!same([...cur.first.extensions].sort(), [...next.first.extensions].sort()) || cur.first.simultaneous !== next.first.simultaneous) kinds.push("ring_first");
  if (cur.first.ringSeconds !== next.first.ringSeconds) kinds.push("ring_delay");
  if (cur.elea.enabled !== next.elea.enabled || cur.elea.extension !== next.elea.extension || eleaSeconds(cur) !== eleaSeconds(next)) kinds.push("elea_level");
  if (!same(cur.elea.ifFails, next.elea.ifFails)) kinds.push("elea_fallback");
  if (!same(cur.schedule, next.schedule)) kinds.push("schedule");
  if (!same([...cur.holidays].sort(), [...next.holidays].sort())) kinds.push("holidays");
  if (!same(cur.offHours, next.offHours)) kinds.push("off_hours");
  if (!same(cur.busy, next.busy)) kinds.push("busy");
  if (!same(cur.noAnswer, next.noAnswer)) kinds.push("no_answer");
  return kinds.map((kind) => {
    const operation = OPERATION_FOR[kind];
    const s = caps[operation];
    return { kind, operation, status: s === "yes" ? "applicable" : "blocked", reason: s === "yes" ? null : s };
  });
}

/** Se puede aplicar solo si hay cambios y TODOS son aplicables: nunca se aplica «a medias» sin que se vea. */
export const canApply = (plan: PlannedChange[]): boolean => plan.length > 0 && plan.every((c) => c.status === "applicable");

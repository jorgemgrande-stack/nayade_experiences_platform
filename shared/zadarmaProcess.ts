/**
 * Situación del proceso de telefonía de una empresa, deducida de hechos (nunca se guarda como verdad aparte, así que no puede
 * desincronizarse). Tres cosas distintas que no se mezclan: la VINCULACIÓN técnica con la cuenta, la situación COMERCIAL
 * (licencia del módulo) y el estado de cada SERVICIO.
 */
import type { AccountState, ZadarmaModule } from "./zadarma";

export const PROCESS_STATES = [
  "registration_pending", "invitation_sent", "confirmation_pending", "account_linked", "number_contract_pending",
  "number_detected", "configuration_pending", "configured", "needs_attention", "disconnected",
] as const;
export type ProcessState = (typeof PROCESS_STATES)[number];

export const PROCESS_STATE_LABELS: Record<ProcessState, string> = {
  registration_pending: "Pendiente de registro",
  invitation_sent: "Invitación enviada",
  confirmation_pending: "Pendiente de confirmación",
  account_linked: "Cuenta vinculada",
  number_contract_pending: "Pendiente de contratación del número",
  number_detected: "Número detectado",
  configuration_pending: "Pendiente de configuración",
  configured: "Configuración completada",
  needs_attention: "Requiere atención",
  disconnected: "Desconectado",
};

/** Estado de un servicio (Centralita, CRM, WhatsApp AI, Voice AI, SMS). */
export const SERVICE_STATES = ["not_licensed", "pending_setup", "unavailable", "not_configured", "needs_action", "operational", "simulated_ok"] as const;
export type ServiceState = (typeof SERVICE_STATES)[number];

export const SERVICE_STATE_LABELS: Record<ServiceState, string> = {
  not_licensed: "No contratado",
  pending_setup: "Contratado, pendiente de configuración",
  unavailable: "No disponible todavía",
  not_configured: "Sin configurar",
  needs_action: "Requiere tu intervención",
  operational: "Operativo",
  simulated_ok: "Listo en simulación",
};

export interface ProcessFacts {
  account: AccountState;
  /** Se le indicó cómo registrarse (enlace de socio o alta por distribuidor iniciada). */
  invitationSent: boolean;
  /** La persona dijo que va a contratar (o que ya contrató) un número en el proveedor. */
  waitingForNumber: boolean;
  activeNumbers: number;
  pendingNumbers: number;
  assignments: number;
  /** Incidencias abiertas que impiden funcionar. */
  blockingIssues: number;
  /** Módulos que la empresa quiere usar y cuáles están listos. */
  wanted: ZadarmaModule[];
  ready: ZadarmaModule[];
}

export function processState(f: ProcessFacts): ProcessState {
  if (f.account === "disconnected") return "disconnected";
  if (f.account === "rejected") return "needs_attention";
  if (f.account === "pending_code" || f.account === "pending_link" || f.account === "registering") return "confirmation_pending";
  if (f.account === "none") return f.invitationSent ? "invitation_sent" : "registration_pending";
  if (f.blockingIssues > 0) return "needs_attention";
  if (f.activeNumbers === 0) return f.pendingNumbers > 0 || f.waitingForNumber ? "number_contract_pending" : "account_linked";
  if (f.assignments === 0) return "number_detected";
  return f.wanted.every((m) => f.ready.includes(m)) && f.wanted.length > 0 ? "configured" : "configuration_pending";
}

/** Un mismo número repartido entre servicios: lo que choca y lo que convive. */
export interface NumberConflict { severity: "blocking" | "warning"; message: string }

/**
 * Un número es UN inventario por empresa que varios servicios pueden usar a la vez, pero solo UN servicio puede contestar sus
 * llamadas entrantes (la «ruta de entrada»): Elephant Voice o la centralita. WhatsApp y los SMS son canales independientes de esa
 * ruta. Reception AI usa por ahora números de su propio proveedor de voz: asignarle un número de Zadarma no está certificado.
 */
export const INBOUND_ROUTE_MODULES: readonly ZadarmaModule[] = ["voice", "pbx"];

/** Compatibilidades que dependen de un tercero y NO están certificadas con llamadas o verificaciones reales (no se garantizan). */
export const PENDING_REAL_VALIDATION: Partial<Record<ZadarmaModule, string>> = {
  voice: "El audio real entre la telefonía y el agente de voz aún no se ha probado con llamadas reales.",
  whatsapp: "La verificación de este número por Meta aún no está certificada con el proveedor de telefonía.",
  sms: "La recepción y el envío de SMS dependen del país y del número y no están certificados con el proveedor.",
};

/** Qué cambia al asignar un servicio a un número: rutas de entrada que se sustituirían (exigen confirmación) y avisos. */
export function assignmentPlan(existing: readonly ZadarmaModule[], next: ZadarmaModule): { replaces: ZadarmaModule[]; warnings: NumberConflict[] } {
  const replaces = INBOUND_ROUTE_MODULES.includes(next) ? existing.filter((m) => m !== next && INBOUND_ROUTE_MODULES.includes(m)) : [];
  const warnings = numberConflicts([...existing.filter((m) => !replaces.includes(m)), next]).filter((c) => c.severity === "warning");
  return { replaces: [...replaces], warnings };
}

export function numberConflicts(modules: readonly ZadarmaModule[]): NumberConflict[] {
  const has = (m: ZadarmaModule) => modules.includes(m);
  const out: NumberConflict[] = [];
  if (has("voice") && has("pbx")) out.push({ severity: "blocking", message: "Las llamadas entrantes solo pueden ir a un sitio: elige si las contesta Elephant Voice o la centralita." });
  if (has("whatsapp") && has("voice")) out.push({ severity: "warning", message: "Meta puede llamar a este número para verificarlo: hazlo antes de que Elephant Voice conteste las llamadas, o verifica por SMS." });
  if (has("whatsapp") && has("sms")) out.push({ severity: "warning", message: "El código de verificación de Meta puede llegar a la bandeja de SMS: revísala durante la verificación." });
  return out;
}

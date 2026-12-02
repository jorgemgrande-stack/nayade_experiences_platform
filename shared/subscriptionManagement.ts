/**
 * Gestión de la suscripción por la propia empresa: baja y cambio de plan (contrato compartido entre el plano de
 * control, el router del Core y la página `/admin/suscripcion`).
 *
 * Conceptos que NO se mezclan (y que la pantalla distingue):
 *  - baja PROGRAMADA: el sistema de cobros ya tiene fijado el fin al cierre del periodo pagado;
 *  - baja SOLICITADA: la persona propietaria pidió la baja y el equipo comercial la tramita; todavía no hay fecha fijada
 *    en el sistema de cobros y la suscripción sigue como estaba;
 *  - cambio de plan SOLICITADO (contrato personalizado o gestión asistida) frente a cambio APLICADO/PROGRAMADO.
 */

/** Tipo de solicitud de gestión asistida. Son independientes: se pueden tramitar por separado. */
export type ManagementRequestKind = "cancel" | "plan_change";

/** Estado que ve el cliente de una solicitud (sin detalles internos del embudo comercial). */
export type ManagementRequestStatus = "received" | "in_progress" | "completed" | "closed";

export interface ManagementRequestView {
  kind: ManagementRequestKind;
  /** Referencia visible para el cliente (acuse): p. ej. `OP-12`. */
  reference: string;
  status: ManagementRequestStatus;
  createdAt: number;
  updatedAt: number | null;
}

/** Lo que la empresa conserva y lo que ocurre después, calculado en el servidor desde la política efectiva. */
export interface CancellationAftermath {
  /** Días de solo lectura tras la fecha efectiva (política efectiva: `READ_ONLY_DAYS` del orquestador; aplica también a contratos negociados). */
  readOnlyDays: number;
  /** El servicio sigue con normalidad hasta la fecha efectiva (sin cargos nuevos ni abonos de lo ya pagado). */
  fullAccessUntilEffective: true;
  /** Los datos no se borran automáticamente al terminar la suscripción. */
  dataKept: true;
}

/** Ruta que sigue la baja: ordinaria (suscripción estándar) o contrato personalizado cobrado en Stripe Billing. */
export type CancellationRoute = "standard" | "negotiated";

export const MANAGEMENT_REQUEST_LABEL: Record<ManagementRequestKind, string> = { cancel: "Baja de la suscripción", plan_change: "Cambio de plan" };
/** Origen de las solicitudes de gestión (baja, cambio de plan). Distinto del de `planRequests` («Suscripción — Elephant Core») para no mezclarse en su lista. */
export const MANAGEMENT_ORIGIN = "Gestión de suscripción — Elephant Core";

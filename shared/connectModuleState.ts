/**
 * Estado de configuración de un módulo de Elephant Connect. Lógica pura, sin React: la usan las pantallas de los módulos
 * (cabecera común, client/src/components/admin/connect/) y las pruebas. Solo presentación: el servidor autoriza.
 *
 * Fases: «setup» (falta algo de la conexión) · «awaiting_activation» (conectado, falta que Elephant active la licencia)
 * · «operational» · «read_only».
 */
export type ModuleLicence = "pending_setup" | "active" | "read_only";
export type ModulePhase = "setup" | "awaiting_activation" | "operational" | "read_only";
/** done: hecho · todo: falta · error: se intentó y falló · later: se hace con el módulo activo. */
export type ModuleStepState = "done" | "todo" | "error" | "later";
export interface ModuleStep {
  id: string;
  label: string;
  state: ModuleStepState;
}

/** `configured`: lo necesario para activar (pendiente) o para operar (activo) está hecho. */
export function modulePhase(licence: ModuleLicence, configured: boolean): ModulePhase {
  if (licence === "read_only") return "read_only";
  if (!configured) return "setup";
  return licence === "pending_setup" ? "awaiting_activation" : "operational";
}

/** Siguiente paso pendiente (el primero que no está hecho ni queda para después). */
export function nextStep(steps: readonly ModuleStep[]): ModuleStep | null {
  return steps.find((s) => s.state === "todo" || s.state === "error") ?? null;
}

export function progressOf(steps: readonly ModuleStep[]): { done: number; total: number } {
  return { done: steps.filter((s) => s.state === "done").length, total: steps.length };
}

/** Pantallas a las que se puede volver desde Integraciones (lista cerrada: nunca una dirección recibida tal cual). */
export const INTEGRATION_RETURNS = {
  whatsapp: "/admin/atencion-comercial/whatsapp-business?tab=conexion",
  campanas: "/admin/marketing/campanas",
  brevo: "/admin/marketing/brevo",
  recepcion: "/admin/atencion-comercial/recepcionista",
  ads: "/admin/marketing/ads",
  seo: "/admin/marketing/seo",
} as const;
export type IntegrationReturn = keyof typeof INTEGRATION_RETURNS;

const STEP_ID = /^[a-z]{2,16}$/;
/** `paso`: paso de la configuración al que volver. */
export const integrationsHref = (provider: string, back: IntegrationReturn, paso?: string) => `/admin/configuracion/integraciones?servicio=${provider}&volver=${back}${paso ? `&paso=${paso}` : ""}`;

export function integrationReturnFrom(search: string): { key: IntegrationReturn; href: string } | null {
  const params = new URLSearchParams(search);
  const key = params.get("volver");
  if (!key || !Object.prototype.hasOwnProperty.call(INTEGRATION_RETURNS, key)) return null;
  const base: string = INTEGRATION_RETURNS[key as IntegrationReturn];
  const paso = params.get("paso");
  const href = paso && STEP_ID.test(paso) ? `${base}${base.includes("?") ? "&" : "?"}paso=${paso}` : base;
  return { key: key as IntegrationReturn, href };
}

/**
 * Causa de un FORBIDDEN en las pantallas de telefonía. El servidor usa el mismo código para cuatro situaciones distintas
 * (integración apagada, producto aún no abierto, plan sin el módulo o suspendido, rol sin permiso) y solo la causa «plan»
 * justifica ofrecer el enlace a planes y ampliaciones. Se distingue por el mensaje del servidor; lo desconocido NO ofrece compra.
 */
export type ForbiddenCause = "off" | "notOpen" | "role" | "suspended" | "checkFailed" | "plan" | "unknown";

export function forbiddenCause(error: unknown): ForbiddenCause | null {
  const e = error as { data?: { code?: string }; message?: string } | null | undefined;
  if (e?.data?.code !== "FORBIDDEN") return null;
  const m = (e.message ?? "").toLowerCase();
  if (m.includes("(10002)") || m.includes("solo lectura") || m.includes("no tienes permiso")) return "role";
  if (m.includes("no está disponible en esta instalación")) return "off";
  if (m.includes("pendiente de decisión") || m.includes("aún no está abierto")) return "notOpen";
  if (m.includes("no se pudo comprobar")) return "checkFailed";
  if (m.includes("suspendid")) return "suspended";
  if (m.includes("plan") || m.includes("licencia") || m.includes("incluid") || m.includes("contrat")) return "plan";
  return "unknown";
}

/** Solo la causa «plan» ofrece la ampliación de plan. */
export const offersPlans = (c: ForbiddenCause) => c === "plan";

/**
 * receptionJourney.ts — los seis pasos de activación de Elephant Reception AI. Función pura: solo evidencia real, nada se marca hecho
 * por suposición, y no tener telefonía no es una incidencia.
 */
import type { ReceptionStateId } from "./voiceSetup";
export type JourneyId = "connect" | "personalize" | "knowledge" | "test" | "telephony" | "start";
export type JourneyStatus = "done" | "todo" | "optional" | "blocked";
export interface JourneyInput {
  keyOk: boolean;
  assistantOk: boolean;
  profileSaved: boolean | null;
  /** valor de los estados con evidencia (yes/no/unknown), por id */
  state: (id: ReceptionStateId) => "yes" | "no" | "unknown";
}
export interface JourneyStep { id: JourneyId; status: JourneyStatus }

/** Función pura (probada): sin datos reales no se afirma nada. */
export function journeySteps(i: JourneyInput): JourneyStep[] {
  const connected = i.keyOk && i.assistantOk;
  const tested = i.state("webConversation") === "yes";
  const testable = i.state("webTestAvailable") === "yes";
  return [
    { id: "connect", status: connected ? "done" : "todo" },
    { id: "personalize", status: i.profileSaved ? "done" : "todo" },
    // Conocimiento es opcional y por empresa: no hay una señal fiable de «completo», así que nunca se marca hecho por nosotros.
    { id: "knowledge", status: "optional" },
    { id: "test", status: tested ? "done" : testable ? "todo" : "blocked" },
    // Elephant Voice, otra centralita o «más adelante»: ausencia de telefonía NO es incidencia.
    // Solo con EVIDENCIA de una llamada telefónica real atendida por el asistente. Que exista un destino SIP en Vapi no basta: el
    // desvío de Zadarma solo admite +NÚMERO@sip.vapi.ai (troncal propia), no un URI aleatorio.
    { id: "telephony", status: i.state("pbxIntegration") === "yes" ? "done" : "optional" },
    { id: "start", status: i.state("autoAttention") === "yes" ? "done" : connected && tested ? "todo" : "blocked" },
  ];
}

export type AvailabilityReason = "ok" | "credentials" | "assistant" | "webhook" | "phone_unlinked" | "automatic_off" | "phone_optional" | "unknown";

/**
 * Incidencia = algo que impide prestar el servicio que la empresa ya usa. Informativo = una opción que la empresa aún no ha
 * activado (telefonía, atención automática): no es un fallo. El destino telefónico solo es una incidencia si las llamadas ya se
 * desvían al asistente; sin telefonía, Reception AI se usa por el navegador y otros canales.
 */
export function availabilityKind(r: AvailabilityReason): "incident" | "info" | "none" {
  if (r === "credentials" || r === "assistant" || r === "webhook" || r === "phone_unlinked") return "incident";
  if (r === "automatic_off" || r === "phone_optional") return "info";
  return "none";
}
/**
 * Por qué el asistente podría NO atender una llamada ahora, con las evidencias que la plataforma sí tiene. No hay ruta alternativa
 * configurable en la centralita: si el asistente no está disponible, la llamada desviada no se atiende. Lo que no se puede saber
 * desde aquí (Vapi caído, saldo, error SIP, conversación interrumpida) NO se afirma: queda «unknown».
 */
export function assistantAvailability(state: (id: ReceptionStateId) => "yes" | "no" | "unknown"): AvailabilityReason {
  if (state("vapiAccount") === "no") return "credentials";
  if (state("assistant") === "no") return "assistant";
  if (state("webhookConfigured") === "no") return "webhook";
  // Sin destino telefónico: incidencia solo si las llamadas ya se desvían al asistente (centralita integrada)
  if (state("phoneTarget") === "no" && state("pbxIntegration") === "yes") return "phone_unlinked";
  if (state("autoAttention") === "no") return "automatic_off";
  if (state("phoneTarget") === "no") return "phone_optional";
  if (["vapiAccount", "assistant", "webhookConfigured", "phoneTarget", "autoAttention"].every((id) => state(id as ReceptionStateId) === "yes")) return "ok";
  return "unknown";
}

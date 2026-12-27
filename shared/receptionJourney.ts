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
    { id: "telephony", status: i.state("phoneTarget") === "yes" ? "done" : "optional" },
    { id: "start", status: i.state("autoAttention") === "yes" ? "done" : connected && tested ? "todo" : "blocked" },
  ];
}

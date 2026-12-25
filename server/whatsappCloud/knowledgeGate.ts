/**
 * Política de WhatsApp AI según el estado del conocimiento de la empresa (Dirección, 25/12/2026).
 *
 * El conocimiento llega con un estado por empresa (lo calcula Elephant Knowledge). Aquí se decide, sin llamar al modelo,
 * si la IA puede usarlo:
 *  - `ok`: se usa tal cual.
 *  - `stale` / `conflicting`: se usa, pero el prompt lleva la cautela de no dar importes ni condiciones cerrados.
 *  - `restricted`: el bloque ya viene sin lo restringido; si no queda nada, se trata como vacío y NUNCA se menciona qué
 *    había (ni los avisos `notes`, que podrían nombrarlo, llegan al modelo o al cliente).
 *  - `unconfigured` / `empty`: sin información de la empresa. No se envía al modelo una consulta comercial con solo el
 *    nombre de la empresa como si fuese conocimiento.
 *  - `unavailable` / `error`: fallo técnico de recuperación. No se invoca al modelo (sin consumo de créditos), no se
 *    improvisa y no se revela al cliente. La atención manual sigue operativa.
 * Los mensajes conversacionales (saludo, gracias, despedida) no dependen del conocimiento: se atienden con el nombre de
 * la empresa y la orden de no aportar datos comerciales.
 *
 * Este tipo es provisional hasta que exista `shared/knowledge.ts` (Elephant Knowledge); es compatible con su contrato.
 */
import type { KnowledgeSkipReason } from "../../shared/whatsappCloud";

export const KNOWLEDGE_STATES = ["ok", "unconfigured", "empty", "stale", "conflicting", "restricted", "unavailable", "error"] as const;
export type KnowledgeState = (typeof KNOWLEDGE_STATES)[number];

export interface KnowledgeReading {
  state: KnowledgeState;
  /** Texto para la IA (sin lo restringido). */
  block: string;
  /** Avisos internos del servicio de conocimiento: NUNCA van al modelo ni al cliente. */
  notes?: readonly string[];
  sources?: readonly string[];
}

export type KnowledgeCaution = "none" | "stale" | "conflicting";
export type KnowledgeGate = { use: true; block: string | null; caution: KnowledgeCaution } | { use: false; reason: KnowledgeSkipReason };

/** `block: null` = solo el nombre de la empresa (mensaje conversacional sin conocimiento utilizable). */
export function knowledgeGate(reading: KnowledgeReading, conversational: boolean): KnowledgeGate {
  const block = typeof reading.block === "string" ? reading.block.trim() : "";
  const usable = block.length > 0 && (reading.state === "ok" || reading.state === "stale" || reading.state === "conflicting" || reading.state === "restricted");
  if (usable) return { use: true, block: reading.block, caution: reading.state === "stale" ? "stale" : reading.state === "conflicting" ? "conflicting" : "none" };
  if (conversational) return { use: true, block: null, caution: "none" };
  switch (reading.state) {
    case "unconfigured":
      return { use: false, reason: "unconfigured" };
    case "restricted":
      return { use: false, reason: "restricted" };
    case "unavailable":
      return { use: false, reason: "unavailable" };
    case "error":
      return { use: false, reason: "error" };
    default:
      // ok / empty / stale / conflicting sin contenido
      return { use: false, reason: "empty" };
  }
}

/** Lo que ve el equipo cuando la IA no genera sugerencia por el conocimiento. Sin detalles técnicos. */
export const KNOWLEDGE_SUGGEST_NOTICE: Record<KnowledgeSkipReason, string> = {
  unconfigured: "Falta información: la empresa aún no tiene conocimiento cargado, así que la IA no prepara una respuesta comercial. Escribe tú la respuesta o añade información en «Conocimiento».",
  empty: "Falta información: el conocimiento de la empresa está vacío, así que la IA no prepara una respuesta comercial. Escribe tú la respuesta o añade información en «Conocimiento».",
  restricted: "Falta información disponible para este canal: la IA no prepara una respuesta comercial. Escribe tú la respuesta.",
  unavailable: "Ahora mismo no se puede consultar el conocimiento de la empresa, así que la IA no prepara la sugerencia. Responde tú manualmente o inténtalo de nuevo en unos minutos.",
  error: "Ahora mismo no se puede consultar el conocimiento de la empresa, así que la IA no prepara la sugerencia. Responde tú manualmente o inténtalo de nuevo en unos minutos.",
};

/** La IA no genera (ni se envía al modelo) porque el conocimiento no está disponible; lo recogen `suggest` y `autoReply`. */
export class KnowledgeBlockedError extends Error {
  constructor(readonly reason: KnowledgeSkipReason) {
    super(`knowledge_${reason}`);
    this.name = "KnowledgeBlockedError";
  }
}

export const CAUTION_RULES: Record<Exclude<KnowledgeCaution, "none">, string> = {
  stale: "Parte de la información del conocimiento puede estar desactualizada: no des importes, plazos ni condiciones como definitivos y di que el equipo los confirmará.",
  conflicting: "El conocimiento contiene datos contradictorios: no des totales, importes ni condiciones cerrados; ofrece solo lo seguro y di que el equipo lo confirmará.",
};

export const CONVERSATIONAL_RULE =
  "El último mensaje del cliente es solo conversacional (saludo, agradecimiento o despedida) y no hay conocimiento utilizable: responde con una cortesía breve, sin aportar precios, productos, horarios ni otros datos de la empresa; si el cliente pregunta algo más, indica que el equipo le responderá.";

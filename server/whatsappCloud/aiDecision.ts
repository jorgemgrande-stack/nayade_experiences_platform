/**
 * Decisión estructurada de la IA de WhatsApp: «responder» o «derivar». El modelo solo propone la decisión; quien
 * ejecuta el traspaso (marcar la conversación, avisar al equipo y escribir al cliente el aviso fijo) es el servidor.
 * Una salida que no cumple el contrato se trata como «derivar»: ante la duda, una persona.
 */
import { cleanText } from "../../shared/receptionAi";
import { WHATSAPP_LIMITS } from "../../shared/whatsappCloud";
import { toWhatsappText } from "../../shared/whatsappFormat";

export type AiDecision = { decision: "respond"; reply: string } | { decision: "handoff" };

/** Esquema JSON que se pide al modelo (salida estructurada, modo estricto). */
export const AI_DECISION_SCHEMA = {
  name: "whatsapp_decision",
  strict: true,
  schema: {
    type: "object",
    properties: {
      decision: { type: "string", enum: ["respond", "handoff"] },
      reply: { type: "string" },
    },
    required: ["decision", "reply"],
    additionalProperties: false,
  },
} as const;

/** Marca antigua del contrato anterior: si aparece dentro de una respuesta, nunca debe llegar al cliente. */
const LEGACY_MARK = "[PERSONA]";

/**
 * Lee la salida del modelo. Devuelve null si no es válida: no es JSON, no es un objeto, la decisión no es una de las
 * dos permitidas, o «responder» llega sin texto (o con la marca antigua). No interpreta el texto de la respuesta.
 */
export function parseAiDecision(raw: string | null | undefined): AiDecision | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { decision, reply } = value as { decision?: unknown; reply?: unknown };
  if (decision === "handoff") return { decision: "handoff" };
  if (decision !== "respond" || typeof reply !== "string") return null;
  const clean = cleanText(reply == null ? reply : toWhatsappText(reply), WHATSAPP_LIMITS.textMax);
  if (!clean || clean.includes(LEGACY_MARK)) return null;
  return { decision: "respond", reply: clean };
}

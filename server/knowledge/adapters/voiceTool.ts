/**
 * Herramienta de voz `consultar_conocimiento` (Vapi): contrato + función de servidor pura. La publica y la atiende Reception AI
 * (`server/receptionAi`) solo con la bandera `voice_tool` de la empresa.
 *
 * Contrato (lo que se publicaría a Vapi): { name: "consultar_conocimiento", parameters: { pregunta: string(<=200) } }.
 * - El tenant NUNCA lo da el modelo: se resuelve por el `assistantId` de la llamada (campo del servidor, no del modelo).
 *   Cualquier argumento `tenant`/`empresa` que envíe el modelo se ignora.
 * - Se exige assistantId (la guarda `belongs()` de Reception AI acepta peticiones sin él; aquí NO).
 * - Respuesta de 1 a 3 fragmentos y como mucho ~1600 caracteres (las tarifas vigentes van delante y no deben dejar sin sitio a la ficha que responde); con timeout y fallback fijo.
 */
import { z } from "zod";
import { resolveFlags, type FlagsSource } from "../flags";
import type { KnowledgeService } from "../service";

export const VOICE_KNOWLEDGE_TOOL_NAME = "consultar_conocimiento";
export const VOICE_TOOL_LIMITS = { maxChars: 1600, maxFragments: 3, timeoutMs: 1500, questionMax: 200 } as const;
export const VOICE_TOOL_FALLBACK = "No tengo ese dato; el equipo le contactará.";
/** La consulta solo tenía palabras genéricas: no se recomienda nada a ciegas ni se niega el dato. */
export const VOICE_TOOL_CLARIFY = "La consulta es demasiado general. Pide que concrete sobre qué pregunta o qué necesita resolver, y vuelve a consultar con ese dato.";

export const voiceToolContract = {
  name: VOICE_KNOWLEDGE_TOOL_NAME,
  description: "Busca en la información autorizada de la empresa la respuesta a una pregunta del cliente.",
  parameters: { type: "object", properties: { pregunta: { type: "string", maxLength: VOICE_TOOL_LIMITS.questionMax } }, required: ["pregunta"] },
} as const;

const argsSchema = z.object({ pregunta: z.string().trim().min(2).max(VOICE_TOOL_LIMITS.questionMax) }); // claves extra (tenant, empresa…) se descartan

export interface VoiceToolDeps {
  /** Banderas DE LA EMPRESA dueña del assistantId: fijas o calculadas por assistantId (nunca globales si hay lista de empresas). */
  flags: FlagsSource;
  /** Resuelve el servicio de la empresa dueña de ese assistantId; null si no es de ninguna empresa. */
  resolveTenant: (assistantId: string) => Promise<Pick<KnowledgeService, "forConsumer"> | null>;
  timeoutMs?: number;
}

/** Solo frases completas: una frase cortada puede dejar un importe, un «sin IVA» o una condición a medias. */
function wholeSentences(text: string, room: number): string {
  const head = text.slice(0, room + 1);
  const last = (re: RegExp) => Array.from(head.matchAll(re)).reduce((_, m) => m.index ?? -1, -1);
  // Fin de frase: puntuación seguida de mayúscula («aprox. sin IVA» no lo es). Si no hay ninguna, se corta entre elementos de una lista.
  let end = last(/(?<!\b(?:Sr|Sra|Dr|núm|nº|máx|mín|aprox|ej|incl))[.!?](?=\s+["«¿¡(]?[A-ZÁÉÍÓÚÑ0-9])/g);
  if (end < 0) end = last(/;(?=\s)/g);
  return end > 0 ? head.slice(0, end + 1) : "";
}

export async function runVoiceKnowledgeTool(input: { assistantId: unknown; args: unknown }, deps: VoiceToolDeps): Promise<string> {
  const assistantId = typeof input.assistantId === "string" ? input.assistantId.trim() : "";
  if (!assistantId) return VOICE_TOOL_FALLBACK;
  try {
    if (!(await resolveFlags(deps.flags, assistantId)).voice_tool) return VOICE_TOOL_FALLBACK;
  } catch {
    return VOICE_TOOL_FALLBACK;
  }
  const parsed = argsSchema.safeParse(input.args);
  if (!parsed.success) return VOICE_TOOL_FALLBACK;
  const work = (async () => {
    const svc = await deps.resolveTenant(assistantId);
    if (!svc) return VOICE_TOOL_FALLBACK;
    const r = await svc.forConsumer({ channel: "voice", assistant: "voice-tool" }, parsed.data.pregunta, { limit: VOICE_TOOL_LIMITS.maxFragments, maxChars: VOICE_TOOL_LIMITS.maxChars });
    const hits = r.retrieval?.hits ?? [];
    if (!["ok", "stale", "conflicting"].includes(r.state)) return VOICE_TOOL_FALLBACK;
    if (r.retrieval?.needsDetail) return VOICE_TOOL_CLARIFY;
    if (hits.length === 0) return VOICE_TOOL_FALLBACK;
    const parts: string[] = [];
    let used = 0;
    for (const h of hits.slice(0, VOICE_TOOL_LIMITS.maxFragments)) {
      // Una línea sin puntuación (lista, tabla) cuenta como frase: así se puede cortar sin partirla
      const text = (h.entry.answer ?? h.entry.content ?? "").replace(/([^.!?:;,\s])[ \t]*\r?\n/g, "$1;\n").replace(/\s+/g, " ").trim();
      if (!text) continue;
      const room = VOICE_TOOL_LIMITS.maxChars - used - (parts.length ? 1 : 0);
      if (room < 20) break;
      const cut = text.length > room ? wholeSentences(text, room) : text;
      if (!cut) continue;
      parts.push(cut);
      used += cut.length + (parts.length > 1 ? 1 : 0);
    }
    return parts.length ? parts.join(" ") : VOICE_TOOL_FALLBACK;
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>((res) => { timer = setTimeout(() => res(VOICE_TOOL_FALLBACK), deps.timeoutMs ?? VOICE_TOOL_LIMITS.timeoutMs); });
  try {
    return await Promise.race([work, timeout]);
  } catch {
    return VOICE_TOOL_FALLBACK;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

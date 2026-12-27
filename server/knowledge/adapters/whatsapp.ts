/**
 * Adaptador de WhatsApp AI. Con la bandeja apagada devuelve el bloque histórico de Reception envuelto en un `KnowledgeResult`
 * (mismo texto, byte a byte). Con ella encendida, pide el conocimiento al servicio común con la política del canal `whatsapp`.
 * Un fallo de Knowledge NUNCA tumba la bandeja: se devuelve el estado `error` sin bloque.
 */
import type { KnowledgeResult } from "../../../shared/knowledge";
import { resolveFlags, type FlagsSource } from "../flags";
import type { KnowledgeService } from "../service";

export interface WhatsappKnowledgeDeps {
  /** Banderas: conjunto ya resuelto o `knowledgeFlags` (se llama con `tenant`; sin tenant ⇒ apagado). */
  flags: FlagsSource;
  tenant?: string;
  /** Bloque histórico (el de `knowledge()` de runtime.ts, sin cambios). */
  legacy: () => Promise<string>;
  service: () => Pick<KnowledgeService, "forConsumer">;
}

export async function whatsappKnowledgeResult(deps: WhatsappKnowledgeDeps, query: string, opts: { lang?: string | null; limit?: number; maxChars?: number } = {}): Promise<KnowledgeResult> {
  if (!(await resolveFlags(deps.flags, deps.tenant)).whatsapp) {
    try {
      const block = await deps.legacy();
      return { state: block.trim() ? "ok" : "empty", block, notes: ["legacy"], sources: ["reception_legacy"] };
    } catch (e) {
      return { state: "error", block: "", notes: [e instanceof Error ? e.message.slice(0, 160) : "error"], sources: [] };
    }
  }
  try {
    const { state, block, notes, sources } = await deps.service().forConsumer({ channel: "whatsapp", assistant: "whatsapp-ai" }, query, opts);
    return { state, block, notes, sources };
  } catch (e) {
    return { state: "error", block: "", notes: [e instanceof Error ? e.message.slice(0, 160) : "error"], sources: [] };
  }
}

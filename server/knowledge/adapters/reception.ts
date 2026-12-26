/**
 * Adaptador de Reception AI. `buildKnowledgeBlock` (shared/receptionAi.ts) NO se modifica: su salida entra en el hash de
 * sincronización con Vapi. Con la bandeja apagada, `receptionKnowledgeBlock` devuelve exactamente `buildKnowledgeBlock(p)`.
 * Con ella encendida, las entradas (servicios, FAQ, info) salen del servicio común con la política del canal `voice`
 * y se pasan por el MISMO formateador; el negocio, el horario y el catálogo siguen viniendo de Reception.
 * La resincronización con Vapi es siempre manual: aquí no se llama a ningún proveedor.
 */
import { KNOWLEDGE_KINDS as RECEPTION_KINDS, RECEPTION_LIMITS, buildKnowledgeBlock, type KnowledgeItem } from "../../../shared/receptionAi";
import { accessDecision, type KnowledgeEntry } from "../../../shared/knowledge";
import type { KnowledgeFlags } from "../flags";
import type { KnowledgeService } from "../service";

type BlockParams = Parameters<typeof buildKnowledgeBlock>[0];

/** Entrada común -> elemento que entiende el formateador de Reception. Solo contenido descriptivo (lo dinámico se consulta). */
export function entryToReceptionItem(e: KnowledgeEntry, idx: number): KnowledgeItem {
  const kind = (RECEPTION_KINDS as readonly string[]).includes(e.kind) ? (e.kind as KnowledgeItem["kind"]) : "info";
  return {
    id: idx + 1,
    kind,
    question: (e.question ?? e.title).slice(0, RECEPTION_LIMITS.questionMax),
    answer: (e.answer ?? e.content ?? "").slice(0, RECEPTION_LIMITS.answerMax),
    sortOrder: idx,
    archived: false,
  };
}

export interface ReceptionKnowledgeDeps {
  flags: KnowledgeFlags;
  service: () => Pick<KnowledgeService, "list">;
  now?: () => number;
}

export async function receptionKnowledgeBlock(p: BlockParams, deps: ReceptionKnowledgeDeps): Promise<string> {
  if (!deps.flags.reception) return buildKnowledgeBlock(p);
  try {
    const now = (deps.now ?? Date.now)();
    const all = await deps.service().list();
    const usable = all
      .filter((e) => !e.dynamic && accessDecision(e, { channel: "voice", assistant: "reception-ai" }, now).allowed)
      .sort((a, b) => b.priority - a.priority || (Number(a.sourceRef) - Number(b.sourceRef)) || a.id.localeCompare(b.id, undefined, { numeric: true }));
    if (usable.length === 0) return buildKnowledgeBlock(p); // sin base común utilizable: se conserva lo anterior
    return buildKnowledgeBlock({ ...p, items: usable.map(entryToReceptionItem) });
  } catch {
    return buildKnowledgeBlock(p); // Knowledge caído: el prompt no cambia
  }
}

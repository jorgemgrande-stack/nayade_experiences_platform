/**
 * Adaptador de Reception AI. `buildKnowledgeBlock` (shared/receptionAi.ts) NO se modifica: su salida entra en el hash de
 * sincronización con Vapi. Con la bandeja apagada, `receptionKnowledgeBlock` devuelve exactamente `buildKnowledgeBlock(p)`.
 * Con ella encendida, las entradas (servicios, FAQ, info) salen del servicio común con la política del canal `voice`
 * y se pasan por el MISMO formateador; el negocio, el horario y el catálogo siguen viniendo de Reception.
 * La resincronización con Vapi es siempre manual: aquí no se llama a ningún proveedor.
 */
import { KNOWLEDGE_KINDS as RECEPTION_KINDS, RECEPTION_LIMITS, buildKnowledgeBlock, type KnowledgeItem } from "../../../shared/receptionAi";
import { accessDecision, type KnowledgeEntry } from "../../../shared/knowledge";
import { resolveFlags, type FlagsSource } from "../flags";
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
    flags: FlagsSource;
  /** Empresa a la que pertenece la peticion (se pasa a `flags` si es una funcion). */
  tenant?: string;
  service: () => Pick<KnowledgeService, "list">;
  /** Canal de Reception que pide el prompt: la voz y el chat de la web tienen politica de acceso distinta. */
  channel?: "voice" | "web_chat";
  now?: () => number;
}

const numericId = (id: string) => {
  const n = Number(id.replace(/^\D+/, ""));
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
};

/**
 * Orden estable: prioridad descendente; el historico (`reception_knowledge`) conserva el orden con el que llega del almacen
 * (sort_order, id), es decir, EXACTAMENTE el de Reception hoy; lo nuevo va antes, por id numerico. Con solo historico la salida
 * es la misma que la de `buildKnowledgeBlock` sobre `store.knowledge(false)`.
 */
export function orderForReception(entries: readonly KnowledgeEntry[]): KnowledgeEntry[] {
  const legacy = (e: KnowledgeEntry) => e.source === "reception_legacy";
  return entries
    .map((e, idx) => ({ e, idx }))
    .sort((a, b) => {
      if (b.e.priority !== a.e.priority) return b.e.priority - a.e.priority;
      const la = legacy(a.e), lb = legacy(b.e);
      if (la && lb) return a.idx - b.idx;
      if (la !== lb) return la ? 1 : -1;
      return numericId(a.e.id) - numericId(b.e.id) || a.idx - b.idx;
    })
    .map((x) => x.e);
}

/**
 * Bloque de conocimiento comun para el prompt de Reception, o `null` si la bandera de ESTA empresa esta apagada, si no hay
 * base comun utilizable o si Knowledge falla (el llamante conserva entonces su salida historica).
 */
export async function receptionKnowledgeBlockOrNull(p: BlockParams, deps: ReceptionKnowledgeDeps): Promise<string | null> {
  if (!(await resolveFlags(deps.flags, deps.tenant)).reception) return null;
  try {
    const now = (deps.now ?? Date.now)();
    const consumer = { channel: deps.channel ?? "voice", assistant: "reception-ai" } as const;
    const all = await deps.service().list();
    const usable = orderForReception(all.filter((e) => !e.dynamic && accessDecision(e, consumer, now).allowed));
    if (usable.length === 0) return null;
    return buildKnowledgeBlock({ ...p, items: usable.map(entryToReceptionItem) });
  } catch {
    return null;
  }
}

export async function receptionKnowledgeBlock(p: BlockParams, deps: ReceptionKnowledgeDeps): Promise<string> {
  return (await receptionKnowledgeBlockOrNull(p, deps)) ?? buildKnowledgeBlock(p);
}

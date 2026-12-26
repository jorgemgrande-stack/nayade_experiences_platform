/**
 * Adaptador PURO de Elea (asistente comercial de Big Elephant). Separa identidad/personalidad/reglas del conocimiento y
 * construye el conocimiento desde el servicio común PARA UN TENANT. No toca server/voiceElea.ts ni llama a Vapi.
 *
 * Regla de aislamiento: el conocimiento histórico de Elea (`ELEA_KNOWLEDGE`, que habla de Big Elephant) solo se emite para
 * el tenant `big-elephant`. Para cualquier otro tenant nunca se emite ni aparece «Big Elephant» procedente de ese texto.
 */
import type { KnowledgeFlags } from "../flags";
import type { KnowledgeService } from "../service";

export const ELEA_TENANT = "big-elephant";

export interface EleaIdentity {
  name: string;
  company: string;
  personality: string;
}

/** Parte de un perfil de Elea que NO es conocimiento (se conserva tal cual). */
export function eleaIdentityOf<P extends EleaIdentity & { knowledge: string }>(p: P): Omit<P, "knowledge"> {
  const { knowledge: _k, ...rest } = p;
  return rest;
}

export interface EleaKnowledgeDeps {
  flags: KnowledgeFlags;
  /** Conocimiento histórico (ELEA_KNOWLEDGE); solo se usa para big-elephant. */
  legacyKnowledge: string;
  service: () => Pick<KnowledgeService, "forConsumer">;
}

export async function eleaKnowledgeFor(tenant: string, deps: EleaKnowledgeDeps, query = "productos precios implantación contratación"): Promise<string> {
  const isOwn = tenant === ELEA_TENANT;
  if (!deps.flags.elea) return isOwn ? deps.legacyKnowledge : "";
  try {
    const r = await deps.service().forConsumer({ channel: "voice", assistant: "elea" }, query, { limit: 6, maxChars: 3000 });
    if ((r.state === "ok" || r.state === "stale" || r.state === "conflicting") && r.block) return r.block;
  } catch {
    // cae a lo anterior
  }
  return isOwn ? deps.legacyKnowledge : "";
}

/** Perfil con el conocimiento del tenant; identidad y reglas intactas. */
export async function eleaProfileFor<P extends EleaIdentity & { knowledge: string }>(tenant: string, base: P, deps: EleaKnowledgeDeps): Promise<P> {
  return { ...base, knowledge: await eleaKnowledgeFor(tenant, deps) };
}

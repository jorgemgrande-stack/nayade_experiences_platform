/**
 * Adaptador PURO de Elea (asistente comercial de Big Elephant). Separa identidad/personalidad/reglas del conocimiento y
 * construye el conocimiento desde el servicio común PARA UN TENANT. No toca server/voiceElea.ts ni llama a Vapi.
 *
 * Regla de aislamiento: el conocimiento histórico de Elea (`ELEA_KNOWLEDGE`, que habla de Big Elephant) solo se emite para
 * el tenant `big-elephant`. Para cualquier otro tenant nunca se emite ni aparece «Big Elephant» procedente de ese texto.
 */
import { knowledgeFlags, resolveFlags, type FlagsSource } from "../flags";
import type { KnowledgeService } from "../service";
import { KNOWLEDGE_TIMEOUT_MS, withTimeout } from "./timeout";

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
  /** Banderas: conjunto resuelto o funcion `(tenant)=>...`. Si se omite se usa `knowledgeFlags` (ajuste de la empresa; fail-closed). */
  flags?: FlagsSource;
  /** Conocimiento historico (ELEA_KNOWLEDGE); solo se usa para big-elephant. */
  legacyKnowledge: string;
  /** Servicio de Knowledge DE ESE TENANT (el almacen ya esta acotado a su base de datos). */
  service: () => Pick<KnowledgeService, "forConsumer">;
  timeoutMs?: number;
}

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/**
 * Conocimiento de Elea para un tenant. Guardas: tenant valido (si no, vacio), bandera DEL TENANT (apagada: comportamiento
 * historico), timeout de 1500 ms y degradacion segura (error, vacio, sin evidencia o caida: lo historico solo para
 * big-elephant; para cualquier otro tenant, vacio). Nunca llama a Vapi ni cambia las instrucciones de Elea.
 */
export async function eleaKnowledgeFor(tenant: string, deps: EleaKnowledgeDeps, query = "productos precios implantación contratación"): Promise<string> {
  const t = (tenant ?? "").trim().toLowerCase();
  if (!TENANT_RE.test(t)) return "";
  const isOwn = t === ELEA_TENANT;
  const fallback = isOwn ? deps.legacyKnowledge : "";
  if (!(await resolveFlags(deps.flags ?? knowledgeFlags, t)).elea) return fallback;
  return withTimeout(
    (async () => {
      // Este texto queda fijo en las instrucciones publicadas: nunca lleva tarifas (se consultan en la llamada)
      const r = await deps.service().forConsumer({ channel: "voice", assistant: "elea" }, query, { limit: 6, maxChars: 3000, live: false });
      return (r.state === "ok" || r.state === "stale" || r.state === "conflicting") && r.block ? r.block : fallback;
    })(),
    deps.timeoutMs ?? KNOWLEDGE_TIMEOUT_MS,
    fallback,
  );
}

/** Perfil con el conocimiento del tenant; identidad y reglas intactas. */
export async function eleaProfileFor<P extends EleaIdentity & { knowledge: string }>(tenant: string, base: P, deps: EleaKnowledgeDeps): Promise<P> {
  return { ...base, knowledge: await eleaKnowledgeFor(tenant, deps) };
}

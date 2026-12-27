/**
 * Herramienta interna de solo lectura `consultar_conocimiento` para Copilot. NO se añade al registro `COPILOT_TOOLS`
 * (Copilot sigue «Próximamente»): este módulo expone su metadato y su ejecución, y solo aparece si la bandeja `copilot`
 * está encendida. Respeta rol (admin/staff/readonly), permiso del panel, capacidad contratada y clasificación (canal `copilot`).
 */
import { z } from "zod";
import { COPILOT_CAPABILITY, COPILOT_LIMITS, type CopilotAccess } from "../../../shared/copilot";
import type { KnowledgeConsumer } from "../../../shared/knowledge";
import { resolveFlags, type FlagsSource, type KnowledgeFlagSet } from "../flags";
import type { KnowledgeService } from "../service";

export const COPILOT_KNOWLEDGE_TOOL = {
  name: "consultar_conocimiento",
  label: "Consultar conocimiento de la empresa",
  description: "Busca en el conocimiento de la empresa (FAQ, servicios, condiciones, políticas) lo que el usuario puede ver según su rol. Solo lectura.",
  permission: "crm" as const,
  capabilities: [COPILOT_CAPABILITY] as readonly string[],
  parameters: { type: "object", properties: { consulta: { type: "string", maxLength: 300 } }, required: ["consulta"], additionalProperties: false },
};

const args = z.object({ consulta: z.string().trim().min(2).max(300) });

export interface CopilotKnowledgeActor {
  role: "admin" | "staff" | "readonly" | null;
  canSeeRestricted?: boolean;
  access: CopilotAccess;
}

/** Metadato de la herramienta si la bandeja está encendida y el usuario tiene permiso + capacidad; si no, null. */
export function copilotKnowledgeToolFor(actor: CopilotKnowledgeActor, flags: KnowledgeFlagSet): typeof COPILOT_KNOWLEDGE_TOOL | null {
  if (!flags.copilot) return null;
  const t = COPILOT_KNOWLEDGE_TOOL;
  if (!actor.access.permissions.has(t.permission)) return null;
  if (!t.capabilities.some((c) => actor.access.capabilities.has(c))) return null;
  return t;
}

export async function runCopilotKnowledgeTool(rawArgs: unknown, actor: CopilotKnowledgeActor, deps: { flags: FlagsSource; tenant?: string; service: () => Pick<KnowledgeService, "forConsumer"> }): Promise<Record<string, unknown>> {
  if (!copilotKnowledgeToolFor(actor, await resolveFlags(deps.flags, deps.tenant))) return { estado: "no_disponible", nota: "Herramienta no disponible para este usuario." };
  const p = args.safeParse(rawArgs);
  if (!p.success) return { estado: "parametros_no_validos", nota: "Indica la consulta (2 a 300 caracteres)." };
  const consumer: KnowledgeConsumer = { channel: "copilot", role: actor.role, canSeeRestricted: actor.role === "admin" && !!actor.canSeeRestricted, assistant: "copilot" };
  const r = await deps.service().forConsumer(consumer, p.data.consulta, { limit: 5, maxChars: COPILOT_LIMITS.toolResultMax });
  return { estado: r.state, conocimiento: r.block, fuentes: r.sources, notas: r.notes };
}

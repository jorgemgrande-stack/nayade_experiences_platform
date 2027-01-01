/**
 * La guía que aplica un asistente de la empresa en curso. La base de datos la resuelve el almacén.
 * `strict` (al escribir en un proveedor): un fallo de lectura NO equivale a «sin guía» —la retiraría diciendo éxito—.
 */
import type { GuideAssistant } from "../../shared/knowledgeGuide";

export async function activeGuide(assistant: GuideAssistant, strict = false): Promise<string | null> {
  try {
    const [{ GuideService }, { TenantDbKnowledgeStore }] = await Promise.all([import("./guide"), import("./store")]);
    return await new GuideService(new TenantDbKnowledgeStore()).activeGuide(assistant);
  } catch (e) {
    if (!strict || (e as Error)?.message === "Base de datos no disponible") return null;
    throw e;
  }
}

/**
 * La guía que aplica un asistente de la empresa en curso. La base de datos la resuelve el almacén.
 * `strict` (al escribir en un proveedor): un fallo de lectura NO equivale a «sin guía» —la retiraría diciendo éxito—.
 */
import type { GuideAssistant } from "../../shared/knowledgeGuide";

/** Una base colgada no retrasa la respuesta a un cliente. */
const READ_TIMEOUT_MS = 4000;

export async function activeGuide(assistant: GuideAssistant, strict = false): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const [{ GuideService }, { TenantDbKnowledgeStore }] = await Promise.all([import("./guide"), import("./store")]);
    const read = new GuideService(new TenantDbKnowledgeStore()).activeGuide(assistant);
    if (strict) return await read;
    read.catch(() => undefined);
    return await Promise.race([read, new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS); })]);
  } catch (e) {
    if (!strict || (e as Error)?.message === "Base de datos no disponible") return null;
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

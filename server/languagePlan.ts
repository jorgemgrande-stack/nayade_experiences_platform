/** Límite de idiomas del plan de la empresa en curso, decidido en el servidor con sus licencias por capacidad. */
import { getCapabilityAccess } from "./_core/capabilities/access";
import { maxLanguages, MULTILANG_CAPABILITY } from "../shared/languagePlan";

/** Máximo de idiomas (el principal incluido), o null si no se aplican licencias. Si no puede comprobarse, lanza. */
export async function languageLimit(): Promise<number | null> {
  const access = getCapabilityAccess();
  if (!access.enforcing()) return null;
  return maxLanguages((await access.check(MULTILANG_CAPABILITY, { write: true })).allowed);
}

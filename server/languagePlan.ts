/** Límite de idiomas de la empresa en curso, decidido en el servidor: plan (licencias) y, si lo hay, su contrato. */
import { getCapabilityAccess } from "./_core/capabilities/access";
import { getQuotaExceptionAccess } from "./_core/erm/exceptionAccess";
import { LANGUAGES_METRIC, maxLanguages, MULTILANG_CAPABILITY } from "../shared/languagePlan";

export interface LanguageAllowance {
  /** Máximo de idiomas (el principal incluido); null si no se aplican licencias. */
  maxLocales: number | null;
  /** «contract»: ampliado o fijado para esta empresa (contrato o extensión); «plan»: el de su plan. */
  source: "plan" | "contract";
}

/** Si no pueden comprobarse las licencias, lanza (falla cerrado). */
export async function languageAllowance(): Promise<LanguageAllowance> {
  const access = getCapabilityAccess();
  if (!access.enforcing()) return { maxLocales: null, source: "plan" };
  const base = maxLanguages((await access.check(MULTILANG_CAPABILITY, { write: true })).allowed);
  // Contrato (Enterprise) o extensión «Idioma adicional»: excepción de cuota concedida por Big Elephant
  const own = await getQuotaExceptionAccess()?.active(LANGUAGES_METRIC);
  return own && typeof own.newLimit === "number" && own.newLimit > 0 ? { maxLocales: own.newLimit, source: "contract" } : { maxLocales: base, source: "plan" };
}

export async function languageLimit(): Promise<number | null> {
  return (await languageAllowance()).maxLocales;
}

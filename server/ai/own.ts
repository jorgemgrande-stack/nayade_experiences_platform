/** «Tu propia IA»: la clave de la empresa solo manda si tiene contratado ese producto (capacidad `ai-own-key`). */
import { AI_OWN_CAPABILITY } from "../../shared/aiCredits";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { resolveAiProvider, type AiProviderConfig } from "./provider";

export async function ownAiLicensed(): Promise<boolean> {
  try {
    const access = getCapabilityAccess();
    if (!access.enforcing()) return true;
    const now = access.currentTime();
    return ((await access.grants()) ?? []).some((g) => g.capabilityId === AI_OWN_CAPABILITY && g.status !== "cancelled" && g.status !== "contracted" && (g.validUntil === null || g.validUntil > now));
  } catch {
    // Licencias ilegibles: la clave es de la empresa y el coste también; no se le quita
    return true;
  }
}

/** Proveedor de la petición, ya con la licencia comprobada. */
export async function licensedAiProvider(): Promise<AiProviderConfig | null> {
  const p = resolveAiProvider();
  return p?.source === "tenant" && !(await ownAiLicensed()) ? resolveAiProvider({ ignoreOwn: true }) : p;
}

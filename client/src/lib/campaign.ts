/**
 * Campaña de la visita (utm_*) para los enlaces con «conservar la campaña» (CAP-24).
 *
 * Se usa la de la dirección actual. Para que sobreviva a cambiar de página dentro de la web se recuerda en la sesión del
 * navegador (sessionStorage, no cookie), y SOLO si la persona ha permitido cookies de analítica o de publicidad: sin ese
 * permiso solo vale la dirección que se está viendo. Se borra al cerrar la pestaña o al retirar el permiso.
 */
import { campaignParams } from "@shared/studio/campaignLink";
import { readGranted } from "@/lib/consent";

const KEY = "be_campaign";

const hasCampaign = (search: string) => Object.keys(campaignParams(search)).length > 0;

function stored(): string {
  try {
    return sessionStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

/** Guarda la campaña de la dirección actual para el resto de la visita, si hay permiso. Sin permiso, olvida la guardada. */
export function rememberCampaign(): void {
  if (typeof window === "undefined") return;
  try {
    const g = readGranted();
    if (!g.analytics && !g.marketing) return void sessionStorage.removeItem(KEY);
    if (hasCampaign(window.location.search)) sessionStorage.setItem(KEY, window.location.search);
  } catch {
    /* almacenamiento bloqueado: solo vale la dirección actual */
  }
}

/** Cadena de consulta con la campaña vigente: la de la dirección actual o, si no hay, la recordada de la sesión. */
export function campaignSearch(): string {
  if (typeof window === "undefined") return "";
  if (hasCampaign(window.location.search)) return window.location.search;
  const g = readGranted();
  return g.analytics || g.marketing ? stored() : "";
}

/**
 * Plan del desvío de Zadarma hacia Vapi para UNA empresa (solo lectura: no envía nada a Zadarma ni a Vapi).
 * Une el adaptador Zadarma (formato `+NÚMERO@sip.vapi.ai`) con la titularidad de Phone: el destino solo se calcula si el número
 * figura entre los números sincronizados y vigentes de la cuenta de telefonía de ESTA empresa. Falla cerrado: sin lista fiable,
 * no hay destino. El desvío real lo aplica Jorge presente (la escritura de Phone sigue protegida).
 */
import { numberBelongsToTenant, zadarmaRedirectionFor, zadarmaVirtualNumber, type ZadarmaRedirection } from "./voiceZadarmaAdapter";

export type ZadarmaRoutePlan =
  | { ok: true; virtualNumber: string; destination: string; redirection: ZadarmaRedirection; applied: false }
  | { ok: false; reason: "invalid_number" | "not_owned" | "numbers_unavailable"; message: string };

export interface ZadarmaRouteDeps { ownNumbers: () => Promise<string[]> }

export async function planZadarmaRoute(virtualNumber: string | null | undefined, deps: ZadarmaRouteDeps, condition: "always" | "noanswer" = "always"): Promise<ZadarmaRoutePlan> {
  const n = zadarmaVirtualNumber(virtualNumber);
  if (!n) return { ok: false, reason: "invalid_number", message: "Indica el número virtual en formato internacional con «+» (por ejemplo +34…)." };
  let own: string[];
  try { own = await deps.ownNumbers(); }
  catch { return { ok: false, reason: "numbers_unavailable", message: "No se ha podido comprobar la titularidad del número: no se calcula ningún destino." }; }
  if (!numberBelongsToTenant(n, own)) return { ok: false, reason: "not_owned", message: "Ese número no figura entre los de la cuenta de telefonía de tu empresa. Sincroniza tus números en Teléfono o usa uno propio." };
  const redirection = zadarmaRedirectionFor(n, condition)!;
  return { ok: true, virtualNumber: n, destination: redirection.destination, redirection, applied: false };
}

/** Lista real de la empresa en curso (Phone, solo lectura). Cualquier fallo se trata como «no disponible». */
export async function defaultOwnNumbers(): Promise<string[]> {
  const { zadarmaDeps } = await import("./zadarma/runtime");
  const { companyNumbers } = await import("./zadarma/numbers");
  return companyNumbers(zadarmaDeps());
}

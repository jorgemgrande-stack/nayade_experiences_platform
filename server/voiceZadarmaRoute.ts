/**
 * Plan del desvío de Zadarma hacia Vapi para UNA empresa (solo lectura: no envía nada a Zadarma ni a Vapi).
 * Une el adaptador Zadarma (formato `+NÚMERO@sip.vapi.ai`) con la titularidad de Phone: el destino solo se calcula si el número
 * figura entre los números sincronizados y vigentes de la cuenta de telefonía de ESTA empresa. Falla cerrado: sin lista fiable,
 * no hay destino. El desvío real lo aplica Jorge presente (la escritura de Phone sigue protegida).
 */
import type { VapiDestinationResult } from "./zadarma/vapiDestination";
import { zadarmaRedirectionFor, zadarmaVirtualNumber, type ZadarmaRedirection } from "./voiceZadarmaAdapter";

export type ZadarmaRoutePlan =
  | { ok: true; virtualNumber: string; destination: string; redirection: ZadarmaRedirection; applied: false }
  | { ok: false; reason: "invalid_number" | "not_owned" | "numbers_unavailable"; message: string };

/** `destinationFor` es `vapiDestinationForCompany` de Phone con los deps de la empresa en curso: la ÚNICA comprobación de titularidad. */
export interface ZadarmaRouteDeps { destinationFor: (virtualNumber: string) => Promise<VapiDestinationResult> }

export async function planZadarmaRoute(virtualNumber: string | null | undefined, deps: ZadarmaRouteDeps, condition: "always" | "noanswer" = "always"): Promise<ZadarmaRoutePlan> {
  const n = zadarmaVirtualNumber(virtualNumber);
  if (!n) return { ok: false, reason: "invalid_number", message: "Indica el número virtual en formato internacional con «+» (por ejemplo +34…)." };
  let r: VapiDestinationResult;
  try { r = await deps.destinationFor(n); }
  catch { return { ok: false, reason: "numbers_unavailable", message: "No se ha podido comprobar la titularidad del número: no se calcula ningún destino." }; }
  if (!r.ok) return r.reason === "invalid_number"
    ? { ok: false, reason: "invalid_number", message: "Indica el número virtual en formato internacional con «+» (por ejemplo +34…)." }
    : { ok: false, reason: "not_owned", message: "Ese número no figura entre los de la cuenta de telefonía de tu empresa. Sincroniza tus números en Teléfono o usa uno propio." };
  const redirection = zadarmaRedirectionFor(n, condition)!;
  return { ok: true, virtualNumber: n, destination: redirection.destination, redirection, applied: false };
}

/** Titularidad real de la empresa en curso (Phone, solo lectura). El destino no se registra ni se muestra fuera del panel. */
export async function defaultDestinationFor(virtualNumber: string): Promise<VapiDestinationResult> {
  const { zadarmaDeps } = await import("./zadarma/runtime");
  const { vapiDestinationForCompany } = await import("./zadarma/vapiDestination");
  return vapiDestinationForCompany(zadarmaDeps(), virtualNumber);
}

/**
 * vapiDestination.ts — destino SIP del desvío hacia el asistente de Vapi de ESTA empresa, solo lectura (no llama a Zadarma ni a Vapi).
 * Une la titularidad de números de Phone (`numbers.ts`) con el formato que admite Zadarma (`voiceZadarmaAdapter.ts`, de Reception AI).
 * Un número que no figura entre los de la cuenta de la empresa NUNCA produce destino. El destino resultante es secreto: quien lo use
 * no debe registrarlo ni mostrarlo fuera del panel.
 */
import type { ZadarmaDeps } from "./deps";
import { numberBelongsToCompany } from "./numbers";
import { zadarmaDestinationFor, zadarmaVirtualNumber } from "../voiceZadarmaAdapter";

export type VapiDestinationResult =
  | { ok: true; destination: string }
  | { ok: false; reason: "invalid_number" | "not_company_number" };

export async function vapiDestinationForCompany(d: ZadarmaDeps, virtualNumber: string | null | undefined): Promise<VapiDestinationResult> {
  if (!zadarmaVirtualNumber(virtualNumber)) return { ok: false, reason: "invalid_number" };
  if (!(await numberBelongsToCompany(d, virtualNumber as string))) return { ok: false, reason: "not_company_number" };
  const destination = zadarmaDestinationFor(virtualNumber);
  return destination ? { ok: true, destination } : { ok: false, reason: "invalid_number" };
}

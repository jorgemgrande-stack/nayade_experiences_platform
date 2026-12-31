/**
 * «Llamadas IA» y Recepcionista IA guardan la misma llamada en sitios distintos. Lo que la recepcionista recoge (solicitud,
 * nombre y teléfono de contacto) completa la ficha de la llamada: sin esto salía «Sin número» y «Con solicitud creada 0»,
 * y «Crear solicitud» desde la ficha habría duplicado la que ya existía. Solo rellena huecos; nunca pisa un dato.
 */
import { isMultiTenant } from "../_core/tenant";
import { legacyPool } from "../_core/legacyDb";
import { receptionLicensed, receptionService } from "./runtime";

export async function fillCallFromReception(vapiCallId: string): Promise<void> {
  try {
    if (!isMultiTenant() || !(await receptionLicensed(false))) return;
    const c = await receptionService().callContact(vapiCallId);
    if (!c || !(c.leadId || c.name || c.phone || c.email)) return;
    await legacyPool().execute(
      "UPDATE vapi_calls SET linkedLeadId = COALESCE(linkedLeadId, ?), customerName = COALESCE(customerName, ?), phoneNumber = COALESCE(phoneNumber, ?), customerEmail = COALESCE(customerEmail, ?) WHERE vapiCallId = ?",
      [c.leadId, c.name, c.phone, c.email, vapiCallId],
    );
  } catch (e) {
    // Sin las tablas de la recepcionista u otro fallo: la llamada se guarda como siempre
    if (!(e instanceof Error && e.name === "ReceptionNotInstalled")) {
      console.warn(JSON.stringify({ ctx: "ReceptionAI", event: "call_fill_error", error: e instanceof Error ? e.message.slice(0, 200) : "error" }));
    }
  }
}

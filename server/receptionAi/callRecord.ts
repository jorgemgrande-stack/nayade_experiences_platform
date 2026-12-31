/**
 * «Llamadas IA» y Recepcionista IA guardan la misma llamada en sitios distintos: sin unirlas salía «Sin número» y «Con
 * solicitud creada 0», y «Crear solicitud» desde la ficha habría duplicado la que ya existía.
 *
 * En la ficha solo se escribe el enlace a la solicitud. El teléfono, nombre y correo que dictó el cliente se añaden al
 * consultarla, sin guardarlos: el número de la ficha es el del llamante (con él se empareja la llamada en Phone) y lo
 * dictado puede no estar confirmado todavía.
 */
import { isMultiTenant } from "../_core/tenant";
import { legacyPool } from "../_core/legacyDb";
import { receptionLicensed, receptionService } from "./runtime";

async function receptionReady(): Promise<boolean> {
  return isMultiTenant() && (await receptionLicensed(false));
}

/** Sin las tablas de la recepcionista u otro fallo, la llamada se guarda y se muestra como siempre. */
function warn(event: string, e: unknown) {
  if (e instanceof Error && e.name === "ReceptionNotInstalled") return;
  console.warn(JSON.stringify({ ctx: "ReceptionAI", event, error: e instanceof Error ? e.message.slice(0, 200) : "error" }));
}

export async function linkReceptionLead(vapiCallId: string): Promise<void> {
  try {
    if (!(await receptionReady())) return;
    const c = await receptionService().callContact(vapiCallId);
    if (!c?.leadId) return;
    await legacyPool().execute("UPDATE vapi_calls SET linkedLeadId = COALESCE(linkedLeadId, ?) WHERE vapiCallId = ?", [c.leadId, vapiCallId]);
  } catch (e) {
    warn("call_link_error", e);
  }
}

type CallView = { vapiCallId: string; phoneNumber: string | null; customerName: string | null; customerEmail: string | null };

/** Completa para la pantalla los huecos de contacto con lo que recogió la recepcionista. */
export async function withReceptionContact<T extends CallView>(rows: T[]): Promise<T[]> {
  try {
    if (!rows.some((r) => !r.phoneNumber || !r.customerName) || !(await receptionReady())) return rows;
    return await Promise.all(
      rows.map(async (r) => {
        if (r.phoneNumber && r.customerName) return r;
        const c = await receptionService().callContact(r.vapiCallId);
        if (!c) return r;
        return { ...r, phoneNumber: r.phoneNumber ?? c.phone, customerName: r.customerName ?? c.name, customerEmail: r.customerEmail ?? c.email };
      }),
    );
  } catch (e) {
    warn("call_contact_error", e);
    return rows;
  }
}

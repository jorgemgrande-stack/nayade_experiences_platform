import { meteredFetch } from "./_core/externalMetering";
import { integrationEnv } from "./_core/tenantConfig";
import { companyName } from "./tenantBrand";
/**
 * GoHighLevel CRM Integration Helper
 * Crea/actualiza contactos en GHL cuando se genera un lead en la plataforma.
 *
 * API: POST https://services.leadconnectorhq.com/contacts/
 * Auth: Bearer Token (Private Integration Token de Sub-Account)
 * Docs: https://marketplace.gohighlevel.com/docs/ghl/contacts/create-contact
 */

const GHL_API_URL = "https://services.leadconnectorhq.com";
const GHL_API_VERSION = "2021-07-28";

/** Log estructurado para operaciones GHL — visible y trazable en producción */
function ghlLog(
  level: "info" | "warn" | "error",
  op: string,
  msg: string,
  ctx?: {
    leadId?: number | string;
    contactId?: string;
    email?: string;
    phone?: string;
    httpStatus?: number;
    errorBody?: string;
    stack?: string;
    url?: string; // admitido pero no se registra: la URL del webhook puede llevar credenciales
  }
) {
  const entry = {
    ts: new Date().toISOString(),
    context: "GHL",
    op,
    msg,
    ...(ctx?.leadId    !== undefined && { leadId: ctx.leadId }),
    ...(ctx?.contactId !== undefined && { contactId: ctx.contactId }),
    ...(ctx?.email     !== undefined && { email: ctx.email }),
    ...(ctx?.phone     !== undefined && { phone: ctx.phone }),
    ...(ctx?.httpStatus !== undefined && { httpStatus: ctx.httpStatus }),
    ...(ctx?.errorBody !== undefined && { errorBody: ctx.errorBody?.slice(0, 300) }),
    ...(ctx?.stack     !== undefined && { stack: ctx.stack }),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn")  console.warn(line);
  else                        console.log(line);
}

/** Prueba gratuita: la integración con GHL no está disponible (server/trialRestrictions.ts). */
export async function ghlBlockedInTrial(op: string): Promise<boolean> {
  const { integrationAllowedNow } = await import("./trialRestrictions");
  if (await integrationAllowedNow("ghl")) return false;
  ghlLog("warn", op, "Integración GHL no disponible durante la prueba gratuita — omitida");
  return true;
}

export interface GHLContactPayload {
  name: string;
  email?: string;
  phone?: string;
  companyName?: string;
  /** Ignorado en el POST — el source enviado a GHL siempre es "Nayade Web" */
  source?: string;
  tags?: string[];
  /** Mensaje / notas del lead — se guarda como nota en el contacto */
  notes?: string;
}

/**
 * Crea o actualiza un contacto en GoHighLevel.
 * Usa el endpoint POST /contacts/ que hace upsert por email/teléfono.
 *
 * Retorna el contactId de GHL si tiene éxito, o null si falla (sin lanzar error,
 * para no bloquear el flujo principal de la plataforma).
 */
/**
 * Verifica que las credenciales de GHL son válidas haciendo una llamada de prueba.
 * Retorna { ok: true } o { ok: false, error: string }.
 */
export async function testGHLConnection(
  apiKey: string,
  locationId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const response = await meteredFetch("ghl",
      `${GHL_API_URL}/locations/${locationId}`,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Version: GHL_API_VERSION,
          Accept: "application/json",
        },
      }
    );
    if (response.ok) return { ok: true };
    const text = await response.text();
    return { ok: false, error: `HTTP ${response.status}: ${text.slice(0, 120)}` };
  } catch (err: any) {
    ghlLog("error", "test_connection", "Excepción al verificar credenciales GHL", { stack: err?.stack });
    return { ok: false, error: err.message ?? "Error de red" };
  }
}

export async function createGHLContact(
  payload: GHLContactPayload,
  overrideCredentials?: { apiKey: string; locationId: string }
): Promise<string | null> {
  const apiKey = overrideCredentials?.apiKey ?? integrationEnv("GHL_API_KEY");
  const locationId = overrideCredentials?.locationId ?? integrationEnv("GHL_LOCATION_ID");

  if (!apiKey || !locationId) {
    ghlLog("warn", "create_contact", "Credenciales GHL no configuradas — integración omitida");
    return null;
  }
  if (await ghlBlockedInTrial("create_contact")) return null;

  try {
    // GHL POST /contacts/ — solo campos estándar.
    // NO incluir customFields en el POST: si la key no existe en la location GHL
    // devuelve 400/422 y el contacto NO se crea (ni tags ni nada).
    const body: Record<string, unknown> = {
      locationId,
      name: payload.name,
      source: `${companyName()} Web`,
    };

    if (payload.email) body.email = payload.email;
    if (payload.phone) body.phone = payload.phone;
    if (payload.companyName) body.companyName = payload.companyName;
    if (payload.tags && payload.tags.length > 0) body.tags = payload.tags;

    const response = await meteredFetch("ghl", `${GHL_API_URL}/contacts/`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Version": GHL_API_VERSION,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text();

      // GHL devuelve 400 cuando el location no permite contactos duplicados.
      // La respuesta incluye meta.contactId con el ID del contacto existente —
      // lo tratamos como upsert exitoso para añadir la nota igualmente.
      if (response.status === 400) {
        try {
          const errJson = JSON.parse(errorText) as { meta?: { contactId?: string } };
          const existingId = errJson?.meta?.contactId ?? null;
          if (existingId) {
            ghlLog("info", "create_contact", "Contacto duplicado — reutilizando ID existente", {
              contactId: existingId, email: payload.email,
            });
            if (payload.notes) await addGHLNote(existingId, payload.notes, apiKey);
            return existingId;
          }
        } catch { /* JSON inválido — caer al error genérico */ }
      }

      ghlLog("error", "create_contact", "Error HTTP al crear contacto en GHL", {
        email: payload.email, httpStatus: response.status, errorBody: errorText,
      });
      return null;
    }

    const data = await response.json() as { contact?: { id?: string } };
    const contactId = data?.contact?.id ?? null;

    if (contactId && payload.notes) {
      await addGHLNote(contactId, payload.notes, apiKey);
    }

    ghlLog("info", "create_contact", "Contacto creado/actualizado en GHL", {
      contactId: contactId ?? undefined, email: payload.email,
    });
    return contactId;
  } catch (err: any) {
    ghlLog("error", "create_contact", "Excepción inesperada al crear contacto en GHL", {
      email: payload.email, stack: err?.stack,
    });
    return null;
  }
}

/**
 * Actualiza campos de un contacto GHL existente.
 * customFields: array de { key, field_value } donde key es el nombre del campo
 * personalizado definido en GHL (ej: "nayade_quote_url").
 * tags: tags a añadir/reemplazar (opcional).
 */
export async function updateGHLContact(
  contactId: string,
  fields: {
    customFields?: Array<{ key: string; field_value: string }>;
    tags?: string[];
    notes?: string;
  },
  overrideCredentials?: { apiKey: string; locationId: string }
): Promise<boolean> {
  const apiKey = overrideCredentials?.apiKey ?? integrationEnv("GHL_API_KEY");
  if (!apiKey) {
    ghlLog("warn", "update_contact", "Credenciales GHL no configuradas — update omitido", { contactId });
    return false;
  }
  if (await ghlBlockedInTrial("update_contact")) return false;

  try {
    let ok = true;
    // 1. Custom fields (sin tags) — puede fallar con 422 si el campo no existe en GHL
    if (fields.customFields?.length) {
      const cfResponse = await meteredFetch("ghl", `${GHL_API_URL}/contacts/${contactId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Authorization": `Bearer ${apiKey}`,
          "Version": GHL_API_VERSION,
        },
        body: JSON.stringify({ customFields: fields.customFields }),
      });
      if (!cfResponse.ok) {
        const errorText = await cfResponse.text();
        ghlLog("warn", "update_contact_cf", "Error HTTP al actualizar customFields en GHL (422 si campo no existe)", {
          contactId, httpStatus: cfResponse.status, errorBody: errorText,
        });
        // No retornar — continuar con tags y notas igualmente
      }
    }

    // 2. Tags — llamada separada para que no dependa del éxito de customFields
    if (fields.tags?.length) {
      const tagsResponse = await meteredFetch("ghl", `${GHL_API_URL}/contacts/${contactId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "Authorization": `Bearer ${apiKey}`,
          "Version": GHL_API_VERSION,
        },
        body: JSON.stringify({ tags: fields.tags }),
      });
      if (!tagsResponse.ok) {
        ok = false;
        const errorText = await tagsResponse.text();
        ghlLog("warn", "update_contact_tags", "Error HTTP al actualizar tags en GHL", {
          contactId, httpStatus: tagsResponse.status, errorBody: errorText,
        });
      } else {
        ghlLog("info", "update_contact_tags", "Tags GHL actualizados correctamente", { contactId });
      }
    }

    if (fields.notes) await addGHLNote(contactId, fields.notes, apiKey);

    ghlLog("info", "update_contact", "Contacto GHL actualizado correctamente", { contactId });
    return ok;
  } catch (err: any) {
    ghlLog("error", "update_contact", "Excepción al actualizar contacto GHL", {
      contactId, stack: err?.stack,
    });
    return false;
  }
}

/**
 * Añade una nota a un contacto existente en GHL.
 */
async function addGHLNote(contactId: string, body: string, apiKey: string): Promise<void> {
  try {
    const response = await meteredFetch("ghl", `${GHL_API_URL}/contacts/${contactId}/notes`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Authorization": `Bearer ${apiKey}`,
        "Version": GHL_API_VERSION,
      },
      body: JSON.stringify({ body }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      ghlLog("warn", "add_note", "No se pudo añadir nota al contacto GHL", {
        contactId, httpStatus: response.status, errorBody: errorText,
      });
    }
  } catch (err: any) {
    ghlLog("warn", "add_note", "Excepción al añadir nota al contacto GHL", {
      contactId, stack: err?.stack,
    });
  }
}

/**
 * Actualiza el contacto GHL de un lead con la URL del presupuesto y/o factura.
 * Fire-and-forget — no lanza excepciones. La promesa (opcional) dice si GHL aceptó la actualización.
 */
export function syncLeadUrlsToGHL(params: {
  ghlContactId: string | null | undefined;
  quoteUrl?: string | null;
  invoiceUrl?: string | null;
  quoteNumber?: string | null;
  invoiceNumber?: string | null;
  email?: string | null;
  phone?: string | null;
  credentials?: { apiKey: string; locationId: string };
}): Promise<boolean> {
  if (!params.ghlContactId || (!params.quoteUrl && !params.invoiceUrl)) return Promise.resolve(true);

  // customFields: el campo debe existir en GHL para que el PUT tenga efecto.
  // Si no existe devuelve 422 (se loguea como warn) pero tags y notas siguen.
  const customFields: Array<{ key: string; field_value: string }> = [];
  if (params.quoteUrl)   customFields.push({ key: "presupuesto_url",    field_value: params.quoteUrl });
  if (params.invoiceUrl) customFields.push({ key: "nayade_invoice_url", field_value: params.invoiceUrl });

  const noteParts: string[] = [];
  if (params.quoteUrl   && params.quoteNumber)   noteParts.push(`Presupuesto ${params.quoteNumber}: ${params.quoteUrl}`);
  if (params.invoiceUrl && params.invoiceNumber) noteParts.push(`Factura ${params.invoiceNumber}: ${params.invoiceUrl}`);
  const notes = noteParts.length ? noteParts.join("\n") : undefined;

  // Tag presupuesto_listo: se envía siempre que haya quoteUrl, independientemente
  // de si el custom field presupuesto_url existe o no en GHL.
  const tags = params.quoteUrl ? ["presupuesto_listo"] : undefined;

  return (async () => {
    try {
      return await updateGHLContact(
        params.ghlContactId!,
        { customFields, notes, tags },
        params.credentials,
      );
    } catch (err: any) {
      ghlLog("error", "sync_lead_urls", "Error sincronizando URLs al contacto GHL", {
        contactId: params.ghlContactId!, stack: err?.stack,
      });
      return false;
    }
  })();
}

/**
 * Mapea el source de la plataforma a un tag de GHL y etiqueta el origen.
 */
export function getGHLTagsFromSource(source: string): string[] {
  const tagMap: Record<string, string[]> = {
    web_experiencia: ["Lead Web", "Experiencia"],
    landing_presupuesto: ["Lead Web", "Presupuesto"],
    landing_colegios: ["Lead Web", "Colegios", "Escolar"],
    web_contacto: ["Lead Web", "Formulario Contacto"],
    tpv: ["Lead TPV", "Venta Presencial"],
    reserva_online: ["Lead Web", "Reserva Online"],
    cupon: ["Lead Web", "Cupón"],
    presupuesto_directo: ["Lead Directo", "Presupuesto"],
    crm_manual: ["Lead Directo", "CRM Manual"],
    propuesta_ia: ["Lead Directo", "Propuesta IA"],
  };
  return tagMap[source] ?? ["Lead Web"];
}

/**
 * Dispara un webhook trigger de GHL (workflow automation).
 * Se usa para notificar a GHL de eventos relevantes (nuevo lead, reserva confirmada, etc.)
 * y activar los workflows configurados en GHL.
 * Fire-and-forget — devuelve false si falla sin lanzar excepción.
 */
export async function triggerGHLWorkflow(
  webhookUrl: string,
  payload: Record<string, unknown>,
): Promise<boolean> {
  if (await ghlBlockedInTrial("trigger_workflow")) return false;
  try {
    const response = await meteredFetch("ghl", webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errorText = await response.text();
      ghlLog("error", "trigger_workflow", "Error al disparar webhook trigger de GHL", {
        url: webhookUrl, httpStatus: response.status, errorBody: errorText,
      });
      return false;
    }
    ghlLog("info", "trigger_workflow", "Webhook trigger GHL disparado correctamente", { url: webhookUrl });
    return true;
  } catch (err: any) {
    ghlLog("error", "trigger_workflow", "Excepción al disparar webhook trigger de GHL", {
      url: webhookUrl, stack: err?.stack,
    });
    return false;
  }
}

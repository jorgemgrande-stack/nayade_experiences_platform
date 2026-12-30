/**
 * VAPI Webhook Receiver — POST /api/vapi/webhook
 *
 * Recibe llamadas del asistente de voz VAPI, crea el lead con
 * source="vapi_llamada" y genera un presupuesto borrador, devolviendo
 * su URL pública en la misma respuesta (procesamiento síncrono).
 *
 * Respuesta siempre HTTP 200:
 *   { ok: true,  event: "contact_created", presupuesto_url: "https://..." }
 *   { ok: false, error: "..." }
 *
 * Secreto opcional: variable VAPI_WEBHOOK_SECRET (header x-vapi-secret o ?secret=).
 */
import express from "express";
import { customerNumber } from "../shared/receptionAi";
import { isAssistantRequest } from "./voiceElaPhone";
import { companyName } from "./tenantBrand";
import { eq, sql } from "drizzle-orm";
import { claimEndOfCallMetering } from "./vapiEvents";
import { randomBytes } from "crypto";
import { quotes, ghlWebhookLogs, vapiCalls } from "../drizzle/schema";
import { createLead } from "./db";
import { generateDocumentNumber } from "./documentNumbers";
import { extractFromTranscript } from "./routers/vapiCalls";
import { legacyDb, legacyPool } from "./_core/legacyDb";
import { integrationEnv } from "./_core/tenantConfig";
import { isMultiTenant } from "./_core/tenant";
import { checkWebhookSecret, webhookSecretMatches } from "./_core/webhookSecret";
import { placeholderEmail } from "../shared/placeholderEmail";
import { recordSync } from "./_core/credentials/health";
import { publicBaseUrl } from "./_core/productIdentity";
import { meterVoiceCall } from "./_core/externalMetering";
import { installReceptionTools, recordReceptionCallReport } from "./receptionAi/vapiTools";
import { configuredVapiWebhookSecret } from "./vapiCredentialsSource";
import { persistedTranscript, scrubVapiPayload } from "./vapiPrivacy";
import { classifyVapiFailure, reportVapiIncident } from "./vapiIncidents";
import { recordLinkForCall, syncAiFollowup } from "./voiceCallLinkDb";
import { claimWebhookEvent, completeWebhookClaim, payloadFingerprint, readWebhookClaim, releaseWebhookClaim, webhookClaimKey } from "./webhookClaim";

const _pool = legacyPool();
const _db = legacyDb();

const VAPI_BASE_URL = "https://api.vapi.ai";

/** Números de la centralita de la empresa en curso (solo lectura); sin centralita, ninguno. */
async function companyNumbers(): Promise<string[] | undefined> {
  try {
    const { TenantDbZadarmaStore } = await import("./zadarma/store");
    return (await new TenantDbZadarmaStore().numbers()).map((n) => n.e164);
  } catch {
    return undefined;
  }
}

// Extrae datos de llamada de forma defensiva desde el payload de Vapi
export function extractCallData(payload: any): {
  vapiCallId: string | null;
  assistantId: string | null;
  phoneNumber: string | null;
  customerName: string | null;
  customerEmail: string | null;
  startedAt: Date | null;
  endedAt: Date | null;
  durationSeconds: number | null;
  status: string | null;
  endedReason: string | null;
  recordingUrl: string | null;
  transcript: string | null;
  summary: string | null;
  structuredData: any;
} {
  // Vapi puede enviar el payload con o sin wrapper "message"
  const msg = payload.message ?? payload;
  const call = msg.call ?? payload.call ?? {};

  const vapiCallId = call.id ?? msg.callId ?? payload.callId ?? null;
  const assistantId = call.assistantId ?? msg.assistantId ?? null;
  const phoneNumber = call.customer?.number ?? msg.customer?.number ?? call.phoneNumber ?? payload.phoneNumber ?? null;

  const startedAtRaw = call.startedAt ?? msg.startedAt ?? null;
  const endedAtRaw = call.endedAt ?? msg.endedAt ?? null;
  const startedAt = startedAtRaw ? new Date(startedAtRaw) : null;
  const endedAt = endedAtRaw ? new Date(endedAtRaw) : null;

  let durationSeconds: number | null = msg.durationSeconds ?? call.duration ?? null;
  if (!durationSeconds && startedAt && endedAt) {
    durationSeconds = Math.round((endedAt.getTime() - startedAt.getTime()) / 1000);
  }

  // El informe de fin de llamada lleva una foto de la llamada tomada al crearla ("queued"): al terminar, la llamada está terminada
  const status = msg.type === "end-of-call-report" ? "ended" : (call.status ?? msg.status ?? null);
  const endedReason = msg.endedReason ?? call.endedReason ?? null;
  const recordingUrl = msg.recordingUrl ?? msg.artifact?.recordingUrl ?? call.recordingUrl ?? null;
  const transcript = msg.transcript ?? msg.artifact?.transcript ?? null;
  const summary = msg.analysis?.summary ?? msg.summary ?? null;
  const structuredData = msg.analysis?.structuredData ?? msg.structuredData ?? null;

  // El nombre/email puede venir de structuredData (si el asistente tiene analysisPlan)
  // o de customer, o como último recurso se extrae del transcript por regex.
  const sd = structuredData ?? {};
  const sdName = sd.name ?? sd.customerName ?? sd.nombre ?? sd.fullName ?? null;
  const sdEmail = sd.email ?? sd.customerEmail ?? sd.correo ?? sd.emailAddress ?? null;

  const { name: tName, email: tEmail } = extractFromTranscript(transcript);

  const customerName = sdName ?? call.customer?.name ?? payload.customerName ?? tName ?? null;
  const customerEmail = sdEmail ?? call.customer?.email ?? payload.customerEmail ?? payload.email ?? tEmail ?? null;

  return {
    vapiCallId, assistantId, phoneNumber, customerName, customerEmail,
    startedAt, endedAt, durationSeconds, status, endedReason,
    recordingUrl, transcript, summary, structuredData,
  };
}

// Crea las tablas si no existen (auto-heal para Railway)
export async function initVapiTables(): Promise<void> {
  try {
    await _pool.execute(`
      CREATE TABLE IF NOT EXISTS vapi_calls (
        id int AUTO_INCREMENT PRIMARY KEY,
        vapiCallId varchar(128) NOT NULL,
        assistantId varchar(128) NULL,
        phoneNumber varchar(32) NULL,
        customerName varchar(255) NULL,
        customerEmail varchar(320) NULL,
        startedAt timestamp NULL,
        endedAt timestamp NULL,
        durationSeconds int NULL,
        status varchar(64) NULL,
        endedReason varchar(128) NULL,
        recordingUrl text NULL,
        transcript mediumtext NULL,
        summary text NULL,
        structuredData json NULL,
        rawPayload json NULL,
        linkedLeadId int NULL,
        linkedBudgetId int NULL,
        linkedReservationId int NULL,
        reviewed boolean NOT NULL DEFAULT false,
        createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_vapi_call_id (vapiCallId),
        INDEX idx_vapi_call_startedAt (startedAt),
        INDEX idx_vapi_call_status (status),
        INDEX idx_vapi_call_reviewed (reviewed),
        INDEX idx_vapi_call_leadId (linkedLeadId)
      )
    `);
    console.log("[VAPI] Tabla vapi_calls verificada/creada OK");
  } catch (err: any) {
    console.error("[VAPI] Error creando tabla vapi_calls:", err.message);
  }
}

// Ya no se ejecuta al cargar el módulo: el arranque no modifica el esquema. Lo ejecuta el
// mantenimiento explícito (`--schema-maintenance`, ver server/_core/schemaMaintenance.ts).

const vapiWebhookRouter = express.Router();

// Elephant Reception AI: herramientas del asistente de voz (disponibilidad, solicitudes, ¿hay alguien del equipo?)
installReceptionTools(vapiWebhookRouter);

vapiWebhookRouter.post("/api/vapi/webhook", express.json({ limit: "1mb" }), async (req, res) => {
  // 1. Secreto opcional — env var con fallback a BD
  const [secretRows]: any = await _pool.execute(
    "SELECT `value` FROM site_settings WHERE `key` = 'vapiWebhookSecret' LIMIT 1"
  ).catch(() => [[]]);
  const dbSecret = (secretRows as any[])[0]?.value ?? "";
  // Multiempresa: solo la bóveda de la empresa (desconectar la vacía y el webhook queda inactivo); instalación única: como siempre
  const configured = configuredVapiWebhookSecret({ multi: isMultiTenant(), vault: integrationEnv("VAPI_WEBHOOK_SECRET"), legacy: dbSecret, ghl: integrationEnv("GHL_WEBHOOK_SECRET") });
  // En multiempresa el secreto es obligatorio (sin él, el webhook está inactivo); en instalación única, opcional.
  if (configured || isMultiTenant()) {
    const provided = (req.headers["x-vapi-secret"] as string | undefined) ?? (req.query.secret as string | undefined);
    const auth = isMultiTenant() ? checkWebhookSecret(provided, configured) : (webhookSecretMatches(provided, configured) ? "ok" : "invalid");
    if (auth !== "ok") {
      console.warn(`[VAPI Webhook] Petición rechazada — ${auth === "inactive" ? "secreto no configurado (webhook inactivo)" : "secreto inválido"}`);
      return res.status(401).json({ ok: false, error: "Unauthorized" });
    }
  }
  if (isMultiTenant()) void recordSync("vapi", true, "Webhook de llamadas recibido (secreto correcto)").catch(() => undefined);

  const payload = req.body ?? {};
  // Número SIP sin asistente (interruptor apagado): Vapi pregunta aquí qué asistente usar. No es una llamada ni un contacto: no se
  // guarda nada ni se crea ningún lead; sin asistente en la respuesta, Vapi cuelga (documentado) y no hay consumo de conversación.
  if (isAssistantRequest(payload)) {
    console.warn(JSON.stringify({ ctx: "VapiWebhook", event: "assistant_request_rejected" }));
    return res.status(200).json({ ok: false, error: "assistant_off" });
  }
  // Consumo de Vapi (minutos y coste) con el informe final de la llamada, que llega una vez por llamada
  const report = payload.message ?? payload;
  // Idempotencia: Vapi puede repetir el informe final; el consumo se mide una sola vez por llamada.
  if (report?.type === "end-of-call-report" && await claimEndOfCallMetering(_pool, payload)) meterVoiceCall(report.durationSeconds ?? report.call?.duration, report.cost ?? report.call?.cost, "webhook");
  // Elephant Reception AI: si la llamada es del asistente de la recepcionista, su resultado entra en su registro
  if (report?.type === "end-of-call-report") await recordReceptionCallReport(payload);

  // 2. Extraer datos del contacto (VAPI puede enviarlos en distintas estructuras)
  const c = payload.contact ?? payload.customer ?? payload;
  const firstName = c.firstName ?? c.first_name ?? payload.firstName ?? payload.first_name ?? "";
  const lastName  = c.lastName  ?? c.last_name  ?? payload.lastName  ?? payload.last_name  ?? "";
  const name: string =
    [firstName, lastName].filter(Boolean).join(" ").trim() ||
    c.name || c.fullName || payload.name || payload.fullName || "Contacto VAPI";
  const email: string      = c.email ?? payload.email ?? "";
  // Un número propio (p. ej. el virtual que llega como llamante tras un desvío) u oculto no identifica a ningún cliente
  const ownNumbers = await companyNumbers();
  const caller = (n: unknown) => customerNumber(n, ownNumbers) ?? undefined;
  const phone: string | undefined = caller(c.phone ?? c.phoneNumber ?? payload.phone ?? payload.phoneNumber);
  const company: string | undefined = c.companyName ?? c.company ?? payload.company ?? undefined;
  const message: string = payload.summary ?? payload.message ?? payload.notes ?? `Lead recibido por llamada VAPI.`;

  // 3. Registrar el webhook
  let logId: number | null = null;
  try {
    const ins = await _db.insert(ghlWebhookLogs).values({
      event: "vapi_contact_created",
      payload: scrubVapiPayload(payload),
      status: "recibido",
    });
    logId = Number((ins[0] as any).insertId);
  } catch (logErr: any) {
    console.error("[VAPI Webhook] Error al guardar log:", logErr.message);
  }

  // 3b. Siempre intentar guardar datos de llamada (incluso sin lead)
  const earlyCallData = extractCallData(payload);
  if (earlyCallData.vapiCallId) {
    await _db.insert(vapiCalls).values({
      vapiCallId: earlyCallData.vapiCallId,
      assistantId: earlyCallData.assistantId ?? undefined,
      phoneNumber: caller(earlyCallData.phoneNumber) ?? phone,
      customerName: earlyCallData.customerName ?? (name !== "Contacto VAPI" ? name : undefined) ?? undefined,
      customerEmail: (earlyCallData.customerEmail ?? email) || undefined,
      startedAt: earlyCallData.startedAt ?? undefined,
      endedAt: earlyCallData.endedAt ?? undefined,
      durationSeconds: earlyCallData.durationSeconds ?? undefined,
      status: earlyCallData.status ?? undefined,
      endedReason: earlyCallData.endedReason ?? undefined,
      recordingUrl: undefined,
      transcript: persistedTranscript(earlyCallData.transcript) ?? undefined,
      summary: earlyCallData.summary ?? undefined,
      structuredData: earlyCallData.structuredData ?? undefined,
      rawPayload: scrubVapiPayload(payload),
    }).onDuplicateKeyUpdate({
      set: {
        // Actualizar nombre/email si structuredData los trae (webhook end-of-call)
        ...(earlyCallData.customerName ? { customerName: earlyCallData.customerName } : {}),
        ...(earlyCallData.customerEmail ? { customerEmail: earlyCallData.customerEmail } : {}),
        endedAt: earlyCallData.endedAt ?? undefined,
        durationSeconds: earlyCallData.durationSeconds ?? undefined,
        // Un aviso tardío («in-progress» tras el informe final) no devuelve la llamada a «en curso» (ver vapiEvents.nextCallStatus).
        status: earlyCallData.status ? sql`IF(${vapiCalls.status} = 'ended', ${vapiCalls.status}, ${earlyCallData.status})` : undefined,
        endedReason: earlyCallData.endedReason ?? undefined,
        recordingUrl: undefined,
        transcript: persistedTranscript(earlyCallData.transcript) ?? undefined,
        summary: earlyCallData.summary ?? undefined,
        structuredData: earlyCallData.structuredData ?? undefined,
        ...((payload.message ?? payload)?.type === "end-of-call-report" ? { rawPayload: scrubVapiPayload(payload) } : {}),
        updatedAt: new Date(),
      },
    }).catch((e: any) => {
      if (e.code !== "ER_DUP_ENTRY") console.warn("[VAPI Webhook] Error guardando llamada:", e.message);
    });
    // Vínculo con la llamada comercial de Phone: solo por identificador inequívoco; un fallo aquí nunca rompe el aviso
    await recordLinkForCall(payload, earlyCallData.vapiCallId, caller(earlyCallData.phoneNumber) ?? phone ?? null, earlyCallData.startedAt).catch((e: any) => console.warn("[VAPI Webhook] Vínculo con la llamada comercial no calculado:", e?.message));
    // Seguimiento comercial: si la conversación está vinculada de forma firme y el cliente pidió que le devuelvan la llamada, queda pendiente en Phone
    await syncAiFollowup(earlyCallData.vapiCallId).catch((e: any) => console.warn("[VAPI Webhook] Seguimiento de la llamada no calculado:", e?.message));
  }

  if (!email && !phone) {
    const warn = "Contacto sin email ni teléfono — lead no creado";
    console.warn(`[VAPI Webhook] ${warn}`);
    if (logId) {
      await _db.update(ghlWebhookLogs)
        .set({ status: "error", errorMessage: warn })
        .where(eq(ghlWebhookLogs.id, logId))
        .catch(() => {});
    }
    return res.status(200).json({ ok: false, error: warn });
  }

  // Idempotencia: una llamada (o, sin id de llamada, un payload idéntico) crea un solo lead y un solo presupuesto.
  // Se reclama antes de crear nada; la entrega repetida no crea lead, presupuesto ni consume número de documento.
  const claimKey = webhookClaimKey("vapi-lead", earlyCallData.vapiCallId ?? payloadFingerprint(payload));
  if (!(await claimWebhookEvent(_pool, claimKey))) {
    const prev = await readWebhookClaim(_pool, claimKey);
    if (logId) await _db.update(ghlWebhookLogs).set({ status: "procesado", errorMessage: "duplicado" }).where(eq(ghlWebhookLogs.id, logId)).catch(() => {});
    console.log("[VAPI Webhook] Entrega repetida: no se crea otro lead");
    return res.status(200).json({ ok: true, event: "duplicate", ...(prev?.presupuesto_url ? { presupuesto_url: prev.presupuesto_url } : {}) });
  }

  try {
    // 4. Crear lead (source=vapi_llamada → no se reenvía a GHL)
    const leadId = await createLead({
      name,
      email: email || placeholderEmail("vapi", Date.now()),
      phone,
      company,
      message,
      source: "vapi_llamada",
      leadSourceCode: "VAPI_CALL",
    });

    // 4b. Auto-crear cliente si no existe (para que aparezca en /admin/crm/clientes)
    try {
      const effectiveEmail = email || placeholderEmail("vapi", leadId);
      await _pool.execute(
        `INSERT IGNORE INTO clients (leadId, source, name, email, phone, isConverted, totalBookings, totalSpent, createdAt, updatedAt)
         VALUES (?, 'lead', ?, ?, ?, 0, 0, '0', NOW(), NOW())`,
        [leadId, name, effectiveEmail, phone || ""]
      );
    } catch {}

    // 5. Generar presupuesto borrador con URL pública
    const quoteNumber = await generateDocumentNumber("presupuesto", "vapi:quote", "system");
    const token = randomBytes(32).toString("hex");
    const origin = publicBaseUrl().replace(/\/+$/, "");
    const presupuestoUrl = `${origin}/presupuesto/${token}`;

    const validUntil = new Date();
    validUntil.setDate(validUntil.getDate() + 15);

    await _db.insert(quotes).values({
      quoteNumber,
      leadId,
      agentId: 0, // sistema — sin usuario autenticado
      title: `Presupuesto ${companyName()} — ${name}`,
      status: "borrador",
      items: [],
      subtotal: "0",
      discount: "0",
      tax: "0",
      total: "0",
      conditions: "Presupuesto válido por 15 días. Sujeto a disponibilidad.",
      paymentLinkToken: token,
      paymentLinkUrl: presupuestoUrl,
      isAutoGenerated: true,
      validUntil,
    });

    if (logId) {
      await _db.update(ghlWebhookLogs)
        .set({ status: "procesado" })
        .where(eq(ghlWebhookLogs.id, logId))
        .catch(() => {});
    }

    // 6. Guardar datos de la llamada en vapi_calls (vinculada al lead)
    const callData = extractCallData(payload);
    if (callData.vapiCallId) {
      await _db.insert(vapiCalls).values({
        vapiCallId: callData.vapiCallId,
        assistantId: callData.assistantId ?? undefined,
        phoneNumber: caller(callData.phoneNumber) ?? phone,
        customerName: callData.customerName ?? name ?? undefined,
        customerEmail: email || undefined,
        startedAt: callData.startedAt ?? undefined,
        endedAt: callData.endedAt ?? undefined,
        durationSeconds: callData.durationSeconds ?? undefined,
        status: callData.status ?? undefined,
        endedReason: callData.endedReason ?? undefined,
        recordingUrl: undefined,
        transcript: persistedTranscript(callData.transcript) ?? undefined,
        summary: callData.summary ?? undefined,
        structuredData: callData.structuredData ?? undefined,
        rawPayload: scrubVapiPayload(payload),
        linkedLeadId: leadId,
      }).onDuplicateKeyUpdate({
        set: {
          endedAt: callData.endedAt ?? undefined,
          durationSeconds: callData.durationSeconds ?? undefined,
          status: callData.status ? sql`IF(${vapiCalls.status} = 'ended', ${vapiCalls.status}, ${callData.status})` : undefined,
          endedReason: callData.endedReason ?? undefined,
          recordingUrl: undefined,
          transcript: persistedTranscript(callData.transcript) ?? undefined,
          summary: callData.summary ?? undefined,
          structuredData: callData.structuredData ?? undefined,
          linkedLeadId: leadId,
          updatedAt: new Date(),
        },
      }).catch((e: any) => {
        console.warn("[VAPI Webhook] No se pudo guardar en vapi_calls:", e.message);
      });
    }

    await completeWebhookClaim(_pool, claimKey, { leadId, presupuesto_url: presupuestoUrl });
    console.log(`[VAPI Webhook] Lead #${leadId} creado — ${quoteNumber} — ${presupuestoUrl}`);

    return res.status(200).json({
      ok: true,
      event: "contact_created",
      presupuesto_url: presupuestoUrl,
    });

  } catch (err: any) {
    console.error("[VAPI Webhook] Error procesando payload:", err.message);
    await releaseWebhookClaim(_pool, claimKey); // el reintento legítimo podrá completarse
    if (isMultiTenant()) void reportVapiIncident(classifyVapiFailure({ error: err }), "Webhook de llamadas");
    if (logId) {
      await _db.update(ghlWebhookLogs)
        .set({ status: "error", errorMessage: err.message?.slice(0, 500) ?? "Error desconocido" })
        .where(eq(ghlWebhookLogs.id, logId))
        .catch(() => {});
    }
    return res.status(200).json({ ok: false, error: "Error interno procesando el lead" });
  }
});

export default vapiWebhookRouter;

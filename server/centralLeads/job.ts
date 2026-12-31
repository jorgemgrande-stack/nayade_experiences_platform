/**
 * Envío al CRM central de lo que capta la recepcionista de la empresa operadora (ver ./channel.ts).
 *
 * Es una conciliación, no un aviso puntual: en cada ciclo mira las solicitudes de la empresa y envía las que aún no ha
 * confirmado este proceso. Así cubre fallos, reinicios y lo captado antes de existir el puente. El plano de control es
 * idempotente por (empresa, solicitud): reenviar nunca duplica.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { scheduleTenantInterval } from "../_core/tenantRegistry/scheduler";
import { isPlaceholderEmail } from "../../shared/placeholderEmail";
import { CAPTURE_SOURCES, centralLeadsTenant, deliverCapturedLead, type CapturedLead, type CaptureSource, type DeliveryOutcome } from "./channel";

export const CENTRAL_LEADS_JOB = "central-leads-sync";
export const CENTRAL_LEADS_FLAG = "central_leads_sync_enabled";
const INTERVAL_MS = 60_000;
const BATCH = 50;

export interface CentralLeadRow {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  message: string | null;
  source: string;
  capturedAt: number;
  conversationId: number | null;
  externalRef: string | null;
}

export function toCapturedLead(tenantId: string, r: CentralLeadRow): CapturedLead {
  const phone = r.phone?.trim() || null;
  const email = r.email?.trim() || null;
  return {
    tenantId,
    leadId: r.id,
    source: r.source as CaptureSource,
    name: r.name?.trim() || "Sin nombre",
    // El correo inventado por la plataforma solo se manda si no hay otra forma de identificar la solicitud
    email: email && isPlaceholderEmail(email) && phone ? null : email,
    phone,
    message: r.message?.trim() || null,
    conversation: r.conversationId ? `Conversación de Reception AI #${r.conversationId}${r.externalRef && !r.externalRef.startsWith("reception-chat") && r.externalRef.length <= 64 ? ` (llamada ${r.externalRef})` : ""}` : null,
    capturedAt: r.capturedAt,
  };
}

/** Un ciclo: envía lo pendiente de ESTA empresa. `done` recuerda lo ya resuelto en este proceso. */
export async function syncCentralLeads(o: {
  tenantId: string;
  operator: string;
  rows: () => Promise<CentralLeadRow[]>;
  deliver: (c: CapturedLead) => Promise<DeliveryOutcome>;
  done: Set<number>;
}): Promise<{ delivered: number; rejected: number; pending: number }> {
  const out = { delivered: 0, rejected: 0, pending: 0 };
  // Aislamiento: las oportunidades de cualquier otra empresa se quedan en su entorno (ni se leen)
  if (o.tenantId !== o.operator) return out;
  const pending = (await o.rows()).filter((r) => !o.done.has(r.id));
  for (const r of pending.slice(0, BATCH)) {
    const result = await o.deliver(toCapturedLead(o.tenantId, r));
    if (result === "retry" || result === "unavailable") {
      out.pending++;
      if (result === "unavailable") break; // se vuelve a intentar en el siguiente ciclo
      continue; // una solicitud que falla nunca bloquea a las demás
    }
    o.done.add(r.id);
    out[result]++;
  }
  return out;
}

async function tenantRows(): Promise<CentralLeadRow[]> {
  const db = await getTenantDatabase();
  if (!db) return [];
  const sources = sql.join(CAPTURE_SOURCES.map((s) => sql`${s}`), sql`, `);
  const res = await db.execute(sql`SELECT l.id, l.name, l.email, l.phone, l.message, l.source, UNIX_TIMESTAMP(l.createdAt) AS capturedAt FROM leads l WHERE l.source IN (${sources}) AND l.is_test = 0 ORDER BY l.id DESC LIMIT 5000`);
  const rows = (res as unknown as [Array<Record<string, unknown>>])[0];
  // La conversación de origen es un dato de apoyo: sin Reception AI instalada, la solicitud se envía igual
  const refs = new Map<number, { id: number; ref: string | null }>();
  try {
    const c = await db.execute(sql`SELECT id, lead_id, external_ref FROM reception_conversations WHERE lead_id IS NOT NULL ORDER BY id DESC LIMIT 5000`);
    for (const x of (c as unknown as [Array<Record<string, unknown>>])[0]) refs.set(Number(x.lead_id), { id: Number(x.id), ref: x.external_ref ? String(x.external_ref) : null });
  } catch {
    /* sin registro de conversaciones */
  }
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name ? String(r.name) : null,
    email: r.email ? String(r.email) : null,
    phone: r.phone ? String(r.phone) : null,
    message: r.message ? String(r.message) : null,
    source: String(r.source),
    capturedAt: Number(r.capturedAt) * 1000,
    conversationId: refs.get(Number(r.id))?.id ?? null,
    externalRef: refs.get(Number(r.id))?.ref ?? null,
  }));
}

export function startCentralLeadsJob(): void {
  const done = new Set<number>();
  console.log("[Jobs] Iniciando envío de solicitudes de la recepcionista al CRM central (cada minuto)");
  scheduleTenantInterval(CENTRAL_LEADS_JOB, INTERVAL_MS, INTERVAL_MS, async ({ tenantId }) => {
    const r = await syncCentralLeads({
      tenantId,
      operator: centralLeadsTenant(),
      rows: tenantRows,
      deliver: (c) => deliverCapturedLead(c, { url: process.env.CENTRAL_LEADS_URL || undefined, secret: process.env.SUPPORT_JWT_SECRET }),
      done,
    });
    // Sin datos personales en los registros
    if (r.delivered || r.rejected || r.pending) console.log(`[CentralLeads] ${r.delivered} enviada(s), ${r.rejected} rechazada(s), ${r.pending} pendiente(s) de reintento`);
  });
}

/**
 * Supervisión de WhatsApp IA desde el plano de control (CRM central): estado por empresa (licencia, conexión con Meta,
 * webhook, mensajería, proveedor de IA y créditos) leído del Core por el canal interno (acción `modules`, solo lectura)
 * y avisos automáticos de FALLO PERSISTENTE sin duplicados.
 *
 * Un aviso por empresa, causa y día: la clave del hecho incluye el día (UTC), así que un fallo que sigue al día siguiente
 * vuelve a avisar una vez y un ciclo repetido sobre el mismo estado no. Cada aviso identifica a la empresa.
 * Nunca incluye secretos ni contenido de conversaciones.
 */
import { accessPolicy } from "../_core/tenantRegistry/lifecycle";
import { mapLimit } from "../_core/tenantRegistry/jobIsolation";
import type { WhatsappHealthView, WhatsappProblemKind } from "../whatsappCloud/health";
import type { CoreAccessClient } from "./tenantAccess";

export interface WhatsappSupervisionRow {
  tenantId: string;
  name: string | null;
  health: WhatsappHealthView;
}

export interface WhatsappSupervisionView {
  available: boolean;
  checked: number;
  /** Solo empresas con WhatsApp IA contratado o conectado. */
  companies: WhatsappSupervisionRow[];
  unreachable: string[];
}

export async function collectWhatsappSupervision(o: {
  client: CoreAccessClient | null;
  listTenants: () => Promise<Array<{ id: string; status: string; name?: string | null }>>;
  operator: string;
  only?: string | null;
}): Promise<WhatsappSupervisionView> {
  if (!o.client) return { available: false, checked: 0, companies: [], unreachable: [] };
  const client = o.client;
  const all = await o.listTenants();
  const tenants = all.filter((t) => (o.only ? t.id === o.only : accessPolicy(t.status as never).admin));
  const companies: WhatsappSupervisionRow[] = [];
  const unreachable: string[] = [];
  await mapLimit(tenants, 4, async (t) => {
    const r = await client.call({ tenantId: t.id, act: "modules", operator: o.operator }).catch(() => null);
    if (r?.status !== 200) return void unreachable.push(t.id);
    const h = r.body.whatsapp as WhatsappHealthView | null | undefined;
    // Sin WhatsApp IA (ni licencia ni conexión): no se supervisa
    if (!h || (h.connection === "not_connected" && (!h.licence || h.licence.status === "not_contracted"))) return;
    companies.push({ tenantId: t.id, name: t.name ?? null, health: h });
  });
  companies.sort((a, b) => a.tenantId.localeCompare(b.tenantId));
  return { available: true, checked: tenants.length, companies, unreachable: unreachable.sort() };
}

type Facts = { key: string; occurredAt: number; tenantId: string; company: string; summary: string; status: { label: string; tone: "error" | "warning" }; details: Array<{ label: string; value: string }>; link: string };

const LABELS: Record<WhatsappProblemKind, string> = {
  licence_not_applied: "Licencia revocada sin aplicar",
  meta_sending: "Fallos de envío por Meta",
  ai_provider: "Fallos del proveedor de IA",
};

/** Problemas persistentes → avisos (puro). Una alerta por empresa, causa y día. */
export function whatsappSupervisionAlerts(companies: readonly WhatsappSupervisionRow[], now: number): Array<{ id: "admin.integration_error"; facts: Facts }> {
  const day = new Date(now).toISOString().slice(0, 10);
  const out: Array<{ id: "admin.integration_error"; facts: Facts }> = [];
  for (const c of companies) {
    for (const p of c.health.problems) {
      out.push({
        id: "admin.integration_error",
        facts: {
          key: `whatsapp:${c.tenantId}:${p.kind}:${day}`,
          occurredAt: now,
          tenantId: c.tenantId,
          company: c.name ?? c.tenantId,
          summary: `WhatsApp IA de «${c.name ?? c.tenantId}» (${c.tenantId}): ${p.message}`,
          status: { label: LABELS[p.kind], tone: p.kind === "licence_not_applied" ? "warning" : "error" },
          details: [
            { label: "Empresa", value: `${c.name ?? c.tenantId} (${c.tenantId})` },
            { label: "Causa", value: LABELS[p.kind] },
            ...(c.health.licence ? [{ label: "Licencia", value: c.health.licence.status }] : []),
          ],
          link: `#/clientes/${c.tenantId}`,
        },
      });
    }
  }
  return out;
}

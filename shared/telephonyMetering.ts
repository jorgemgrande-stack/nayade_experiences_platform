/**
 * Medición de la telefonía (Elephant Phone / Voice) en el Resource Manager: nombres de métrica, quién soporta cada coste y
 * presupuestos. Fuente ÚNICA de los nombres: `server/zadarma/usageMeter.ts` los importa de aquí.
 *
 * Principio contra la doble contabilidad: cada consumo tiene UN solo soporte de coste (`costBearer`) y solo uno de los
 * libros lo cuenta:
 *  - `customer_direct`: lo factura el proveedor directamente a la empresa cliente (su cuenta de Zadarma o de Vapi). Se mide
 *    como cantidad; NO es coste de la plataforma ni de Big Elephant.
 *  - `internal_operating`: la empresa es Big Elephant (licencia corporativa) y paga su propia cuenta del proveedor: es coste
 *    operativo interno de Big Elephant. Solo cuenta en «rentabilidad y recursos» de la empresa interna.
 *  - `platform`: lo paga la plataforma (infraestructura propia, créditos de Elephant IA). Entra en el coste de la plataforma.
 * Esta tabla no aplica cuotas ni cobra: solo mide y clasifica.
 */
export const TELEPHONY_METRICS = {
  RETRIES: "telephony.api.retries",
  WEBHOOKS: "telephony.webhook.events",
  WEBHOOK_DUPLICATES: "telephony.webhook.duplicates",
  CALLS_IN: "telephony.calls.in",
  CALLS_OUT: "telephony.calls.out",
  MINUTES_IN: "telephony.minutes.in",
  MINUTES_OUT: "telephony.minutes.out",
  SMS_IN: "telephony.sms.in",
  SMS_OUT: "telephony.sms.out",
  /** Pedidos de numeración ejecutados con el proveedor (cantidad); los números activos se leen de la base, no se suman. */
  NUMBERS_ORDERED: "telephony.numbers.ordered",
} as const;

/**
 * Métricas que admiten cantidades NEGATIVAS (correcciones a la baja). El registro persistido de llamadas es la fuente de verdad:
 * cuando una llamada baja de duración (versión posterior fiable del proveedor o decisión humana) el contador de minutos recibe el
 * ajuste con signo y vuelve a coincidir con el registro. Solo estas dos; el resto de métricas sigue rechazando negativos.
 */
export const SIGNED_TELEPHONY_METRICS: readonly string[] = [TELEPHONY_METRICS.MINUTES_IN, TELEPHONY_METRICS.MINUTES_OUT];

export type CostBearer = "customer_direct" | "internal_operating" | "platform";

export type TelephonyResource =
  | "call_minutes" | "calls" | "sms" | "numbers"        // los factura Zadarma a la cuenta que los contrata
  | "voice_ai_minutes"                                  // minutos de Vapi con la cuenta propia de la empresa
  | "elephant_ai_credits"                               // IA de la plataforma (créditos de Elephant IA)
  | "provider_api_calls";                               // peticiones de la plataforma a la API del proveedor

export interface TelephonyMeter {
  resource: TelephonyResource;
  metrics: readonly string[];
  unit: "minutes" | "count" | "credits";
  /** Con quién se factura el consumo cuando la empresa es una empresa cliente. */
  commercialBearer: CostBearer;
  source: string;
}

export const TELEPHONY_METERS: readonly TelephonyMeter[] = [
  { resource: "call_minutes", metrics: [TELEPHONY_METRICS.MINUTES_IN, TELEPHONY_METRICS.MINUTES_OUT], unit: "minutes", commercialBearer: "customer_direct", source: "Aviso firmado de fin de llamada de Zadarma (solo llamadas atendidas)" },
  { resource: "calls", metrics: [TELEPHONY_METRICS.CALLS_IN, TELEPHONY_METRICS.CALLS_OUT], unit: "count", commercialBearer: "customer_direct", source: "Aviso firmado de fin de llamada de Zadarma" },
  { resource: "sms", metrics: [TELEPHONY_METRICS.SMS_IN, TELEPHONY_METRICS.SMS_OUT], unit: "count", commercialBearer: "customer_direct", source: "Envío confirmado por Zadarma y avisos de SMS (módulo cerrado hasta certificación)" },
  { resource: "numbers", metrics: [TELEPHONY_METRICS.NUMBERS_ORDERED], unit: "count", commercialBearer: "customer_direct", source: "Pedido de numeración ejecutado con el proveedor" },
  { resource: "voice_ai_minutes", metrics: ["ext.vapi.seconds"], unit: "minutes", commercialBearer: "customer_direct", source: "Duración devuelta por Vapi (cuenta propia de la empresa)" },
  { resource: "elephant_ai_credits", metrics: ["ai.credits"], unit: "credits", commercialBearer: "platform", source: "Créditos de Elephant IA (periodos de consumo del sistema de IA)" },
  { resource: "provider_api_calls", metrics: ["ext.zadarma.calls", "ext.zadarma.errors", TELEPHONY_METRICS.RETRIES], unit: "count", commercialBearer: "platform", source: "Peticiones salientes de la plataforma" },
];

/**
 * Quién soporta el coste de un recurso. En la empresa interna (Big Elephant) lo que en un cliente factura el proveedor
 * directamente pasa a ser coste operativo interno; lo que ya pagaba la plataforma sigue siendo de la plataforma.
 */
export function costBearer(resource: TelephonyResource, tenant: { internal: boolean }): CostBearer {
  const m = TELEPHONY_METERS.find((x) => x.resource === resource);
  if (!m) return "platform";
  if (m.commercialBearer === "customer_direct") return tenant.internal ? "internal_operating" : "customer_direct";
  return m.commercialBearer;
}

/** Cada libro cuenta un único soporte: ningún consumo aparece a la vez en dos. */
export const countsInPlatformCost = (b: CostBearer) => b === "platform";
export const countsInInternalOperatingCost = (b: CostBearer) => b === "internal_operating";
export const countsAsCustomerBilled = (b: CostBearer) => b === "customer_direct";

// ── Presupuestos y alertas ────────────────────────────────────────────────────────────────────────────────────
export type BudgetState = "ok" | "warning" | "exceeded" | "none";

export interface BudgetStatus { state: BudgetState; used: number; limit: number | null; ratio: number | null }

/** Presupuesto de un periodo: aviso a partir de `warnAt` (por defecto 80 %) y superado al llegar al 100 %. Sin límite no hay alerta. */
export function evaluateBudget(used: number, limit: number | null | undefined, warnAt = 0.8): BudgetStatus {
  if (limit == null || !Number.isFinite(limit) || limit <= 0) return { state: "none", used, limit: null, ratio: null };
  const ratio = used / limit;
  return { state: ratio >= 1 ? "exceeded" : ratio >= warnAt ? "warning" : "ok", used, limit, ratio };
}

export interface UsageLike { seconds: number; inbound: number; outbound: number; missed: number }

/** Valores del consumo mensual que ya consulta el panel; nunca inventa lo que el proveedor no ha devuelto. */
export function telephonyUsageRows(usage: UsageLike | null, activeNumbers: number | null): Array<{ resource: TelephonyResource; value: number | null }> {
  return [
    { resource: "call_minutes", value: usage ? Math.round(usage.seconds / 60) : null },
    { resource: "calls", value: usage ? usage.inbound + usage.outbound + usage.missed : null },
    { resource: "numbers", value: activeNumbers },
  ];
}

// ── Ciclo de vida de la numeración ─────────────────────────────────────────────────

export type NumberLifecycle = "requested" | "contracted" | "active" | "cancelled" | "failed" | "unknown";

/**
 * Solicitado: pedido enviado, sin respuesta definitiva · contratado: el proveedor lo tiene a nombre de la cuenta pero aún
 * no se usa (documentos, reserva, activación en curso o suspendido) · activo: en uso · cancelado: dejó de ser de la empresa ·
 * fallido: el pedido no prosperó (nunca fue de la empresa) · desconocido: estado que no reconocemos (no se interpreta ni se cuenta como pago).
 */
export function numberLifecycle(status: string): NumberLifecycle {
  switch (status) {
    case "active": return "active";
    case "docs_pending": case "reserved": case "pending_activation": case "suspended": return "contracted";
    case "released": return "cancelled";
    case "failed": return "failed";
    case "requested": return "requested";
    default: return "unknown";
  }
}

export interface NumberLike { status: string; monthlyCostMinor?: number | null; currency?: string | null }

export interface NumberSummary {
  requested: number; contracted: number; active: number; cancelled: number; failed: number; unknown: number;
  /**
   * Coste recurrente mensual de la numeración que el proveedor haya acreditado para los números que se pagan (contratados y
   * activos). Si falta el dato de CUALQUIERA de ellos no se estima nada: `null` y `available: false` («No disponible»).
   */
  recurring: { available: boolean; amountMinor: number | null; currency: string | null };
}

export function summarizeNumbers(numbers: readonly NumberLike[]): NumberSummary {
  const out: NumberSummary = { requested: 0, contracted: 0, active: 0, cancelled: 0, failed: 0, unknown: 0, recurring: { available: false, amountMinor: null, currency: null } };
  let total = 0;
  let paid = 0;
  let known = 0;
  const currencies = new Set<string>();
  for (const n of numbers) {
    const l = numberLifecycle(n.status);
    out[l] += 1;
    if (l !== "contracted" && l !== "active") continue;
    paid += 1;
    if (typeof n.monthlyCostMinor === "number" && n.monthlyCostMinor >= 0 && n.currency) {
      known += 1;
      total += n.monthlyCostMinor;
      currencies.add(n.currency);
    }
  }
  // Sin números de pago no hay coste que mostrar; con datos incompletos o en monedas distintas, tampoco se suma.
  if (paid > 0 && known === paid && currencies.size === 1) out.recurring = { available: true, amountMinor: total, currency: Array.from(currencies)[0] };
  return out;
}

// ── Una llamada, un consumo por recurso ────────────────────────────────────────────

export interface CallConsumption { callId: string; resource: TelephonyResource; minutes: number }

/**
 * Totales por recurso contando cada pareja (llamada, recurso) UNA sola vez, aunque la llamada llegue por la centralita, por Voice AI o
 * por Reception AI, o el aviso se repita. Los minutos de la línea (Zadarma) y los del asistente de voz (Vapi) son costes de
 * proveedores distintos: se muestran por separado y nunca se suman entre sí.
 */
export function consumptionByResource(rows: readonly CallConsumption[]): Partial<Record<TelephonyResource, number>> {
  const seen = new Set<string>();
  const out: Partial<Record<TelephonyResource, number>> = {};
  for (const r of rows) {
    if (!Number.isFinite(r.minutes) || r.minutes < 0) continue;
    const k = `${r.callId}\u0000${r.resource}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out[r.resource] = (out[r.resource] ?? 0) + r.minutes;
  }
  return out;
}

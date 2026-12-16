/**
 * Contrato de medición de la telefonía (Elephant Phone / Voice) para el Resource Manager.
 * SOLO LECTURA y sin efectos: describe qué magnitudes existen, de dónde sale cada una y quién las factura.
 * No registra métricas ni cobra nada: el registro en el Resource Manager y los periodos de facturación /
 * créditos de Elephant IA los desarrolla el trabajo transversal; esta tabla es el acuerdo de interfaz.
 */
export type MeteringOwner = "provider" | "platform";

export interface TelephonyMeter {
  metric: string;
  unit: "minutes" | "count" | "tokens";
  /** Quién cobra el consumo: el proveedor (Zadarma/Vapi) lo factura a la empresa; la plataforma solo lo muestra. */
  billedBy: MeteringOwner;
  source: string;
  /** Mientras sea false, el dato es informativo: no entra en cuotas ni en créditos de la plataforma. */
  enforced: boolean;
}

export const TELEPHONY_METERS: readonly TelephonyMeter[] = [
  { metric: "telephony.call_minutes", unit: "minutes", billedBy: "provider", source: "Estadísticas de llamadas de Zadarma (consulta de solo lectura)", enforced: false },
  { metric: "telephony.calls", unit: "count", billedBy: "provider", source: "Estadísticas de llamadas de Zadarma", enforced: false },
  { metric: "telephony.sms", unit: "count", billedBy: "provider", source: "Avisos firmados de SMS (cerrado hasta validación real)", enforced: false },
  { metric: "telephony.numbers_active", unit: "count", billedBy: "provider", source: "Inventario único de números de la empresa", enforced: false },
  { metric: "voice.ai_minutes", unit: "minutes", billedBy: "provider", source: "Registro de llamadas de Vapi", enforced: false },
  { metric: "voice.ai_tokens", unit: "tokens", billedBy: "platform", source: "Créditos de Elephant IA (trabajo transversal de periodos y créditos)", enforced: false },
];

export interface UsageLike { seconds: number; inbound: number; outbound: number; missed: number }

/** Valores medidos del consumo mensual que ya consulta el panel; nunca inventa lo que el proveedor no ha devuelto. */
export function telephonyUsageRows(usage: UsageLike | null, activeNumbers: number | null): Array<{ metric: string; value: number | null }> {
  return [
    { metric: "telephony.call_minutes", value: usage ? Math.round(usage.seconds / 60) : null },
    { metric: "telephony.calls", value: usage ? usage.inbound + usage.outbound + usage.missed : null },
    { metric: "telephony.numbers_active", value: activeNumbers },
  ];
}

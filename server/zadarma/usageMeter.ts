/**
 * Consumo de telefonía en el Elephant Resource Manager (solo cantidades agregadas por empresa: ni números ni contenido).
 *
 * Dos cosas distintas que NO se mezclan:
 *  - lo que consume Elephant (peticiones a la API, errores, reintentos, tiempo, avisos recibidos): recurso propio;
 *  - llamadas, minutos y SMS: consumo que la empresa paga directamente a Zadarma. Se cuentan como cantidad y NUNCA como coste
 *    de la plataforma (no se emite ninguna métrica `ext.zadarma.cost.*` ni hay tarifa para ellas en costs.ts).
 *
 * Medir nunca rompe la operación. En el recorrido de prueba las cifras son simuladas.
 */
import { endpointOf, meterExternalCall } from "../_core/externalMetering";
import { meter } from "../_core/metering";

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
} as const;

const safe = (f: () => void) => {
  try {
    f();
  } catch {
    // La medición nunca afecta a la operación medida.
  }
};

/** Una petición hecha al proveedor (status `null`: sin respuesta). El punto de acceso va sin identificadores. */
export function meterProviderAttempt(path: string, ms: number, status: number | null): void {
  safe(() => meterExternalCall("zadarma", endpointOf(`https://api.invalid${path.replace(/^\/v1/, "")}`), ms, status));
}

export const meterRetry = () => safe(() => meter(TELEPHONY_METRICS.RETRIES));

export function meterSms(direction: "in" | "out", count: number): void {
  safe(() => {
    if (count > 0) meter(direction === "in" ? TELEPHONY_METRICS.SMS_IN : TELEPHONY_METRICS.SMS_OUT, count);
  });
}

/**
 * Aviso de Zadarma ya verificado y procesado. Llamadas y minutos se cuentan solo con el aviso de fin APLICADO (un aviso
 * repetido no vuelve a contar).
 */
export function meterWebhook(body: Record<string, unknown>, outcome: string): void {
  safe(() => {
    meter(TELEPHONY_METRICS.WEBHOOKS);
    if (outcome === "duplicate") return void meter(TELEPHONY_METRICS.WEBHOOK_DUPLICATES);
    if (outcome !== "applied") return;
    if (body.event === "SMS") return meterSms("in", 1);
    if (body.event !== "NOTIFY_END" && body.event !== "NOTIFY_OUT_END") return;
    const out = body.event === "NOTIFY_OUT_END";
    meter(out ? TELEPHONY_METRICS.CALLS_OUT : TELEPHONY_METRICS.CALLS_IN);
    const seconds = Number(body.duration);
    if (body.disposition === "answered" && Number.isFinite(seconds) && seconds > 0) meter(out ? TELEPHONY_METRICS.MINUTES_OUT : TELEPHONY_METRICS.MINUTES_IN, seconds / 60);
  });
}

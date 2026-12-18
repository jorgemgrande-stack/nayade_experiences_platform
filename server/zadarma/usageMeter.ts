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

import { TELEPHONY_METRICS } from "../../shared/telephonyMetering";
export { TELEPHONY_METRICS };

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

/** Un pedido de numeración ejecutado con el proveedor (el coste lo factura Zadarma a la cuenta que lo contrata). */
export const meterNumberOrdered = () => safe(() => meter(TELEPHONY_METRICS.NUMBERS_ORDERED));

/** Ajuste con signo de los minutos de llamadas medidos (decisión humana sobre un conflicto): deja el contador igual que el registro. */
export function meterMinutesAdjustment(direction: "in" | "out", seconds: number): void {
  safe(() => {
    if (Number.isFinite(seconds) && seconds !== 0) meter(direction === "out" ? TELEPHONY_METRICS.MINUTES_OUT : TELEPHONY_METRICS.MINUTES_IN, seconds / 60);
  });
}

export function meterSms(direction: "in" | "out", count: number): void {
  safe(() => {
    if (count > 0) meter(direction === "in" ? TELEPHONY_METRICS.SMS_IN : TELEPHONY_METRICS.SMS_OUT, count);
  });
}

/**
 * Aviso de Zadarma ya verificado y procesado. Llamadas y minutos se cuentan solo con el aviso de fin APLICADO (un aviso
 * repetido no vuelve a contar).
 */
export function meterWebhook(body: Record<string, unknown>, outcome: string, billable?: { newCall: boolean; extraSeconds: number } | null): void {
  safe(() => {
    meter(TELEPHONY_METRICS.WEBHOOKS);
    if (outcome === "duplicate") return void meter(TELEPHONY_METRICS.WEBHOOK_DUPLICATES);
    if (outcome !== "applied") return;
    if (body.event === "SMS") return meterSms("in", 1);
    if (body.event !== "NOTIFY_END" && body.event !== "NOTIFY_OUT_END") return;
    const out = body.event === "NOTIFY_OUT_END";
    // Con el detalle del servicio de llamadas (camino real) solo se mide lo nuevo: un segundo aviso de fin de la misma llamada no la
    // vuelve a contar y sus minutos solo suman la diferencia. Sin detalle (llamadas sueltas de prueba) se mide el aviso entero.
    const seconds = billable ? billable.extraSeconds : Number(body.duration);
    if (!billable || billable.newCall) meter(out ? TELEPHONY_METRICS.CALLS_OUT : TELEPHONY_METRICS.CALLS_IN);
    if (Number.isFinite(seconds) && (billable ? seconds !== 0 : body.disposition === "answered" && seconds > 0)) meter(out ? TELEPHONY_METRICS.MINUTES_OUT : TELEPHONY_METRICS.MINUTES_IN, seconds / 60);
  });
}

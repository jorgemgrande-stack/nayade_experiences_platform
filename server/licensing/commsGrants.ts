/**
 * Elephant Connect · Comunicaciones: qué concede una contratación de Elephant Voice (decisión de Dirección del 25/12/2026).
 *
 * Voice es la centralita telefónica (capacidad `phone`); la IA de voz es Elephant Reception AI (`voice-ai` / `reception-ai`).
 * Hasta ahora el producto `connect-voice` concedía `voice-ai`. Para que una contratación NUEVA no abra la recepcionista:
 *   - una partida de `connect-voice` concede `phone` y NO `voice-ai`;
 *   - salvo derecho histórico, que no se retira: partidas anteriores a la fecha de corte, o suscripciones que ya tienen
 *     `voice-ai` concedida por esa misma suscripción (se conserva mientras la partida siga viva).
 * No cambia contratos, precios ni licencias existentes: solo decide qué se AÑADE al reconciliar partidas nuevas.
 * La fuente de verdad del catálogo persistido no se toca (aditivo y reversible quitando esta regla).
 */
export const COMMS_SPLIT_CUTOFF_MS = Date.parse("2026-12-26T00:00:00Z");

const VOICE_PRODUCT = "connect-voice";

export interface GrantContext {
  productKey: string;
  effectiveFrom: number;
  /** ¿La suscripción ya tiene `voice-ai` concedida por ella misma (activa o suspendida, no cancelada)? */
  holdsVoiceAi: boolean;
}

/** Capacidades que concede de verdad una partida: las del producto, ajustadas a la separación Voice / Reception AI. */
export function adjustCommsCapabilities(caps: ReadonlySet<string>, ctx: GrantContext): Set<string> {
  const out = new Set(caps);
  if (ctx.productKey !== VOICE_PRODUCT || !out.has("voice-ai")) return out;
  const historic = ctx.holdsVoiceAi || ctx.effectiveFrom < COMMS_SPLIT_CUTOFF_MS;
  if (!historic) {
    out.delete("voice-ai");
    out.add("phone");
  }
  return out;
}

/** Todas las capacidades que ESTE producto puede haber concedido (histórica o nueva): para activar o retirar lo que ya tiene concedido. */
export function possibleCommsCapabilities(productKey: string, caps: ReadonlySet<string>): Set<string> {
  const out = new Set(caps);
  if (productKey === VOICE_PRODUCT && out.has("voice-ai")) out.add("phone");
  return out;
}

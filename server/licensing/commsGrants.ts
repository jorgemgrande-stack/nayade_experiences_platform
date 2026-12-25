/**
 * Elephant Connect · Comunicaciones: qué concede una contratación de Elephant Voice (orden de Dirección del 25/12/2026).
 *
 * Voice es la centralita telefónica convencional (capacidad `phone`). La IA de voz es Elephant Reception AI (`reception-ai`,
 * con las pantallas de `voice-ai`). Hasta ahora el producto `connect-voice` concedía `voice-ai`.
 *
 * REGLA DE NUEVAS CONTRATACIONES (única fuente): `connect-voice` concede `phone` y NUNCA `voice-ai`. Se aplica al leer el catálogo
 * (`effectiveProductCapabilities`, desde snapshot.ts y subscriptions/ports.ts), así que alcanza a todo lo que concede capacidades:
 * suscripciones, condiciones comerciales, cortesías, módulos con cortesía, activación interna y el marketplace.
 *
 * COMPATIBILIDAD HISTÓRICA (no se retira ningún derecho): una partida de `connect-voice` conserva `voice-ai` y NO recibe `phone`
 * (no se convierten las licencias `voice-ai` en `phone`) si:
 *   1. empezó antes de `COMMS_SPLIT_CUTOFF_MS` (contrato histórico), o
 *   2. la suscripción tiene alguna partida de `connect-voice` anterior al corte (renovación, cambio de plan o reactivación de un
 *      contrato histórico), o
 *   3. la propia licencia `voice-ai` ya está concedida por ese mismo origen y no está cancelada (concesión existente).
 * Una contratación nueva (partida posterior al corte, sin nada de lo anterior) no hereda derechos históricos por reutilizar la clave.
 * Una licencia `voice-ai` concedida por un operador o por cortesía conserva su origen: este módulo nunca la toca.
 *
 * Fecha de corte: 26/12/2026 00:00 UTC (el día siguiente a la orden y a la PR #1727). Es una constante: cambiarla es un cambio de código revisable.
 */
export const COMMS_SPLIT_CUTOFF_MS = Date.parse("2026-12-26T00:00:00Z");

export const VOICE_PRODUCT = "connect-voice";

/** Capacidades que concede de verdad un producto en una contratación NUEVA (se aplica al leer el catálogo). */
export function effectiveProductCapabilities(productKey: string, caps: readonly string[]): string[] {
  if (productKey !== VOICE_PRODUCT) return [...caps];
  const out = caps.filter((c) => c !== "voice-ai");
  if (!out.includes("phone")) out.push("phone");
  return out;
}

export interface GrantContext {
  productKey: string;
  effectiveFrom: number;
  /** ¿La suscripción tiene alguna partida de `connect-voice` anterior al corte? */
  historicSubscription: boolean;
  /** ¿La suscripción ya tiene `voice-ai` concedida por ella misma (no cancelada)? */
  holdsVoiceAi: boolean;
}

export const isHistoricVoice = (c: Omit<GrantContext, "productKey">): boolean => c.holdsVoiceAi || c.historicSubscription || c.effectiveFrom < COMMS_SPLIT_CUTOFF_MS;

/** Capacidades de UNA partida ya con la regla de nuevas contrataciones: si es un contrato histórico, `voice-ai` en lugar de `phone`. */
export function adjustCommsCapabilities(caps: ReadonlySet<string>, ctx: GrantContext): Set<string> {
  const out = new Set(caps);
  if (ctx.productKey !== VOICE_PRODUCT || !isHistoricVoice(ctx)) return out;
  out.delete("phone");
  out.add("voice-ai");
  return out;
}

/** Todo lo que `connect-voice` puede haber concedido (histórica o nueva): para activar lo pendiente o detectar bajas efectivas. */
export function possibleCommsCapabilities(productKey: string, caps: ReadonlySet<string>): Set<string> {
  const out = new Set(caps);
  if (productKey === VOICE_PRODUCT) {
    out.add("phone");
    out.add("voice-ai");
  }
  return out;
}

/**
 * Pilotos internos: disponibilidad para PRUEBAS CORPORATIVAS, independiente de la disponibilidad comercial.
 *
 * Un producto puede seguir «Próximamente» (o «En preparación») de cara a los clientes y, a la vez, poder activarse como
 * «piloto interno» en la empresa corporativa. Reglas (todas en el servidor, nunca en el cliente):
 *  - Solo entran aquí los productos revisados uno a uno por Dirección/ingeniería (ver la matriz de pilotos). La lista es
 *    una constante del código: nada se activa automáticamente ni se puede ampliar desde la interfaz.
 *  - Solo afecta a la oferta de la empresa interna (`internalOffer`); la oferta comercial y los estados del catálogo no se
 *    tocan: un cliente comercial sigue viendo «Próximamente».
 *  - Activar un piloto concede únicamente las capacidades del producto, igual que cualquier activación interna, y es
 *    reversible (desactivar conserva los datos).
 */
export interface InternalPilot {
  /** Clave del producto de catálogo (puede ser un paquete). */
  key: string;
  /** Qué se prueba y con qué límites (se muestra al activar). */
  scope: string;
  /** Fecha de la revisión que lo habilitó (AAAA-MM-DD). */
  reviewedAt: string;
}

export const INTERNAL_PILOTS: readonly InternalPilot[] = [];

const BY_KEY = new Map(INTERNAL_PILOTS.map((p) => [p.key, p] as const));
export const pilotOf = (key: string): InternalPilot | null => BY_KEY.get(key) ?? null;
export const isInternalPilot = (key: string): boolean => BY_KEY.has(key);

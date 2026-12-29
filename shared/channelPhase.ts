/**
 * channelPhase.ts — fase de un canal de atención (Reception AI por voz, Voice…) para el panel de CUALQUIER empresa.
 * Función pura sobre evidencia comprobable; no depende de una empresa ni de un asistente concretos.
 *
 *   contracted → pending_setup → configured → connected → real_test_pending → ready_to_activate → active ⇄ disabled
 *   (with_incidents en cualquier punto en que algo antes correcto falla)
 *
 * «Preparado para activar» exige la aceptación superada (prueba real revisada) con el servicio aún sin activar.
 * Nunca se presume una prueba real: sin ella un servicio activado queda en «prueba real pendiente».
 */
export type ChannelPhase = "contracted" | "pending_setup" | "configured" | "connected" | "real_test_pending" | "ready_to_activate" | "active" | "disabled" | "with_incidents";

export interface ChannelEvidence {
  /** Credenciales o conexión con el proveedor guardadas. */
  credentialsOk: boolean;
  /** El asistente/recurso existe en el proveedor y coincide con la configuración (sincronizado). */
  connected: boolean;
  /** Interruptor del servicio activado por la empresa. */
  activated: boolean;
  /** Consta al menos una llamada real atendida por el servicio. */
  realCallSeen: boolean;
  /** La aceptación con la empresa ya se ha superado (prueba real hecha y revisada) aunque el servicio aún no esté activado. */
  acceptancePassed: boolean;
  /** Algo que ya estaba correcto ha fallado (clave retirada, asistente borrado, errores del proveedor). */
  incident: boolean;
}

export function channelPhase(e: Partial<ChannelEvidence> | null | undefined): ChannelPhase {
  const x = { credentialsOk: false, connected: false, activated: false, realCallSeen: false, acceptancePassed: false, incident: false, ...(e ?? {}) };
  if (x.incident) return "with_incidents";
  if (!x.credentialsOk) return x.connected ? "with_incidents" : "pending_setup";
  if (!x.connected) return "configured"; // sin sincronizar con el proveedor (activado o no) aún no está conectado
  if (x.activated) return x.realCallSeen ? "active" : "real_test_pending";
  // Sin activar: con llamadas reales previas estuvo en servicio y ahora está desactivado; con la aceptación superada está preparado.
  if (x.realCallSeen) return "disabled";
  return x.acceptancePassed ? "ready_to_activate" : "connected";
}

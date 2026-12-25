/**
 * Capacidades de telefonía por proveedor. La pantalla se adapta a lo que el proveedor DECLARA poder hacer: una operación que no
 * consta como soportada no muestra botón (nada muerto ni prometido). Hoy hay un solo proveedor (Zadarma); otro futuro declara el suyo.
 *
 * Estados: «yes» soportada y verificada · «unverified» prevista pero sin confirmar con el proveedor (sin botón) · «no» no existe.
 */
export type PhoneProviderId = "zadarma";
export type Support = "yes" | "unverified" | "no";
export type PhoneOperation =
  | "receiveEvents" | "callHistory" | "extensionsRead" | "routingRead" | "webPhone" | "mute" | "hangup"
  | "hold" | "dtmf" | "transferBlind" | "transferAttended" | "clickToCall" | "routingWrite" | "recordingLink" | "presence";

export const PROVIDER_CAPABILITIES: Record<PhoneProviderId, Record<PhoneOperation, Support>> = {
  zadarma: {
    receiveEvents: "yes", callHistory: "yes", extensionsRead: "yes", routingRead: "yes", webPhone: "yes", mute: "yes", hangup: "yes",
    // Pendientes de respuesta del soporte del proveedor: preparadas en el contrato, sin botón hasta confirmarse.
    hold: "unverified", dtmf: "unverified", transferBlind: "unverified", transferAttended: "unverified",
    clickToCall: "unverified", routingWrite: "unverified", recordingLink: "yes", presence: "no",
  },
};

export const supports = (p: PhoneProviderId, op: PhoneOperation): boolean => PROVIDER_CAPABILITIES[p][op] === "yes";

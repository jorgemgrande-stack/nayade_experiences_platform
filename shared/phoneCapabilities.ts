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
  | "hold" | "dtmf" | "transferBlind" | "transferAttended" | "clickToCall" | "routingWrite" | "scheduleWrite" | "recordingLink" | "presence";

export const PROVIDER_CAPABILITIES: Record<PhoneProviderId, Record<PhoneOperation, Support>> = {
  zadarma: {
    receiveEvents: "yes", callHistory: "yes", extensionsRead: "yes", routingRead: "yes", webPhone: "yes", mute: "yes", hangup: "yes",
    // Pendientes de respuesta del soporte del proveedor: preparadas en el contrato, sin botón hasta confirmarse.
    hold: "unverified", dtmf: "unverified", transferBlind: "unverified", transferAttended: "unverified",
    clickToCall: "unverified", routingWrite: "unverified", scheduleWrite: "no", recordingLink: "yes", presence: "no",
  },
};

export const supports = (p: PhoneProviderId, op: PhoneOperation): boolean => PROVIDER_CAPABILITIES[p][op] === "yes";

/**
 * Limitación exacta y referencia documental que falta para cada operación que no está en «yes». Texto de producto en
 * `telefoniaPhone.limits.<op>`; aquí solo la clave y la referencia técnica para quien lo revise.
 */
export const CAPABILITY_LIMITS: Partial<Record<PhoneOperation, { missing: string }>> = {
  hold: { missing: "Operación de espera en el widget WebRTC o en la señalización SIP del proveedor: sin documentación oficial ni función pública del widget." },
  dtmf: { missing: "Envío de tonos desde código propio: el widget solo documenta su teclado interno; no hay método público para enviar DTMF." },
  transferBlind: { missing: "Las transferencias se documentan marcando #<ext># o *<ext>#; falta una vía pública para enviar esos tonos desde la interfaz propia." },
  transferAttended: { missing: "Igual que la directa, además de poder hablar con el destino antes de transferir: sin referencia oficial del widget." },
  clickToCall: { missing: "GET /v1/request/callback existe y está documentado, pero exige el ámbito de gasto «calls», cerrado por decisión de Dirección." },
  routingWrite: { missing: "PUT /v1/pbx/ivr/scenario/edit usa cuerpo JSON y la firma de ese cuerpo no está confirmada en la documentación oficial." },
  scheduleWrite: { missing: "La API del proveedor no tiene método para crear ni cambiar horarios, festivos o respuesta fuera de horario: solo se configuran en su panel." },
  presence: { missing: "El proveedor no publica disponibilidad/ocupación de extensiones en sus avisos: no se infiere de que el widget esté cargado." },
};

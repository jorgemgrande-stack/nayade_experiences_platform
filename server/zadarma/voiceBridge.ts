/**
 * Elephant Voice sobre Zadarma: plan de conexión entre la numeración de Zadarma (transporte de llamadas) y el motor de voz
 * que ya usa la plataforma, Vapi (`server/voiceSetup.ts`). El agente, su configuración y su conocimiento siguen gestionándose
 * en «Llamadas IA»; aquí solo se prepara la ruta SIP.
 *
 *  - Entrante: el número de Zadarma se redirige (`/v1/direct_numbers/set_sip_id/` admite una dirección SIP URI externa) a la
 *    dirección SIP del número en Vapi.
 *  - Saliente: Vapi marca por un «trunk SIP propio» (BYOC) hacia sip.zadarma.com:5061 (TLS) con las credenciales SIP de la
 *    cuenta (datos de conexión de la guía BYOC de Zadarma).
 *  - Transferencia: herramienta `transferCall` del asistente hacia una extensión o teléfono humano.
 *
 * Lo de Zadarma está tomado de su documentación. Lo de Vapi (forma de las credenciales BYO y de la herramienta de transferencia,
 * dirección SIP del número) NO está comprobado en esta sesión: queda marcado «pendiente de validar» y NO se ejecuta nada contra
 * Vapi desde aquí (solo se construye el plan). Ningún dato secreto se incluye: las contraseñas van como marcadores.
 */
export const ZADARMA_SIP_HOST = "sip.zadarma.com";
export const ZADARMA_SIP_PORT = 5061;
/** Direcciones desde las que Zadarma origina las llamadas entrantes (lista de acceso del trunk, guía BYOC). */
export const ZADARMA_SIP_ACL = ["185.45.152.216", "185.45.155.33"] as const;

export type CheckState = "documented" | "pending_validation";
export interface BridgeCheck { step: string; state: CheckState; detail: string }

export interface VoiceBridgePlan {
  number: string;
  inbound: { setSipId: string; note: string };
  outbound: { credential: Record<string, unknown>; phoneNumber: Record<string, unknown> };
  transfer: { tool: Record<string, unknown> | null; note: string };
  checks: BridgeCheck[];
}

export function voiceBridgePlan(i: { number: string; assistantId: string | null; sipLogin: string | null; transferTo: string | null; transferMessage: string | null; vapiSipDomain?: string }): VoiceBridgePlan {
  const domain = i.vapiSipDomain ?? "sip.vapi.ai";
  const transferTo = i.transferTo;
  const humanNumber = transferTo && /^\+\d{8,15}$/.test(transferTo) ? transferTo : null;
  return {
    number: i.number,
    inbound: {
      setSipId: `sip:${i.number}@${domain};transport=tls`,
      note: "Se aplica con PUT /v1/direct_numbers/set_sip_id/ (sip_id = dirección SIP URI externa). La dirección exacta del número en Vapi se confirma en un piloto.",
    },
    outbound: {
      credential: {
        provider: "byo-sip-trunk",
        name: "Zadarma",
        gateways: [{ ip: ZADARMA_SIP_HOST, port: ZADARMA_SIP_PORT, inboundEnabled: false, outboundEnabled: true }],
        outboundAuthenticationPlan: { authUsername: i.sipLogin ?? "<login SIP de la cuenta>", authPassword: "<contraseña SIP: se toma de la bóveda, nunca se muestra>" },
      },
      phoneNumber: { provider: "byo-phone-number", number: i.number, numberE164CheckEnabled: false, assistantId: i.assistantId ?? "<asistente elegido en Llamadas IA>", credentialId: "<id de la credencial anterior>" },
    },
    transfer: humanNumber
      ? { tool: { type: "transferCall", destinations: [{ type: "number", number: humanNumber, message: i.transferMessage ?? undefined }] }, note: "Transferencia a un teléfono humano." }
      : { tool: null, note: transferTo ? `La extensión ${transferTo} se alcanza marcando por el trunk SIP; Vapi necesita un destino en formato de teléfono o SIP: se define en el piloto.` : "Sin destino humano configurado." },
    checks: [
      { step: "Datos del trunk de Zadarma (TLS, sip.zadarma.com:5061, ACL, credenciales SIP)", state: "documented", detail: "Guía oficial «Zadarma como BYOC»." },
      { step: "Redirección del número a una dirección SIP externa", state: "documented", detail: "Método set_sip_id del API de números." },
      { step: "Forma de la credencial BYO y del número en Vapi", state: "pending_validation", detail: "Pendiente de comprobar con la API de Vapi en un piloto." },
      { step: "Códecs, canales máximos y audio de extremo a extremo", state: "pending_validation", detail: "Zadarma no lo documenta; solo se comprueba con una llamada real." },
      { step: "Herramienta de transferencia hacia la persona", state: "pending_validation", detail: "Depende de las capacidades reales del motor de voz." },
    ],
  };
}

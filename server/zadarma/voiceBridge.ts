/**
 * Elephant Voice sobre Zadarma: plan de conexión entre la numeración de Zadarma y el motor de voz que ya usa la plataforma, Vapi
 * (`server/voiceSetup.ts`). Sigue la guía oficial «Integración Zadarma y VAPI.ai» (zadarma.com/es/support/instructions/vapiai/):
 *
 *  - Vapi se conecta como una EXTENSIÓN de la centralita virtual: credencial `byo-sip-trunk` hacia `pbx.zadarma.com` con el usuario
 *    `<id de centralita>-<extensión>` y la contraseña de esa extensión (no son las claves de la API ni el SIP de la cuenta).
 *  - Entrante: en el PANEL de Zadarma (Mi Centralita → Extensiones → «Desvío y correo de voz», condición «Siempre», «Servidor externo
 *    (SIP URI)») se desvía la extensión a `<número E.164>@sip.vapi.ai`. Es un paso que exige salir al proveedor: la API documentada
 *    no lo cubre de forma confirmada.
 *  - Saliente: el número se añade en Vapi como `byo-phone-number` ligado a esa credencial.
 *  - Transferencia: herramienta `transferCall` del asistente hacia un teléfono humano.
 *
 * Solo se CONSTRUYE el plan: no se ejecuta nada contra Vapi ni contra Zadarma desde aquí. Ningún secreto se incluye: la contraseña
 * va como marcador y se toma de la bóveda de la empresa en el momento de aplicarla.
 */
export const ZADARMA_SIP_HOST = "pbx.zadarma.com";
export const VAPI_SIP_DOMAIN = "sip.vapi.ai";

export type CheckState = "documented" | "pending_validation";
export interface BridgeCheck { step: string; state: CheckState; detail: string }

export interface VoiceBridgePlan {
  number: string;
  /** Paso del lado del proveedor (panel de Zadarma): la guía lo hace a mano y no hay método de API confirmado. */
  inbound: { providerPanelStep: string; forwardTo: string; note: string };
  outbound: { credential: Record<string, unknown>; phoneNumber: Record<string, unknown> };
  transfer: { tool: Record<string, unknown> | null; note: string };
  /** Lo que obliga a salir de Elephant (panel del proveedor o de Vapi). */
  outsideSteps: string[];
  checks: BridgeCheck[];
}

export function voiceBridgePlan(i: { number: string; assistantId: string | null; sipLogin: string | null; transferTo: string | null; transferMessage: string | null; vapiSipDomain?: string }): VoiceBridgePlan {
  const domain = i.vapiSipDomain ?? VAPI_SIP_DOMAIN;
  const transferTo = i.transferTo;
  const humanNumber = transferTo && /^\+\d{8,15}$/.test(transferTo) ? transferTo : null;
  return {
    number: i.number,
    inbound: {
      providerPanelStep: "Mi Centralita → Extensiones → (la extensión) → «Desvío y correo de voz»: condición «Siempre», «Desvío a» = «Servidor externo (SIP URI)».",
      forwardTo: `${i.number}@${domain}`,
      note: "Lo hace la persona titular en el panel de Zadarma (la guía oficial lo describe así). Elephant no lo aplica por la API.",
    },
    outbound: {
      credential: {
        provider: "byo-sip-trunk",
        name: "Zadarma",
        gateways: [{ ip: ZADARMA_SIP_HOST, inboundEnabled: false }],
        outboundLeadingPlusEnabled: true,
        outboundAuthenticationPlan: { authUsername: i.sipLogin ?? "<id de la centralita>-<extensión>", authPassword: "<contraseña SIP de la extensión: se toma de la bóveda, nunca se muestra>" },
      },
      phoneNumber: { provider: "byo-phone-number", number: i.number, numberE164CheckEnabled: false, assistantId: i.assistantId ?? "<asistente elegido en Llamadas IA>", credentialId: "<id de la credencial anterior>" },
    },
    transfer: humanNumber
      ? { tool: { type: "transferCall", destinations: [{ type: "number", number: humanNumber, message: i.transferMessage ?? undefined }] }, note: "Transferencia a un teléfono humano." }
      : { tool: null, note: transferTo ? `La extensión ${transferTo} se alcanza marcando por el trunk SIP; Vapi necesita un destino en formato de teléfono o SIP: se define en el piloto.` : "Sin destino humano configurado." },
    outsideSteps: [
      "Zadarma (panel): número virtual conectado, centralita virtual con una extensión y su contraseña SIP.",
      "Zadarma (panel): desvío de esa extensión al servidor externo (SIP URI) del agente.",
      "Vapi: clave privada, credencial de trunk SIP, número propio y asistentes de entrada y salida.",
    ],
    checks: [
      { step: "Credencial de trunk hacia pbx.zadarma.com con usuario <centralita>-<extensión>", state: "documented", detail: "Guía oficial «Integración Zadarma y VAPI.ai»." },
      { step: "Desvío de la extensión a un servidor externo (SIP URI)", state: "documented", detail: "Paso del panel de Zadarma de esa misma guía; sin método de API confirmado." },
      { step: "Forma de la credencial y del número en la API de Vapi", state: "documented", detail: "Mismos parámetros que describe la guía oficial; no se ha ejecutado contra Vapi." },
      { step: "Códecs, canales máximos, lista de IP y audio de extremo a extremo", state: "pending_validation", detail: "La guía no los documenta; solo se comprueba con una llamada real." },
      { step: "Herramienta de transferencia hacia la persona", state: "pending_validation", detail: "Depende de las capacidades reales del motor de voz." },
    ],
  };
}

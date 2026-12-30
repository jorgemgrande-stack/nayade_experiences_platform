/**
 * voiceZadarmaAdapter.ts — ADAPTADOR de Zadarma para entregar la llamada desviada al asistente de Vapi de la empresa (customer_owned).
 * Separado del contrato genérico (`voiceElaPhone.ts`, URI aleatorio secreto), que NO vale para Zadarma.
 *
 * Confirmado por Zadarma (27/12, respuesta técnica): el desvío (`POST /v1/pbx/redirection/`, `type=sip_uri`) no admite campos
 * personalizados ni parámetros adicionales y «solo debe utilizarse el número virtual». Formato documentado en su guía oficial:
 * `+NÚMERO_INTERNACIONAL@sip.vapi.ai`, sin `sip:`. En Vapi eso exige la troncal propia: credencial `byo-sip-trunk` + número
 * `byo-phone-number` + asistente asignado al número (procedimiento en docs/reception-ai/ZADARMA-VAPI-DESTINO-SIP.md).
 *
 * Solo funciones puras: NO llama a Zadarma ni a Vapi, no guarda ni registra credenciales ni destinos. La aplicación real es de una
 * persona con Dirección presente. Nada aquí se presenta como «listo para Zadarma» mientras haya puntos sin confirmar por Vapi.
 */
import { ELEA_SIP_DOMAIN } from "./voiceElaPhone";

const E164 = /^\+[1-9]\d{7,14}$/;

/** Número virtual en formato internacional con «+», o null. Admite espacios, puntos, guiones y paréntesis al escribirlo. */
export function zadarmaVirtualNumber(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t.startsWith("+")) return null; // sin «+» no hay certeza del prefijo internacional: no se adivina
  const n = `+${t.slice(1).replace(/[\s.\-()]/g, "")}`;
  return E164.test(n) ? n : null;
}

/** Destino del desvío: `+NÚMERO@sip.vapi.ai`. null si no es un número internacional válido (nunca un destino a medias). */
export function zadarmaDestinationFor(virtualNumber: string | null | undefined): string | null {
  const n = zadarmaVirtualNumber(virtualNumber);
  return n ? `${n}@${ELEA_SIP_DOMAIN}` : null;
}

/** ¿Es un destino que Zadarma admite? Solo número internacional + dominio de Vapi: un URI aleatorio NO. */
export function isZadarmaCompatibleDestination(dest: string | null | undefined): boolean {
  const d = (dest ?? "").trim();
  const at = d.lastIndexOf("@");
  return at > 0 && d.slice(at + 1) === ELEA_SIP_DOMAIN && zadarmaVirtualNumber(d.slice(0, at)) === d.slice(0, at);
}

export interface ZadarmaRedirection { type: "sip_uri"; destination: string; status: "on"; condition: "always" | "noanswer" }
/** Cuerpo del desvío (sin enviarlo): solo los parámetros que Zadarma admite. */
export function zadarmaRedirectionFor(virtualNumber: string | null | undefined, condition: "always" | "noanswer" = "always"): ZadarmaRedirection | null {
  const destination = zadarmaDestinationFor(virtualNumber);
  return destination ? { type: "sip_uri", destination, status: "on", condition } : null;
}

/** Titularidad: un número solo se usa si figura entre los de la cuenta de telefonía de ESTA empresa (lista de Phone, solo lectura). */
export function numberBelongsToTenant(virtualNumber: string | null | undefined, ownNumbers: ReadonlyArray<string>): boolean {
  const n = zadarmaVirtualNumber(virtualNumber);
  // Igual que Phone (numberBelongsToCompany): se comparan solo dígitos; la lista propia puede venir con o sin «+».
  const digits = (x: string) => x.replace(/\D/g, "");
  return !!n && ownNumbers.some((o) => digits(o) === digits(n));
}

export type ZadarmaVapiPoint = "documented_zadarma" | "confirmed_vapi" | "unconfirmed_vapi" | "unconfirmed_zadarma" | "missing_in_both";
/** Puntos del procedimiento y su estado. Mientras haya «sin confirmar», la integración no se presenta como lista. */
export const ZADARMA_VAPI_CHECKLIST: ReadonlyArray<{ id: string; state: ZadarmaVapiPoint; note: string }> = [
  { id: "destination_format", state: "documented_zadarma", note: "+NÚMERO@sip.vapi.ai, sin sip: (guía de Zadarma y su respuesta)." },
  { id: "vapi_host_format", state: "confirmed_vapi", note: "Soporte de Vapi (30/12): +NÚMERO@<credentialId>.sip.vapi.ai en la región US." },
  { id: "plus_sign", state: "confirmed_vapi", note: "Soporte de Vapi (30/12): guardar y enviar el número idéntico, con «+»." },
  { id: "inbound_gateway", state: "confirmed_vapi", note: "Soporte de Vapi (30/12): cada IP de señalización de Zadarma como gateway con inboundEnabled:true." },
  { id: "gateway_host", state: "unconfirmed_vapi", note: "Guía de Zadarma: pbx.zadarma.com; ejemplo de Vapi: sip.zadarma.com." },
  { id: "zadarma_source_ips", state: "unconfirmed_zadarma", note: "Zadarma da siete subredes para la telefonía en general; no dice cuáles envían el INVITE desviado." },
  { id: "assistant_assignment", state: "unconfirmed_vapi", note: "La guía asigna el asistente en el panel de Vapi; la API de números tiene assistantId pero no se ha ejecutado." },
  { id: "caller_and_pbx_call_id", state: "unconfirmed_zadarma", note: "Zadarma responde que como identificador de llamante se usa el número virtual: el original probablemente no llega. X-CID (Call-ID SIP) no está demostrado que equivalga a pbx_call_id." },
  { id: "native_userpart_in_forward", state: "unconfirmed_zadarma", note: "Con el SIP nativo de Vapi el destino es ID@sip.vapi.ai (ID no numérico). Zadarma confirmó el formato con número virtual; si acepta otro usuario en el desvío de la 103 se resuelve con la respuesta del soporte o en la llamada de aceptación." },
];
export const zadarmaVapiReady = (): boolean => ZADARMA_VAPI_CHECKLIST.every((c) => c.state === "documented_zadarma");


// ── Fase A (29/12): arquitectura SIP con el recurso NATIVO de Vapi que ya existe ─────────────────────────────────────────────
// Recurso de Vapi «Elea · atención telefónica» (proveedor vapi): dirección SIP nativa personalizada en sip.vapi.ai, sin byo-phone-number ni credencial BYO. La documentación de Vapi describe ese destino como solo de entrada y sin autenticación ni registro
// (`sip:USUARIO@sip.vapi.ai`, usuario libre; en la UE `sip.eu.vapi.ai`); la guía de Zadarma usa número virtual + troncal BYO. Ambas son modalidades distintas.

export const VAPI_SIP_HOSTS = ["sip.vapi.ai", "sip.eu.vapi.ai"] as const;
const NATIVE_USER = /^[A-Za-z0-9._-]{6,80}$/;

/**
 * Destino de desvío a partir de la dirección SIP NATIVA de Vapi (`sip:ID@sip.vapi.ai`) → `ID@sip.vapi.ai` (sin «sip:» ni «+»).
 * null si no es un SIP nativo válido (usuario con «+», vacío, host ajeno…). El identificador funciona como secreto: no se registra ni se muestra.
 */
export function zadarmaNativeDestinationFor(sipUri: string | null | undefined): string | null {
  const t = (sipUri ?? "").trim().replace(/^sip:/i, "");
  const at = t.lastIndexOf("@");
  if (at <= 0) return null;
  const user = t.slice(0, at), host = t.slice(at + 1).toLowerCase();
  return NATIVE_USER.test(user) && (VAPI_SIP_HOSTS as readonly string[]).includes(host) ? `${user}@${host}` : null;
}

export type SipArchitectureId = "native_sip" | "byo_number" | "byo_number_credential_host";
export interface SipArchitecture {
  id: SipArchitectureId;
  /** Recursos nuevos que habría que crear en Vapi (ninguno = aprovecha los existentes). */
  newVapiResources: string[];
  destinationExample: string;
  state: "recommended_first" | "documented_alternative" | "fallback_if_vapi_rejects";
  /** Cuándo se elige y qué prueba lo decide (única en la aceptación real con Jorge). */
  choose: string;
}
export const ZADARMA_VAPI_ARCHITECTURES: ReadonlyArray<SipArchitecture> = [
  { id: "byo_number_credential_host", newVapiResources: ["credencial byo-sip-trunk", "número byo-phone-number"], destinationExample: "+<NÚMERO-VIRTUAL>@<ID-CREDENCIAL>.sip.vapi.ai", state: "recommended_first",
    choose: "Primera opción: es la única que el soporte de Vapi ha confirmado para este recorrido (30/12), con los gateways de Zadarma en entrada." },
  { id: "byo_number", newVapiResources: ["credencial byo-sip-trunk", "número byo-phone-number"], destinationExample: "+<NÚMERO-VIRTUAL>@sip.vapi.ai", state: "documented_alternative",
    choose: "Solo si Zadarma no admite el identificador de credencial en el host del desvío. Es el formato de la guía de Zadarma." },
  { id: "native_sip", newVapiResources: [], destinationExample: "<ID-secreto>@sip.vapi.ai", state: "fallback_if_vapi_rejects",
    choose: "Último recurso: reutiliza el recurso nativo existente, pero ningún proveedor lo ha confirmado para este desvío." },
];

/** Subredes publicadas por Zadarma (respuesta del 30/12). Vapi admite máscaras de 24 a 32 y exige IPv4 numérica para la entrada. */
export const ZADARMA_SUBNETS = ["185.45.152.0/24", "185.45.154.0/24", "185.45.155.0/24", "195.122.19.0/27", "103.109.103.64/28", "91.203.21.0/27", "31.31.222.192/27"] as const;
/** Gateways SOLO de entrada para la troncal (cuerpo, sin enviarlo). */
export const zadarmaInboundGateways = () => ZADARMA_SUBNETS.map((c) => ({ ip: c.split("/")[0], netmask: Number(c.split("/")[1]), inboundEnabled: true, outboundEnabled: false }));

/** Destino confirmado por Vapi: `+NÚMERO@<credentialId>.sip.vapi.ai`. null sin número o sin identificador de credencial. */
export function zadarmaTrunkDestinationFor(virtualNumber: string | null | undefined, credentialId: string | null | undefined): string | null {
  const n = zadarmaVirtualNumber(virtualNumber);
  const c = (credentialId ?? "").trim();
  return n && /^[A-Za-z0-9-]{8,80}$/.test(c) ? `${n}@${c}.${ELEA_SIP_DOMAIN}` : null;
}

// ── Fase G: niveles de preparación (sin forzar ningún «true») ────────────────────────────────────────────────────────────────
export type SipReadinessLevel =
  | "development_ready" | "provider_config_pending" | "config_validated" | "real_test_pending"
  | "real_test_passed" | "ready_to_activate" | "active" | "disabled" | "with_incidents";

export interface SipReadinessEvidence {
  /** Comprobaciones de SOLO LECTURA que se pueden repetir sin llamar. */
  vapiResourceFound: boolean;
  vapiAssistantLinked: boolean;
  vapiWebhookConfigured: boolean;
  zadarmaNumberOwned: boolean;
  /** Estado del desvío de la 103 leído de Zadarma (nunca escrito por esta función). */
  zadarmaForwardMatches: boolean;
  /** Evidencia guardada de una llamada real de aceptación (con Dirección presente). */
  realTestPassed: boolean;
  activated: boolean;
  /** Incidencias vigentes (fallos recientes del desvío, de Vapi o del webhook). */
  incidents: number;
}

/**
 * Nivel de preparación a partir de EVIDENCIA. La ausencia de respuesta del soporte no bloquea lo que se puede comprobar de otra forma.
 * Una llamada real superada no se presume: sin `realTestPassed` nunca se pasa de «prueba real pendiente».
 */
export function zadarmaVapiReadiness(e: Partial<SipReadinessEvidence> | null | undefined): SipReadinessLevel {
  const x = { vapiResourceFound: false, vapiAssistantLinked: false, vapiWebhookConfigured: false, zadarmaNumberOwned: false, zadarmaForwardMatches: false, realTestPassed: false, activated: false, incidents: 0, ...(e ?? {}) };
  if (x.activated && x.incidents > 0) return "with_incidents";
  if (x.activated) return x.realTestPassed ? "active" : "with_incidents"; // activa sin prueba real superada es una incidencia de proceso
  const configured = x.vapiResourceFound && x.vapiAssistantLinked && x.vapiWebhookConfigured && x.zadarmaNumberOwned && x.zadarmaForwardMatches;
  if (x.realTestPassed && configured) return x.incidents > 0 ? "with_incidents" : "ready_to_activate";
  if (x.realTestPassed) return "disabled"; // se probó y luego se desconfiguró: vuelve a solo humanos
  if (configured) return "real_test_pending";
  const partial = x.vapiResourceFound || x.vapiAssistantLinked || x.vapiWebhookConfigured || x.zadarmaForwardMatches;
  return partial ? "provider_config_pending" : "development_ready";
}

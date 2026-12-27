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

export type ZadarmaVapiPoint = "documented_zadarma" | "unconfirmed_vapi" | "missing_in_both";
/** Puntos del procedimiento y su estado. Mientras haya «sin confirmar», la integración no se presenta como lista. */
export const ZADARMA_VAPI_CHECKLIST: ReadonlyArray<{ id: string; state: ZadarmaVapiPoint; note: string }> = [
  { id: "destination_format", state: "documented_zadarma", note: "+NÚMERO@sip.vapi.ai, sin sip: (guía de Zadarma y su respuesta)." },
  { id: "vapi_host_format", state: "unconfirmed_vapi", note: "Vapi documenta {número}@{credentialId}.sip.vapi.ai; +número@sip.vapi.ai sin credencial no figura en su documentación." },
  { id: "plus_sign", state: "unconfirmed_vapi", note: "Zadarma usa «+»; la plantilla de Vapi muestra {phoneNumber} sin «+»." },
  { id: "inbound_gateway", state: "unconfirmed_vapi", note: "La guía crea el gateway con inboundEnabled:false; Vapi documenta inboundEnabled como «acepta llamadas entrantes» y exige IPv4 y whitelisting para entrada (401 si faltan)." },
  { id: "gateway_host", state: "unconfirmed_vapi", note: "Guía de Zadarma: pbx.zadarma.com; ejemplo de Vapi: sip.zadarma.com." },
  { id: "zadarma_source_ips", state: "missing_in_both", note: "Ninguna de las dos documentaciones da las IP de origen de Zadarma." },
  { id: "assistant_assignment", state: "unconfirmed_vapi", note: "La guía asigna el asistente en el panel de Vapi; la API de números tiene assistantId pero no se ha ejecutado." },
  { id: "caller_and_pbx_call_id", state: "unconfirmed_vapi", note: "Zadarma no admite parámetros propios; Vapi no documenta cabeceras de entrada: pbx_call_id no llega a Vapi (conciliación por evidencia, nunca por coincidencia horaria sola)." },
];
export const zadarmaVapiReady = (): boolean => ZADARMA_VAPI_CHECKLIST.every((c) => c.state === "documented_zadarma");

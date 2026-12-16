/**
 * Firma de Zadarma (solo servidor; las claves nunca salen de aquí).
 *
 *  - Peticiones a la API: cabecera `Authorization: <userKey>:<sign>`, con
 *    sign = base64( HMAC-SHA1 en HEXADECIMAL de  ruta + cadenaParámetros + md5(cadenaParámetros) ), parámetros ordenados por
 *    nombre y codificados como `http_build_query` de PHP (RFC 1738: espacio = «+»). La ruta incluye la versión y la barra
 *    final (p. ej. `/v1/info/balance/`). «Base64 del hexadecimal, no del binario» es lo que hacen los SDK oficiales.
 *  - Avisos (webhooks): cabecera `Signature` = base64 del HMAC-SHA1 de la concatenación de campos propia de cada evento,
 *    con el secreto de la cuenta. Se compara en tiempo constante.
 */
import crypto from "node:crypto";

export type Params = Record<string, string | number | boolean | null | undefined>;

const enc = (s: string) => encodeURIComponent(s).replace(/%20/g, "+").replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** `http_build_query` sobre los parámetros ordenados (los nulos y los indefinidos no se envían). */
export function paramsString(params: Params): string {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null)
    .sort()
    .map((k) => `${enc(k)}=${enc(String(typeof params[k] === "boolean" ? (params[k] ? 1 : 0) : params[k]))}`)
    .join("&");
}

const hmacHexB64 = (data: string, secret: string) => Buffer.from(crypto.createHmac("sha1", secret).update(data).digest("hex")).toString("base64");

export function signRequest(path: string, params: Params, secret: string): { query: string; sign: string } {
  const query = paramsString(params);
  const md5 = crypto.createHash("md5").update(query).digest("hex");
  return { query, sign: hmacHexB64(path + query + md5, secret) };
}

export const authorizationHeader = (userKey: string, sign: string) => `${userKey}:${sign}`;

/**
 * Campos que se concatenan (en este orden, sin separador) para firmar cada evento de aviso (zadarma.com/en/support/api/,
 * «Call notification system - webhook»). El SMS entrante firma el campo `result` completo. SPEECH_RECOGNITION y DOCUMENT
 * no documentan fórmula: se rechazan.
 */
export const WEBHOOK_SIGNED_FIELDS: Record<string, readonly string[]> = {
  NOTIFY_START: ["caller_id", "called_did", "call_start"],
  NOTIFY_IVR: ["caller_id", "called_did", "call_start"],
  NOTIFY_INTERNAL: ["caller_id", "called_did", "call_start"],
  NOTIFY_ANSWER: ["caller_id", "destination", "call_start"],
  NOTIFY_END: ["caller_id", "called_did", "call_start"],
  NOTIFY_OUT_START: ["internal", "destination", "call_start"],
  NOTIFY_OUT_END: ["internal", "destination", "call_start"],
  NOTIFY_RECORD: ["pbx_call_id", "call_id_with_rec"],
  SMS: ["result"],
};

const signedText = (body: Record<string, unknown>, f: string) => {
  const v = body[f];
  return v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? "");
};

/**
 * Firmas esperadas. NO CONFIRMADO contra una captura real: la documentación y el SDK de PHP firman el HMAC en hexadecimal
 * y luego base64; el SDK de TypeScript usa el resumen binario. Se calculan las dos y se acepta cualquiera hasta
 * comprobarlo con un aviso real del piloto.
 */
export function webhookSignatures(event: string, body: Record<string, unknown>, secret: string): string[] {
  const fields = WEBHOOK_SIGNED_FIELDS[event];
  if (!fields) return [];
  const data = fields.map((f) => signedText(body, f)).join("");
  return [hmacHexB64(data, secret), crypto.createHmac("sha1", secret).update(data).digest("base64")];
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** ¿La firma recibida (cabecera `Signature`) corresponde a este aviso? Evento desconocido, sin secreto o sin firma → false. */
export function webhookSignatureValid(event: string, body: Record<string, unknown>, received: string | undefined, secret: string | undefined): boolean {
  if (!secret || !received) return false;
  return webhookSignatures(event, body, secret).some((e) => safeEqual(e, received.trim()));
}

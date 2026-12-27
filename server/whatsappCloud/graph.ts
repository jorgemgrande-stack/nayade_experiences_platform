/**
 * Cliente mínimo de la Graph API de Meta para WhatsApp Cloud API con las credenciales PROPIAS de la empresa (credencial
 * `whatsapp_cloud` de su bóveda). `fetch` inyectable: las pruebas simulan Meta y nunca salen a la red.
 *
 *  - El token SIEMPRE en la cabecera Authorization: nunca en la URL, en registros, en mensajes de error ni en respuestas
 *    (los textos de Meta se limpian con `scrub`; mismo criterio que la corrección b0696c65 de Ads Manager).
 *  - Solo https://graph.facebook.com, sin redirecciones y con tiempo máximo por petición.
 *  - Lecturas: datos del número y de la cuenta (verificación), apps suscritas y plantillas de la WABA. Escrituras:
 *    suscribir o desuscribir la app de la cuenta y enviar un mensaje de texto o una plantilla aprobada al cliente.
 */
import { type MetaRequirement, type MetaRequirements, GRAPH_BASE, templateParamCount, type WhatsappTemplate } from "../../shared/whatsappCloud";
import { scrub } from "../adsManager/connectors";

export type GraphFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal; redirect?: "error" }) => Promise<{ ok: boolean; status: number; json(): Promise<any>; arrayBuffer?(): Promise<ArrayBuffer>; headers?: { get(name: string): string | null } }>;

export interface WhatsappCredentials {
  phoneNumberId: string;
  wabaId: string;
  accessToken: string;
  appSecret: string;
  verifyToken: string;
}

export type GraphErrorKind = "not_configured" | "rejected" | "invalid" | "unavailable";
export class GraphError extends Error {
  constructor(
    readonly kind: GraphErrorKind,
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

const TIMEOUT_MS = 10_000;
export const PHONE_ID_RE = /^\d{5,30}$/;
export const WABA_ID_RE = /^\d{5,30}$/;
/** Error de Meta al registrar un número que hay que volver a verificar. */
export const NUMBER_UNVERIFIED_CODE = "133006";

/**
 * Lo mínimo para RECIBIR (webhook): el identificador del número y la clave secreta de la app (firma). El token de
 * verificación se comprueba aparte, solo en el alta de la suscripción. La clave de acceso y la WABA solo hacen falta para
 * enviar y leer plantillas.
 */
export function receivingCredentials(v: Record<string, string | undefined>): { phoneNumberId: string; appSecret: string } | null {
  const phoneNumberId = (v.phoneNumberId ?? "").trim();
  const appSecret = (v.appSecret ?? "").trim();
  return PHONE_ID_RE.test(phoneNumberId) && appSecret ? { phoneNumberId, appSecret } : null;
}

/** Credenciales para ENVIAR (número, WABA y clave de acceso) o null: sin ellas no se escribe ni se leen plantillas. */
export function usableCredentials(v: Record<string, string | undefined>): WhatsappCredentials | null {
  const c = { phoneNumberId: (v.phoneNumberId ?? "").trim(), wabaId: (v.wabaId ?? "").trim(), accessToken: (v.accessToken ?? "").trim(), appSecret: (v.appSecret ?? "").trim(), verifyToken: (v.verifyToken ?? "").trim() };
  if (!PHONE_ID_RE.test(c.phoneNumberId) || !WABA_ID_RE.test(c.wabaId) || !c.accessToken) return null;
  return c;
}

async function call(fetchImpl: GraphFetch, token: string, method: "GET" | "POST" | "DELETE", path: string, body?: unknown, o: { timeoutMs?: number } = {}): Promise<any> {
  const url = `${GRAPH_BASE}/${path}`;
  const u = new URL(url);
  if (u.hostname !== "graph.facebook.com" || u.protocol !== "https:") throw new GraphError("invalid", "Destino no permitido.");
  let res: Awaited<ReturnType<GraphFetch>>;
  try {
    res = await fetchImpl(url, {
      method,
      // Un FormData (subida de un fichero) lleva su propio Content-Type con el límite de las partes
      headers: { Authorization: `Bearer ${token}`, ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_MS),
      redirect: "error",
    });
  } catch {
    throw new GraphError("unavailable", "No se ha podido conectar con Meta. Inténtalo de nuevo en unos minutos.");
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (res.ok) return json;
  const err = json?.error ?? {};
  const code = err.code != null ? String(err.code).slice(0, 16) : null;
  const detail = scrub(String(err.error_user_msg || err.message || ""), [token]);
  if (res.status === 401 || res.status === 403 || code === "190") throw new GraphError("rejected", `Meta ha rechazado la clave de acceso de tu empresa${detail ? `: ${detail}` : ""}.`, code);
  throw new GraphError(res.status >= 500 ? "unavailable" : "invalid", `Meta no ha aceptado la petición (HTTP ${res.status})${detail ? `: ${detail}` : ""}.`, code);
}

export interface ConnectionInfo {
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  nameStatus: string | null;
  accountName: string | null;
}

/** Verificación de la conexión (solo lectura): el número de WhatsApp Business y su cuenta (WABA). */
export async function verifyConnection(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "wabaId" | "accessToken">): Promise<ConnectionInfo> {
  const phone = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating,name_status`);
  const waba = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.wabaId)}?fields=name`);
  const s = (v: unknown, n = 120) => (typeof v === "string" && v ? v.slice(0, n) : null);
  return { displayPhoneNumber: s(phone?.display_phone_number, 40), verifiedName: s(phone?.verified_name), qualityRating: s(phone?.quality_rating, 20), nameStatus: s(phone?.name_status, 40), accountName: s(waba?.name) };
}

const HEALTH_ENTITIES: Record<string, MetaRequirement["entity"]> = { PHONE_NUMBER: "number", WABA: "account", BUSINESS: "business", APP: "app" };

/** Qué impide o limita enviar con este número, según Meta (número, cuenta, negocio y app). */
export async function messagingHealth(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">): Promise<MetaRequirements> {
  const j = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.phoneNumberId)}?fields=health_status`);
  const h = j?.health_status;
  const s = (v: unknown) => (typeof v === "string" && v ? v.slice(0, 400) : null);
  const items: MetaRequirement[] = [];
  const overall = String(h?.can_send_message ?? "").toLowerCase();
  for (const e of Array.isArray(h?.entities) ? h.entities : []) {
    const entity = HEALTH_ENTITIES[String(e?.entity_type)] ?? "other";
    // «Impide enviar» solo si Meta dice que ESA parte (o, sin dato, el conjunto) está bloqueada. Un aviso de Meta sobre otra
    // función (llamadas, SIP…) no impide enviar mensajes: se muestra como «Limita el envío» mientras Meta diga que se puede enviar.
    const own = String(e?.can_send_message ?? "").toLowerCase();
    const blocked = own ? own === "blocked" : overall !== "available" && overall !== "limited";
    for (const x of Array.isArray(e?.errors) ? e.errors : []) {
      const text = s(x?.error_description);
      if (text) items.push({ entity, blocked, text, solution: s(x?.possible_solution) });
    }
    for (const info of Array.isArray(e?.additional_info) ? e.additional_info : []) {
      const text = s(info);
      if (text) items.push({ entity, blocked: false, text, solution: null });
    }
  }
  const v = String(h?.can_send_message ?? "").toLowerCase();
  return { canSend: v === "available" || v === "limited" || v === "blocked" ? v : "unknown", items };
}

/** ¿El número pertenece a esa cuenta de WhatsApp Business? (solo lectura). */
export async function accountHasPhone(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "wabaId" | "accessToken">): Promise<boolean> {
  const j = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.wabaId)}/phone_numbers?fields=id&limit=100`);
  return (Array.isArray(j?.data) ? j.data : []).some((n: any) => String(n?.id) === c.phoneNumberId);
}

/** Apps suscritas a la cuenta: la dirección propia de cada una, o "" si usa la general de la app (solo lectura). */
export async function subscribedCallbacks(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">): Promise<string[]> {
  const j = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.wabaId)}/subscribed_apps`);
  return (Array.isArray(j?.data) ? j.data : []).map((a: any) => String(a?.override_callback_uri ?? ""));
}

/**
 * Suscribe la app de la clave de acceso a la cuenta y hace que los mensajes de ESTA cuenta lleguen a la dirección de la
 * empresa. Meta comprueba la dirección en ese momento con el token de verificación. Repetirlo no duplica nada.
 */
export async function subscribeApp(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">, o: { callbackUrl: string; verifyToken: string }): Promise<void> {
  try {
    const j = await call(fetchImpl, c.accessToken, "POST", `${encodeURIComponent(c.wabaId)}/subscribed_apps`, { override_callback_uri: o.callbackUrl, verify_token: o.verifyToken });
    if (j?.success !== true) throw new GraphError("unavailable", "Meta no ha confirmado la suscripción.");
  } catch (e) {
    if (e instanceof GraphError) throw new GraphError(e.kind, scrub(e.message, [o.verifyToken]), e.code);
    throw e;
  }
}

/**
 * ¿Se puede enviar rellenando solo las variables del cuerpo? No, si la cabecera es multimedia o de ubicación (exige un
 * fichero) o lleva variables, o si algún botón lleva variables o es de código (p. ej. una URL dinámica o un OTP).
 */
export function sendableTemplate(components: any[]): boolean {
  const hasVar = (v: unknown) => typeof v === "string" && /\{\{\s*\d{1,2}\s*\}\}/.test(v);
  for (const c of components) {
    const type = String(c?.type ?? "").toUpperCase();
    if (type === "HEADER" && (String(c?.format ?? "TEXT").toUpperCase() !== "TEXT" || hasVar(c?.text))) return false;
    if (type === "BUTTONS" && (Array.isArray(c?.buttons) ? c.buttons : []).some((b: any) => hasVar(b?.url) || hasVar(b?.text) || ["OTP", "COPY_CODE", "FLOW", "CATALOG", "MPM"].includes(String(b?.type ?? "").toUpperCase()))) return false;
  }
  return true;
}

/** Plantillas APROBADAS de la WABA (solo lectura) que se pueden enviar con las variables del cuerpo. */
export async function listTemplates(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">): Promise<WhatsappTemplate[]> {
  const out: WhatsappTemplate[] = [];
  const j = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.wabaId)}/message_templates?fields=name,status,language,category,components&limit=100`);
  for (const t of Array.isArray(j?.data) ? j.data : []) {
    if (String(t?.status ?? "").toUpperCase() !== "APPROVED") continue;
    // Solo se envían las variables del cuerpo: se descartan las que piden datos en la cabecera o en los botones
    if (!sendableTemplate(Array.isArray(t.components) ? t.components : [])) continue;
    const body = String((Array.isArray(t.components) ? t.components : []).find((x: any) => String(x?.type).toUpperCase() === "BODY")?.text ?? "").slice(0, 1024);
    const name = String(t.name ?? "");
    const language = String(t.language ?? "");
    if (!/^[a-z0-9_]{1,512}$/.test(name) || !/^[A-Za-z_]{2,15}$/.test(language)) continue;
    out.push({ name, language, category: String(t.category ?? "").slice(0, 30), status: "APPROVED", body, params: templateParamCount(body) });
  }
  return out;
}

/** Envía un mensaje al cliente; devuelve el id del mensaje de Meta (wamid). */
async function send(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, payload: Record<string, unknown>): Promise<string> {
  const j = await call(fetchImpl, c.accessToken, "POST", `${encodeURIComponent(c.phoneNumberId)}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", ...payload });
  const id = j?.messages?.[0]?.id;
  if (typeof id !== "string" || !id) throw new GraphError("unavailable", "Meta no ha devuelto el identificador del mensaje.");
  return id.slice(0, 160);
}

export function sendText(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, to: string, text: string): Promise<string> {
  return send(fetchImpl, c, { to, type: "text", text: { preview_url: false, body: text } });
}

export function sendTemplate(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, to: string, t: { name: string; language: string; params: readonly string[] }): Promise<string> {
  const components = t.params.length ? [{ type: "body", parameters: t.params.map((text) => ({ type: "text", text })) }] : undefined;
  return send(fetchImpl, c, { to, type: "template", template: { name: t.name, language: { code: t.language }, ...(components ? { components } : {}) } });
}

// ── «Conectar con Meta» (server/whatsappCloud/metaSignup.ts) ─────────────────

/**
 * Canjea el código de la ventana de Meta por la clave de acceso de la empresa. Meta exige el secreto de la app en la
 * consulta de este único destino: la dirección no se registra ni aparece en los errores.
 */
export async function exchangeSignupCode(fetchImpl: GraphFetch, o: { appId: string; appSecret: string; code: string }): Promise<string> {
  const q = new URLSearchParams({ client_id: o.appId, client_secret: o.appSecret, code: o.code });
  let res: Awaited<ReturnType<GraphFetch>>;
  let json: any = null;
  try {
    res = await fetchImpl(`${GRAPH_BASE}/oauth/access_token?${q}`, { method: "GET", headers: {}, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
    json = await res.json().catch(() => null);
  } catch {
    throw new GraphError("unavailable", "No se ha podido conectar con Meta.");
  }
  const token = json?.access_token;
  if (!res.ok || typeof token !== "string" || !token) throw new GraphError("rejected", "Meta no ha aceptado la autorización.", json?.error?.code != null ? String(json.error.code).slice(0, 16) : null);
  return token;
}

/** Apps suscritas a la cuenta con su identificador y, si la tienen, su dirección propia (solo lectura). */
export async function subscribedApps(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">): Promise<Array<{ appId: string; callbackUrl: string }>> {
  const j = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.wabaId)}/subscribed_apps`);
  return (Array.isArray(j?.data) ? j.data : []).map((a: any) => ({ appId: String(a?.whatsapp_business_api_data?.id ?? ""), callbackUrl: String(a?.override_callback_uri ?? "") }));
}

/** ¿Otro número de la cuenta recibe por su propia dirección? Manda sobre la de la cuenta y necesita la app suscrita (solo lectura). */
export async function otherNumberHasCallback(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">, o: { phoneNumberId: string; ownUrl: string }): Promise<boolean> {
  const j = await call(fetchImpl, c.accessToken, "GET", `${encodeURIComponent(c.wabaId)}/phone_numbers?fields=id,webhook_configuration&limit=100`);
  return (Array.isArray(j?.data) ? j.data : []).some((n: any) => {
    const url = String(n?.webhook_configuration?.phone_number ?? "");
    return String(n?.id) !== o.phoneNumberId && !!url && url !== o.ownUrl;
  });
}

/** Quita la dirección propia de la cuenta y mantiene la app suscrita (suscribirse sin parámetros). */
export async function clearAccountCallback(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">): Promise<void> {
  const j = await call(fetchImpl, c.accessToken, "POST", `${encodeURIComponent(c.wabaId)}/subscribed_apps`);
  if (j?.success !== true) throw new GraphError("unavailable", "Meta no ha confirmado el cambio.");
}

/** Quita la suscripción de la app de la clave de acceso a esta cuenta. No toca las de otras apps. */
export async function unsubscribeApp(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "wabaId" | "accessToken">): Promise<void> {
  const j = await call(fetchImpl, c.accessToken, "DELETE", `${encodeURIComponent(c.wabaId)}/subscribed_apps`);
  if (j?.success !== true) throw new GraphError("unavailable", "Meta no ha confirmado la desuscripción.");
}

/** Activa el número en la Cloud API con un PIN de verificación en dos pasos. */
export async function registerPhone(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, pin: string): Promise<void> {
  try {
    const j = await call(fetchImpl, c.accessToken, "POST", `${encodeURIComponent(c.phoneNumberId)}/register`, { messaging_product: "whatsapp", pin });
    if (j?.success !== true) throw new GraphError("unavailable", "Meta no ha confirmado el registro del número.");
  } catch (e) {
    if (e instanceof GraphError && e.code === "133005") throw new GraphError("invalid", "El número ya tiene un PIN de verificación en dos pasos distinto. Desactívalo en el Administrador de WhatsApp.", e.code);
    if (e instanceof GraphError && e.code === NUMBER_UNVERIFIED_CODE) throw new GraphError("invalid", "Número pendiente de verificación: Meta exige confirmarlo con un código por SMS o llamada antes de activarlo.", e.code);
    if (e instanceof GraphError) throw new GraphError(e.kind, e.message.split(pin).join("••••••"), e.code);
    throw e;
  }
}

// ── Adjuntos (WA05) ───────────────────────────────────────────────────────────

const MEDIA_ID_RE = /^[A-Za-z0-9_-]{5,128}$/;
/** Servidores desde los que Meta entrega los ficheros de un medio (descarga con la clave de la empresa). */
const MEDIA_HOST_RE = /(^|\.)(facebook\.com|fb\.com|fbcdn\.net|whatsapp\.net|whatsapp\.com|fbsbx\.com)$/i;
const MEDIA_TIMEOUT_MS = 60_000;

export interface MediaInfo {
  url: string;
  mimeType: string | null;
  sha256: string | null;
  fileSize: number | null;
}

/** Datos de un medio recibido (dirección temporal de descarga, tipo y tamaño). Solo lectura. */
export async function getMediaInfo(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "accessToken">, mediaId: string): Promise<MediaInfo> {
  if (!MEDIA_ID_RE.test(mediaId)) throw new GraphError("invalid", "Identificador de archivo no válido.");
  const j = await call(fetchImpl, c.accessToken, "GET", encodeURIComponent(mediaId));
  const url = typeof j?.url === "string" ? j.url : "";
  const size = Number(j?.file_size);
  return { url, mimeType: typeof j?.mime_type === "string" ? j.mime_type.slice(0, 100) : null, sha256: typeof j?.sha256 === "string" ? j.sha256.slice(0, 64) : null, fileSize: Number.isFinite(size) && size >= 0 ? size : null };
}

/**
 * Descarga el fichero de un medio con la clave de la empresa. Solo https y solo servidores de Meta, sin redirecciones; el
 * tamaño se comprueba ANTES de aceptar el cuerpo (cabecera) y después (bytes reales): `maxBytes` nunca se supera.
 */
export async function downloadMedia(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "accessToken">, url: string, maxBytes: number): Promise<Buffer> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new GraphError("invalid", "Dirección de descarga no válida.");
  }
  if (u.protocol !== "https:" || u.username || u.password || !MEDIA_HOST_RE.test(u.hostname)) throw new GraphError("invalid", "Destino no permitido.");
  let res: Awaited<ReturnType<GraphFetch>>;
  try {
    res = await fetchImpl(u.toString(), { method: "GET", headers: { Authorization: `Bearer ${c.accessToken}` }, signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS), redirect: "error" });
  } catch {
    throw new GraphError("unavailable", "No se ha podido descargar el archivo de Meta.");
  }
  if (!res.ok || !res.arrayBuffer) throw new GraphError(res.status >= 500 ? "unavailable" : "invalid", `Meta no ha entregado el archivo (HTTP ${res.status}).`);
  const declared = Number(res.headers?.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new GraphError("invalid", "El archivo supera el tamaño permitido.");
  let buf: Buffer;
  try {
    buf = Buffer.from(await res.arrayBuffer());
  } catch {
    throw new GraphError("unavailable", "No se ha podido descargar el archivo de Meta.");
  }
  if (buf.length > maxBytes) throw new GraphError("invalid", "El archivo supera el tamaño permitido.");
  return buf;
}

/** Sube un fichero al número de la empresa y devuelve el id del medio para enviarlo (no envía nada al cliente). */
export async function uploadMedia(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, f: { data: Buffer; contentType: string; fileName: string }): Promise<string> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", f.contentType);
  form.append("file", new Blob([new Uint8Array(f.data)], { type: f.contentType }), f.fileName);
  const j = await call(fetchImpl, c.accessToken, "POST", `${encodeURIComponent(c.phoneNumberId)}/media`, form, { timeoutMs: MEDIA_TIMEOUT_MS });
  const id = j?.id;
  if (typeof id !== "string" || !MEDIA_ID_RE.test(id)) throw new GraphError("unavailable", "Meta no ha devuelto el identificador del archivo.");
  return id;
}

/** Envía al cliente un medio ya subido (imagen, audio, vídeo o documento); devuelve el wamid. */
export function sendMedia(fetchImpl: GraphFetch, c: Pick<WhatsappCredentials, "phoneNumberId" | "accessToken">, to: string, m: { kind: "image" | "audio" | "video" | "document"; mediaId: string; caption?: string | null; fileName?: string | null }): Promise<string> {
  const body: Record<string, unknown> = { id: m.mediaId };
  // El audio no admite texto; el documento lleva el nombre del fichero
  if (m.caption && m.kind !== "audio") body.caption = m.caption;
  if (m.kind === "document" && m.fileName) body.filename = m.fileName;
  return send(fetchImpl, c, { to, type: m.kind, [m.kind]: body });
}

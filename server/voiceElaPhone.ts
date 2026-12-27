/**
 * voiceElaPhone.ts — «Atención telefónica de Elea»: destino SIP propio de la empresa en su cuenta de Vapi.
 *
 * Arquitectura (documentación oficial de Vapi y de Zadarma, 24/12/2026): la centralita entrega la llamada a la extensión
 * reservada de Elea y esa extensión se desvía («Siempre», «Servidor externo (SIP URI)») a un número SIP de Vapi
 * (`provider: "vapi"`, `sipUri`), que es solo de entrada y no necesita autenticación ni registro: el propio URI es el
 * secreto, por eso se genera con aleatoriedad y no se muestra fuera del panel del administrador. No contrata numeración,
 * no usa Twilio/Telnyx y no toca la centralita (Zadarma lo gestiona Elephant Phone).
 *
 * Interruptor reversible = asignar o quitar el asistente del número SIP: apagado, Vapi rechaza la llamada sin consumo y no
 * se borra el asistente, ni la conexión con Vapi, ni la centralita. Se crea APAGADO (sin asistente).
 */
import { randomBytes } from "node:crypto";
import { VoiceSetupError, VAPI_PROVIDER, vapiCall, type VoiceSetupDeps } from "./voiceSetup";
import { isEleaTenant } from "./voiceElea";

export const ELEA_SIP_DOMAIN = "sip.vapi.ai";
export const ELEA_SIP_NAME = "Elea · atención telefónica";
/** Segundos de timbrado humano antes de que conteste Elea (lo aplica la centralita; aquí solo se muestra). */
export const ELEA_RING_SECONDS = 20;
/** Saludo aprobado para la llamada derivada por la centralita (el del navegador es ELEA_PROFILE.firstMessage). */
export const ELEA_PHONE_FIRST_MESSAGE = "Hola, gracias por llamar a Big Elephant. Soy Elea, la asistente virtual del equipo. En este momento no hemos podido atenderte personalmente, pero estaré encantada de ayudarte. ¿Qué necesitas?";

const idRe = /^[A-Za-z0-9-]{8,80}$/;
const actorOf = (id: number) => `user:${id}`;
/** Nombre del destino SIP: el de Elea solo en Big Elephant; en las demás empresas, neutro (sin identidad ajena). */
export const SIP_NAME_NEUTRAL = "Recepción · atención telefónica";
export const sipNameFor = (tenantId: string): string => (isEleaTenant(tenantId) ? ELEA_SIP_NAME : SIP_NAME_NEUTRAL);
const whoFor = (tenantId: string): string => (isEleaTenant(tenantId) ? "Elea" : "tu recepcionista");
const isEleaSip = (p: any) => p?.provider === "vapi" && typeof p?.sipUri === "string" && p.sipUri.endsWith(`@${ELEA_SIP_DOMAIN}`);

/**
 * Destino del desvío de la centralita (Zadarma) hacia el destino SIP de Vapi. Zadarma confirma (27/12): POST /v1/pbx/redirection/
 * con `type: sip_uri` y como destino «usuario@sip.vapi.ai», SIN el prefijo `sip:` (la guía oficial de Zadarma tampoco lo usa).
 * Función pura: NO llama a Zadarma ni a Vapi y NO regenera nada; solo traduce el URI que ya existe. El resultado es secreto
 * igual que el URI (quien lo conozca puede llamar al asistente): no se registra ni se muestra fuera del panel del administrador.
 * Devuelve null si el URI no tiene la forma esperada (nunca un destino a medias).
 */
const SIP_URI_RE = /^(?:sip:)?([A-Za-z0-9._+-]{3,80})@(sip(?:\.eu)?\.vapi\.ai)$/;
export function zadarmaDestinationFor(sipUri: string | null | undefined): string | null {
  const m = SIP_URI_RE.exec((sipUri ?? "").trim());
  return m ? `${m[1]}@${m[2]}` : null;
}
export interface ZadarmaRedirection { type: "sip_uri"; destination: string; status: "on"; condition: "always" | "noanswer" }
/** Cuerpo del desvío (sin enviarlo). `always` para la extensión reservada del asistente; `noanswer` si se desvía una extensión humana. */
export function zadarmaRedirectionFor(sipUri: string | null | undefined, condition: "always" | "noanswer" = "always"): ZadarmaRedirection | null {
  const destination = zadarmaDestinationFor(sipUri);
  return destination ? { type: "sip_uri", destination, status: "on", condition } : null;
}
/**
 * Las DOS variantes del destino (sin y con `sip:`) para probarlas con Jorge presente: Zadarma no ha confirmado cuál acepta.
 * Ninguna se aplica sola; el orden recomendado es «sin prefijo» (formato de su guía y de su respuesta).
 */
export function zadarmaDestinationVariants(sipUri: string | null | undefined): { withoutPrefix: string; withPrefix: string } | null {
  const d = zadarmaDestinationFor(sipUri);
  return d ? { withoutPrefix: d, withPrefix: `sip:${d}` } : null;
}
/** `assistant-request`: Vapi lo envía al servidor cuando el número SIP no tiene asistente (interruptor apagado). No es una llamada ni un contacto. */
export function isAssistantRequest(payload: any): boolean {
  return String((payload?.message ?? payload)?.type ?? "") === "assistant-request";
}

export interface EleaPhoneState {
  ready: boolean; // clave + asistente conectados
  provisioned: boolean;
  enabled: boolean;
  phoneNumberId: string | null;
  sipUri: string | null;
  assistantId: string | null;
  assistantName: string | null;
  ringSeconds: number;
  lastCall: { at: string | null; durationSeconds: number | null } | null;
  error: string | null;
}

const empty = (over: Partial<EleaPhoneState> = {}): EleaPhoneState => ({ ready: false, provisioned: false, enabled: false, phoneNumberId: null, sipUri: null, assistantId: null, assistantName: null, ringSeconds: ELEA_RING_SECONDS, lastCall: null, error: null, ...over });

export async function eleaPhoneStatus(deps: VoiceSetupDeps): Promise<EleaPhoneState> {
  if (!deps.multi()) return empty();
  const v = await deps.vault().resolve(VAPI_PROVIDER);
  const assistantId = v.setupAssistantId && idRe.test(v.setupAssistantId) ? v.setupAssistantId : null;
  const base = empty({ ready: !!v.apiKey && !!assistantId, assistantId, assistantName: v.setupAssistantName || null });
  if (!base.ready) return base;
  const lastCall = await deps.lastCall(assistantId).catch(() => null) as any;
  const withCall = { ...base, lastCall: lastCall ? { at: lastCall.at ?? null, durationSeconds: lastCall.durationSeconds ?? null } : null };
  const numberId = v.setupPhoneNumberId && idRe.test(v.setupPhoneNumberId) ? v.setupPhoneNumberId : null;
  if (!numberId) return withCall;
  try {
    const r = await vapiCall(deps, v.apiKey, "GET", `/phone-number/${encodeURIComponent(numberId)}`);
    if (r.status === 404) return { ...withCall, error: "El número SIP guardado ya no existe en Vapi." };
    if (r.status >= 400) return { ...withCall, error: `Vapi no ha devuelto el número SIP (HTTP ${r.status}).` };
    if (!isEleaSip(r.json)) return { ...withCall, phoneNumberId: numberId, error: `El número conectado es un número telefónico, no el destino SIP de ${whoFor(deps.tenantId())}.` };
    return { ...withCall, provisioned: true, phoneNumberId: numberId, sipUri: String(r.json.sipUri), enabled: r.json.assistantId === assistantId };
  } catch (e) {
    return { ...withCall, error: e instanceof VoiceSetupError ? e.message : "No se ha podido consultar Vapi." };
  }
}

/** Crea (una sola vez) el destino SIP de Elea, apagado. Idempotente: si ya existe, lo devuelve. */
export async function eleaPhoneProvision(deps: VoiceSetupDeps, actor: { id: number }, rand: () => string = () => randomBytes(12).toString("hex")): Promise<{ created: boolean; phoneNumberId: string; sipUri: string }> {
  if (!deps.multi()) throw new VoiceSetupError("PRECONDITION_FAILED", "Disponible solo en empresas con su propia cuenta de Vapi.");
  const v = await deps.vault().resolve(VAPI_PROVIDER);
  if (!v.apiKey) throw new VoiceSetupError("PRECONDITION_FAILED", "Guarda antes la clave privada de tu cuenta de Vapi.");
  if (!v.setupAssistantId || !idRe.test(v.setupAssistantId)) throw new VoiceSetupError("PRECONDITION_FAILED", `Conecta antes a ${whoFor(deps.tenantId())} (paso «Elige tu asistente»).`);
  if (!deps.allow(`elea-phone:${deps.tenantId()}`)) throw new VoiceSetupError("TOO_MANY_REQUESTS", "Demasiados cambios seguidos. Espera unos minutos.");
  await deps.beforeVapi();
  if (v.setupPhoneNumberId && idRe.test(v.setupPhoneNumberId)) {
    const cur = await vapiCall(deps, v.apiKey, "GET", `/phone-number/${encodeURIComponent(v.setupPhoneNumberId)}`);
    if (cur.status < 400 && isEleaSip(cur.json)) return { created: false, phoneNumberId: String(cur.json.id), sipUri: String(cur.json.sipUri) };
    if (cur.status < 400) throw new VoiceSetupError("CONFLICT", `Esta empresa ya tiene un número telefónico conectado a Voice; no se sustituye. Desconéctalo antes si quieres usar el destino SIP de ${whoFor(deps.tenantId())}.`);
  }
  // Reutilizar uno ya existente de Elea en la cuenta antes de crear otro (sin duplicados)
  const list = await vapiCall(deps, v.apiKey, "GET", "/phone-number?limit=100");
  const arr: any[] = Array.isArray(list.json) ? list.json : Array.isArray(list.json?.results) ? list.json.results : [];
  const found = arr.find((p) => isEleaSip(p) && p.name === sipNameFor(deps.tenantId()));
  let id: string; let sipUri: string; let created = false;
  if (found) { id = String(found.id); sipUri = String(found.sipUri); }
  else {
    sipUri = `sip:${isEleaTenant(deps.tenantId()) ? "elea" : "recepcion"}-${rand()}@${ELEA_SIP_DOMAIN}`;
    const r = await vapiCall(deps, v.apiKey, "POST", "/phone-number", { provider: "vapi", name: sipNameFor(deps.tenantId()), sipUri });
    if (r.status >= 400 || !r.json?.id) throw new VoiceSetupError("BAD_GATEWAY", `Vapi no ha creado el destino SIP (HTTP ${r.status}).`);
    id = String(r.json.id); created = true;
    if (typeof r.json.sipUri === "string") sipUri = r.json.sipUri;
  }
  if (!idRe.test(id)) throw new VoiceSetupError("BAD_GATEWAY", "Vapi ha devuelto un identificador de número inesperado.");
  await deps.vault().save(VAPI_PROVIDER, { setupPhoneNumberId: id, setupPhoneNumber: sipUri }, actorOf(actor.id));
  console.warn(JSON.stringify({ ctx: "VoiceSetup", event: "elea_sip_provisioned", created, user: actor.id }));
  return { created, phoneNumberId: id, sipUri };
}

/** Interruptor: con `enabled` el número SIP pasa a atender Elea; sin él, Vapi deja de contestar (nada se borra). */
export async function eleaPhoneSet(deps: VoiceSetupDeps, enabled: boolean, actor: { id: number }): Promise<{ enabled: boolean }> {
  if (!deps.multi()) throw new VoiceSetupError("PRECONDITION_FAILED", "Disponible solo en empresas con su propia cuenta de Vapi.");
  const v = await deps.vault().resolve(VAPI_PROVIDER);
  if (!v.apiKey || !v.setupAssistantId || !idRe.test(v.setupAssistantId)) throw new VoiceSetupError("PRECONDITION_FAILED", `Conecta antes a ${whoFor(deps.tenantId())}.`);
  if (!v.setupPhoneNumberId || !idRe.test(v.setupPhoneNumberId)) throw new VoiceSetupError("PRECONDITION_FAILED", `Crea antes el destino SIP de ${whoFor(deps.tenantId())}.`);
  if (!deps.allow(`elea-phone:${deps.tenantId()}`)) throw new VoiceSetupError("TOO_MANY_REQUESTS", "Demasiados cambios seguidos. Espera unos minutos.");
  await deps.beforeVapi();
  const id = encodeURIComponent(v.setupPhoneNumberId);
  const cur = await vapiCall(deps, v.apiKey, "GET", `/phone-number/${id}`);
  if (cur.status >= 400 || !isEleaSip(cur.json)) throw new VoiceSetupError("PRECONDITION_FAILED", `El número conectado no es el destino SIP de ${whoFor(deps.tenantId())}: no se cambia.`);
  const r = await vapiCall(deps, v.apiKey, "PATCH", `/phone-number/${id}`, { assistantId: enabled ? v.setupAssistantId : null });
  if (r.status >= 400) throw new VoiceSetupError("BAD_GATEWAY", `Vapi no ha aceptado el cambio (HTTP ${r.status}).`);
  console.warn(JSON.stringify({ ctx: "VoiceSetup", event: enabled ? "elea_phone_on" : "elea_phone_off", user: actor.id }));
  return { enabled };
}

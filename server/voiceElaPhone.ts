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
 * Contrato GENÉRICO del destino SIP de la empresa: un URI aleatorio y secreto en su propia cuenta de Vapi (`provider: "vapi"`,
 * `sipUri`), válido para centralitas que admitan un SIP URI arbitrario. Con Zadarma NO ESTÁ CONFIRMADO (29/12): su respuesta del 27/12
 * documenta el desvío con `+NÚMERO_VIRTUAL@sip.vapi.ai` y no admite parámetros propios, pero no dice si acepta otro usuario SIP; el recurso
 * de Elea en Vapi ya es nativo. Se prueba primero este destino y, si Zadarma lo rechaza, la alternativa BYO (`voiceZadarmaAdapter.ts`).
 */
export const RANDOM_SIP_URI_COMPATIBILITY = { zadarma: "unconfirmed", genericSipUriPbx: true } as const;

/**
 * Número de la troncal propia (`byo-phone-number`) cuyo número es de ESTA empresa: la arquitectura confirmada por Vapi. Solo se
 * reconoce (lo crea una persona en Vapi); nunca se crea ni se asigna desde aquí sin el interruptor.
 */
const isOwnTrunk = (p: any, own: ReadonlyArray<string>) => p?.provider === "byo-phone-number" && typeof p?.number === "string" && own.some((o) => o.replace(/\D/g, "") === p.number.replace(/\D/g, ""));
const trunkUri = (p: any) => `${p.number}@${p.credentialId}.${ELEA_SIP_DOMAIN}`;

async function companyOwnNumbers(): Promise<string[]> {
  try {
    const { TenantDbZadarmaStore } = await import("./zadarma/store");
    return (await new TenantDbZadarmaStore().numbers()).map((n) => n.e164);
  } catch {
    return [];
  }
}

const PAGE = 100;

/** Todos los números de la cuenta. Un fallo NO es una lista vacía: sin ella no se puede afirmar qué está atendiendo. */
async function accountNumbers(deps: VoiceSetupDeps, apiKey: string): Promise<any[]> {
  const list = await vapiCall(deps, apiKey, "GET", `/phone-number?limit=${PAGE}`);
  if (list.status >= 400) throw new VoiceSetupError("BAD_GATEWAY", `Vapi no ha devuelto los números de la cuenta (HTTP ${list.status}).`);
  return Array.isArray(list.json) ? list.json : Array.isArray(list.json?.results) ? list.json.results : [];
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
  /** Con troncal propia apagada: además existe el destino SIP nativo y se puede encender ese. */
  nativeAvailable: boolean;
  assistantId: string | null;
  assistantName: string | null;
  ringSeconds: number;
  lastCall: { at: string | null; durationSeconds: number | null } | null;
  error: string | null;
}

const empty = (over: Partial<EleaPhoneState> = {}): EleaPhoneState => ({ ready: false, provisioned: false, enabled: false, phoneNumberId: null, sipUri: null, nativeAvailable: false, assistantId: null, assistantName: null, ringSeconds: ELEA_RING_SECONDS, lastCall: null, error: null, ...over });

export async function eleaPhoneStatus(deps: VoiceSetupDeps, own: () => Promise<string[]> = companyOwnNumbers): Promise<EleaPhoneState> {
  if (!deps.multi()) return empty();
  const v = await deps.vault().resolve(VAPI_PROVIDER);
  const assistantId = v.setupAssistantId && idRe.test(v.setupAssistantId) ? v.setupAssistantId : null;
  const base = empty({ ready: !!v.apiKey && !!assistantId, assistantId, assistantName: v.setupAssistantName || null });
  if (!base.ready) return base;
  const lastCall = await deps.lastCall(assistantId).catch(() => null) as any;
  const withCall = { ...base, lastCall: lastCall ? { at: lastCall.at ?? null, durationSeconds: lastCall.durationSeconds ?? null } : null };
  const numberId = v.setupPhoneNumberId && idRe.test(v.setupPhoneNumberId) ? v.setupPhoneNumberId : null;
  try {
    const numbers = await own();
    const all = await accountNumbers(deps, v.apiKey);
    let native: any = null;
    let nativeError: string | null = null;
    if (numberId) {
      const r = await vapiCall(deps, v.apiKey, "GET", `/phone-number/${encodeURIComponent(numberId)}`);
      if (r.status === 404) nativeError = "El número SIP guardado ya no existe en Vapi.";
      else if (r.status >= 400) return { ...withCall, error: `Vapi no ha devuelto el número SIP (HTTP ${r.status}).` };
      else if (!isEleaSip(r.json)) nativeError = `El número conectado es un número telefónico, no el destino SIP de ${whoFor(deps.tenantId())}.`;
      else native = r.json;
    }
    const trunk = all.find((p) => isOwnTrunk(p, numbers)) ?? null;
    const serving = (p: any) => !!p && p.assistantId === assistantId;
    // Manda lo que esté atendiendo (sea lo que sea); apagado, la troncal propia y después el destino nativo
    const current = [native, trunk].find(serving) ?? all.find(serving) ?? trunk ?? native;
    if (!current) return nativeError ? { ...withCall, phoneNumberId: nativeError.startsWith("El número conectado") ? numberId : null, error: nativeError } : withCall;
    const sipUri = isOwnTrunk(current, numbers) ? trunkUri(current) : String(current.sipUri ?? current.number ?? "");
    return { ...withCall, provisioned: true, phoneNumberId: String(current.id), sipUri: sipUri || null, enabled: serving(current), nativeAvailable: !!native && current !== native && !serving(current) };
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

/**
 * Interruptor. Encender asigna a Elea UN destino (la troncal propia si existe; con `use: "native"`, el SIP nativo).
 * Apagar quita a Elea de TODOS los números de la cuenta que la tengan asignada; si no se puede garantizar, falla.
 */
export async function eleaPhoneSet(deps: VoiceSetupDeps, enabled: boolean, actor: { id: number }, own: () => Promise<string[]> = companyOwnNumbers, use?: "native"): Promise<{ enabled: boolean }> {
  if (!deps.multi()) throw new VoiceSetupError("PRECONDITION_FAILED", "Disponible solo en empresas con su propia cuenta de Vapi.");
  const v = await deps.vault().resolve(VAPI_PROVIDER);
  const assistantId = v.setupAssistantId;
  if (!v.apiKey || !assistantId || !idRe.test(assistantId)) throw new VoiceSetupError("PRECONDITION_FAILED", `Conecta antes a ${whoFor(deps.tenantId())}.`);
  const stored = v.setupPhoneNumberId && idRe.test(v.setupPhoneNumberId) ? v.setupPhoneNumberId : null;
  // Apagar nunca se limita: es la salida de emergencia
  if (enabled && !deps.allow(`elea-phone:${deps.tenantId()}`)) throw new VoiceSetupError("TOO_MANY_REQUESTS", "Demasiados cambios seguidos. Espera unos minutos.");
  await deps.beforeVapi();
  const patch = (id: string, value: string | null) => vapiCall(deps, v.apiKey!, "PATCH", `/phone-number/${encodeURIComponent(id)}`, { assistantId: value });

  if (!enabled) {
    const all = await accountNumbers(deps, v.apiKey);
    const targets = new Set<string>(all.filter((p) => p?.assistantId === assistantId && idRe.test(String(p.id))).map((p) => String(p.id)));
    if (stored && !all.some((p) => p?.id === stored)) {
      const cur = await vapiCall(deps, v.apiKey, "GET", `/phone-number/${encodeURIComponent(stored)}`);
      if (cur.status >= 400 && cur.status !== 404) throw new VoiceSetupError("BAD_GATEWAY", `No se ha podido comprobar si ${whoFor(deps.tenantId())} sigue atendiendo (HTTP ${cur.status}). Vuelve a intentarlo.`);
      if (cur.status < 400 && cur.json?.assistantId === assistantId) targets.add(stored);
    }
    let failed = 0;
    for (const id of Array.from(targets)) {
      const r = await patch(id, null).catch(() => null);
      if (!r || r.status >= 400) failed++;
    }
    if (failed) throw new VoiceSetupError("BAD_GATEWAY", `No se ha podido apagar del todo: ${failed} número(s) siguen con ${whoFor(deps.tenantId())} asignada. Vuelve a intentarlo o quítala en Vapi.`);
    if (all.length >= PAGE) throw new VoiceSetupError("BAD_GATEWAY", "La cuenta tiene más números de los que se han podido revisar: comprueba en Vapi que ninguno la tenga asignada.");
    console.warn(JSON.stringify({ ctx: "VoiceSetup", event: "elea_phone_off", numbers: targets.size, user: actor.id }));
    return { enabled };
  }

  const state = await eleaPhoneStatus(deps, own);
  const target = use === "native" ? stored : state.provisioned && state.phoneNumberId ? state.phoneNumberId : stored;
  if (!target || !idRe.test(target)) throw new VoiceSetupError("PRECONDITION_FAILED", `Crea antes el destino SIP de ${whoFor(deps.tenantId())}.`);
  const cur = await vapiCall(deps, v.apiKey, "GET", `/phone-number/${encodeURIComponent(target)}`);
  if (cur.status >= 400 || !(isEleaSip(cur.json) || (use !== "native" && isOwnTrunk(cur.json, await own())))) throw new VoiceSetupError("PRECONDITION_FAILED", `El número conectado no es el destino SIP de ${whoFor(deps.tenantId())}: no se cambia.`);
  if (cur.json.assistantId && cur.json.assistantId !== assistantId) throw new VoiceSetupError("CONFLICT", "Ese número tiene asignado otro asistente en Vapi: no se sustituye.");
  const r = await patch(target, assistantId);
  if (r.status >= 400) throw new VoiceSetupError("BAD_GATEWAY", `Vapi no ha aceptado el cambio (HTTP ${r.status}).`);
  console.warn(JSON.stringify({ ctx: "VoiceSetup", event: "elea_phone_on", user: actor.id }));
  return { enabled };
}

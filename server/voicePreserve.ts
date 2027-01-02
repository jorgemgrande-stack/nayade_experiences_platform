/**
 * Al ACTUALIZAR un asistente que ya existe en Vapi, lo que hay allí manda sobre los valores por defecto de la plataforma.
 * Vapi sustituye entero cada objeto que recibe en un PATCH (voz, transcriptor, modelo…): enviar el de serie borraba la voz,
 * la velocidad y cualquier ajuste hecho sobre el asistente. La plataforma solo gobierna las instrucciones, sus herramientas,
 * los avisos, la privacidad (sin grabaciones) y lo que la empresa haya elegido expresamente en su panel.
 */
import { VAPI_TOOL_NAMES } from "../shared/receptionAi";
import { isOwnDtmf } from "./voiceDtmfTransfer";

export interface ChosenByCompany {
  voice?: boolean;
  greeting?: boolean;
  farewell?: boolean;
}

type Obj = Record<string, any>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);

const OWN_TOOLS = new Set<string>(Object.values(VAPI_TOOL_NAMES));
/** Frases con las que la plataforma crea SU transferencia: una añadida a mano en Vapi no las lleva y se conserva. */
const OWN_TRANSFER = new Set(["Te paso con el equipo, un momento.", "One moment, please."]);
const isOwnTransfer = (t: any): boolean => t?.type === "transferCall" && Array.isArray(t.destinations) && t.destinations.every((d: any) => OWN_TRANSFER.has(d?.message));
/** Herramientas que ponemos y quitamos nosotros; las demás (añadidas en Vapi) se conservan. */
const isManaged = (t: any, sendsTransfer: boolean): boolean => OWN_TOOLS.has(t?.function?.name) || isOwnTransfer(t) || (sendsTransfer && t?.type === "transferCall");

/** Idioma de dos letras; "" si no lo es (p. ej. «multi»), que no cuenta como cambio de idioma. */
const lang = (v: unknown): string => /^([a-z]{2})(-|$)/.exec(String(v ?? ""))?.[1] ?? "";

/**
 * Deja anotado en el propio asistente qué saludo y despedida escribió la plataforma: así, al actualizar, se distingue un
 * texto ajustado en Vapi (se conserva) de uno nuestro que ha cambiado en el panel (se sustituye).
 */
/** Texto comparable de un objeto, sin depender del orden de sus claves. */
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (obj(x) ? Object.fromEntries(Object.entries(x as Obj).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

export function markSent(body: Record<string, unknown>, sent: Obj = { firstMessage: body.firstMessage, endCallMessage: body.endCallMessage }): Record<string, unknown> {
  return { ...body, metadata: { ...(obj(body.metadata) ?? {}), elephantSent: sent } };
}

export function preserveLiveAssistant(body: Record<string, unknown>, live: unknown, chosen: ChosenByCompany = {}): Record<string, unknown> {
  const cur = obj(live);
  if (!cur) return body;
  const out: Obj = { ...body };
  const next = body as Obj;
  // Si la empresa cambia de idioma, la voz, la escucha y los textos anteriores ya no sirven
  const before = lang(obj(cur.transcriber)?.language), after = lang(obj(next.transcriber)?.language);
  const relocated = !!before && !!after && before !== after;

  const voice = obj(cur.voice);
  if (voice && !relocated) {
    // Una voz elegida en el panel cambia la voz, no los demás ajustes (velocidad, tono…) del mismo proveedor
    // y una voz de otro proveedor puesta en Vapi (ElevenLabs…) no la sustituye la de Azure del panel
    if (!chosen.voice || !next.voice || (voice.provider && voice.provider !== "azure" && voice.provider !== next.voice.provider)) out.voice = voice;
    else if (voice.provider === next.voice.provider) out.voice = { ...voice, ...next.voice };
  }
  if (obj(cur.transcriber) && !relocated) out.transcriber = cur.transcriber;
  // Turnos ajustados en Vapi mandan; si son los que enviamos nosotros, se sustituyen por los nuevos
  if (obj(cur.startSpeakingPlan) && stable(cur.startSpeakingPlan) !== obj(cur.metadata)?.elephantPlan) out.startSpeakingPlan = cur.startSpeakingPlan;
  else if (next.startSpeakingPlan) out.metadata = { ...(obj(out.metadata) ?? {}), elephantPlan: stable(next.startSpeakingPlan) };

  const model = obj(cur.model);
  if (model && next.model) {
    const own = (next.model.tools as any[] | undefined) ?? [];
    // Las de teclado y colgar solo se retiran si las pusimos nosotros (o si vamos a enviar otra igual)
    const addedEndCall = obj(cur.metadata)?.elephantEndCall === true;
    const manualEndCall = !addedEndCall && (Array.isArray(model.tools) ? model.tools : []).some((t: any) => t?.type === "endCall");
    const sending = manualEndCall ? own.filter((t) => t?.type !== "endCall") : own;
    const replaced = (t: any) => isOwnDtmf(t) || (t?.type === "dtmf" && own.some((x) => x?.type === "dtmf")) || (t?.type === "endCall" && addedEndCall);
    const kept = (Array.isArray(model.tools) ? model.tools : []).filter((t: any) => !isManaged(t, own.some((x) => x?.type === "transferCall")) && !replaced(t));
    const tools = [...sending, ...kept];
    const { tools: _old, messages: _messages, ...params } = model;
    out.model = { ...next.model, ...params, messages: next.model.messages, ...(tools.length ? { tools } : {}) };
  }

  const ours = obj(obj(cur.metadata)?.elephantSent) ?? {};
  const sent: Obj = {};
  for (const [key, explicit] of [["firstMessage", chosen.greeting], ["endCallMessage", chosen.farewell]] as const) {
    const text = typeof cur[key] === "string" ? (cur[key] as string) : "";
    if (!explicit && !relocated && text.trim() && text !== ours[key]) {
      out[key] = text;
      if (ours[key]) sent[key] = ours[key];
    } else if (next[key] !== undefined) sent[key] = next[key];
  }
  if (typeof cur.firstMessageMode === "string") out.firstMessageMode = cur.firstMessageMode;
  if (typeof cur.maxDurationSeconds === "number") out.maxDurationSeconds = cur.maxDurationSeconds;

  if (obj(cur.server) && next.server) {
    out.server = { ...cur.server, ...next.server, ...(typeof cur.server.timeoutSeconds === "number" ? { timeoutSeconds: cur.server.timeoutSeconds } : {}) };
  }
  if (obj(cur.analysisPlan) && next.analysisPlan) out.analysisPlan = { ...cur.analysisPlan, ...next.analysisPlan };
  if (obj(cur.metadata)) out.metadata = { ...cur.metadata, ...(obj(next.metadata) ?? {}) };
  // Si dejamos de enviar «colgar», la anotación de que era nuestra se retira
  const ownEndCall = obj(next.metadata)?.elephantEndCall === true;
  const keptManual = ownEndCall && obj(cur.metadata)?.elephantEndCall !== true && ((obj(cur.model)?.tools as any[] | undefined) ?? []).some((t) => t?.type === "endCall");
  if (keptManual || (obj(cur.metadata)?.elephantEndCall && !ownEndCall)) out.metadata = { ...(obj(out.metadata) ?? {}), elephantEndCall: false };
  // Sin grabaciones, por cualquiera de las dos vías (decisión de Dirección)
  out.artifactPlan = { ...(obj(cur.artifactPlan) ?? {}), ...(obj(next.artifactPlan) ?? {}), recordingEnabled: false, videoRecordingEnabled: false };
  return markSent(out, sent);
}

// «maxTokens» es un parámetro del modelo, no una credencial
const SECRET_KEY = /secret|api_?key|^(access|refresh|auth|bearer)?_?token$|password|authorization|credential|headers/i;
const PRIVATE_VALUE = /^(sips?|tel):|^\+?\d{9,15}$/i;

/** Copia sin credenciales ni destinos (SIP o teléfonos): lo que hace falta para recuperar voz, escucha, modelo e instrucciones. */
export function redactAssistant(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAssistant);
  if (typeof value === "string") {
    if (PRIVATE_VALUE.test(value.trim().replace(/(?<=[\d+])[ .()-]+(?=\d)/g, ""))) return "[oculto]";
    return /^https?:\/\/\S+\?/i.test(value) ? value.slice(0, value.indexOf("?")) : value;
  }
  const o = obj(value);
  if (!o) return value;
  return Object.fromEntries(Object.entries(o).filter(([k]) => !SECRET_KEY.test(k)).map(([k, v]) => [k, redactAssistant(v)]));
}

const SLOTS = [1, 2, 3].map((n) => `vapiAssistantBackup:${n}`);

/** La columna admite 64 KB y unas instrucciones largas los pasan: se guarda comprimida y, si aun así no cabe, sin el texto. */
export async function packBackup(live: unknown, at = new Date()): Promise<string> {
  const { gzipSync } = await import("node:zlib");
  const pack = (assistant: unknown) => `gzip:${gzipSync(JSON.stringify({ at: at.toISOString(), assistant })).toString("base64")}`;
  const full = redactAssistant(live) as Obj;
  const value = pack(full);
  return value.length <= 60_000 ? value : pack({ ...full, model: { ...(obj(full.model) ?? {}), messages: "[omitido por tamaño]" } });
}

/** Guarda en los ajustes de la empresa lo que el asistente tenía antes de actualizarlo (las tres últimas veces). */
export async function saveAssistantBackup(live: unknown): Promise<void> {
  const [{ getDb }, { systemSettings }, { inArray }] = await Promise.all([import("./db"), import("../drizzle/schema"), import("drizzle-orm")]);
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const rows = await db.select().from(systemSettings).where(inArray(systemSettings.key, SLOTS));
  const used = new Map(rows.map((r) => [r.key, new Date(r.updatedAt).getTime()]));
  const key = SLOTS.find((s) => !used.has(s)) ?? [...SLOTS].sort((a, b) => used.get(a)! - used.get(b)!)[0];
  const value = await packBackup(live);
  await db
    .insert(systemSettings)
    .values({ key, value, valueType: "string", label: "Copia previa del asistente de voz", category: "voice", isSensitive: true } as typeof systemSettings.$inferInsert)
    .onDuplicateKeyUpdate({ set: { value, updatedAt: new Date() } });
}

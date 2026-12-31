/**
 * Al ACTUALIZAR un asistente que ya existe en Vapi, lo que hay allí manda sobre los valores por defecto de la plataforma.
 * Vapi sustituye entero cada objeto que recibe en un PATCH (voz, transcriptor, modelo…): enviar el de serie borraba la voz,
 * la velocidad y cualquier ajuste hecho sobre el asistente. La plataforma solo gobierna las instrucciones, sus herramientas,
 * los avisos, la privacidad (sin grabaciones) y lo que la empresa haya elegido expresamente en su panel.
 */
import { VAPI_TOOL_NAMES } from "../shared/receptionAi";

export interface ChosenByCompany {
  voice?: boolean;
  greeting?: boolean;
  farewell?: boolean;
}

type Obj = Record<string, any>;
const obj = (v: unknown): Obj | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null);

const OWN_TOOLS = new Set<string>(Object.values(VAPI_TOOL_NAMES));
/** Herramientas que ponemos y quitamos nosotros; las demás (añadidas en Vapi) se conservan. */
const isManaged = (t: any): boolean => t?.type === "transferCall" || OWN_TOOLS.has(t?.function?.name);

export function preserveLiveAssistant(body: Record<string, unknown>, live: unknown, chosen: ChosenByCompany = {}): Record<string, unknown> {
  const cur = obj(live);
  if (!cur) return body;
  const out: Obj = { ...body };
  const next = body as Obj;

  const voice = obj(cur.voice);
  if (voice) {
    // Una voz elegida en el panel cambia la voz, no los demás ajustes (velocidad, tono…) del mismo proveedor
    if (!chosen.voice || !next.voice) out.voice = voice;
    else if (voice.provider === next.voice.provider) out.voice = { ...voice, ...next.voice };
  }

  const heard = obj(cur.transcriber);
  if (heard && (!next.transcriber || !heard.language || String(heard.language).slice(0, 2) === String(next.transcriber.language ?? "").slice(0, 2))) out.transcriber = heard;

  const model = obj(cur.model);
  if (model && next.model) {
    const kept = (Array.isArray(model.tools) ? model.tools : []).filter((t: any) => !isManaged(t));
    const tools = [...((next.model.tools as unknown[]) ?? []), ...kept];
    const { tools: _old, messages: _messages, ...params } = model;
    out.model = { ...next.model, ...params, messages: next.model.messages, ...(tools.length ? { tools } : {}) };
  }

  if (!chosen.greeting && typeof cur.firstMessage === "string" && cur.firstMessage.trim()) out.firstMessage = cur.firstMessage;
  if (!chosen.farewell && typeof cur.endCallMessage === "string" && cur.endCallMessage.trim()) out.endCallMessage = cur.endCallMessage;
  if (typeof cur.maxDurationSeconds === "number") out.maxDurationSeconds = cur.maxDurationSeconds;

  if (obj(cur.server) && next.server) {
    out.server = { ...cur.server, ...next.server, ...(typeof cur.server.timeoutSeconds === "number" ? { timeoutSeconds: cur.server.timeoutSeconds } : {}) };
  }
  for (const key of ["artifactPlan", "analysisPlan"]) if (obj(cur[key]) && next[key]) out[key] = { ...cur[key], ...next[key] };
  return out;
}

const SECRET_KEY = /secret|api_?key|token|password|authorization|credential|headers/i;
const PRIVATE_VALUE = /^sips?:|^\+?\d{9,15}$/i;

/** Copia sin credenciales ni destinos (SIP o teléfonos): lo que hace falta para recuperar voz, escucha, modelo e instrucciones. */
export function redactAssistant(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactAssistant);
  if (typeof value === "string") return PRIVATE_VALUE.test(value.trim()) ? "[oculto]" : value;
  const o = obj(value);
  if (!o) return value;
  return Object.fromEntries(Object.entries(o).filter(([k]) => !SECRET_KEY.test(k)).map(([k, v]) => [k, redactAssistant(v)]));
}

const SLOTS = [1, 2, 3].map((n) => `vapiAssistantBackup:${n}`);

/** Guarda en los ajustes de la empresa lo que el asistente tenía antes de actualizarlo (las tres últimas veces). */
export async function saveAssistantBackup(live: unknown): Promise<void> {
  const [{ getDb }, { systemSettings }, { inArray }] = await Promise.all([import("./db"), import("../drizzle/schema"), import("drizzle-orm")]);
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const rows = await db.select().from(systemSettings).where(inArray(systemSettings.key, SLOTS));
  const used = new Map(rows.map((r) => [r.key, new Date(r.updatedAt).getTime()]));
  const key = SLOTS.find((s) => !used.has(s)) ?? [...SLOTS].sort((a, b) => used.get(a)! - used.get(b)!)[0];
  const value = JSON.stringify({ at: new Date().toISOString(), assistant: redactAssistant(live) });
  await db
    .insert(systemSettings)
    .values({ key, value, valueType: "json", label: "Copia previa del asistente de voz", category: "voice", isSensitive: true } as typeof systemSettings.$inferInsert)
    .onDuplicateKeyUpdate({ set: { value, updatedAt: new Date() } });
}

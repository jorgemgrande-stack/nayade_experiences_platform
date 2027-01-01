/**
 * Voz y velocidad que cada empresa elige en «Recepcionista IA». Sin elección no se toca lo que el asistente ya tiene; con
 * ella, manda sobre lo que haya en el proveedor al actualizar las instrucciones. Se guarda en los ajustes de la empresa.
 */
import { VOICE_CATALOG } from "../shared/receptionProfile";

export interface VoiceChoice {
  voiceId: string | null;
  speed: number | null;
}

export const VOICE_SPEED = { min: 0.5, max: 2 } as const;
export const NO_VOICE_CHOICE: VoiceChoice = { voiceId: null, speed: null };
const KEY = "receptionVoiceChoice";

export function sanitizeVoiceChoice(v: unknown): VoiceChoice {
  const i = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof VoiceChoice, unknown>>;
  const known = Object.values(VOICE_CATALOG).some((list) => list.some((x) => x.id === i.voiceId));
  const speed = typeof i.speed === "number" && i.speed >= VOICE_SPEED.min && i.speed <= VOICE_SPEED.max ? Math.round(i.speed * 100) / 100 : null;
  return { voiceId: known ? (i.voiceId as string) : null, speed };
}

/** Se aplica sobre el cuerpo ya conservado: solo cambia lo elegido. */
export function applyVoiceChoice(body: Record<string, unknown>, choice: VoiceChoice | null | undefined): Record<string, unknown> {
  if (!choice || (!choice.voiceId && choice.speed == null)) return body;
  const current = (body.voice && typeof body.voice === "object" ? body.voice : null) as Record<string, unknown> | null;
  const speed = choice.speed == null ? {} : { speed: choice.speed };
  // Una voz de otro idioma no se aplica: si la empresa cambia de idioma, la elección anterior deja de servir
  const spoken = String((body.transcriber as { language?: unknown } | undefined)?.language ?? "").slice(0, 2);
  const voiceId = choice.voiceId && (!/^[a-z]{2}$/.test(spoken) || choice.voiceId.startsWith(`${spoken}-`)) ? choice.voiceId : null;
  // Una voz de otro proveedor puesta a mano en Vapi (ElevenLabs…) se conserva entera: la elección del panel es de Azure
  if (current?.provider && current.provider !== "azure") return body;
  if (voiceId) {
    // Los ajustes de otro proveedor no valen para una voz de Azure
    return { ...body, voice: { ...(current?.provider === "azure" ? current : {}), provider: "azure", voiceId, ...speed } };
  }
  // La velocidad solo tiene ese margen en Azure: en otro proveedor podría rechazar la actualización entera
  return current?.provider === "azure" ? { ...body, voice: { ...current, ...speed } } : body;
}

export async function readVoiceChoice(): Promise<VoiceChoice> {
  const [{ getDb }, { systemSettings }, { eq }] = await Promise.all([import("./db"), import("../drizzle/schema"), import("drizzle-orm")]);
  const db = await getDb();
  if (!db) return NO_VOICE_CHOICE;
  const [row] = await db.select().from(systemSettings).where(eq(systemSettings.key, KEY)).limit(1);
  try {
    return sanitizeVoiceChoice(JSON.parse(row?.value ?? "null"));
  } catch {
    return NO_VOICE_CHOICE;
  }
}

export async function saveVoiceChoice(input: unknown): Promise<VoiceChoice> {
  const [{ getDb }, { systemSettings }] = await Promise.all([import("./db"), import("../drizzle/schema")]);
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  const choice = sanitizeVoiceChoice(input);
  const value = JSON.stringify(choice);
  await db
    .insert(systemSettings)
    .values({ key: KEY, value, valueType: "json", label: "Voz elegida para el asistente telefónico", category: "voice" } as typeof systemSettings.$inferInsert)
    .onDuplicateKeyUpdate({ set: { value } });
  return choice;
}

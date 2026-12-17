/**
 * Respuestas guardadas del equipo de soporte. Sin migración: un ajuste versionado del CRM (clave `support.cannedReplies`,
 * con su historial). Son solo texto con variables; el agente las revisa y edita antes de enviarlas, y la visibilidad
 * (pública o nota interna) la sigue eligiendo en el formulario, nunca la plantilla.
 */
import { z } from "zod";
import type { SettingsStore } from "../../crm/leadNotices";

export const REPLIES_KEY = "support.cannedReplies";

/** Variables admitidas. `{{otra}}` se rechaza al guardar: un error tipográfico no llega nunca a un cliente. */
export const REPLY_VARIABLES = [
  { name: "ticket", label: "Número del ticket (T-12)" },
  { name: "asunto", label: "Asunto del ticket" },
  { name: "solicitante", label: "Correo de quien lo abrió" },
  { name: "empresa", label: "Empresa" },
  { name: "agente", label: "Quien responde" },
] as const;
const VAR_NAMES: ReadonlySet<string> = new Set(REPLY_VARIABLES.map((v) => v.name));
const VAR_RE = /\{\{\s*([a-zA-Z_]+)\s*\}\}/g;

export interface CannedReply { id: string; title: string; body: string }

export class RepliesError extends Error {
  constructor(public readonly code: "invalid_input", message: string) {
    super(message);
  }
}

const slug = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/, "identificador no válido");
const replySchema = z.object({ id: slug, title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(4000) }).strict();
export const repliesSchema = z.array(replySchema).max(60);

/** Variables desconocidas de un texto (vacío = todas válidas). */
export function unknownVariables(body: string): string[] {
  return Array.from(new Set(Array.from(body.matchAll(VAR_RE), (m) => m[1].toLowerCase()).filter((n) => !VAR_NAMES.has(n))));
}

/**
 * Sustituye las variables con el contexto del ticket. Lo que no se puede resolver (p. ej. sin solicitante) se deja
 * tal cual en el texto y se devuelve en `missing`, para que quien responde lo complete a mano antes de enviar.
 */
export function renderReply(body: string, ctx: Partial<Record<(typeof REPLY_VARIABLES)[number]["name"], string | null | undefined>>): { text: string; missing: string[] } {
  const missing: string[] = [];
  const text = body.replace(VAR_RE, (whole, raw: string) => {
    const v = ctx[raw.toLowerCase() as keyof typeof ctx];
    if (v === undefined || v === null || v === "") {
      missing.push(raw.toLowerCase());
      return whole;
    }
    return v;
  });
  return { text, missing: Array.from(new Set(missing)) };
}

export class CannedReplyStore {
  constructor(private d: { settings: SettingsStore; now?: () => number }) {}

  async list(): Promise<{ replies: CannedReply[]; version: number }> {
    const row = await this.d.settings.get(REPLIES_KEY);
    const parsed = repliesSchema.safeParse(row?.value ?? []);
    return { replies: parsed.success ? parsed.data : [], version: row?.version ?? 0 };
  }

  /** Guarda con la versión leída (si otra persona las cambió, conflicto) y rechaza variables desconocidas e ids repetidos. */
  async save(raw: unknown, expectedVersion: number, by: string): Promise<{ replies: CannedReply[]; version: number }> {
    const replies = repliesSchema.parse(raw);
    if (new Set(replies.map((r) => r.id)).size !== replies.length) throw new RepliesError("invalid_input", "Hay dos respuestas con el mismo identificador");
    for (const r of replies) {
      const bad = unknownVariables(r.title + " " + r.body);
      if (bad.length) throw new RepliesError("invalid_input", `«${r.title}» usa variables que no existen: ${bad.map((b) => `{{${b}}}`).join(", ")}`);
    }
    const row = await this.d.settings.save(REPLIES_KEY, replies, expectedVersion, by, null, (this.d.now ?? Date.now)());
    return { replies, version: row.version };
  }
}

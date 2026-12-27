/**
 * Salud de WhatsApp IA de la empresa en curso, SOLO LECTURA y sin secretos, para la supervisión desde el CRM central.
 *
 * Viaja con el estado técnico de la empresa (acción `modules` del canal interno): licencia, conexión con Meta, webhook,
 * mensajería, proveedor de IA y créditos. Nunca devuelve credenciales ni contenido de conversaciones.
 *
 * Fallo persistente (lo único que genera aviso): varios fallos recientes SIN ningún éxito posterior. Un fallo suelto no avisa.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { isRevoked } from "./licenceLifecycle";
import type { Decision } from "../_core/capabilities/model";

export const HEALTH_WINDOW_MS = 60 * 60_000;
export const HEALTH_MIN_FAILURES = 3;

export interface WhatsappHealthInput {
  now: number;
  licence: Decision | null;
  /** Campos no secretos de la bóveda. */
  connected: boolean;
  phoneNumberId: string | null;
  suspendedAt: number | null;
  aiMode: string | null;
  lastInboundAt: number | null;
  lastOutboundAt: number | null;
  /** En la última hora. */
  outboundFailed: number;
  outboundOkAfterLastFailure: boolean;
  aiErrors: number;
  aiOkAfterLastError: boolean;
  lastAiErrorAt: number | null;
  credits: { used: number; limit: number | null; source: string } | null;
}

export type WhatsappProblemKind = "licence_not_applied" | "meta_sending" | "ai_provider";

export interface WhatsappHealthView {
  licence: { status: string; allowed: boolean } | null;
  connection: "not_connected" | "connected" | "suspended_by_licence";
  phoneNumberId: string | null;
  webhook: { lastInboundAt: string | null };
  messaging: { lastOutboundAt: string | null; failedLastHour: number };
  ai: { mode: string | null; errorsLastHour: number; lastErrorAt: string | null };
  credits: { used: number; limit: number | null; percent: number | null; source: string } | null;
  problems: Array<{ kind: WhatsappProblemKind; message: string }>;
}

const iso = (t: number | null) => (t ? new Date(t).toISOString() : null);

export function evaluateWhatsappHealth(i: WhatsappHealthInput): WhatsappHealthView {
  const problems: WhatsappHealthView["problems"] = [];
  const revoked = !!i.licence && isRevoked(i.licence);
  const connection: WhatsappHealthView["connection"] = !i.connected ? "not_connected" : i.suspendedAt ? "suspended_by_licence" : "connected";
  // Licencia revocada y la conexión sigue activa pasada más de una hora: el ciclo de vida no la ha aplicado
  if (i.connected && revoked && !i.suspendedAt) problems.push({ kind: "licence_not_applied", message: "La licencia está revocada pero la conexión con Meta sigue activa." });
  if (i.connected && !i.suspendedAt) {
    if (i.outboundFailed >= HEALTH_MIN_FAILURES && !i.outboundOkAfterLastFailure) problems.push({ kind: "meta_sending", message: `${i.outboundFailed} envíos fallidos en la última hora y ninguno correcto después.` });
    if (i.aiErrors >= HEALTH_MIN_FAILURES && !i.aiOkAfterLastError) problems.push({ kind: "ai_provider", message: `${i.aiErrors} errores del proveedor de IA en la última hora y ninguna respuesta correcta después.` });
  }
  return {
    licence: i.licence ? { status: String(i.licence.status), allowed: i.licence.allowed } : null,
    connection,
    phoneNumberId: i.phoneNumberId,
    webhook: { lastInboundAt: iso(i.lastInboundAt) },
    messaging: { lastOutboundAt: iso(i.lastOutboundAt), failedLastHour: i.outboundFailed },
    ai: { mode: i.aiMode, errorsLastHour: i.aiErrors, lastErrorAt: iso(i.lastAiErrorAt) },
    credits: i.credits ? { ...i.credits, percent: i.credits.limit ? Math.round((i.credits.used / i.credits.limit) * 100) : null } : null,
    problems,
  };
}

type Row = Record<string, unknown>;
const rowsOf = (res: unknown): Row[] => (res as [Row[]])[0] ?? [];
const ms = (v: unknown): number | null => (v ? new Date(String(v)).getTime() || null : null);

/** Lee los datos de la empresa en curso. Cualquier fallo de lectura devuelve null: la supervisión no inventa estados. */
export async function collectWhatsappHealthInput(o: {
  now: number;
  vault: () => Promise<Record<string, string>>;
  licence: () => Promise<Decision>;
  credits: () => Promise<WhatsappHealthInput["credits"]>;
}): Promise<WhatsappHealthInput | null> {
  try {
    const db = await getTenantDatabase();
    if (!db) return null;
    const v = await o.vault();
    const connected = !!(v.wabaId ?? "").trim() && !!(v.accessToken ?? "").trim();
    const licence = await o.licence().catch(() => null);
    const credits = await o.credits().catch(() => null);
    const since = new Date(o.now - HEALTH_WINDOW_MS);
    const [settings, msgs, ai] = await Promise.all([
      db.execute(sql`SELECT ai_mode FROM whatsapp_settings WHERE id = 1`).then(rowsOf),
      db
        .execute(
          sql`SELECT MAX(CASE WHEN direction = 'in' THEN created_at END) AS last_in,
                     MAX(CASE WHEN direction = 'out' AND status <> 'failed' THEN created_at END) AS last_out,
                     SUM(CASE WHEN direction = 'out' AND status = 'failed' AND created_at >= ${since} THEN 1 ELSE 0 END) AS failed,
                     MAX(CASE WHEN direction = 'out' AND status = 'failed' AND created_at >= ${since} THEN created_at END) AS last_failed,
                     MAX(CASE WHEN direction = 'out' AND status <> 'failed' THEN created_at END) AS last_ok
              FROM whatsapp_messages`,
        )
        .then(rowsOf),
      db
        .execute(
          sql`SELECT SUM(CASE WHEN outcome = 'error' AND created_at >= ${since} THEN 1 ELSE 0 END) AS errors,
                     MAX(CASE WHEN outcome = 'error' AND created_at >= ${since} THEN created_at END) AS last_error,
                     MAX(CASE WHEN outcome IN ('sent', 'suggested') THEN created_at END) AS last_ok
              FROM whatsapp_ai_log`,
        )
        .then(rowsOf),
    ]);
    const m = msgs[0] ?? {};
    const a = ai[0] ?? {};
    const lastFailed = ms(m.last_failed);
    const lastOk = ms(m.last_ok);
    const lastAiError = ms(a.last_error);
    const lastAiOk = ms(a.last_ok);
    return {
      now: o.now,
      licence,
      connected,
      phoneNumberId: (v.phoneNumberId ?? "").trim() || null,
      suspendedAt: Number(v.licenceSuspendedAt ?? "") || null,
      aiMode: settings[0] ? String(settings[0].ai_mode) : null,
      lastInboundAt: ms(m.last_in),
      lastOutboundAt: ms(m.last_out),
      outboundFailed: Number(m.failed ?? 0),
      outboundOkAfterLastFailure: !!lastFailed && !!lastOk && lastOk > lastFailed,
      aiErrors: Number(a.errors ?? 0),
      aiOkAfterLastError: !!lastAiError && !!lastAiOk && lastAiOk > lastAiError,
      lastAiErrorAt: lastAiError,
      credits,
    };
  } catch {
    return null;
  }
}

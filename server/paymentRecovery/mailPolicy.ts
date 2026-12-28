/**
 * Política de correo de los efectos (Dirección, 28/12): máximo 72 h; nunca confirmar un servicio vencido o anulado;
 * estados enviado / fallido / pendiente / desconocido. Con la bandeja de salida (`mail_outbox`) el envío lleva clave de
 * idempotencia y puede repetirse; sin ella se intenta como mucho una vez y un resultado sin confirmar es `unknown`.
 */
import { sql } from "drizzle-orm";
import { usesMailService } from "../mail/tenantMail";
import { notifyOwner } from "../_core/notification";
import { ownerNoticeEmail } from "../adapters/notification";
import { getTenantIdOrDefault } from "../_core/tenant";
import { defaultDb, rowsOf } from "./common";
import { EffectNotAttempted, type EffectHandler, type EffectResult, type EffectRow } from "./effects";
import { MAIL_DEADLINE_MS } from "./ledger";

/** Motivo con el que un correo se deja sin enviar y aparece en las incidencias. */
export const BLOCKED = "bloqueado: ";

export const mailKey = (effect: Pick<EffectRow, "key">, suffix?: string | number) => `pe:${effect.key}${suffix === undefined ? "" : `:${suffix}`}`;

/** Manejador de correo: comprueba el plazo y el modo según haya o no bandeja de salida. */
export function mailEffect(run: (effect: EffectRow) => Promise<EffectResult>): EffectHandler {
  return {
    mode: usesMailService() ? "repeatable" : "at_most_once",
    run: async (effect: EffectRow) => (Date.now() - effect.createdAt > MAIL_DEADLINE_MS ? { skip: `${BLOCKED}fuera de plazo (72 h)` } : run(effect)),
  };
}

/**
 * ¿Salió de verdad? `sent` es lo que devolvió el envío. Sin confirmar: se mira la bandeja de salida; pendiente se
 * reintenta (la clave impide el segundo correo), un estado final negativo queda como incidencia.
 */
export async function confirmMail(key: string, sent: boolean): Promise<EffectResult> {
  if (sent) return;
  if (!usesMailService()) throw new Error("el proveedor no confirmó el envío");
  const [row] = await rowsOf<{ status: string; reason: string | null }>(await defaultDb(), sql`SELECT status, reason FROM mail_outbox
    WHERE tenant_id = ${getTenantIdOrDefault()} AND idempotency_key = ${key} LIMIT 1`);
  if (!row) throw new Error("el correo no llegó a la bandeja de salida");
  if (row.status === "accepted" || row.status === "delivered") return;
  if (row.status === "pending" || row.status === "sending" || row.status === "soft_bounced") throw new Error("envío pendiente en la bandeja de salida");
  return { skip: `${BLOCKED}correo no enviado (${row.status}${row.reason ? `: ${row.reason}` : ""})` };
}

/**
 * Aviso al propietario como efecto de correo: con bandeja de salida lleva clave y se recupera sin duplicar; sin ella, como
 * mucho una vez (`unknown` si no se sabe si salió).
 */
export function ownerNoticeEffect(build: (effect: EffectRow) => Promise<{ title: string; content: string } | { skip: string }>): EffectHandler {
  return mailEffect(async (effect) => {
    const notice = await build(effect);
    if ("skip" in notice) return notice;
    if (!(await ownerNoticeEmail())) return { skip: "sin buzón de avisos" };
    const key = mailKey(effect);
    return confirmMail(key, await notifyOwner(notice, { idempotencyKey: key }));
  });
}

/** Para esperar a otro efecto del que depende este (no se ha llamado a nadie fuera). */
export const waitFor = (what: string) => new EffectNotAttempted(`esperando ${what}`);

export const madridToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid" }).format(new Date());

interface ServiceRow {
  status?: string | null;
  statusReservation?: string | null;
  bookingDate?: string | null;
  changesLog?: unknown;
}

/** ¿Se puede confirmar todavía el servicio? `null` = sí. */
export function serviceBlock(rows: readonly ServiceRow[], today = madridToday()): string | null {
  const live = rows.filter((r) => r.status === "paid" && r.statusReservation !== "ANULADA");
  if (!live.length) return `${BLOCKED}reserva anulada o sin cobro vigente`;
  const log = (r: ServiceRow) => (Array.isArray(r.changesLog) ? (r.changesLog as { action?: string }[]) : []);
  if (live.some((r) => log(r).some((e) => /^stripe_(refund|dispute)/.test(e?.action ?? "")))) return `${BLOCKED}cobro con reembolso o disputa`;
  const dated = live.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.bookingDate ?? ""));
  if (dated.length === live.length && dated.every((r) => r.bookingDate! < today)) return `${BLOCKED}fecha del servicio pasada`;
  return null;
}

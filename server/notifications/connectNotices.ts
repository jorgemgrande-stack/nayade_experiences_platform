/**
 * Avisos al CLIENTE del recorrido de Elephant Connect (registro tramitado, instrucciones de activación, siguientes pasos), en
 * español o alemán según el idioma de la solicitud. Salen por la bandeja de la plataforma, con su política (modo, destinatarios
 * autorizados, ámbito y límites): este módulo no puede ampliar a quién sale un correo.
 *
 * Interruptor: `CP_CONNECT_NOTICES=1` (apagado por defecto). Apagado, el aviso NO se envía: queda anotado como «pendiente de
 * enviar» en el historial de la solicitud, para que el equipo lo vea y lo mande a mano cuando se autorice. Una clave de
 * idempotencia por solicitud y aviso: nunca se duplica.
 */
import { connectNoticeText, type ConnectNoticeKind } from "../../shared/connectNotices";
import type { ConnectLocale } from "../../shared/connectRequests";
import { renderEmail } from "../mail/design";
import { platformBrand } from "../mail/templates";
import type { MailCategory, MailContent } from "../mail/types";
import { opsLog } from "../_core/ops/log";

export const CONNECT_NOTICE_CATEGORY: MailCategory = "operational";
export const connectNoticesEnabled = (env: NodeJS.ProcessEnv = process.env) => (env.CP_CONNECT_NOTICES ?? "").trim() === "1";

export function renderConnectNotice(kind: ConnectNoticeKind, locale: ConnectLocale, i: { name: string | null; panelUrl: string | null }): MailContent {
  const t = connectNoticeText(kind, locale);
  return renderEmail(platformBrand(null), {
    family: "transactional",
    eyebrow: t.eyebrow,
    hero: "aviso",
    title: t.title,
    subject: t.subject,
    greeting: t.greeting(i.name),
    intro: t.intro,
    blocks: [
      ...(t.steps.length ? [{ steps: t.steps.map((s) => ({ title: s.title, text: s.text })) }] : []),
      ...(t.notice ? [{ notice: { tone: "info" as const, text: t.notice } }] : []),
    ],
    cta: i.panelUrl ? { label: t.cta, url: i.panelUrl } : null,
  });
}

export interface ConnectNoticeDeps {
  send: (tenantId: string | null, idempotencyKey: string, category: MailCategory, to: string, c: MailContent) => Promise<unknown>;
  enabled: () => boolean;
}
export type ConnectNoticeOutcome = "sent" | "disabled" | "no_recipient" | "failed";

/** Nunca lanza: un fallo del correo no rompe la gestión de la solicitud. */
export async function sendConnectNotice(
  d: ConnectNoticeDeps,
  r: { id: number; tenantId: string; locale: ConnectLocale; requesterName: string | null; requesterEmail: string | null },
  kind: ConnectNoticeKind,
  panelUrl: string | null,
): Promise<ConnectNoticeOutcome> {
  if (!d.enabled()) return "disabled";
  if (!r.requesterEmail) {
    opsLog("warn", "ConnectNotices", "no_recipient", { requestId: r.id, kind });
    return "no_recipient";
  }
  try {
    await d.send(r.tenantId, `connect:${r.id}:${kind}`, CONNECT_NOTICE_CATEGORY, r.requesterEmail, renderConnectNotice(kind, r.locale, { name: r.requesterName, panelUrl }));
    return "sent";
  } catch (e) {
    opsLog("error", "ConnectNotices", "notice_failed", { requestId: r.id, kind, error: e instanceof Error ? e.name : "error" });
    return "failed";
  }
}

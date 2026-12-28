/**
 * adapters/notification.ts — Avisos al propietario/administrador de la empresa por correo.
 *
 * Destinatario, por este orden:
 *  1. NOTIFY_EMAIL (buzón explícito de avisos de la instalación).
 *  2. ADMIN_EMAIL, solo con una única empresa (en multiempresa es de la instalación y recibiría los avisos de todas).
 *  3. Correos de la propia empresa en sus ajustes: alertas de administración, reservas o el de contacto legal.
 *  Sin destinatario: se deja constancia en consola y se devuelve `false`, sin lanzar.
 * El envío sale por el circuito del mailer de la empresa (categoría «operational») y queda registrado en Envíos.
 */

import { sendEmail } from "../mailer";
import { logDirectEmail } from "../emailManager";
import { companyName } from "../tenantBrand";
import { getBusinessEmail, getSystemSetting } from "../config";
import { isMultiTenant } from "../_core/tenant";

export type NotificationPayload = {
  title: string;
  content: string;
};

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const clean = (v: unknown): string => (typeof v === "string" && EMAIL.test(v.trim()) ? v.trim() : "");

/** Correo del propietario/administrador al que van los avisos internos ("" si no hay ninguno configurado). */
export async function ownerNoticeEmail(): Promise<string> {
  const explicit = clean(process.env.NOTIFY_EMAIL);
  if (explicit) return explicit;
  if (!isMultiTenant()) {
    const admin = clean(process.env.ADMIN_EMAIL);
    if (admin) return admin;
  }
  for (const type of ["admin_alerts", "reservations"] as const) {
    const own = clean(await getBusinessEmail(type).catch(() => ""));
    if (own) return own;
  }
  return clean(await getSystemSetting("site_legal_email", "").catch(() => ""));
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function notifyOwner(payload: NotificationPayload, options?: { idempotencyKey?: string }): Promise<boolean> {
  const { title, content } = payload;

  if (!title?.trim() || !content?.trim()) {
    console.warn("[Notification] Título o contenido vacío — notificación ignorada.");
    return false;
  }

  const notifyEmail = await ownerNoticeEmail();

  if (!notifyEmail) {
    console.log(`\n📢 [NOTIFICACIÓN OWNER] (sin destinatario configurado)\n  Título: ${title}\n  Contenido: ${content}\n`);
    return false;
  }

  const subject = `[${companyName()}] ${title}`;
  try {
    const sent = await sendEmail({
      to: notifyEmail,
      subject,
      html: `<h2>${escapeHtml(title)}</h2><pre style="font-family:sans-serif;white-space:pre-wrap">${escapeHtml(content)}</pre>`,
      text: content,
      // Aviso interno al equipo de la empresa (reservas, pagos, mesas): operativo, nunca comercial
      category: "operational",
      // Con bandeja de salida, repetir con la misma clave no manda un segundo aviso
      ...(options?.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    });
    // Constancia en CRM › Comunicaciones › Envíos (mismo registro que las copias internas de reservationEmails); un
    // fallo del registro nunca hace fallar el aviso
    logDirectEmail({ templateKey: "owner_notice", triggerEvent: "owner_notice", recipientEmail: notifyEmail, subject, sent: !!sent, isAutomatic: true }).catch((e) => {
      console.warn("[Notification] No se pudo registrar el aviso en Envíos:", (e as Error)?.message ?? e);
    });
    return !!sent;
  } catch (err) {
    console.warn("[Notification] Error enviando email:", err);
    return false;
  }
}

/**
 * Puerto real de las aportaciones voluntarias: confirma el pago (solo por el evento firmado de Stripe), envía el correo de
 * agradecimiento y avisa al propietario UNA sola vez, y deja constancia de reembolsos y disputas. No crea reservas, plazas,
 * citas ni accesos y no emite factura (decisión fiscal pendiente de la empresa).
 */
import { claimNotice, formatEuro, getContribution, markContributionClosed, markContributionPaid, type ContributionRow } from "../contributionsDb";
import { sendEmail } from "../mailer";
import { buildNoticeHtml } from "../emailTemplates";
import { companyName, brandSetting } from "../tenantBrand";
import { notifyOwner } from "../_core/notification";
import { alertAdmin } from "./incidents";
import { getDb } from "../db";
import { ledgerOn, runSubject } from "../paymentRecovery/ledger";
import { flagSecondContributionCharge } from "./contributionDoubleCharge";
import type { ContributionPort } from "./service";

/** Firma del correo: ajuste `contribution_signature` (y `contribution_signature_de` para alemán); sin ajuste, el nombre de la empresa. */
export function contributionSignature(locale: string, fallback: string): string {
  const de = locale === "de" ? brandSetting("contribution_signature_de", "").trim() : "";
  return de || brandSetting("contribution_signature", "").trim() || fallback;
}

/** Textos del correo de agradecimiento (la persona elige el idioma en la landing). */
export function contributionEmail(c: Pick<ContributionRow, "name" | "amountCents" | "locale">, company: string): { subject: string; badge: string; title: string; paragraphs: string[]; note: string } {
  const amount = formatEuro(c.amountCents, c.locale);
  if (c.locale === "de") {
    return {
      subject: "Danke für deinen freiwilligen Beitrag",
      badge: "Freiwilliger Beitrag",
      title: "Von Herzen danke",
      paragraphs: [
        `Deinen freiwilligen Beitrag von ${amount} habe ich mit tiefer Dankbarkeit erhalten.`,
        "Danke für dein Vertrauen, deine Großzügigkeit und dafür, dass du Teil dieses gemeinsamen Weges bist.",
        `In Liebe, ${company}`,
      ],
      note: "Diese Nachricht bestätigt den Eingang deines freiwilligen Beitrags. Es handelt sich weder um eine Buchung noch um einen Kurs- oder Veranstaltungsplatz.",
    };
  }
  return {
    subject: "Gracias por tu aportación voluntaria",
    badge: "Aportación voluntaria",
    title: "Gracias de corazón",
    paragraphs: [
      `He recibido tu aportación voluntaria de ${amount} con profunda gratitud.`,
      "Gracias por tu confianza, por tu generosidad y por formar parte de este camino compartido.",
      `Con amor, ${company}`,
    ],
    note: "Este mensaje confirma la recepción de tu aportación voluntaria. No es una reserva ni una plaza en un curso o evento.",
  };
}

export function contributionOwnerNotice(c: ContributionRow): { title: string; content: string } {
  return {
    title: `Aportación voluntaria recibida · ${formatEuro(c.amountCents, "es")}`,
    content: [
      `De: ${c.name} <${c.email}>`,
      `Importe: ${formatEuro(c.amountCents, "es")}`,
      `Idioma: ${c.locale === "de" ? "alemán" : "español"}`,
      c.message ? `Mensaje: ${c.message}` : "Mensaje: (sin mensaje)",
      `Referencia: ${c.reference}`,
      ``,
      `Consulta el detalle en el panel: Tienda > Aportaciones voluntarias.`,
      `Recuerda: no es una reserva ni genera factura automática; el tratamiento fiscal lo decide la empresa.`,
    ].join("\n"),
  };
}

/**
 * Con la recuperación encendida: el cobro, la reserva de los avisos y los efectos en la misma transacción. Solo en el paso
 * a «pagada» (un cobro anterior a la activación no anota nada).
 */
async function payWithEffects(reference: string, ids: { sessionId: string; paymentIntent: string | null }): Promise<void> {
  const { enqueueContributionEffects } = await import("../paymentRecovery/handlers/contributions");
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  await db.transaction(async (tx) => {
    if (!(await markContributionPaid(reference, ids, tx))) return;
    await claimNotice(reference, "customer", Date.now(), tx);
    await claimNotice(reference, "owner", Date.now(), tx);
    await enqueueContributionEffects(tx, reference, ["thanks", "owner"]);
  });
  await runSubject("contribution", reference);
}

async function noticesFor(reference: string): Promise<void> {
  const c = await getContribution(reference);
  if (!c || c.status !== "paid") return;
  // Cada aviso se reclama una sola vez: un reintento del webhook no repite correos
  if (await claimNotice(reference, "customer")) {
    try {
      const mail = contributionEmail(c, contributionSignature(c.locale, companyName()));
      const ok = await sendEmail({
        to: c.email,
        subject: mail.subject,
        category: "payment_confirmed",
        idempotencyKey: `contribution:${reference}`,
        html: buildNoticeHtml({ badge: mail.badge, locale: c.locale, title: mail.title, greetingName: c.name, paragraphs: mail.paragraphs, note: mail.note }),
      });
      if (!ok) console.error(`[Aportaciones] El correo de agradecimiento de ${reference} no se pudo enviar`);
    } catch (e) {
      console.error("[Aportaciones] Correo de agradecimiento:", (e as Error).message);
    }
  }
  if (await claimNotice(reference, "owner")) {
    try {
      await notifyOwner(contributionOwnerNotice(c));
    } catch (e) {
      console.error("[Aportaciones] Aviso al propietario:", (e as Error).message);
    }
  }
}

export function realContributionPort(): ContributionPort {
  return {
    async applyPaid(reference, p) {
      const ids = { sessionId: p.sessionId, paymentIntent: p.paymentIntent };
      if (await ledgerOn()) await payWithEffects(reference, ids);
      else await markContributionPaid(reference, ids);
      // Lo que ya esté reclamado (por el libro o por un aviso anterior) no se repite
      await noticesFor(reference);
      // La que consta cobrada manda: si es OTRA sesión, esta es un segundo cobro real (una sesión cobra una sola vez)
      const c = await getContribution(reference);
      if (c?.status === "paid" && c.sessionId && c.sessionId !== p.sessionId) {
        await flagSecondContributionCharge({ reference, second: p.sessionId });
        return "second_charge";
      }
    },
    async applyFailed(reference) {
      await markContributionClosed(reference, "failed");
    },
    async applyExpired(reference) {
      await markContributionClosed(reference, "expired");
    },
    async applyIncident(reference, incident) {
      await alertAdmin(reference, incident);
    },
  };
}

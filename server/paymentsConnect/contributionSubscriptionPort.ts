/**
 * Puerto real de las aportaciones MENSUALES: confirma el alta y cada cobro (solo por el evento firmado de Stripe), registra los
 * impagos, las cancelaciones, los reembolsos y las disputas, y envía los correos (alta, renovación, impago, cancelación) con
 * idempotencia. No crea reservas, plazas, citas ni accesos y no emite factura (decisión fiscal de la empresa).
 * No hay portal de cliente: cada correo explica cómo cancelar (responder al correo o escribir a la empresa).
 */
import {
  activateSubscription,
  applySubscriptionState,
  claimPaymentMail,
  claimPaymentMailByInvoice,
  claimSubscriptionNotice,
  closeSubscriptionIntent,
  findPayment,
  getPaymentByInvoice,
  getSubscription,
  getSubscriptionByStripeId,
  insertPayment,
  markCancelRequested,
  markPastDue,
  setPaymentIncident,
  setPeriodEnd,
  type ContributionSubscriptionRow,
} from "../contributionSubscriptionsDb";
import { formatEuro } from "../contributionsDb";
import { getBusinessEmail } from "../config";
import { sendEmail } from "../mailer";
import { buildNoticeHtml } from "../emailTemplates";
import { companyName } from "../tenantBrand";
import { notifyOwner } from "../_core/notification";
import { alertAdmin } from "./incidents";
import { flagSecondContributionCharge } from "./contributionDoubleCharge";
import { PaymentsSchemaMissing } from "./store";
import { getDb } from "../db";
import { ledgerOn, runSubject } from "../paymentRecovery/ledger";
import type { Runner } from "../paymentRecovery/common";
import type { ContributionSubscriptionPort } from "./service";
import type { ContributionStep } from "../paymentRecovery/handlers/contributions";

export type SubscriptionMailKind = "started" | "renewal" | "failed" | "canceled";
type MailSub = Pick<ContributionSubscriptionRow, "name" | "amountCents" | "locale">;

export interface SubscriptionMailOptions {
  /** Correo de contacto de la empresa (si lo hay). */
  contact?: string | null;
  /** Fin del periodo ya pagado (milisegundos). */
  periodEnd?: number | null;
  /** Cancelación programada (sigue activa hasta el fin del periodo) frente a cancelación ya efectiva. */
  atPeriodEnd?: boolean;
}

function dateLabel(ms: number, locale: string): string {
  return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" }).format(new Date(ms));
}

/** Cómo cancelar: SIN portal de cliente; se responde al correo o se escribe a la empresa. */
export function cancelInstructions(locale: string, contact?: string | null): string {
  if (locale === "de") {
    return contact
      ? `Du kannst deinen monatlichen Beitrag jederzeit beenden: antworte einfach auf diese E-Mail oder schreibe an ${contact}. Wir kündigen ihn dann für dich.`
      : "Du kannst deinen monatlichen Beitrag jederzeit beenden: antworte einfach auf diese E-Mail. Wir kündigen ihn dann für dich.";
  }
  return contact
    ? `Puedes cancelar tu aportación mensual cuando quieras: responde a este correo o escribe a ${contact} y la cancelaremos por ti.`
    : "Puedes cancelar tu aportación mensual cuando quieras: responde a este correo y la cancelaremos por ti.";
}

/** Textos de los correos de la modalidad mensual (ES/DE, neutros: sin hablar de reservas, beneficencia ni deducciones). */
export function contributionSubscriptionEmail(kind: SubscriptionMailKind, c: MailSub, company: string, o: SubscriptionMailOptions = {}): { subject: string; badge: string; title: string; paragraphs: string[]; note: string } {
  const amount = formatEuro(c.amountCents, c.locale);
  const cancel = cancelInstructions(c.locale, o.contact);
  if (c.locale === "de") {
    const note = "Diese Nachricht betrifft deinen freiwilligen monatlichen Beitrag. Es handelt sich weder um eine Buchung noch um einen Kurs- oder Veranstaltungsplatz.";
    switch (kind) {
      case "started":
        return { subject: "Danke für deinen monatlichen Beitrag", badge: "Monatlicher Beitrag", title: "Von Herzen danke", paragraphs: [`Dein freiwilliger monatlicher Beitrag von ${amount} ist eingerichtet, und die erste Zahlung ist eingegangen.`, "Er wird jeden Monat automatisch mit derselben Zahlungsart abgebucht, bis du ihn beendest.", cancel, `In Liebe, ${company}`], note };
      case "renewal":
        return { subject: "Dein monatlicher Beitrag ist eingegangen", badge: "Monatlicher Beitrag", title: "Danke, dass du dabeibleibst", paragraphs: [`Dein monatlicher Beitrag von ${amount} ist eingegangen. Danke für deine Treue.`, cancel], note };
      case "failed":
        return { subject: "Dein monatlicher Beitrag konnte nicht abgebucht werden", badge: "Monatlicher Beitrag", title: "Die Zahlung hat nicht geklappt", paragraphs: [`Die Abbuchung deines monatlichen Beitrags von ${amount} ist leider fehlgeschlagen. Es wurde nichts abgebucht.`, "Stripe versucht es in den nächsten Tagen erneut. Bitte prüfe, ob deine Zahlungsart gültig ist und genug Guthaben vorhanden ist.", cancel], note };
      case "canceled":
        return {
          subject: "Dein monatlicher Beitrag wurde beendet",
          badge: "Monatlicher Beitrag",
          title: "Danke für deine Unterstützung",
          paragraphs: [
            o.atPeriodEnd && o.periodEnd ? `Dein monatlicher Beitrag von ${amount} wurde gekündigt. Er läuft noch bis zum ${dateLabel(o.periodEnd, c.locale)}; danach wird nichts mehr abgebucht.` : `Dein monatlicher Beitrag von ${amount} wurde beendet. Es werden keine weiteren Zahlungen abgebucht.`,
            `Danke für alles, was du bis jetzt beigetragen hast. In Liebe, ${company}`,
          ],
          note,
        };
    }
  }
  const note = "Este mensaje se refiere a tu aportación mensual voluntaria. No es una reserva ni una plaza en un curso o evento.";
  switch (kind) {
    case "started":
      return { subject: "Gracias por tu aportación mensual", badge: "Aportación mensual", title: "Gracias de corazón", paragraphs: [`Tu aportación voluntaria mensual de ${amount} está en marcha y el primer pago se ha recibido.`, "Se cobrará cada mes de forma automática con el mismo medio de pago hasta que la canceles.", cancel, `Con amor, ${company}`], note };
    case "renewal":
      return { subject: "Hemos recibido tu aportación mensual", badge: "Aportación mensual", title: "Gracias por seguir ahí", paragraphs: [`Hemos recibido tu aportación mensual de ${amount}. Gracias por tu constancia.`, cancel], note };
    case "failed":
      return { subject: "No hemos podido cobrar tu aportación mensual", badge: "Aportación mensual", title: "El pago no se ha completado", paragraphs: [`No hemos podido cobrar tu aportación mensual de ${amount}. No se ha cargado nada.`, "Stripe volverá a intentarlo en los próximos días. Comprueba que tu medio de pago sigue siendo válido y tiene saldo.", cancel], note };
    case "canceled":
      return {
        subject: "Tu aportación mensual ha sido cancelada",
        badge: "Aportación mensual",
        title: "Gracias por tu apoyo",
        paragraphs: [
          o.atPeriodEnd && o.periodEnd ? `Tu aportación mensual de ${amount} queda cancelada. Seguirá vigente hasta el ${dateLabel(o.periodEnd, c.locale)}; después no se cobrará nada más.` : `Tu aportación mensual de ${amount} ha sido cancelada. No se realizarán más cobros.`,
          `Gracias por todo lo que has aportado hasta ahora. Con amor, ${company}`,
        ],
        note,
      };
  }
}

export function subscriptionOwnerNotice(kind: "started" | "failed" | "canceled", s: ContributionSubscriptionRow, invoiceId = ""): { title: string; content: string } {
  const month = `${formatEuro(s.amountCents, "es")}/mes`;
  const who = [`De: ${s.name} <${s.email}>`];
  const [title, lines] =
    kind === "started"
      ? [`Aportación mensual nueva · ${month}`, [...who, `Importe: ${formatEuro(s.amountCents, "es")} al mes`, `Idioma: ${s.locale === "de" ? "alemán" : "español"}`, s.message ? `Mensaje: ${s.message}` : "Mensaje: (sin mensaje)", `Referencia: ${s.reference}`, `Recuerda: no es una reserva ni genera factura automática; el tratamiento fiscal lo decide la empresa.`]]
      : kind === "failed"
        ? [`Aportación mensual: cobro fallido · ${month}`, [...who, `Referencia: ${s.reference}`, `Factura de Stripe: ${invoiceId}`, `Stripe reintenta el cobro; la suscripción queda marcada «Con impago».`]]
        : [`Aportación mensual cancelada · ${month}`, [...who, `Referencia: ${s.reference}`, s.status === "canceled" ? "Cancelada." : "Cancelación programada: sigue vigente hasta el fin del periodo pagado."]];
  return { title, content: [...lines, ``, `Consulta el detalle en el panel: Tienda > Aportaciones voluntarias.`].join("\n") };
}

/**
 * ¿`subscriptionId` es una SEGUNDA suscripción de una referencia que ya tiene otra? Devuelve la aportación; si no, `null`
 * (p. ej. el cobro llega antes que la confirmación de la sesión: Stripe reintentará).
 */
async function otherSubscriptionOf(reference: string | null | undefined, subscriptionId: string): Promise<ContributionSubscriptionRow | null> {
  if (!reference) return null;
  const sub = await getSubscription(reference);
  return sub?.stripeSubscriptionId && sub.stripeSubscriptionId !== subscriptionId ? sub : null;
}

/** Registra el hecho y anota sus efectos en la misma transacción. */
async function inTx<T>(fn: (tx: Runner & NonNullable<Parameters<typeof insertPayment>[1]>, enqueue: (reference: string, steps: ContributionStep[], invoiceId?: string) => Promise<void>) => Promise<T>): Promise<T> {
  const { enqueueContributionEffects } = await import("../paymentRecovery/handlers/contributions");
  const db = await getDb();
  if (!db) throw new Error("Base de datos no disponible");
  return db.transaction(async (tx) => fn(tx, (reference, steps, invoiceId) => enqueueContributionEffects(tx, reference, steps, invoiceId)));
}

export async function contributionContactEmail(): Promise<string | null> {
  try {
    return (await getBusinessEmail("reservations")) || null;
  } catch {
    return null;
  }
}

async function mailCustomer(kind: SubscriptionMailKind, sub: ContributionSubscriptionRow, idempotencyKey: string, o: SubscriptionMailOptions = {}): Promise<void> {
  try {
    const mail = contributionSubscriptionEmail(kind, sub, companyName(), { contact: await contributionContactEmail(), ...o });
    const ok = await sendEmail({
      to: sub.email,
      subject: mail.subject,
      category: "payment_confirmed",
      idempotencyKey,
      html: buildNoticeHtml({ badge: mail.badge, locale: sub.locale === "de" ? "de" : "es", title: mail.title, greetingName: sub.name, paragraphs: mail.paragraphs, note: mail.note }),
    });
    if (!ok) console.error(`[Aportaciones mensuales] El correo «${kind}» de ${sub.reference} no se pudo enviar`);
  } catch (e) {
    console.error("[Aportaciones mensuales] Correo:", (e as Error).message);
  }
}

async function ownerNotice(notice: { title: string; content: string }): Promise<void> {
  try {
    await notifyOwner(notice);
  } catch (e) {
    console.error("[Aportaciones mensuales] Aviso al propietario:", (e as Error).message);
  }
}

export function realContributionSubscriptionPort(): ContributionSubscriptionPort {
  return {
    async applyStarted(reference, p) {
      const sub = await getSubscription(reference);
      if (!sub) throw new Error("Aportación mensual no encontrada");
      const ids = { sessionId: p.sessionId, subscriptionId: p.subscriptionId, customerId: p.customerId };
      const ledger = await ledgerOn();
      const won = ledger
        ? await inTx(async (tx, enqueue) => {
            if (!(await activateSubscription(reference, ids, tx))) return false;
            await claimSubscriptionNotice(reference, "customer", Date.now(), tx);
            await claimSubscriptionNotice(reference, "owner", Date.now(), tx);
            await enqueue(reference, ["csub_started", "csub_owner_started"]);
            return true;
          })
        : await activateSubscription(reference, ids);
      const fresh = (await getSubscription(reference)) ?? sub;
      // El primer cobro se registra con su factura (la misma que luego trae invoice.paid: una sola fila)
      if (p.invoiceId) await insertPayment({ subscriptionId: fresh.id, reference, invoiceId: p.invoiceId, amountCents: p.amountCents, currency: "eur", paymentIntent: p.paymentIntent, chargeId: null, paidAt: Date.now() });
      if (ledger) await runSubject("contribution", reference);
      // Otra sesión ya activó esta aportación: es una segunda suscripción (y un segundo cobro); no se tocan sus avisos
      if (!won && fresh.sessionId && fresh.sessionId !== p.sessionId) {
        await flagSecondContributionCharge({ reference, second: p.subscriptionId ?? p.sessionId, monthly: true });
        return "second_charge";
      }
      if (!won && fresh.status !== "active" && fresh.status !== "past_due") return;
      if (await claimSubscriptionNotice(reference, "customer")) await mailCustomer("started", fresh, `contribution-sub:${reference}:started`);
      if (await claimSubscriptionNotice(reference, "owner")) {
        await ownerNotice(subscriptionOwnerNotice("started", fresh));
      }
    },
    async applyIntentClosed(reference, status) {
      await closeSubscriptionIntent(reference, status);
    },
    async applyRenewal(subscriptionId, p) {
      const sub = await getSubscriptionByStripeId(subscriptionId);
      if (!sub) {
        const other = await otherSubscriptionOf(p.reference, subscriptionId);
        if (!other) return "unknown";
        // El dinero de la segunda suscripción se conserva como un cobro más, sin correos ni cambios en la primera
        const isNew = await insertPayment({ subscriptionId: other.id, reference: other.reference, invoiceId: p.invoiceId, amountCents: p.amountCents, currency: p.currency, paymentIntent: p.paymentIntent, chargeId: p.chargeId, paidAt: p.paidAt });
        await flagSecondContributionCharge({ reference: other.reference, second: subscriptionId, monthly: true });
        return isNew || p.first ? "second_charge" : "duplicate";
      }
      const payment = { subscriptionId: sub.id, reference: sub.reference, invoiceId: p.invoiceId, amountCents: p.amountCents, currency: p.currency, paymentIntent: p.paymentIntent, chargeId: p.chargeId, paidAt: p.paidAt };
      const ledger = await ledgerOn();
      const created = ledger
        ? await inTx(async (tx, enqueue) => {
            const isNew = await insertPayment(payment, tx);
            if (isNew && !p.first && (await claimPaymentMailByInvoice(p.invoiceId, tx))) await enqueue(sub.reference, ["csub_renewal"], p.invoiceId);
            return isNew;
          })
        : await insertPayment(payment);
      if (sub.status === "past_due") await applySubscriptionState(subscriptionId, { status: "active", cancelAtPeriodEnd: sub.cancelAtPeriodEnd, currentPeriodEnd: null });
      const row = await getPaymentByInvoice(p.invoiceId);
      // El primer cobro lo avisa el correo de alta; solo las renovaciones llevan el suyo (una vez por factura)
      if (row && !p.first && (await claimPaymentMail(row.id))) await mailCustomer("renewal", sub, `contribution-sub:${sub.reference}:invoice:${p.invoiceId}`);
      if (ledger) await runSubject("contribution", sub.reference);
      return created ? "recorded" : "duplicate";
    },
    async applyPaymentFailed(subscriptionId, p) {
      const sub = await getSubscriptionByStripeId(subscriptionId);
      if (!sub) return (await otherSubscriptionOf(p.reference, subscriptionId)) ? "ignored" : "unknown";
      if (await ledgerOn()) {
        const first = await inTx(async (tx, enqueue) => {
          if (!(await markPastDue(subscriptionId, p.invoiceId, tx))) return false;
          await enqueue(sub.reference, ["csub_failed", "csub_owner_failed"], p.invoiceId);
          return true;
        });
        await runSubject("contribution", sub.reference);
        return first ? "applied" : "duplicate";
      }
      if (!(await markPastDue(subscriptionId, p.invoiceId))) return "duplicate";
      await mailCustomer("failed", sub, `contribution-sub:${sub.reference}:failed:${p.invoiceId}`);
      await ownerNotice(subscriptionOwnerNotice("failed", sub, p.invoiceId));
      return "applied";
    },
    async applyState(subscriptionId, p) {
      const row = await applySubscriptionState(subscriptionId, p);
      if (!row) return (await otherSubscriptionOf(p.reference, subscriptionId)) ? "ignored" : "unknown";
      if (p.status === "active" || p.status === "past_due") await setPeriodEnd(row.id, p.currentPeriodEnd);
      // Cancelada (o programada): un solo correo de cancelación, venga de Stripe o de la acción del panel
      if ((p.status === "canceled" || p.cancelAtPeriodEnd) && (await ledgerOn())) {
        await inTx(async (tx, enqueue) => {
          if (await claimSubscriptionNotice(row.reference, "cancel", Date.now(), tx)) await enqueue(row.reference, ["csub_canceled", "csub_owner_canceled"]);
        });
        await runSubject("contribution", row.reference);
      }
      if ((p.status === "canceled" || p.cancelAtPeriodEnd) && (await claimSubscriptionNotice(row.reference, "cancel"))) {
        await mailCustomer("canceled", row, `contribution-sub:${row.reference}:canceled`, { periodEnd: row.currentPeriodEnd ?? p.currentPeriodEnd, atPeriodEnd: p.status !== "canceled" });
        await ownerNotice(subscriptionOwnerNotice("canceled", row));
      }
      return "applied";
    },
    async findPayment(p) {
      // Sin la migración 0108 no puede existir ningún cobro mensual: un reembolso ajeno se ignora en vez de fallar y reintentarse
      const row = await findPayment(p).catch((e: unknown) => {
        if (e instanceof PaymentsSchemaMissing) return null;
        throw e;
      });
      return row ? { reference: row.reference, chargedCents: row.amountCents } : null;
    },
    async applyIncident(reference, incident, p) {
      const pay = await findPayment(p);
      if (pay) {
        const status = incident.kind === "refund_full" ? "refunded" : incident.kind === "refund_partial" ? "partially_refunded" : incident.kind === "dispute_opened" ? "disputed" : incident.kind === "dispute_lost" ? "dispute_lost" : "paid";
        await setPaymentIncident(pay.id, status, incident.refundedCents);
      }
      await alertAdmin(reference, incident);
    },
    async getForCancel(reference) {
      const s = await getSubscription(reference);
      return s ? { status: s.status, stripeSubscriptionId: s.stripeSubscriptionId } : null;
    },
    async applyCancelRequested(reference, p) {
      await markCancelRequested(reference, { atPeriodEnd: p.atPeriodEnd, currentPeriodEnd: p.currentPeriodEnd });
      const row = await getSubscription(reference);
      if (row && (await ledgerOn())) {
        await inTx(async (tx, enqueue) => {
          if (await claimSubscriptionNotice(reference, "cancel", Date.now(), tx)) await enqueue(reference, ["csub_canceled"]);
        });
        await runSubject("contribution", reference);
      }
      if (row && (await claimSubscriptionNotice(reference, "cancel"))) {
        await mailCustomer("canceled", row, `contribution-sub:${reference}:canceled`, { periodEnd: row.currentPeriodEnd ?? p.currentPeriodEnd, atPeriodEnd: p.atPeriodEnd });
      }
    },
  };
}

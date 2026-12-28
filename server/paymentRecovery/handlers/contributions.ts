/**
 * Efectos de las aportaciones voluntarias (puntuales y mensuales) cobradas por Stripe: agradecimientos y avisos. Se anotan
 * en la misma transacción que registra el cobro; no crean reservas ni facturas.
 */
import { getContribution } from "../../contributionsDb";
import { getPaymentByInvoice, getSubscription } from "../../contributionSubscriptionsDb";
import { sendEmail } from "../../mailer";
import { buildNoticeHtml } from "../../emailTemplates";
import { companyName } from "../../tenantBrand";
import { notifyOwner } from "../../_core/notification";
import { ownerNoticeEmail } from "../../adapters/notification";
import { contributionEmail, contributionOwnerNotice, contributionSignature } from "../../paymentsConnect/contributionPort";
import { contributionContactEmail, contributionSubscriptionEmail, subscriptionOwnerNotice, type SubscriptionMailKind } from "../../paymentsConnect/contributionSubscriptionPort";
import { enqueueEffects, type EffectHandler, type EffectResult, type EffectRow } from "../effects";
import { MAIL_DEADLINE_MS } from "../ledger";
import { BLOCKED, confirmMail, mailEffect } from "../mailPolicy";
import type { Runner } from "../common";

export type ContributionStep = "thanks" | "owner" | "csub_started" | "csub_owner_started" | "csub_renewal" | "csub_failed" | "csub_owner_failed" | "csub_canceled" | "csub_owner_canceled";

/** Anota los pasos de una aportación. `invoiceId` distingue renovaciones e impagos. */
export async function enqueueContributionEffects(tx: Runner, reference: string, steps: ContributionStep[], invoiceId = "", now = Date.now()): Promise<void> {
  await enqueueEffects(
    tx,
    steps.map((step) => ({
      kind: step === "thanks" || step === "owner" ? `contrib_${step}` : step,
      key: `contrib:${reference}:${step}${invoiceId ? `:${invoiceId}` : ""}`,
      subjectType: "contribution",
      subjectId: reference,
      deadlineAt: now + MAIL_DEADLINE_MS,
    })),
  );
}

const invoiceOf = (e: EffectRow) => e.key.split(":").slice(3).join(":");

async function notice(title: string, content: string): Promise<EffectResult> {
  if (!(await ownerNoticeEmail())) return { skip: "sin buzón de avisos" };
  if (!(await notifyOwner({ title, content }))) throw new Error("el aviso no se confirmó");
}

const ownerEffect = (run: (e: EffectRow) => Promise<EffectResult>): EffectHandler => ({ mode: "at_most_once", run });

async function subscriptionMail(kind: SubscriptionMailKind, e: EffectRow, key: string): Promise<EffectResult> {
  const sub = await getSubscription(e.subjectId);
  if (!sub) return { skip: "la aportación ya no existe" };
  if (kind !== "canceled" && sub.status === "canceled") return { skip: `${BLOCKED}la aportación está cancelada` };
  // Pedir que revise el medio de pago cuando ya se cobró sería una instrucción caducada
  if (kind === "failed" && sub.status !== "past_due") return { skip: `${BLOCKED}el impago ya no está vigente` };
  const mail = contributionSubscriptionEmail(kind, sub, companyName(), { contact: await contributionContactEmail(), periodEnd: sub.currentPeriodEnd, atPeriodEnd: sub.status !== "canceled" });
  const sent = await sendEmail({
    to: sub.email,
    subject: mail.subject,
    category: "payment_confirmed",
    idempotencyKey: key,
    html: buildNoticeHtml({ badge: mail.badge, locale: sub.locale === "de" ? "de" : "es", title: mail.title, greetingName: sub.name, paragraphs: mail.paragraphs, note: mail.note }),
  });
  return confirmMail(key, sent);
}

export function contributionHandlers(): Record<string, EffectHandler> {
  return {
    contrib_thanks: mailEffect(async (e) => {
      const c = await getContribution(e.subjectId);
      if (!c || c.status !== "paid") return { skip: "aportación sin cobro vigente" };
      const mail = contributionEmail(c, contributionSignature(c.locale, companyName()));
      const key = `contribution:${e.subjectId}`;
      const sent = await sendEmail({
        to: c.email,
        subject: mail.subject,
        category: "payment_confirmed",
        idempotencyKey: key,
        html: buildNoticeHtml({ badge: mail.badge, locale: c.locale, title: mail.title, greetingName: c.name, paragraphs: mail.paragraphs, note: mail.note }),
      });
      return confirmMail(key, sent);
    }),
    contrib_owner: ownerEffect(async (e) => {
      const c = await getContribution(e.subjectId);
      if (!c || c.status !== "paid") return { skip: "aportación sin cobro vigente" };
      const n = contributionOwnerNotice(c);
      return notice(n.title, n.content);
    }),
    csub_started: mailEffect((e) => subscriptionMail("started", e, `contribution-sub:${e.subjectId}:started`)),
    csub_renewal: mailEffect(async (e) => {
      const invoiceId = invoiceOf(e);
      const pay = await getPaymentByInvoice(invoiceId);
      if (!pay || pay.status !== "paid") return { skip: `${BLOCKED}el cobro tiene un reembolso o disputa` };
      return subscriptionMail("renewal", e, `contribution-sub:${e.subjectId}:invoice:${invoiceId}`);
    }),
    csub_failed: mailEffect((e) => subscriptionMail("failed", e, `contribution-sub:${e.subjectId}:failed:${invoiceOf(e)}`)),
    csub_canceled: mailEffect((e) => subscriptionMail("canceled", e, `contribution-sub:${e.subjectId}:canceled`)),
    csub_owner_started: ownerEffect(async (e) => subscriptionOwner(e, "started")),
    csub_owner_failed: ownerEffect(async (e) => subscriptionOwner(e, "failed")),
    csub_owner_canceled: ownerEffect(async (e) => subscriptionOwner(e, "canceled")),
  };
}

async function subscriptionOwner(e: EffectRow, kind: "started" | "failed" | "canceled"): Promise<EffectResult> {
  const sub = await getSubscription(e.subjectId);
  if (!sub) return { skip: "la aportación ya no existe" };
  const n = subscriptionOwnerNotice(kind, sub, invoiceOf(e));
  return notice(n.title, n.content);
}


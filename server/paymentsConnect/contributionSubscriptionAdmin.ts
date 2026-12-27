/**
 * Panel de las aportaciones mensuales (suscripciones): listados, totales por periodo y modalidad, y la acción «Cancelar
 * suscripción». Mismo permiso que el resto del panel de aportaciones (personal con acceso a Pedidos).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { staffProcedure } from "../_core/trpc";
import { getTenantIdOrDefault } from "../_core/tenant";
import { contributionTotals, listSubscriptionPayments, listSubscriptions, subscriptionSummary } from "../contributionSubscriptionsDb";
import { connectConfigState } from "./config";
import { activeConnectConfig } from "./activeConfig";
import { realPaymentsDeps } from "./runtime";
import { cancelContributionSubscription } from "./service";
import { translatePaymentsError } from "./publicApi";

const subStatus = z.enum(["pending", "active", "past_due", "canceled", "expired", "failed"]);

export const contributionSubscriptionStaff = {
  contributionSubscriptions: staffProcedure
    .input(z.object({ status: subStatus.or(z.literal("all")).or(z.literal("open")).default("all"), search: z.string().max(100).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).default(0) }))
    .query(({ input }) => listSubscriptions(input)),
  contributionSubscriptionPayments: staffProcedure
    .input(z.object({ reference: z.string().max(32).optional(), limit: z.number().int().min(1).max(200).default(50), offset: z.number().int().min(0).default(0) }))
    .query(({ input }) => listSubscriptionPayments(input)),
  contributionSubscriptionsSummary: staffProcedure.query(() => subscriptionSummary()),
  /** Total recibido por mes o por año (y rango opcional, en milisegundos) separado por modalidad. */
  contributionTotals: staffProcedure
    .input(z.object({ period: z.enum(["month", "year"]).default("month"), fromMs: z.number().int().min(0).optional(), toMs: z.number().int().min(0).optional() }))
    .query(({ input }) => contributionTotals(input)),
  contributionSubscriptionCancel: staffProcedure
    .input(z.object({ reference: z.string().min(4).max(32), atPeriodEnd: z.boolean() }))
    .mutation(async ({ input }) => {
      const config = await activeConnectConfig();
      if (!config) throw new TRPCError({ code: "PRECONDITION_FAILED", message: connectConfigState().problem ?? "Los cobros con Stripe no están configurados" });
      try {
        return await cancelContributionSubscription(realPaymentsDeps(getTenantIdOrDefault(), config), input);
      } catch (e) {
        return translatePaymentsError(e);
      }
    }),
};

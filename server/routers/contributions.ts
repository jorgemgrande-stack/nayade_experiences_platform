/**
 * Aportaciones voluntarias. Públicos: disponibilidad e inicio del pago (`public.contributionAvailable`, `public.contributionStart`).
 * Panel: listado y totales (`reservations.contributions*`, licenciado como «Pedidos»). Lógica en server/contributionsDb.ts.
 */
import { z } from "zod";
import { publicProcedure, staffProcedure } from "../_core/trpc";
import { contributionSummary, listContributions, CONTRIBUTION_MAX_CENTS, CONTRIBUTION_MIN_CENTS } from "../contributionsDb";
import { contributionsAvailable, startContribution } from "../paymentsConnect/contributionApi";
import { translatePaymentsError } from "../paymentsConnect/publicApi";

const status = z.enum(["pending", "paid", "expired", "failed"]);

export const contributionPublicProcedures = {
  contributionAvailable: publicProcedure.query(async () => ({ available: await contributionsAvailable(), minCents: CONTRIBUTION_MIN_CENTS, maxCents: CONTRIBUTION_MAX_CENTS })),

  contributionStart: publicProcedure
    .input(
      z.object({
        amountCents: z.number().int().min(CONTRIBUTION_MIN_CENTS).max(CONTRIBUTION_MAX_CENTS),
        name: z.string().trim().min(1).max(160),
        email: z.string().trim().toLowerCase().email().max(255),
        message: z.string().max(1000).nullish(),
        locale: z.enum(["de", "es"]),
      }),
    )
    .mutation(async ({ input }) => {
      try {
        return await startContribution(input);
      } catch (e) {
        return translatePaymentsError(e);
      }
    }),
};

export const contributionStaffProcedures = {
  contributions: staffProcedure
    .input(z.object({ status: status.or(z.literal("all")).default("all"), search: z.string().max(100).optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).default(0) }))
    .query(({ input }) => listContributions(input)),
  contributionsSummary: staffProcedure.query(() => contributionSummary()),
};

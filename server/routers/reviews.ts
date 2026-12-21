import { z } from "zod";
import { router, publicProcedure, protectedProcedure } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import {
  getPublicReviews,
  getReviewStats,
  createReview,
  adminGetReviews,
  approveReview,
  rejectReview,
  deleteReview,
  replyToReview,
  adminGetReviewStats,
  getSiteReviews,
  createSiteReview,
  importHistoricReviews,
  SITE_REVIEW_LOCALES,
} from "../db/reviewsDb";

// Las de producto/hotel/spa… (públicas) no incluyen «site»: esas se escriben y se leen por sus propios procedimientos.
const entityTypeSchema = z.enum(["hotel", "spa", "experience", "pack", "restaurant"]);
const adminEntityTypeSchema = z.enum(["hotel", "spa", "experience", "pack", "restaurant", "site"]);
const siteLocaleSchema = z.enum(SITE_REVIEW_LOCALES);
/** Tiempo mínimo de relleno del formulario: por debajo, lo envía un programa y se descarta en silencio. */
const MIN_FILL_MS = 2500;

export const reviewsRouter = router({
  // ─── PÚBLICOS ────────────────────────────────────────────────────────────────

  /** Obtiene reseñas aprobadas + estadísticas para una entidad */
  getPublicReviews: publicProcedure
    .input(
      z.object({
        entityType: entityTypeSchema,
        entityId: z.number().int().positive(),
        limit: z.number().int().min(1).max(50).default(10),
        offset: z.number().int().min(0).default(0),
      })
    )
    .query(async ({ input }) => {
      const [reviewsData, stats] = await Promise.all([
        getPublicReviews(input.entityType, input.entityId, input.limit, input.offset),
        getReviewStats(input.entityType, input.entityId),
      ]);
      return { ...reviewsData, stats };
    }),

  /** Envía una nueva reseña (queda en estado pending) */
  submitReview: publicProcedure
    .input(
      z.object({
        entityType: entityTypeSchema,
        entityId: z.number().int().positive(),
        authorName: z.string().min(2).max(256),
        authorEmail: z.string().email().optional(),
        rating: z.number().int().min(1).max(5),
        title: z.string().max(256).optional(),
        body: z.string().min(10).max(2000),
        stayDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
    )
    .mutation(async ({ input }) => {
      const review = await createReview(input);
      return { success: true, reviewId: review.id };
    }),

  /** Opiniones aprobadas del sitio en un idioma (módulo «Opiniones de clientes» del Studio). Sin correo ni datos internos. */
  getSiteReviews: publicProcedure
    .input(z.object({ locale: siteLocaleSchema, limit: z.number().int().min(1).max(50).default(12), offset: z.number().int().min(0).max(5000).default(0) }))
    .query(async ({ input }) => getSiteReviews(input.locale, input.limit, input.offset)),

  /**
   * Envía una opinión del sitio (queda en pending hasta que se apruebe). Exige el consentimiento de publicación.
   * Antispam: campo trampa y tiempo mínimo de relleno (descartes silenciosos) + límite de peticiones por IP (publicEndpointGuards).
   */
  submitSiteReview: publicProcedure
    .input(
      z.object({
        authorName: z.string().trim().min(2).max(120),
        authorEmail: z.string().trim().email().max(254).optional().or(z.literal("")),
        rating: z.number().int().min(0).max(5).default(0),
        title: z.string().trim().max(160).optional(),
        body: z.string().trim().min(10).max(2000),
        locale: siteLocaleSchema,
        consent: z.literal(true),
        website: z.string().max(200).optional(),
        elapsedMs: z.number().int().min(0).max(86_400_000).optional(),
      })
    )
    .mutation(async ({ input }) => {
      if ((input.website ?? "").trim() !== "" || (input.elapsedMs ?? 0) < MIN_FILL_MS) return { success: true };
      await createSiteReview({
        authorName: input.authorName,
        authorEmail: input.authorEmail || undefined,
        rating: input.rating,
        title: input.title || undefined,
        body: input.body,
        locale: input.locale,
      });
      return { success: true };
    }),

  // ─── ADMIN ───────────────────────────────────────────────────────────────────

  /** Listado completo de reseñas para el panel de admin */
  adminGetReviews: protectedProcedure
    .input(
      z.object({
        entityType: adminEntityTypeSchema.optional(),
        status: z.enum(["pending", "approved", "rejected"]).optional(),
        limit: z.number().int().min(1).max(100).default(50),
        offset: z.number().int().min(0).default(0),
      })
    )
    .query(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      return adminGetReviews(input);
    }),

  /**
   * Importa opiniones históricas (QS-05) como PENDIENTES: no se publican hasta aprobarlas una a una en el panel de reseñas.
   * Idempotente: repetir la importación no duplica nada.
   */
  adminImportHistoricReviews: protectedProcedure
    .input(
      z.object({
        items: z
          .array(
            z.object({
              authorName: z.string().trim().min(1).max(256),
              body: z.string().trim().min(3).max(4000),
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
              locale: siteLocaleSchema,
              rating: z.number().int().min(0).max(5).optional(),
              title: z.string().trim().max(256).optional(),
            })
          )
          .min(1)
          .max(100),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      return importHistoricReviews(input.items);
    }),

  /** Estadísticas globales de reseñas para el dashboard */
  adminGetStats: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return adminGetReviewStats();
  }),

  /** Aprueba una reseña */
  adminApprove: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await approveReview(input.id);
      return { success: true };
    }),

  /** Rechaza una reseña */
  adminReject: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await rejectReview(input.id);
      return { success: true };
    }),

  /** Elimina una reseña definitivamente */
  adminDelete: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await deleteReview(input.id);
      return { success: true };
    }),

  /** Responde a una reseña como admin */
  adminReply: protectedProcedure
    .input(
      z.object({
        id: z.number().int().positive(),
        reply: z.string().min(1).max(1000),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.role !== "admin") {
        throw new TRPCError({ code: "FORBIDDEN" });
      }
      await replyToReview(input.id, input.reply);
      return { success: true };
    }),
});

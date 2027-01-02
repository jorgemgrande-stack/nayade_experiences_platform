/**
 * ghlInbox.ts — tRPC router para el módulo WhatsApp GHL Inbox.
 * Proporciona todos los procedimientos de lectura/escritura que consume el frontend.
 */

import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { staffProcedure as baseStaffProcedure, router } from "../_core/trpc";
import { foreignReservationIds } from "../tpvSiteAccess";
import { eq, desc, and, or, like, isNotNull, sql } from "drizzle-orm";
import { ghlConversations, ghlMessages, ghlWebhookEvents, siteSettings } from "../../drizzle/schema";
import { getGHLCredentials } from "../db";
import { ghlInboxLegacyAvailable } from "../ghlInboxLegacy";
import { legacyDb, legacyPool } from "../_core/legacyDb";
import { integrationEnv } from "../_core/tenantConfig";
import { protectLegacySecret, revealLegacySecret } from "../_core/credentials/legacyFields";
import { isPublishedDefaultSecret, MIN_WEBHOOK_SECRET_LENGTH, usableWebhookSecret } from "../_core/webhookSecret";

const _pool = legacyPool();
const db = legacyDb();

const legacyAvailable = () => ghlInboxLegacyAvailable(_pool, async () => !!(await getGHLCredentials()));
/** La bandeja heredada solo se sirve a quien ya trabaja con GoHighLevel; WhatsApp AI no la abre a nuevas contrataciones. */
const staffProcedure = baseStaffProcedure.use(async ({ next }) => {
  if (!(await legacyAvailable())) throw new TRPCError({ code: "FORBIDDEN", message: "La bandeja de GoHighLevel es una integración heredada: no está disponible en tu empresa." });
  return next();
});

export const ghlInboxRouter = router({
  /** Si la bandeja heredada está disponible en esta empresa (la navegación la oculta si no). */
  legacyStatus: baseStaffProcedure.query(async () => ({ available: await legacyAvailable() })),

  // ─── Listar conversaciones ────────────────────────────────────────────────
  listConversations: staffProcedure
    .input(z.object({
      search: z.string().optional(),
      status: z.enum(["new", "open", "pending", "replied", "closed", "all"]).default("all"),
      filter: z.enum(["all", "unread", "starred", "linked_quote", "linked_reservation"]).default("all"),
      limit: z.number().min(1).max(200).default(50),
      offset: z.number().min(0).default(0),
    }))
    .query(async ({ input }) => {
      const conditions: any[] = [];

      if (input.status !== "all") {
        conditions.push(eq(ghlConversations.status, input.status));
      }

      if (input.filter === "unread") {
        conditions.push(sql`${ghlConversations.unreadCount} > 0`);
      } else if (input.filter === "starred") {
        conditions.push(eq(ghlConversations.starred, true));
      } else if (input.filter === "linked_quote") {
        conditions.push(isNotNull(ghlConversations.linkedQuoteId));
      } else if (input.filter === "linked_reservation") {
        conditions.push(isNotNull(ghlConversations.linkedReservationId));
      }

      if (input.search) {
        const s = `%${input.search}%`;
        conditions.push(
          or(
            like(ghlConversations.customerName, s),
            like(ghlConversations.phone, s),
            like(ghlConversations.email, s),
            like(ghlConversations.lastMessagePreview, s),
          )
        );
      }

      const where = conditions.length ? and(...conditions) : undefined;

      const [rows, countRows] = await Promise.all([
        db.select().from(ghlConversations)
          .where(where)
          .orderBy(desc(ghlConversations.lastMessageAt))
          .limit(input.limit)
          .offset(input.offset),
        db.select({ count: sql<number>`COUNT(*)` }).from(ghlConversations).where(where),
      ]);

      // Enriquecer con números legibles de presupuesto y reserva
      const quoteIds = rows.filter(r => r.linkedQuoteId != null).map(r => r.linkedQuoteId!);
      const bookingIds = rows.filter(r => r.linkedReservationId != null).map(r => r.linkedReservationId!);
      const quoteNumbers: Record<number, string> = {};
      const bookingNumbers: Record<number, string> = {};
      if (quoteIds.length) {
        const [qRows]: any = await _pool.execute(
          `SELECT id, quoteNumber FROM quotes WHERE id IN (${quoteIds.join(",")})`,
        );
        for (const q of (qRows as any[])) quoteNumbers[Number(q.id)] = q.quoteNumber;
      }
      if (bookingIds.length) {
        const [bRows]: any = await _pool.execute(
          `SELECT id, bookingNumber FROM bookings WHERE id IN (${bookingIds.join(",")})`,
        );
        for (const b of (bRows as any[])) bookingNumbers[Number(b.id)] = b.bookingNumber;
      }

      return {
        rows: rows.map(r => ({
          ...r,
          linkedQuoteNumber: r.linkedQuoteId ? (quoteNumbers[r.linkedQuoteId] ?? null) : null,
          linkedReservationNumber: r.linkedReservationId ? (bookingNumbers[r.linkedReservationId] ?? null) : null,
        })),
        total: Number(countRows[0]?.count ?? 0),
      };
    }),

  // ─── Buscar presupuestos para vincular ────────────────────────────────────
  searchQuotes: staffProcedure
    .input(z.object({ query: z.string() }))
    .query(async ({ input }) => {
      if (!input.query.trim()) return [];
      const q = `%${input.query.trim()}%`;
      const [rows]: any = await _pool.execute(
        `SELECT q.id, q.quoteNumber, q.title, q.status, q.total,
                COALESCE(l.name, '') AS clientName
         FROM quotes q
         LEFT JOIN leads l ON q.leadId = l.id
         WHERE q.quoteNumber LIKE ? OR q.title LIKE ? OR l.name LIKE ? OR l.email LIKE ?
         ORDER BY q.createdAt DESC LIMIT 8`,
        [q, q, q, q],
      );
      return (rows as any[]).map((r: any) => ({
        id: Number(r.id),
        quoteNumber: String(r.quoteNumber ?? ""),
        title: String(r.title ?? ""),
        status: String(r.status ?? ""),
        total: String(r.total ?? "0"),
        clientName: String(r.clientName ?? ""),
      }));
    }),

  // ─── Buscar reservas (bookings) para vincular ─────────────────────────────
  searchReservations: staffProcedure
    .input(z.object({ query: z.string() }))
    .query(async ({ ctx, input }) => {
      if (!input.query.trim()) return [];
      const q = `%${input.query.trim()}%`;
      const foreign = await foreignReservationIds({ id: ctx.user.id, role: String(ctx.user.role) });
      const own = foreign.length ? ` AND (reservationId IS NULL OR reservationId NOT IN (${foreign.join(",")}))` : "";
      const [rows]: any = await _pool.execute(
        `SELECT id, bookingNumber, clientName, clientEmail, status, totalAmount
         FROM bookings
         WHERE (bookingNumber LIKE ? OR clientName LIKE ? OR clientEmail LIKE ?)${own}
         ORDER BY createdAt DESC LIMIT 8`,
        [q, q, q],
      );
      return (rows as any[]).map((r: any) => ({
        id: Number(r.id),
        bookingNumber: String(r.bookingNumber ?? ""),
        clientName: String(r.clientName ?? ""),
        status: String(r.status ?? ""),
        totalAmount: String(r.totalAmount ?? "0"),
      }));
    }),

  // ─── Obtener mensajes de una conversación ─────────────────────────────────
  getMessages: staffProcedure
    .input(z.object({
      ghlConversationId: z.string(),
      limit: z.number().min(1).max(500).default(100),
    }))
    .query(async ({ input }) => {
      const msgs = await db.select().from(ghlMessages)
        .where(eq(ghlMessages.ghlConversationId, input.ghlConversationId))
        .orderBy(ghlMessages.sentAt)
        .limit(input.limit);

      // Marcar como leído al abrir
      await _pool.execute(
        "UPDATE ghl_conversations SET unreadCount = 0, updatedAt = NOW() WHERE ghlConversationId = ?",
        [input.ghlConversationId]
      );

      return msgs;
    }),

  // ─── Actualizar estado de conversación ───────────────────────────────────
  updateStatus: staffProcedure
    .input(z.object({
      ghlConversationId: z.string(),
      status: z.enum(["new", "open", "pending", "replied", "closed"]),
    }))
    .mutation(async ({ input }) => {
      await db.update(ghlConversations)
        .set({ status: input.status, updatedAt: new Date() })
        .where(eq(ghlConversations.ghlConversationId, input.ghlConversationId));
      return { ok: true };
    }),

  // ─── Marcar como destacada ───────────────────────────────────────────────
  toggleStarred: staffProcedure
    .input(z.object({
      ghlConversationId: z.string(),
      starred: z.boolean(),
    }))
    .mutation(async ({ input }) => {
      await db.update(ghlConversations)
        .set({ starred: input.starred, updatedAt: new Date() })
        .where(eq(ghlConversations.ghlConversationId, input.ghlConversationId));
      return { ok: true };
    }),

  // ─── Vincular presupuesto ────────────────────────────────────────────────
  linkQuote: staffProcedure
    .input(z.object({
      ghlConversationId: z.string(),
      quoteId: z.number().nullable(),
    }))
    .mutation(async ({ input }) => {
      await db.update(ghlConversations)
        .set({ linkedQuoteId: input.quoteId ?? undefined, updatedAt: new Date() })
        .where(eq(ghlConversations.ghlConversationId, input.ghlConversationId));
      return { ok: true };
    }),

  // ─── Vincular reserva ────────────────────────────────────────────────────
  linkReservation: staffProcedure
    .input(z.object({
      ghlConversationId: z.string(),
      reservationId: z.number().nullable(),
    }))
    .mutation(async ({ input }) => {
      await db.update(ghlConversations)
        .set({ linkedReservationId: input.reservationId ?? undefined, updatedAt: new Date() })
        .where(eq(ghlConversations.ghlConversationId, input.ghlConversationId));
      return { ok: true };
    }),

  // ─── Asignar usuario interno ─────────────────────────────────────────────
  assignUser: staffProcedure
    .input(z.object({
      ghlConversationId: z.string(),
      userId: z.number().nullable(),
    }))
    .mutation(async ({ input }) => {
      await db.update(ghlConversations)
        .set({ assignedUserId: input.userId ?? undefined, updatedAt: new Date() })
        .where(eq(ghlConversations.ghlConversationId, input.ghlConversationId));
      return { ok: true };
    }),

  // ─── Credenciales del módulo inbox ──────────────────────────────────────
  getInboxCredentials: staffProcedure
    .query(async () => {
      const [rawRows]: any = await _pool.execute(
        "SELECT `key`, `value` FROM site_settings WHERE `key` IN ('ghlInboxToken','ghlInboxLocationId','ghlInboxWebhookSecret')"
      );
      const map: Record<string, string> = {};
      for (const r of (rawRows as any[])) map[r.key] = revealLegacySecret("site_settings", r.key, r.value);
      const token = map.ghlInboxToken || "";
      const secret = integrationEnv("GHL_WEBHOOK_SECRET") || map.ghlInboxWebhookSecret || "";
      return {
        hasToken: !!token,
        tokenMasked: token ? `${token.slice(0, 10)}…${token.slice(-4)}` : "",
        locationId: map.ghlInboxLocationId || "",
        webhookSecret: secret,
      };
    }),

  saveInboxCredentials: staffProcedure
    .input(z.object({
      token: z.string().min(1),
      locationId: z.string().min(1),
      // Sin valor por defecto: vacío (o el antiguo valor publicado) = no se cambia el secreto guardado
      webhookSecret: z.string().max(256).optional(),
    }))
    .mutation(async ({ input }) => {
      const newSecret = isPublishedDefaultSecret(input.webhookSecret) ? null : input.webhookSecret!.trim();
      if (newSecret !== null && !usableWebhookSecret(newSecret)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: `El secreto del webhook debe tener al menos ${MIN_WEBHOOK_SECRET_LENGTH} caracteres.` });
      }
      await _pool.execute(
        "INSERT INTO site_settings (`key`, `value`, `type`, updatedAt) VALUES (?, ?, 'text', NOW()) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updatedAt = NOW()",
        ["ghlInboxToken", protectLegacySecret("site_settings", "ghlInboxToken", input.token)]
      );
      await _pool.execute(
        "INSERT INTO site_settings (`key`, `value`, `type`, updatedAt) VALUES (?, ?, 'text', NOW()) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updatedAt = NOW()",
        ["ghlInboxLocationId", input.locationId]
      );
      if (newSecret !== null) {
        await _pool.execute(
          "INSERT INTO site_settings (`key`, `value`, `type`, updatedAt) VALUES (?, ?, 'text', NOW()) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updatedAt = NOW()",
          ["ghlInboxWebhookSecret", protectLegacySecret("site_settings", "ghlInboxWebhookSecret", newSecret)]
        );
      }
      return { ok: true };
    }),

  // ─── Diagnóstico: últimos eventos de webhook ─────────────────────────────
  listWebhookEvents: staffProcedure
    .input(z.object({ limit: z.number().min(1).max(100).default(30) }))
    .query(async ({ input }) => {
      const rows = await db.select().from(ghlWebhookEvents)
        .orderBy(desc(ghlWebhookEvents.receivedAt))
        .limit(input.limit);
      return rows;
    }),

  // ─── KPIs rápidos ────────────────────────────────────────────────────────
  getStats: staffProcedure
    .query(async () => {
      const [stats] = await db.select({
        total: sql<number>`COUNT(*)`,
        unread: sql<number>`SUM(CASE WHEN unreadCount > 0 THEN 1 ELSE 0 END)`,
        newToday: sql<number>`SUM(CASE WHEN DATE(lastMessageAt) = CURDATE() THEN 1 ELSE 0 END)`,
        open: sql<number>`SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END)`,
        pending: sql<number>`SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END)`,
        replied: sql<number>`SUM(CASE WHEN status = 'replied' THEN 1 ELSE 0 END)`,
        closed: sql<number>`SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END)`,
        withQuote: sql<number>`SUM(CASE WHEN linkedQuoteId IS NOT NULL THEN 1 ELSE 0 END)`,
        withReservation: sql<number>`SUM(CASE WHEN linkedReservationId IS NOT NULL THEN 1 ELSE 0 END)`,
      }).from(ghlConversations);

      const [evtStats] = await db.select({
        totalEvents: sql<number>`COUNT(*)`,
        failed: sql<number>`SUM(CASE WHEN processedStatus = 'failed' THEN 1 ELSE 0 END)`,
        lastReceived: sql<string>`MAX(receivedAt)`,
      }).from(ghlWebhookEvents);

      return {
        conversations: {
          total: Number(stats?.total ?? 0),
          unread: Number(stats?.unread ?? 0),
          newToday: Number(stats?.newToday ?? 0),
          open: Number(stats?.open ?? 0),
          pending: Number(stats?.pending ?? 0),
          replied: Number(stats?.replied ?? 0),
          closed: Number(stats?.closed ?? 0),
          withQuote: Number(stats?.withQuote ?? 0),
          withReservation: Number(stats?.withReservation ?? 0),
        },
        webhooks: {
          total: Number(evtStats?.totalEvents ?? 0),
          failed: Number(evtStats?.failed ?? 0),
          lastReceived: evtStats?.lastReceived ?? null,
        },
        configured: await (async () => {
          const [rawRows]: any = await _pool.execute(
            "SELECT `key`, `value` FROM site_settings WHERE `key` IN ('ghlInboxToken','ghlInboxLocationId','ghlApiKey','ghlLocationId')"
          );
          const map: Record<string, string> = {};
          for (const r of (rawRows as any[])) map[r.key] = revealLegacySecret("site_settings", r.key, r.value);
          // Fuente de verdad desde Fase 1: systemSettings
          const [sysRows]: any = await _pool.execute(
            "SELECT `key`, `value` FROM system_settings WHERE `key` IN ('site_ghl_api_key','site_ghl_location_id')"
          );
          const sysMap: Record<string, string> = {};
          for (const r of (sysRows as any[])) sysMap[r.key] = revealLegacySecret("system_settings", r.key, r.value);
          const token = integrationEnv("GHL_PRIVATE_INTEGRATION_TOKEN")
            || map.ghlInboxToken
            || sysMap.site_ghl_api_key || map.ghlApiKey || "";
          const locId = integrationEnv("GHL_LOCATION_ID")
            || map.ghlInboxLocationId
            || sysMap.site_ghl_location_id || map.ghlLocationId || "";
          return {
            hasToken: !!token,
            hasLocation: !!locId,
            webhookEnabled: integrationEnv("GHL_WEBHOOK_ENABLED") !== "false",
            webhookSecret: integrationEnv("GHL_WEBHOOK_SECRET") || "",
          };
        })(),
      };
    }),
});

import { z } from "zod";
import { cancelEntry, CANCEL_BY_PERSON } from "../paymentRevival";
import { router, protectedProcedure, adminProcedure, permissionProcedure } from "../_core/trpc";

const operationsViewProc = permissionProcedure("operations.view", ["admin", "agente", "monitor"]);
import { foreignReservationIds } from "../tpvSiteAccess";
import { assertSalesSiteInput } from "../salesSiteGuard";

/** Varias sedes: fuera lo nacido de una venta de caja de otra sede (ids numéricos propios, sin entrada del usuario). */
async function withoutForeign(user: { id: number; role: unknown }): Promise<string> {
  const ids = await foreignReservationIds({ id: user.id, role: String(user.role) });
  return ids.length ? ` AND r.id NOT IN (${ids.map(Number).join(",")})` : "";
}

/** Escrituras sobre una reserva (los demás tipos viven en otras tablas). */
async function assertOwnReservation(user: { id: number; role: unknown }, reservationId: number): Promise<void> {
  await assertSalesSiteInput(user, "cancellations.cancelReservationDirect", { reservationId });
}
import { eq, and, desc, asc, inArray } from "drizzle-orm";
import {
  monitors,
  monitorDocuments,
  monitorPayroll,
  reservationOperational,
  legoPackLines,
  legoPackSnapshots,
  experiences,
} from "../../drizzle/schema";
import {
  reservationComponentDates,
  collectComponentProductIds,
  buildPackExpansions,
  parseReservationExtras,
  type ExpandedPackLine,
} from "../reservationUtils";
import { legacyDb, legacyPool } from "../_core/legacyDb";

const pool = legacyPool();
const db = legacyDb();

// Carga las líneas (experiencias) de los Lego Packs cuyos ids se pasan, resolviendo
// el título de la experiencia origen. Devuelve { legoPackId -> ExpandedPackLine[] }.
// Los productIds que NO son Lego Packs simplemente no aparecen en el mapa.
async function loadLegoPackLines(packIds: number[]): Promise<Record<number, ExpandedPackLine[]>> {
  if (packIds.length === 0) return {};
  const rows = await db
    .select({
      legoPackId: legoPackLines.legoPackId,
      lineId: legoPackLines.id,
      sourceType: legoPackLines.sourceType,
      sourceId: legoPackLines.sourceId,
      quantity: legoPackLines.defaultQuantity,
      groupLabel: legoPackLines.groupLabel,
      isOptional: legoPackLines.isOptional,
      internalName: legoPackLines.internalName,
      expTitle: experiences.title,
    })
    .from(legoPackLines)
    .leftJoin(
      experiences,
      and(eq(legoPackLines.sourceType, "experience"), eq(experiences.id, legoPackLines.sourceId)),
    )
    .where(and(inArray(legoPackLines.legoPackId, packIds), eq(legoPackLines.isActive, true)))
    .orderBy(asc(legoPackLines.legoPackId), asc(legoPackLines.sortOrder));

  const map: Record<number, ExpandedPackLine[]> = {};
  for (const r of rows as any[]) {
    (map[r.legoPackId] ??= []).push({
      lineId: r.lineId,
      title: r.expTitle ?? r.internalName ?? "Experiencia",
      quantity: r.quantity ?? 1,
      sourceType: r.sourceType,
      sourceId: r.sourceId,
      groupLabel: r.groupLabel ?? null,
      isOptional: !!r.isOptional,
    });
  }
  return map;
}

// De los ids dados, devuelve cuáles corresponden a una EXPERIENCIA real. Sirve para
// desambiguar el product_id de una reserva: si es una experiencia no debe expandirse
// como Lego Pack aunque su id colisione con un lego_pack (ver buildPackExpansions).
async function loadExperienceIds(ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: experiences.id })
    .from(experiences)
    .where(inArray(experiences.id, ids));
  return new Set((rows as any[]).map((r) => r.id));
}

// De las reservas dadas, carga qué líneas de sus Lego Packs quedaron REALMENTE
// seleccionadas (venta TPV con líneas opcionales elegidas por el cajero/cliente).
// Sin snapshot, buildPackExpansions cae al catálogo completo del pack (comportamiento
// previo). Devuelve { reservationId -> { legoPackId -> líneas seleccionadas } }.
async function loadSelectedPackLinesByReservation(
  reservationIds: number[],
): Promise<Record<number, Record<number, ExpandedPackLine[]>>> {
  const map: Record<number, Record<number, ExpandedPackLine[]>> = {};
  if (reservationIds.length === 0) return map;
  const rows = await db
    .select({
      operationId: legoPackSnapshots.operationId,
      legoPackId: legoPackSnapshots.legoPackId,
      linesSnapshot: legoPackSnapshots.linesSnapshot,
    })
    .from(legoPackSnapshots)
    .where(and(
      eq(legoPackSnapshots.operationType, "reservation"),
      inArray(legoPackSnapshots.operationId, reservationIds),
    ));

  for (const r of rows as any[]) {
    const lines: ExpandedPackLine[] = (Array.isArray(r.linesSnapshot) ? r.linesSnapshot : [])
      .filter((l: any) => l.isActiveInOperation)
      .map((l: any) => ({
        lineId: l.lineId,
        title: l.sourceName ?? l.internalName ?? "Experiencia",
        quantity: l.quantity ?? 1,
        sourceType: l.sourceType,
        sourceId: l.sourceId,
        groupLabel: l.groupLabel ?? null,
        isOptional: !!l.isOptional,
      }));
    (map[r.operationId] ??= {})[r.legoPackId] = lines;
  }
  return map;
}

// --- MONITORS — solo lectura --------------------------------------------------
// La gestión completa (alta/edición/documentos) se trasladó al módulo
// Personal/RRHH (router hr.employees, Fase 10). Aquí quedan solo las lecturas
// que consume el módulo de Operaciones (calendario, actividades del día).
const monitorsRouter = router({
  list: adminProcedure
    .input(z.object({
      search: z.string().optional(),
      isActive: z.boolean().optional(),
    }))
    .query(async ({ input }) => {
      const rows = await db.select().from(monitors).orderBy(asc(monitors.fullName));
      let result = rows;
      if (input.isActive !== undefined) {
        result = result.filter(m => m.isActive === input.isActive);
      }
      if (input.search) {
        const q = input.search.toLowerCase();
        result = result.filter(m =>
          m.fullName.toLowerCase().includes(q) ||
          (m.email ?? "").toLowerCase().includes(q) ||
          (m.phone ?? "").includes(q)
        );
      }
      return result;
    }),

  get: adminProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input }) => {
      const [monitor] = await db.select().from(monitors).where(eq(monitors.id, input.id));
      if (!monitor) throw new Error("Monitor no encontrado");
      const docs = await db.select().from(monitorDocuments).where(eq(monitorDocuments.monitorId, input.id)).orderBy(desc(monitorDocuments.createdAt));
      const payrolls = await db.select().from(monitorPayroll).where(eq(monitorPayroll.monitorId, input.id)).orderBy(desc(monitorPayroll.year), desc(monitorPayroll.month));
      return { ...monitor, documents: docs, payrolls };
    }),

});

// --- CALENDAR (Unified) -------------------------------------------------------
const calendarRouter = router({
  getEvents: operationsViewProc
    .input(z.object({
      from: z.string(), // ISO date string YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS
      to: z.string(),   // ISO date string YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS
    }))
    .query(async ({ input, ctx }) => {
      // Always extract only the date portion (YYYY-MM-DD) to avoid mismatch with time-suffixed strings.
      // CRITICAL: Use DATE_FORMAT(booking_date, '%Y-%m-%d') in SELECT to return dates as plain strings.
      // Without DATE_FORMAT, MySQL DATE columns are returned as JS Date objects with UTC midnight
      // (e.g. "2026-03-31T04:00:00.000Z"), which can shift by 1 day when parsed in the browser's
      // local timezone. DATE_FORMAT forces a string like "2026-03-31" that is timezone-safe.
      const fromDate = input.from.slice(0, 10);
      const toDate = input.to.slice(0, 10);
      const own = await withoutForeign(ctx.user);

      // Query reservations (activities/packs) from the main reservations table
      // CRITICAL: booking_date is stored as UTC timestamp (e.g. 2026-03-31T04:00:00Z for Spain UTC+2).
      // Using <= toDate compares against 2026-03-31T00:00:00Z which EXCLUDES the last day.
      // Fix: use < DATE_ADD(toDate, INTERVAL 1 DAY) to include the full last day.
      const [activityRows] = await pool.execute<any[]>(`
        SELECT
          r.id,
          r.customer_name AS clientName,
          r.customer_email AS clientEmail,
          r.customer_phone AS clientPhone,
          r.reservation_number AS reservationNumber,
          r.status_reservation AS statusReservation,
          r.extras_json AS extrasJson,
          r.product_id AS productId,
          DATE_FORMAT(r.booking_date, '%Y-%m-%d') AS scheduledDate,
          r.people AS numberOfPersons,
          r.status,
          r.channel,
          COALESCE(e.title, r.product_name) AS activityTitle,
          e.slug AS activitySlug,
          'activity' AS eventType,
          ro.client_confirmed AS clientConfirmed,
          ro.arrival_time AS arrivalTime,
          ro.op_notes AS opNotes,
          ro.monitor_id AS monitorId,
          ro.op_status AS opStatus,
          ro.activities_op_json AS activitiesOpJson,
          m.full_name AS monitorName
        FROM reservations r
        LEFT JOIN experiences e ON r.product_id = e.id
        LEFT JOIN reservation_operational ro ON ro.reservation_id = r.id AND ro.reservation_type = 'activity'
        LEFT JOIN monitors m ON m.id = ro.monitor_id
        WHERE r.status IN ('paid', 'pending_payment')
          AND r.status_reservation NOT IN ('ANULADA')${own}
          AND (
            -- 1) la reserva madre cae en el rango
            (r.booking_date >= ? AND r.booking_date < DATE_ADD(?, INTERVAL 1 DAY))
            -- 2) algún extra tiene su propia fecha de servicio (semilla del presupuesto) en el rango
            OR EXISTS (
              SELECT 1 FROM JSON_TABLE(
                COALESCE(NULLIF(r.extras_json, ''), '[]'),
                '$[*]' COLUMNS (sd CHAR(10) PATH '$.serviceDate')
              ) jx WHERE jx.sd >= ? AND jx.sd <= ?
            )
            -- 3) el admin reprogramó algún componente (override en activities_op_json) al rango
            OR EXISTS (
              SELECT 1 FROM JSON_TABLE(
                COALESCE(ro.activities_op_json, CAST('[]' AS JSON)),
                '$[*]' COLUMNS (sd CHAR(10) PATH '$.serviceDate')
              ) jo WHERE jo.sd >= ? AND jo.sd <= ?
            )
          )
        ORDER BY r.booking_date ASC
      `, [fromDate, toDate, fromDate, toDate, fromDate, toDate]);

      // Query restaurant bookings
      // restaurant_bookings uses: date (varchar), time (varchar), guests (int), guestName, guestLastName
      const [restaurantRows] = await pool.execute<any[]>(`
        SELECT
          rb.id,
          CONCAT(rb.guestName, ' ', rb.guestLastName) AS clientName,
          rb.guestEmail AS clientEmail,
          rb.guestPhone AS clientPhone,
          rb.date AS scheduledDate,
          rb.guests AS numberOfPersons,
          rb.status,
          rb.channel,
          CONCAT(rest.name, ' - ', rb.time) AS activityTitle,
          rb.time AS bookingTime,
          'restaurant' AS eventType,
          ro.client_confirmed AS clientConfirmed,
          ro.arrival_time AS arrivalTime,
          ro.op_notes AS opNotes,
          NULL AS monitorId,
          ro.op_status AS opStatus,
          NULL AS monitorName
        FROM restaurant_bookings rb
        LEFT JOIN restaurants rest ON rest.id = rb.restaurantId
        LEFT JOIN reservation_operational ro ON ro.reservation_id = rb.id AND ro.reservation_type = 'restaurant'
        WHERE rb.date >= ? AND rb.date < DATE_ADD(?, INTERVAL 1 DAY)
          AND rb.status IN ('confirmed','completed')
        ORDER BY rb.date ASC, rb.time ASC
      `, [fromDate, toDate]);

      // Cada reserva se expande en sus componentes datados (principal + extras),
      // con la fecha EFECTIVA de cada uno (override admin ? semilla presupuesto ? madre).
      // Además, si un componente es un Lego Pack, se adjuntan sus experiencias
      // (`packExpansions`, indexado por la convención 0=principal, i+1=extra i).
      const actRows = activityRows as any[];
      const packIds = Array.from(new Set(actRows.flatMap((row) =>
        collectComponentProductIds(row.productId, parseReservationExtras(row.extrasJson)))));
      const [packLinesByPackId, experienceIds, selectedPackLinesByReservation] = await Promise.all([
        loadLegoPackLines(packIds),
        loadExperienceIds(packIds),
        loadSelectedPackLinesByReservation(actRows.map((row) => row.id)),
      ]);

      const activitiesWithDates = actRows.map((row) => ({
        ...row,
        componentDates: reservationComponentDates(row.scheduledDate, row.extrasJson, row.activitiesOpJson),
        packExpansions: buildPackExpansions(row.productId, parseReservationExtras(row.extrasJson), packLinesByPackId, experienceIds, selectedPackLinesByReservation[row.id]),
      }));

      // Capa aparte: sesiones de convocatorias (paquetes con varias fechas). Solo lectura y sin la nota interna;
      // vacía si la empresa no tiene aún las convocatorias o sus sesiones.
      const { listCalendarSessions } = await import("../editionSessionsDb");
      // Un fallo de esta capa nunca deja sin calendario de reservas
      // Convocatorias en borrador: solo para la administración (agentes y monitores ven lo publicado)
      const editionSessions = await listCalendarSessions(fromDate, toDate, { includeDrafts: ctx.user?.role === "admin" }).catch((err) => {
        console.error("[calendar] sesiones de convocatorias:", err);
        return [];
      });

      return {
        activities: activitiesWithDates,
        restaurants: restaurantRows || [],
        editionSessions,
      };
    }),
});

// --- DAILY ORDERS -------------------------------------------------------------
const dailyOrdersRouter = router({
  getForDate: operationsViewProc
    .input(z.object({ date: z.string() }))
    .query(async ({ input, ctx }) => {
      const own = await withoutForeign(ctx.user);
      // booking_date is a DATE column — use input string directly (no Date conversion)
      // NEVER use new Date().toISOString(): the server runs in UTC-4 which shifts dates
      const dateStr = input.date.slice(0, 10);

      const [activityRows] = await pool.execute<any[]>(`
        SELECT
          r.id,
          r.customer_name AS clientName,
          r.customer_email AS clientEmail,
          r.customer_phone AS clientPhone,
          r.reservation_number AS reservationNumber,
          r.status_reservation AS statusReservation,
          r.extras_json AS extrasJson,
          r.channel,
          r.created_at AS createdAt,
          DATE_FORMAT(r.booking_date, '%Y-%m-%d') AS scheduledDate,
          r.people AS numberOfPersons,
          r.status,
          COALESCE(e.title, r.product_name) AS activityTitle,
          'activity' AS eventType,
          ro.client_confirmed AS clientConfirmed,
          ro.client_confirmed_at AS clientConfirmedAt,
          ro.arrival_time AS arrivalTime,
          ro.op_notes AS opNotes,
          ro.monitor_id AS monitorId,
          ro.op_status AS opStatus,
          ro.activities_op_json AS activitiesOpJson,
          m.full_name AS monitorName,
          ro.id AS opId
        FROM reservations r
        LEFT JOIN experiences e ON r.product_id = e.id
        LEFT JOIN reservation_operational ro ON ro.reservation_id = r.id AND ro.reservation_type = 'activity'
        LEFT JOIN monitors m ON m.id = ro.monitor_id
        WHERE r.booking_date = ?
          AND r.status IN ('paid', 'pending_payment')
          AND r.status_reservation NOT IN ('ANULADA')${own}
        ORDER BY r.booking_date ASC
      `, [dateStr]);

      const [restaurantRows] = await pool.execute<any[]>(`
        SELECT
          rb.id,
          CONCAT(rb.guestFirstName, ' ', COALESCE(rb.guestLastName, '')) AS clientName,
          rb.guestEmail AS clientEmail,
          rb.guestPhone AS clientPhone,
          DATE_FORMAT(rb.bookingDate, '%Y-%m-%d') AS scheduledDate,
          rb.numberOfGuests AS numberOfPersons,
          rb.status,
          CONCAT(rest.name, ' - ', rb.bookingTime) AS activityTitle,
          rb.bookingTime AS bookingTime,
          'restaurant' AS eventType,
          ro.client_confirmed AS clientConfirmed,
          ro.client_confirmed_at AS clientConfirmedAt,
          ro.arrival_time AS arrivalTime,
          ro.op_notes AS opNotes,
          NULL AS monitorId,
          ro.op_status AS opStatus,
          NULL AS monitorName,
          ro.id AS opId
        FROM restaurant_bookings rb
        LEFT JOIN restaurants rest ON rest.id = rb.restaurantId
        LEFT JOIN reservation_operational ro ON ro.reservation_id = rb.id AND ro.reservation_type = 'restaurant'
        WHERE rb.bookingDate = ?
          AND rb.status IN ('confirmed','completed')
        ORDER BY rb.bookingDate ASC, rb.bookingTime ASC
      `, [dateStr]);

      return {
        activities: activityRows || [],
        restaurants: restaurantRows || [],
        date: input.date,
      };
    }),

  updateOperational: operationsViewProc
    .input(z.object({
      reservationId: z.number(),
      reservationType: z.enum(["activity","restaurant","hotel","spa","pack"]),
      clientConfirmed: z.boolean().optional(),
      arrivalTime: z.string().optional(),
      opNotes: z.string().optional(),
      monitorId: z.number().nullable().optional(),
      opStatus: z.enum(["pendiente","confirmado","incidencia","completado"]).optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      if (input.reservationType === "activity" || input.reservationType === "pack") await assertOwnReservation(ctx.user, input.reservationId);
      const existing = await db.select().from(reservationOperational)
        .where(and(
          eq(reservationOperational.reservationId, input.reservationId),
          eq(reservationOperational.reservationType, input.reservationType)
        ));

      const updateData: any = {
        updatedBy: ctx.user.id,
      };
      if (input.clientConfirmed !== undefined) {
        updateData.clientConfirmed = input.clientConfirmed;
        if (input.clientConfirmed) {
          updateData.clientConfirmedAt = new Date();
          updateData.clientConfirmedBy = ctx.user.id;
        }
      }
      if (input.arrivalTime !== undefined) updateData.arrivalTime = input.arrivalTime;
      if (input.opNotes !== undefined) updateData.opNotes = input.opNotes;
      if (input.monitorId !== undefined) updateData.monitorId = input.monitorId;
      if (input.opStatus !== undefined) updateData.opStatus = input.opStatus;

      if (existing.length > 0) {
        await db.update(reservationOperational)
          .set(updateData)
          .where(eq(reservationOperational.id, existing[0].id));
      } else {
        // Auto-confirm if the reservation is paid
        const [[resRow]] = await pool.execute<any[]>(
          `SELECT status FROM reservations WHERE id = ? UNION SELECT status FROM restaurant_bookings WHERE id = ? LIMIT 1`,
          [input.reservationId, input.reservationId]
        );
        const isPaid = resRow && ['paid','confirmed'].includes(resRow.status);
        await db.insert(reservationOperational).values({
          reservationId: input.reservationId,
          reservationType: input.reservationType,
          clientConfirmed: isPaid ? true : false,
          clientConfirmedAt: isPaid ? new Date() : undefined,
          // Paid reservations start as 'confirmado', not 'pendiente'
          opStatus: isPaid ? 'confirmado' : 'pendiente',
          ...updateData,
        });
      }
      return { ok: true };
    }),

  getDashboardStats: operationsViewProc
    .input(z.object({ date: z.string() }))
    .query(async ({ input, ctx }) => {
      const own = await withoutForeign(ctx.user);
      // Use input string directly to avoid UTC offset issues
      const dateStr2 = input.date.slice(0, 10);

      const [[actStats]] = await pool.execute<any[]>(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN ro.client_confirmed = 1 THEN 1 ELSE 0 END) AS confirmed,
          SUM(CASE WHEN (ro.client_confirmed IS NULL OR ro.client_confirmed = 0) THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN ro.op_status = 'incidencia' THEN 1 ELSE 0 END) AS incidencias
        FROM reservations r
        LEFT JOIN reservation_operational ro ON ro.reservation_id = r.id AND ro.reservation_type = 'activity'
        WHERE r.booking_date = ?
          AND r.status IN ('paid', 'pending_payment')
          AND r.status_reservation NOT IN ('ANULADA')${own}
      `, [dateStr2]);

      const [[restStats]] = await pool.execute<any[]>(`
        SELECT COUNT(*) AS total
        FROM restaurant_bookings rb
        WHERE rb.bookingDate = ?
          AND rb.status NOT IN ('cancelled','failed')
      `, [dateStr2]);

      return {
        totalReservations: (actStats?.total || 0) + (restStats?.total || 0),
        confirmedClients: actStats?.confirmed || 0,
        pendingConfirmation: actStats?.pending || 0,
        incidencias: actStats?.incidencias || 0,
        restaurantBookings: restStats?.total || 0,
      };
    }),
});

// --- ACTIVITIES (Actividades del día) -----------------------------------------
const activitiesRouter = router({
  getForDate: operationsViewProc
    .input(z.object({ date: z.string() }))
    .query(async ({ input, ctx }) => {
      const own = await withoutForeign(ctx.user);
      // booking_date is a DATE column — use input string directly (no Date conversion)
      // Use DATE_FORMAT to return as plain string to avoid timezone offset issues
      const actDateStr = input.date.slice(0, 10);

      const [rows] = await pool.execute<any[]>(`
        SELECT
          r.id,
          r.customer_name AS clientName,
          r.customer_email AS clientEmail,
          r.customer_phone AS clientPhone,
          r.reservation_number AS reservationNumber,
          r.status_reservation AS statusReservation,
          r.extras_json AS extrasJson,
          r.product_id AS productId,
          r.merchant_order AS merchantOrder,
          r.channel,
          r.created_at AS createdAt,
          DATE_FORMAT(r.booking_date, '%Y-%m-%d') AS scheduledDate,
          r.people AS numberOfPersons,
          r.status,
          COALESCE(e.title, r.product_name) AS activityTitle,
          e.slug AS activitySlug,
          e.duration AS duration,
          ro.client_confirmed AS clientConfirmed,
          ro.arrival_time AS arrivalTime,
          ro.op_notes AS opNotes,
          ro.monitor_id AS monitorId,
          ro.op_status AS opStatus,
          ro.activities_op_json AS activitiesOpJson,
          m.full_name AS monitorName,
          ro.id AS opId
        FROM reservations r
        LEFT JOIN experiences e ON r.product_id = e.id
        LEFT JOIN reservation_operational ro ON ro.reservation_id = r.id AND ro.reservation_type = 'activity'
        LEFT JOIN monitors m ON m.id = ro.monitor_id
        WHERE r.status IN ('paid', 'pending_payment')
          AND r.status_reservation NOT IN ('ANULADA')${own}
          AND (
            -- 1) la reserva madre es de este día
            r.booking_date = ?
            -- 2) algún extra tiene su serviceDate (semilla presupuesto) en este día
            OR EXISTS (
              SELECT 1 FROM JSON_TABLE(
                COALESCE(NULLIF(r.extras_json, ''), '[]'),
                '$[*]' COLUMNS (sd CHAR(10) PATH '$.serviceDate')
              ) jx WHERE jx.sd = ?
            )
            -- 3) el admin reprogramó un componente (override) a este día
            OR EXISTS (
              SELECT 1 FROM JSON_TABLE(
                COALESCE(ro.activities_op_json, CAST('[]' AS JSON)),
                '$[*]' COLUMNS (sd CHAR(10) PATH '$.serviceDate')
              ) jo WHERE jo.sd = ?
            )
          )
        ORDER BY r.booking_date ASC
      `, [actDateStr, actDateStr, actDateStr]);

      // Fecha efectiva por componente (override admin ? semilla presupuesto ? madre)
      // y, si un componente es un Lego Pack, sus experiencias internas (`packExpansions`).
      const rowsArr = rows as any[];
      const packIds = Array.from(new Set(rowsArr.flatMap((row) =>
        collectComponentProductIds(row.productId, parseReservationExtras(row.extrasJson)))));
      const [packLinesByPackId, experienceIds, selectedPackLinesByReservation] = await Promise.all([
        loadLegoPackLines(packIds),
        loadExperienceIds(packIds),
        loadSelectedPackLinesByReservation(rowsArr.map((row) => row.id)),
      ]);

      return rowsArr.map((row) => ({
        ...row,
        viewDate: actDateStr,
        componentDates: reservationComponentDates(row.scheduledDate, row.extrasJson, row.activitiesOpJson),
        packExpansions: buildPackExpansions(row.productId, parseReservationExtras(row.extrasJson), packLinesByPackId, experienceIds, selectedPackLinesByReservation[row.id]),
      }));
    }),

  assignMonitor: adminProcedure
    .input(z.object({
      reservationId: z.number(),
      monitorId: z.number().nullable(),
    }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnReservation(ctx.user, input.reservationId);
      const existing = await db.select().from(reservationOperational)
        .where(and(
          eq(reservationOperational.reservationId, input.reservationId),
          eq(reservationOperational.reservationType, "activity")
        ));

      if (existing.length > 0) {
        await db.update(reservationOperational)
          .set({ monitorId: input.monitorId, updatedBy: ctx.user.id })
          .where(eq(reservationOperational.id, existing[0].id));
      } else {
        await db.insert(reservationOperational).values({
          reservationId: input.reservationId,
          reservationType: "activity",
          monitorId: input.monitorId,
          updatedBy: ctx.user.id,
        });
      }
      return { ok: true };
    }),

  // Confirm client arrival directly from the card
  confirmArrival: adminProcedure
    .input(z.object({ reservationId: z.number(), arrivalTime: z.string().optional() }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnReservation(ctx.user, input.reservationId);
      const existing = await db.select().from(reservationOperational)
        .where(and(
          eq(reservationOperational.reservationId, input.reservationId),
          eq(reservationOperational.reservationType, "activity")
        ));
      if (existing.length > 0) {
        await db.update(reservationOperational)
          .set({
            clientConfirmed: true, clientConfirmedAt: new Date(),
            clientConfirmedBy: ctx.user.id, updatedBy: ctx.user.id,
            ...(input.arrivalTime ? { arrivalTime: input.arrivalTime } : {}),
          })
          .where(eq(reservationOperational.id, existing[0].id));
      } else {
        await db.insert(reservationOperational).values({
          reservationId: input.reservationId,
          reservationType: "activity",
          clientConfirmed: true,
          clientConfirmedAt: new Date(),
          clientConfirmedBy: ctx.user.id,
          updatedBy: ctx.user.id,
          ...(input.arrivalTime ? { arrivalTime: input.arrivalTime } : {}),
        });
      }
      return { ok: true };
    }),

  // Cancel an activity (sets reservation status = 'cancelled')
  cancelActivity: adminProcedure
    .input(z.object({ reservationId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnReservation(ctx.user, input.reservationId);
      // El origen queda anotado: un aviso bancario nunca reactiva lo que anula una persona
      await pool.execute(
        `UPDATE reservations SET status = 'cancelled', changes_log = JSON_ARRAY_APPEND(COALESCE(changes_log, JSON_ARRAY()), '$', CAST(? AS JSON)) WHERE id = ?`,
        [JSON.stringify(cancelEntry(CANCEL_BY_PERSON, ctx.user.name ?? String(ctx.user.id), "operaciones")), input.reservationId]
      );
      return { ok: true };
    }),

  // Update arrival time and/or op notes for an activity
  updateDetails: adminProcedure
    .input(z.object({
      reservationId: z.number(),
      arrivalTime: z.string().optional(),
      opNotes: z.string().optional(),
      monitorId: z.number().nullable().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnReservation(ctx.user, input.reservationId);
      const existing = await db.select().from(reservationOperational)
        .where(and(
          eq(reservationOperational.reservationId, input.reservationId),
          eq(reservationOperational.reservationType, "activity")
        ));

      const updateData: any = { updatedBy: ctx.user.id };
      if (input.arrivalTime !== undefined) updateData.arrivalTime = input.arrivalTime;
      if (input.opNotes !== undefined) updateData.opNotes = input.opNotes;
      if (input.monitorId !== undefined) updateData.monitorId = input.monitorId;

      if (existing.length > 0) {
        await db.update(reservationOperational)
          .set(updateData)
          .where(eq(reservationOperational.id, existing[0].id));
      } else {
        await db.insert(reservationOperational).values({
          reservationId: input.reservationId,
          reservationType: "activity",
          ...updateData,
        });
      }
      return { ok: true };
    }),

  // Update operational data for a specific sub-activity (by index within extras_json)
  updateActivityOp: adminProcedure
    .input(z.object({
      reservationId: z.number(),
      activityIndex: z.number(),
      // Si se pasa, el override es para una EXPERIENCIA dentro de un Lego Pack
      // (keyado por (activityIndex, lineId)). Si no, es el componente de nivel superior.
      lineId: z.number().optional(),
      monitorId: z.number().nullable().optional(),
      arrivalTime: z.string().optional(),
      opNotes: z.string().optional(),
      consolidated: z.boolean().optional(),
      // Fecha operativa propia del componente (YYYY-MM-DD). "" o null = volver a heredar la fecha de la reserva.
      serviceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    }))
    .mutation(async ({ input, ctx }) => {
      await assertOwnReservation(ctx.user, input.reservationId);
      const existing = await db.select().from(reservationOperational)
        .where(and(
          eq(reservationOperational.reservationId, input.reservationId),
          eq(reservationOperational.reservationType, "activity")
        ));

      const row = existing[0];
      const current: Array<{ index: number; lineId?: number; monitorId?: number | null; arrivalTime?: string; opNotes?: string; consolidated?: boolean; serviceDate?: string | null }> =
        (row?.activitiesOpJson as any) || [];

      // Clave compuesta: (index, lineId). Para componentes de nivel superior lineId es undefined.
      const idx = current.findIndex(a => a.index === input.activityIndex && (a.lineId ?? null) === (input.lineId ?? null));
      const updated = { ...current[idx], index: input.activityIndex };
      if (input.lineId !== undefined) updated.lineId = input.lineId;
      if (input.monitorId !== undefined) updated.monitorId = input.monitorId;
      if (input.arrivalTime !== undefined) updated.arrivalTime = input.arrivalTime;
      if (input.opNotes !== undefined) updated.opNotes = input.opNotes;
      if (input.consolidated !== undefined) updated.consolidated = input.consolidated;
      // null/"" ? limpiar override (hereda de nuevo); fecha válida ? fijar override
      if (input.serviceDate !== undefined) updated.serviceDate = input.serviceDate || null;

      const newJson = idx >= 0
        ? current.map((a, i) => i === idx ? updated : a)
        : [...current, updated];

      if (row) {
        await db.update(reservationOperational)
          .set({ activitiesOpJson: newJson as any, updatedBy: ctx.user.id })
          .where(eq(reservationOperational.id, row.id));
      } else {
        await db.insert(reservationOperational).values({
          reservationId: input.reservationId,
          reservationType: "activity",
          activitiesOpJson: newJson as any,
          updatedBy: ctx.user.id,
        });
      }
      return { ok: true };
    }),
});

// --- MAIN OPERATIONS ROUTER ---------------------------------------------------
export const operationsRouter = router({
  monitors: monitorsRouter,
  calendar: calendarRouter,
  dailyOrders: dailyOrdersRouter,
  activities: activitiesRouter,
});


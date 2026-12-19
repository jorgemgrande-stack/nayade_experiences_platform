/**
 * Convocatorias de un producto (E-4): ediciones con fechas y plazas, y sus inscripciones. Se monta dentro de `products`
 * (`products.editions.*`), así que la licencia es la del catálogo (`shop-catalog`) y solo administración llega aquí.
 * La lógica y las reglas de plazas están en server/editionsDb.ts.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { EDITION_DATE_PRECISIONS, EDITION_MODES, EDITION_STATUSES, ENROLLMENT_STATUSES, EDITION_LIMITS } from "../../shared/editions";
import { notifyEnrollmentChange, getNotifySettings, saveNotifySettings } from "../editionsNotify";
import { EditionError, addEnrollment, searchPeople, cancelEdition, createEdition, deleteEmptyEdition, duplicateEdition, isMissingEditionsSchema, listEditions, listEnrollments, listUpcomingEditions, recountReserved, setEnrollmentStatus, updateEdition } from "../editionsDb";
import { SESSION_LIMITS, SESSION_STATUSES } from "../../shared/editionSessions";
import { RETIME_MAX_EDITIONS } from "../../shared/editionRetime";
import { applyRetime, listRetimeLog, previewRetime } from "../editionRetimeDb";
import { createWeekly, previewWeekly } from "../editionWeeklyDb";
import { WEEKLY_MAX } from "../../shared/editionWeekly";
import { createSession, createWeeklySeries, deleteSession, listSessions, reorderSessions, setSessionStatus, updateSession } from "../editionSessionsDb";
import { CONFIRM_REASON_LIMITS, ENROLLMENT_SERVICE_LIMITS, ENROLLMENT_SERVICE_STATUSES, INCLUDED_SERVICE_KINDS, INCLUDED_SERVICE_LIMITS, INCLUDED_SERVICE_STATUSES } from "../../shared/enrollmentCommerce";
import { listEnrollmentServices, listIncludedServices, prepareEnrollmentQuote, saveIncludedService, setIncludedServiceStatus, updateEnrollmentService, type CreateLeadFn, type CreateQuoteFn } from "../enrollmentCommerceDb";
import type { TrpcContext } from "../_core/context";

const id = z.number().int().positive();
const local = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Fecha y hora no válidas");

const form = z.object({
  label: z.string().max(EDITION_LIMITS.label * 2),
  startsLocal: local,
  endsLocal: local.nullable(),
  timezone: z.string().max(64),
  scheduleNote: z.string().max(EDITION_LIMITS.schedule * 2),
  mode: z.enum(EDITION_MODES),
  locationNote: z.string().max(EDITION_LIMITS.location * 2),
  capacity: z.number().int().nullable(),
  showAvailability: z.boolean(),
  status: z.enum(EDITION_STATUSES),
  priceOverride: z.number().finite().nullable(),
  /** Cómo presenta la web las fechas (ausente = confirmadas) */
  datePrecision: z.enum(EDITION_DATE_PRECISIONS).optional(),
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha no válida");
const time = z.string().regex(/^\d{2}:\d{2}$/, "Hora no válida").nullable();
const sessionForm = z.object({
  startsOn: day,
  /** null = hora por confirmar */
  startTime: time,
  durationMinutes: z.number().int().nullable(),
  timezone: z.string().max(64),
  title: z.string().max(SESSION_LIMITS.title * 2),
  status: z.enum(SESSION_STATUSES),
  /** Solo para el equipo; no se publica */
  privateNote: z.string().max(SESSION_LIMITS.privateNote * 2),
});

/** Como `guard`, con el aviso propio de las sesiones si la empresa aún no tiene la migración 0077. */
async function sessionGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof EditionError) throw new TRPCError({ code: e.code, message: e.message });
    if (isMissingEditionsSchema(e)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Las sesiones de las convocatorias todavía no están activadas en tu empresa. Avisa a soporte." });
    throw e;
  }
}

/** Los errores de reglas salen como errores tRPC con su texto en español; la falta de migración, como aviso claro. */
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof EditionError) throw new TRPCError({ code: e.code, message: e.message });
    if (isMissingEditionsSchema(e)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Las convocatorias todavía no están activadas en tu empresa. Avisa a soporte." });
    throw e;
  }
}

/** Como `guard`, con el aviso propio de presupuesto y servicios incluidos si la empresa aún no tiene la migración 0078. */
async function commerceGuard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof EditionError) throw new TRPCError({ code: e.code, message: e.message });
    if (isMissingEditionsSchema(e)) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El presupuesto de las inscripciones y los servicios incluidos todavía no están activados en tu empresa. Avisa a soporte." });
    throw e;
  }
}

const actorOf = (ctx: TrpcContext) => ({ id: ctx.user?.id ?? null, name: ctx.user?.name ?? ctx.user?.email ?? null });

/**
 * El presupuesto se crea con el MISMO servicio que «Convertir a presupuesto» del CRM (`crm.leads.convertToQuote`):
 * numeración, reglas fiscales del producto, estado de la oportunidad y registro de actividad de siempre.
 */
async function quoteServices(ctx: TrpcContext): Promise<{ createQuote: CreateQuoteFn; createLead: CreateLeadFn }> {
  const { crmRouter } = await import("./crm");
  const { createLead } = await import("../db");
  const crm = crmRouter.createCaller(ctx);
  return {
    createQuote: (input) => crm.leads.convertToQuote(input),
    createLead: async (input) => ({ id: (await createLead(input)).id }),
  };
}

export const editionsRouter = router({
  /** Convocatorias de un producto, con el recuento de inscripciones por estado. */
  list: adminProcedure.input(z.object({ experienceId: id })).query(({ input }) => guard(() => listEditions(input.experienceId))),

  /** Próximas convocatorias de todos los productos (lista/calendario). */
  upcoming: adminProcedure.input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional()).query(({ input }) => guard(() => listUpcomingEditions(Date.now(), input?.limit))),

  create: adminProcedure.input(z.object({ experienceId: id, form })).mutation(({ input }) => guard(() => createEdition(input.experienceId, input.form))),

  update: adminProcedure.input(z.object({ id, form })).mutation(({ input }) => guard(() => updateEdition(input.id, input.form))),

  /** «Crear nueva edición a partir de esta»: copia como borrador, sin inscripciones. */
  duplicate: adminProcedure
    .input(z.object({ id, label: z.string().max(EDITION_LIMITS.label * 2).optional(), startsLocal: local.optional(), endsLocal: local.nullable().optional() }))
    .mutation(({ input }) => guard(() => duplicateEdition(input.id, { label: input.label, startsLocal: input.startsLocal, endsLocal: input.endsLocal }))),

  cancel: adminProcedure.input(z.object({ id })).mutation(({ input }) => guard(() => cancelEdition(input.id))),

  /** Borrado definitivo, solo de convocatorias sin inscripciones ni solicitudes. */
  delete: adminProcedure.input(z.object({ id })).mutation(({ input }) => guard(() => deleteEmptyEdition(input.id))),

  /**
   * Cambio de horario de varias convocatorias (solo la HORA; misma fecha, duración conservada). `retimePreview` no escribe nada:
   * enseña qué cambia y a quién afecta. `retimeApply` lo aplica todo o nada. Ninguno de los dos envía comunicaciones.
   */
  retimePreview: adminProcedure
    .input(z.object({ experienceId: id, editionIds: z.array(id).min(1).max(RETIME_MAX_EDITIONS), newTime: z.string().regex(/^\d{2}:\d{2}$/) }))
    .query(({ input }) => guard(() => previewRetime(input.experienceId, input.editionIds, input.newTime))),
  retimeApply: adminProcedure
    .input(z.object({ experienceId: id, editionIds: z.array(id).min(1).max(RETIME_MAX_EDITIONS), newTime: z.string().regex(/^\d{2}:\d{2}$/), alsoDefault: z.boolean().optional() }))
    .mutation(({ input, ctx }) => guard(() => applyRetime(input.experienceId, input.editionIds, input.newTime, { alsoDefault: input.alsoDefault, actor: actorOf(ctx) }))),
  /**
   * Nuevas convocatorias semanales con el horario habitual del producto (el de su oferta de sesiones recurrentes). `weeklyPreview`
   * no escribe nada; `weeklyCreate` las crea (todo o nada) como convocatorias normales. Sin avisos a nadie.
   */
  weeklyPreview: adminProcedure
    .input(z.object({ experienceId: id, count: z.number().int().min(1).max(WEEKLY_MAX), fromDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }))
    .query(({ input }) => guard(() => previewWeekly(input.experienceId, input.count, input.fromDay ?? null))),
  weeklyCreate: adminProcedure
    .input(z.object({ experienceId: id, count: z.number().int().min(1).max(WEEKLY_MAX), fromDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(), status: z.enum(["open", "draft"]) }))
    .mutation(({ input, ctx }) => guard(() => createWeekly(input.experienceId, input.count, input.fromDay ?? null, input.status, actorOf(ctx)))),
  retimeLog: adminProcedure.input(z.object({ experienceId: id })).query(({ input }) => guard(() => listRetimeLog(input.experienceId))),

  enrollments: adminProcedure.input(z.object({ editionId: id })).query(({ input }) => guard(() => listEnrollments(input.editionId))),

  /**
   * Confirmar (ocupa plazas con un UPDATE condicionado), poner en lista de espera o cancelar (libera plazas). Con un
   * presupuesto enlazado sin pagar, confirmar exige `reason`; quién lo hace queda registrado.
   */
  setEnrollmentStatus: adminProcedure
    .input(z.object({ enrollmentId: id, status: z.enum(ENROLLMENT_STATUSES), reason: z.string().max(CONFIRM_REASON_LIMITS.max * 2).optional() }))
    .mutation(({ input, ctx }) =>
      guard(async () => {
        const r = await setEnrollmentStatus(input.enrollmentId, input.status, Date.now(), { actor: actorOf(ctx), reason: input.reason ?? null });
        // Aviso por correo (opcional, apagado por defecto): solo si cambió de verdad y sin esperar al correo
        if (r.changed && (input.status === "confirmada" || input.status === "cancelada")) void notifyEnrollmentChange(input.enrollmentId, input.status === "confirmada" ? "confirmed" : "cancelled");
        return r;
      })),

  /** Personas ya conocidas (clientes y oportunidades) para inscribirlas desde el panel. */
  searchPeople: adminProcedure.input(z.object({ q: z.string().max(80) })).query(({ input }) => guard(() => searchPeople(input.q))),

  /** Alta manual de una inscripción (no ocupa plaza hasta confirmarla). */
  addEnrollment: adminProcedure
    .input(z.object({
      editionId: id,
      name: z.string().max(EDITION_LIMITS.name * 2),
      email: z.string().max(320),
      phone: z.string().max(EDITION_LIMITS.phone * 2).optional(),
      seats: z.number().int(),
      status: z.enum(["solicitada", "lista_espera"]),
      notes: z.string().max(EDITION_LIMITS.notes * 2).optional(),
      source: z.object({ kind: z.enum(["client", "lead"]), id: id }).nullable().optional(),
    }))
    .mutation(({ input }) => guard(() => addEnrollment(input))),

  /** Aviso por correo al confirmar o cancelar una plaza (apagado por defecto; textos editables). */
  notifySettings: adminProcedure.query(() => guard(() => getNotifySettings())),
  saveNotifySettings: adminProcedure
    .input(z.object({ enabled: z.boolean(), confirmSubject: z.string().max(300), confirmBody: z.string().max(4000), cancelSubject: z.string().max(300), cancelBody: z.string().max(4000) }))
    .mutation(({ input }) => guard(() => saveNotifySettings(input))),

  /** Sesiones de una convocatoria (paquete con varias fechas). Incluyen la nota interna: solo administración. */
  sessions: router({
    list: adminProcedure.input(z.object({ editionId: id })).query(({ input }) => sessionGuard(() => listSessions(input.editionId))),
    create: adminProcedure.input(z.object({ editionId: id, form: sessionForm })).mutation(({ input }) => sessionGuard(() => createSession(input.editionId, input.form))),
    update: adminProcedure.input(z.object({ id, form: sessionForm })).mutation(({ input }) => sessionGuard(() => updateSession(input.id, input.form))),
    setStatus: adminProcedure.input(z.object({ id, status: z.enum(SESSION_STATUSES) })).mutation(({ input }) => sessionGuard(() => setSessionStatus(input.id, input.status))),
    delete: adminProcedure.input(z.object({ id })).mutation(({ input }) => sessionGuard(() => deleteSession(input.id))),
    reorder: adminProcedure.input(z.object({ editionId: id, ids: z.array(id).max(SESSION_LIMITS.perEdition) })).mutation(({ input }) => sessionGuard(() => reorderSessions(input.editionId, input.ids))),
    /** «N sesiones semanales desde una fecha» (todo o nada). */
    weekly: adminProcedure
      .input(z.object({ editionId: id, firstDate: day, count: z.number().int().min(1).max(SESSION_LIMITS.perEdition), everyWeeks: z.number().int().min(1).max(SESSION_LIMITS.maxIntervalWeeks).optional(), startTime: time, durationMinutes: z.number().int().nullable(), title: z.string().max(SESSION_LIMITS.title * 2).optional() }))
      .mutation(({ input }) => sessionGuard(() => createWeeklySeries(input.editionId, input))),
  }),

  /**
   * «Preparar presupuesto» de una inscripción (idempotente: si ya tiene uno vigente, lo devuelve). Nace en borrador y se
   * envía, se acepta y se cobra con el flujo de presupuestos de siempre.
   */
  prepareQuote: adminProcedure
    .input(z.object({ enrollmentId: id }))
    .mutation(async ({ input, ctx }) => {
      // El presupuesto y la oportunidad se crean con el CRM (llamada interna, sin el guardián HTTP de licencias): se exige
      // aquí su licencia con escritura, como hace Care Net con la caja
      const { getCapabilityAccess } = await import("../_core/capabilities/access");
      for (const cap of ["crm-leads", "crm-quotes"]) {
        const ok = await getCapabilityAccess().check(cap, { write: true }).catch(() => ({ allowed: false }));
        if (!ok.allowed) throw new TRPCError({ code: "FORBIDDEN", message: "Tu plan no permite crear presupuestos ahora mismo (CRM sin licencia activa)." });
      }
      return commerceGuard(async () => prepareEnrollmentQuote(input.enrollmentId, { ...(await quoteServices(ctx)), actor: actorOf(ctx) }));
    }),

  /** Servicios incluidos de una inscripción confirmada (pendientes de programar, programados, realizados). */
  services: router({
    list: adminProcedure.input(z.object({ enrollmentId: id })).query(({ input }) => commerceGuard(() => listEnrollmentServices(input.enrollmentId))),
    update: adminProcedure
      .input(z.object({ id, status: z.enum(ENROLLMENT_SERVICE_STATUSES), scheduledLocal: local.nullable().optional(), notes: z.string().max(ENROLLMENT_SERVICE_LIMITS.notes * 2).nullable().optional() }))
      .mutation(({ input }) => commerceGuard(() => updateEnrollmentService(input.id, { status: input.status, scheduledLocal: input.scheduledLocal ?? null, notes: input.notes }))),
  }),

  /** Servicios incluidos de una modalidad del producto (configuración; se archivan, no se borran). */
  includedServices: router({
    list: adminProcedure.input(z.object({ variantId: id })).query(({ input }) => commerceGuard(() => listIncludedServices(input.variantId))),
    save: adminProcedure
      .input(z.object({
        id: id.nullable().optional(),
        variantId: id,
        kind: z.enum(INCLUDED_SERVICE_KINDS),
        label: z.string().max(INCLUDED_SERVICE_LIMITS.label * 2),
        quantity: z.number().int(),
        durationMinutes: z.number().int().nullable(),
      }))
      .mutation(({ input }) => commerceGuard(() => saveIncludedService(input))),
    setStatus: adminProcedure.input(z.object({ id, status: z.enum(INCLUDED_SERVICE_STATUSES) })).mutation(({ input }) => commerceGuard(() => setIncludedServiceStatus(input.id, input.status))),
  }),

  /** Repara el contador de plazas confirmadas a partir de las inscripciones. */
  recount: adminProcedure.input(z.object({ editionId: id })).mutation(({ input }) => guard(async () => ({ reserved: await recountReserved(input.editionId) }))),
});

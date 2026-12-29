/**
 * API tRPC de Elephant WhatsApp AI (namespace `whatsappCloud`, licenciado con la capacidad `whatsapp-ai` en
 * server/_core/capabilities/routeGuard.ts y comprobado también aquí: sin licencia, 403; en solo lectura, solo
 * consultas). Bandeja (conversaciones, responder, plantillas, sugerencias de la IA): administración y ventas;
 * asistente de conexión y configuración de la IA: administración. Solo en la instalación multiempresa (cada
 * empresa con su propio número de WhatsApp Business). Nunca devuelve credenciales.
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { adminProcedure, protectedProcedure, router, staffProcedure } from "../_core/trpc";
import { isCorporateInternal } from "../_core/licenseClass/access";
import { checkRbacOrLegacy } from "../_core/rbac";
import { managementAllowed } from "../internalTenants/corporateManagement";
import { WHATSAPP_MANAGE } from "../internalTenants/whatsappPermissions";
import { checkConnectLicence } from "../_core/capabilities/setupAccess";
import { getTenantId, isMultiTenant } from "../_core/tenant";
import { publicBaseUrl } from "../_core/productIdentity";
import { completeSignup, continueSignup, metaPlatform, signupEnabledFor, readState, signState, signupProgress } from "./metaSignup";
import { resolveAiProvider } from "../ai/provider";
import { HANDOFF_EMAILS_MAX, META_SIGNUP_PATH, WHATSAPP_AI_MODES, WHATSAPP_CAPABILITY, WHATSAPP_LIMITS, WHATSAPP_PROVIDER, parseAutoPerConversation, parseHandoffEmails } from "../../shared/whatsappCloud";
import { getVault } from "../_core/credentials/runtime";
import { KNOWLEDGE_KINDS, RECEPTION_LIMITS } from "../../shared/receptionAi";
import { ReceptionError } from "../receptionAi/service";
import { ReceptionNotInstalled } from "../receptionAi/store";
import { KnowledgeError } from "../knowledge/service";
import { KnowledgeNotInstalled } from "../knowledge/store";
import { addForWhatsapp, archiveForWhatsapp, listForWhatsapp, updateForWhatsapp } from "../knowledge/whatsappTab";
import { listInheritedForWhatsapp, setWhatsappExcluded } from "../knowledge/whatsappExclusions";
import { WhatsappError } from "./service";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { CommerceError, commerceClientFromEnv } from "../commerceClient";
import { readActivationRequest, requestActivation } from "./activationRequest";
import { exportConversationData, metaSignupDeps, privacyDeps, whatsappCredentials, whatsappService } from "./runtime";
import { RETENTION_MAX_DAYS, RETENTION_MIN_DAYS, eraseConversation, parseRetentionDays } from "./privacy";
import { WhatsappNotInstalled } from "./store";
import { CrmLinkError, createLeadFromWhatsapp, matchContacts, tenantCrmPort } from "./crmLink";
import { OUTBOUND_CAPTION_MAX } from "../../shared/whatsappMedia";

/** Tope del archivo en base64 (~25 MB de archivo, el techo por fichero de la plataforma; el cuerpo general admite 50 MB). */
const ATTACHMENT_B64_MAX = 36_000_000;

const CODES: Record<WhatsappError["code"], TRPCError["code"]> = {
  invalid_input: "BAD_REQUEST",
  not_found: "NOT_FOUND",
  not_configured: "PRECONDITION_FAILED",
  unavailable: "BAD_GATEWAY",
  outside_window: "PRECONDITION_FAILED",
};

async function handle<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof WhatsappError) throw new TRPCError({ code: CODES[e.code], message: e.message });
    if (e instanceof WhatsappNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    // Base de conocimiento compartida con Reception AI
    if (e instanceof ReceptionError) throw new TRPCError({ code: e.code === "not_found" ? "NOT_FOUND" : e.code === "invalid_input" ? "BAD_REQUEST" : "PRECONDITION_FAILED", message: e.message });
    if (e instanceof ReceptionNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message });
    throw e;
  }
}

const gate = async (type: string, path: string) => {
  if (!isMultiTenant()) throw new TRPCError({ code: "FORBIDDEN", message: "WhatsApp Business no está disponible en esta instalación." });
  const d = await checkConnectLicence(WHATSAPP_CAPABILITY, { type, path });
  if (!d.allowed) throw new TRPCError({ code: "FORBIDDEN", message: d.reason || "WhatsApp Business con IA no está incluido en tu plan" });
};
const admin = adminProcedure.use(async ({ type, path, next }) => {
  await gate(type, path);
  return next();
});
const staff = staffProcedure.use(async ({ type, path, next }) => {
  await gate(type, path);
  return next();
});

const svc = () => whatsappService();
/** La app de Meta de Big Elephant, solo si «Conectar con Meta» está activado para esta empresa. */
const signupPlatform = () => {
  const p = metaPlatform();
  return p && signupEnabledFor(p, getTenantId()) ? p : null;
};
const requireSignup = () => {
  const p = signupPlatform();
  if (!p) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "«Conectar con Meta» no está disponible todavía en tu empresa." });
  return p;
};
const id = z.number().int().positive();
const TICKET_CODE: Record<number, TRPCError["code"]> = { 400: "BAD_REQUEST", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT", 503: "PRECONDITION_FAILED" };
/** Canal de soporte con el plano de control: la empresa y el correo salen de la sesión, nunca del navegador. */
async function withSupportChannel<T>(fn: (c: NonNullable<ReturnType<typeof commerceClientFromEnv>>, tenantId: string) => Promise<T>): Promise<T> {
  const client = commerceClientFromEnv();
  if (!client) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "La solicitud desde el panel no está disponible ahora mismo. Escríbenos por correo y te activamos el módulo." });
  try {
    return await fn(client, getTenantId());
  } catch (e) {
    if (e instanceof CommerceError) throw new TRPCError({ code: TICKET_CODE[e.status] ?? "INTERNAL_SERVER_ERROR", message: "No hemos podido registrar o consultar tu solicitud. Inténtalo de nuevo en unos minutos." });
    throw e;
  }
}
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora no válida (HH:MM).");
const L = WHATSAPP_LIMITS;
const knowledgeInput = z.object({ kind: z.enum(KNOWLEDGE_KINDS), question: z.string().max(RECEPTION_LIMITS.questionMax + 50), answer: z.string().max(RECEPTION_LIMITS.answerMax + 100) });

export const whatsappCloudRouter = router({
  // Informa a la interfaz de si la persona puede administrar WhatsApp IA (no es una barrera: la guarda es del servidor, `corporateManagementGate`).
  // Cuatro causas independientes: sesión corporativa no verificable, falta del permiso, rol de panel que no administra y falta de licencia.
  permissions: protectedProcedure.query(async ({ ctx }) => {
    const internal = await isCorporateInternal();
    const lic = await checkConnectLicence(WHATSAPP_CAPABILITY, { type: "query", path: "whatsappCloud.status" }).catch(() => null);
    const licensed = !!lic?.allowed;
    const caps = ctx.corporate?.caps;
    const session = !internal ? "not_applicable" : caps && caps.size > 0 && ctx.corporate?.verified !== false ? "verified" : "unverifiable";
    const canManage = !internal || managementAllowed(ctx.corporate, WHATSAPP_MANAGE);
    const panelAdmin = !internal || (await checkRbacOrLegacy(ctx.user.id, ctx.user.role as string, "settings.manage", ["admin"]).catch(() => false));
    const state = internal && session === "unverifiable" ? "session_unverifiable" : !canManage ? "no_capability" : !panelAdmin ? "no_panel_role" : !licensed ? "no_license" : "ok";
    return { restricted: internal, canManage, panelAdmin, licensed, licenseReason: licensed ? null : (lic?.reason ?? null), session, state } as const;
  }),
  // ── Conexión ─────────────────────────────────────────────────────────────────
  status: staff.query(() => handle(() => svc().status())),
  verify: admin.mutation(() => handle(() => svc().verify())),
  setup: admin.query(() => handle(() => svc().setup())),
  metaRequirements: admin.query(() => handle(() => svc().metaRequirements())),
  subscribe: admin.mutation(() => handle(() => svc().setup({ subscribe: true }))),
  /** ¿Hay ya una solicitud de activación abierta en el soporte de la empresa? (sin datos de la cuenta ni claves). */
  activationRequest: admin.query(() =>
    handle(() =>
      withSupportChannel(async (c, t) => {
        // «Comprobar si ya está activado»: si el equipo ya la activó, la licencia nueva se ve sin esperar a que caduque la caché
        getCapabilityAccess().invalidate(t);
        return readActivationRequest(c, t);
      }),
    ),
  ),
  /** «Pedir la activación»: abre (una sola vez) la solicitud en el soporte, identificada y sin credenciales. */
  requestActivation: admin.mutation(({ ctx }) =>
    handle(async () => {
      // Solo mientras el módulo espera su activación; el equipo la hace desde la ficha de la empresa (con registro)
      const access = await getCapabilityAccess().check(WHATSAPP_CAPABILITY, { write: false, setup: true });
      if (!access.allowed || access.status !== "pending_setup") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El módulo no está pendiente de activación." });
      const report = await svc().setup();
      if (!report.ready) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Termina antes los pasos de conexión: la activación se pide con la conexión verificada." });
      const email = typeof ctx.user.email === "string" ? ctx.user.email.trim() : "";
      if (!z.string().email().safeParse(email).success) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Tu usuario no tiene un correo válido para que podamos responderte." });
      return withSupportChannel((c, t) => requestActivation(c, { tenantId: t, requestedBy: email, steps: report.steps }));
    })),
  templates: staff.query(() => handle(() => svc().templates())),

  // ── «Conectar con Meta» (administración) ─────────────────────────────────────
  metaSignup: admin.query(({ ctx }) =>
    handle(async () => {
      const p = signupPlatform();
      return p ? { available: true as const, ...(await signupProgress(metaSignupDeps(p, ctx.user.id))) } : { available: false as const };
    }),
  ),
  metaStart: admin.mutation(({ ctx }) => {
    const p = requireSignup();
    const returnOrigin = new URL(publicBaseUrl()).origin;
    const state = signState(p, { tenantId: getTenantId(), userId: ctx.user.id, returnOrigin });
    return { state, returnOrigin, url: `${p.origin ?? returnOrigin}${META_SIGNUP_PATH}?state=${encodeURIComponent(state)}` };
  }),
  metaComplete: admin
    .input(z.object({ state: z.string().max(1000), code: z.string().min(1).max(2000), wabaId: z.string().max(30), phoneNumberId: z.string().max(30) }))
    .mutation(({ ctx, input }) => {
      const p = requireSignup();
      const s = readState(p, input.state);
      if (!s || s.tenantId !== getTenantId() || s.userId !== ctx.user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "La conexión ha caducado. Pulsa «Conectar con Meta» otra vez." });
      return handle(() => completeSignup(metaSignupDeps(p, ctx.user.id), { code: input.code, wabaId: input.wabaId, phoneNumberId: input.phoneNumberId }));
    }),
  metaContinue: admin.mutation(({ ctx }) => handle(() => continueSignup(metaSignupDeps(requireSignup(), ctx.user.id)))),

  // ── Configuración de la IA (administración) ──────────────────────────────────
  settings: staff.query(() => handle(async () => ({ ...(await svc().settings()), aiAvailable: resolveAiProvider() !== null }))),
  saveSettings: admin
    .input(
      z.object({
        aiMode: z.enum(WHATSAPP_AI_MODES),
        autoHours: z.array(z.object({ day: z.number().int().min(0).max(6), from: hhmm, to: hhmm })).max(21),
        autoDailyLimit: z.number().int(),
        handoffKeywords: z.string().max(L.keywordsMax + 50).nullish(),
        extraRules: z.string().max(L.extraRulesMax + 100).nullish(),
        timezone: z.string().max(40).default("Europe/Madrid"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Pendiente de configuración: se preparan los ajustes, pero la respuesta automática no se deja armada para que
      // empiece sola al activar la licencia (mismo criterio que la sincronización automática de Brevo)
      if (input.aiMode === "auto" && !(await checkConnectLicence(WHATSAPP_CAPABILITY, { type: "mutation", path: "whatsappCloud.reply" })).allowed) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Podrás activar la respuesta automática cuando el módulo esté activo." });
      }
      return handle(() => svc().saveSettings({ ...input, autoHours: input.autoHours as any, handoffKeywords: input.handoffKeywords ?? null, extraRules: input.extraRules ?? null }, ctx.user.id));
    }),

  // ── Avisos de derivación a una persona: correos de la empresa (además del propietario) ──────────
  handoffEmails: admin.query(() => handle(async () => {
      const v = await whatsappCredentials();
      return { emails: parseHandoffEmails(v.handoffEmails ?? "") ?? [], autoPerConversation: parseAutoPerConversation(v.autoPerConversation) };
    })),
  saveHandoffEmails: admin.input(z.object({ emails: z.array(z.string().max(120)).max(10), autoPerConversation: z.number().int().optional() })).mutation(async ({ ctx, input }) => {
    if (input.autoPerConversation !== undefined && (input.autoPerConversation < WHATSAPP_LIMITS.autoPerConversationMin || input.autoPerConversation > WHATSAPP_LIMITS.autoPerConversationMax))
      throw new TRPCError({ code: "BAD_REQUEST", message: `Las respuestas automáticas por conversación van de ${WHATSAPP_LIMITS.autoPerConversationMin} a ${WHATSAPP_LIMITS.autoPerConversationMax}.` });
    const emails = parseHandoffEmails(input.emails);
    if (!emails) throw new TRPCError({ code: "BAD_REQUEST", message: `Escribe como mucho ${HANDOFF_EMAILS_MAX} correos válidos.` });
    await getVault().save(WHATSAPP_PROVIDER, { handoffEmails: emails.join(","), ...(input.autoPerConversation !== undefined ? { autoPerConversation: String(input.autoPerConversation) } : {}) }, `user:${ctx.user.id}`);
    return { emails, autoPerConversation: input.autoPerConversation ?? parseAutoPerConversation((await whatsappCredentials()).autoPerConversation) };
  }),

  // ── Privacidad (RGPD): retención configurable, exportación y eliminación de los datos de un contacto
  retentionPolicy: admin.query(() => handle(async () => ({ days: parseRetentionDays((await whatsappCredentials()).retentionDays), min: RETENTION_MIN_DAYS, max: RETENTION_MAX_DAYS }))),
  saveRetentionPolicy: admin.input(z.object({ days: z.number().int() })).mutation(({ ctx, input }) =>
    handle(async () => {
      if (input.days !== 0 && (input.days < RETENTION_MIN_DAYS || input.days > RETENTION_MAX_DAYS)) throw new TRPCError({ code: "BAD_REQUEST", message: `El plazo va de ${RETENTION_MIN_DAYS} a ${RETENTION_MAX_DAYS} días (0 = sin límite).` });
      await getVault().save(WHATSAPP_PROVIDER, { retentionDays: String(input.days) }, `user:${ctx.user.id}`);
      return { days: input.days };
    }),
  ),
  exportConversation: admin.input(z.object({ id })).query(({ input }) =>
    handle(async () => {
      const data = await exportConversationData(input.id);
      if (!data) throw new TRPCError({ code: "NOT_FOUND", message: "Esa conversación no existe." });
      return data;
    }),
  ),
  eraseConversation: admin.input(z.object({ id, confirm: z.literal(true) })).mutation(({ ctx, input }) =>
    handle(async () => {
      const r = await eraseConversation(privacyDeps(), input.id, `user:${ctx.user.id}`);
      if (!r.deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Esa conversación no existe." });
      return r;
    }),
  ),

  // ── Bandeja (administración y ventas) ────────────────────────────────────────
  conversations: staff
    .input(z.object({ search: z.string().max(100).optional(), needsHuman: z.boolean().optional(), limit: z.number().int().min(1).max(100).default(50), offset: z.number().int().min(0).max(100_000).default(0) }).optional())
    .query(({ input }) => handle(() => svc().conversations({ limit: 50, offset: 0, ...(input ?? {}), search: input?.search?.trim() || undefined }))),
  conversation: staff.input(z.object({ id })).query(({ input }) => handle(() => svc().conversation(input.id))),
  markRead: staff.input(z.object({ id })).mutation(({ input }) => handle(() => svc().markRead(input.id))),
  setNeedsHuman: staff.input(z.object({ id, value: z.boolean() })).mutation(({ input }) => handle(() => svc().setNeedsHuman(input.id, input.value))),
  reply: staff
    .input(z.object({ id, text: z.string().max(L.textMax + 100), fromSuggestion: z.boolean().default(false) }))
    .mutation(({ ctx, input }) => handle(() => svc().reply(input.id, input.text, ctx.user.id, input.fromSuggestion))),
  retryFailed: staff.input(z.object({ messageId: id })).mutation(({ ctx, input }) => handle(() => svc().retryFailed(input.messageId, ctx.user.id))),
  // ── Contactos de la empresa (leads y clientes): coincidencia por teléfono y alta asistida; sin enviar nada ──
  contactMatches: staff.input(z.object({ id })).query(({ input }) => handle(async () => matchContacts(tenantCrmPort, (await svc().conversation(input.id)).conversation.waId))),
  createContact: staff.input(z.object({ id, email: z.string().max(255), name: z.string().max(200).optional() })).mutation(({ input }) =>
    handle(async () => {
      const { conversation: c } = await svc().conversation(input.id);
      try {
        return await createLeadFromWhatsapp(tenantCrmPort, { waId: c.waId, customerName: c.customerName, email: input.email, name: input.name });
      } catch (e) {
        if (e instanceof CrmLinkError) throw new TRPCError({ code: e.code === "conflict" ? "CONFLICT" : "BAD_REQUEST", message: e.message });
        throw e;
      }
    }),
  ),
  sendTemplate: staff
    .input(z.object({ id, name: z.string().min(1).max(512), language: z.string().min(2).max(15), params: z.array(z.string().max(L.templateParamMax + 50)).max(L.templateParamsMax) }))
    .mutation(({ ctx, input }) => handle(() => svc().sendTemplate(input.id, { name: input.name, language: input.language, params: input.params }, ctx.user.id))),
  // ── Adjuntos (WA05): envío del equipo, enlace firmado de pocos minutos y reintento manual de una descarga ──
  sendAttachment: staff
    .input(z.object({ id, fileName: z.string().min(1).max(200), contentBase64: z.string().min(4).max(ATTACHMENT_B64_MAX), mimeType: z.string().max(100).optional(), caption: z.string().max(OUTBOUND_CAPTION_MAX + 50).optional() }))
    .mutation(({ ctx, input }) => handle(() => svc().sendAttachment(input.id, { fileName: input.fileName, data: Buffer.from(input.contentBase64, "base64"), caption: input.caption ?? null, declaredType: input.mimeType ?? null }, ctx.user.id))),
  attachmentLink: staff.input(z.object({ conversationId: id, messageId: id, objectId: z.string().regex(/^[0-9a-z]{26}$/) })).query(({ input }) => handle(() => svc().attachmentLink(input.conversationId, input.messageId, input.objectId))),
  retryMedia: staff.input(z.object({ messageId: id })).mutation(({ input }) => handle(() => svc().retryMedia(input.messageId))),
  // Pedir una sugerencia consume IA (y la registra): es una operación de escritura, bloqueada en solo lectura
  suggest: staff.input(z.object({ id })).mutation(({ ctx, input }) => handle(() => svc().suggest(input.id, ctx.user.id))),
  // ── Conocimiento común de la empresa (Elephant Knowledge): no exige contratar Reception AI ──
  knowledge: admin.query(() => handle(() => listForWhatsapp())),
  addKnowledge: admin.input(knowledgeInput).mutation(({ ctx, input }) => handle(() => addForWhatsapp(input, ctx.user.id))),
  updateKnowledge: admin.input(knowledgeInput.extend({ id })).mutation(({ ctx, input }) => handle(() => updateForWhatsapp(input.id, input, ctx.user.id))),
  archiveKnowledge: admin.input(z.object({ id, archived: z.boolean() })).mutation(({ ctx, input }) => handle(() => archiveForWhatsapp(input.id, input.archived, ctx.user.id))),
  // Contenido anterior de Reception AI que hoy llega a WhatsApp: se puede excluir de este canal sin borrar nada
  inheritedKnowledge: admin.query(() => handle(() => listInheritedForWhatsapp())),
  setInheritedKnowledge: admin.input(z.object({ id, excluded: z.boolean() })).mutation(({ input }) => handle(async () => { await setWhatsappExcluded(input.id, input.excluded); return { ok: true as const }; })),
  aiLog: staff.input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => handle(() => svc().aiLog(input?.limit ?? 50))),
});

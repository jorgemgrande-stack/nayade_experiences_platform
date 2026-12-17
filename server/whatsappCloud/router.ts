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
import { META_SIGNUP_PATH, WHATSAPP_AI_MODES, WHATSAPP_CAPABILITY, WHATSAPP_LIMITS } from "../../shared/whatsappCloud";
import { KNOWLEDGE_KINDS, RECEPTION_LIMITS } from "../../shared/receptionAi";
import { ReceptionError } from "../receptionAi/service";
import { receptionService } from "../receptionAi/runtime";
import { ReceptionNotInstalled, TenantDbReceptionStore } from "../receptionAi/store";
import { WhatsappError } from "./service";
import { metaSignupDeps, whatsappService } from "./runtime";
import { WhatsappNotInstalled } from "./store";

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
  sendTemplate: staff
    .input(z.object({ id, name: z.string().min(1).max(512), language: z.string().min(2).max(15), params: z.array(z.string().max(L.templateParamMax + 50)).max(L.templateParamsMax) }))
    .mutation(({ ctx, input }) => handle(() => svc().sendTemplate(input.id, { name: input.name, language: input.language, params: input.params }, ctx.user.id))),
  // Pedir una sugerencia consume IA (y la registra): es una operación de escritura, bloqueada en solo lectura
  suggest: staff.input(z.object({ id })).mutation(({ ctx, input }) => handle(() => svc().suggest(input.id, ctx.user.id))),
  // ── Base de conocimiento de la empresa (la misma que usa Reception AI): editable también con whatsapp-ai ──
  knowledge: admin.query(() => handle(() => new TenantDbReceptionStore().knowledge(true))),
  addKnowledge: admin.input(knowledgeInput).mutation(({ ctx, input }) => handle(async () => ({ id: await receptionService().addKnowledge(input, ctx.user.id) }))),
  updateKnowledge: admin.input(knowledgeInput.extend({ id })).mutation(({ input }) => handle(() => receptionService().updateKnowledge(input.id, input))),
  archiveKnowledge: admin.input(z.object({ id, archived: z.boolean() })).mutation(({ input }) => handle(() => receptionService().archiveKnowledge(input.id, input.archived))),
  aiLog: staff.input(z.object({ limit: z.number().int().min(1).max(200).default(50) }).optional()).query(({ input }) => handle(() => svc().aiLog(input?.limit ?? 50))),
});

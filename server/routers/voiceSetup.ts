/**
 * voiceSetup.ts — puesta en marcha de «Llamadas IA» (Elephant Voice, capacidad `voice-ai`, ver routeGuard; se comprueba
 * también aquí: sin licencia, 403; en solo lectura, solo consultas). Solo administración. La lógica está en
 * server/voiceSetup.ts.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { adminProcedure, router } from "../_core/trpc";
import { checkConnectLicence } from "../_core/capabilities/setupAccess";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { VOICE_CAPABILITY } from "../../shared/voiceSetup";
import { mintWebTestToken } from "../voiceWebTest";
import { applyAssistantForTenant, eleaPreviewFor, isEleaTenant, voiceTransferStatus } from "../voiceElea";
import { readReceptionProfile, saveReceptionProfile, ProfileNotInstalled } from "../receptionProfile";
import { sanitizeProfile, VOICE_CATALOG } from "../../shared/receptionProfile";
import { eleaPhoneProvision, eleaPhoneSet, eleaPhoneStatus } from "../voiceElaPhone";
import { zadarmaVapiReadiness } from "../voiceZadarmaAdapter";
import { aiResultForCommercialCall, confirmLink, eleaActivity, listUnreconciled, reconcilePending } from "../voiceCallLinkDb";
import { LinkError } from "../voiceCallLink";
import { defaultDestinationFor, planZadarmaRoute } from "../voiceZadarmaRoute";
import { receptionOverview } from "../voiceReceptionStates";
import { connectVoice, defaultVoiceSetupDeps, disconnectVoice, getVoiceSetup, listVoiceResources, saveVoiceKey, verifyVoice, VoiceSetupError } from "../voiceSetup";

function mapError(e: unknown): never {
  if (e instanceof VoiceSetupError) throw new TRPCError({ code: e.code, message: e.message });
  throw e;
}

const admin = adminProcedure.use(async ({ type, path, next }) => {
  const d = await checkConnectLicence(VOICE_CAPABILITY, { type, path });
  if (!d.allowed) throw new TRPCError({ code: "FORBIDDEN", message: d.reason || "Llamadas IA no está incluida en tu plan" });
  return next();
});

const vapiId = z.string().min(8).max(80).regex(/^[A-Za-z0-9-]+$/);

export const voiceSetupRouter = router({
  status: admin.query(async () => getVoiceSetup(await defaultVoiceSetupDeps()).catch(mapError)),
  resources: admin.query(async () => listVoiceResources(await defaultVoiceSetupDeps()).catch(mapError)),
  /** Estado funcional de Elephant Reception AI con evidencia real (solo lectura: lee el asistente en Vapi, no escribe nada). */
  receptionStates: admin.query(async () => receptionOverview(await defaultVoiceSetupDeps()).catch(mapError)),
  verify: admin.query(async () => verifyVoice(await defaultVoiceSetupDeps()).catch(mapError)),

  saveKey: admin
    .input(z.object({ apiKey: z.string().max(600) }))
    .mutation(async ({ ctx, input }) => saveVoiceKey(await defaultVoiceSetupDeps(), input.apiKey, { id: ctx.user.id }).catch(mapError)),
  connect: admin
    .input(z.object({ assistantId: vapiId, phoneNumberId: vapiId, replaceExisting: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      const assignNumber = (await getCapabilityAccess().check(VOICE_CAPABILITY, { write: true })).allowed;
      return connectVoice(await defaultVoiceSetupDeps(), input, { id: ctx.user.id }, { assignNumber }).catch(mapError);
    }),
  /** «Probar mi asistente»: token de vida corta para el SDK web (la clave privada no sale del servidor). */
  webToken: admin.mutation(async ({ ctx }) => {
    const req: any = ctx.req;
    const origin = (req?.headers?.origin as string | undefined) || (req?.headers?.host ? `https://${req.headers.host}` : null);
    return mintWebTestToken(await defaultVoiceSetupDeps(), origin, { id: ctx.user.id }).catch(mapError);
  }),
  /** Vista previa del asistente piloto (sin llamar a Vapi). */
  eleaPreview: admin.query(async () => { try { return await eleaPreviewFor(await defaultVoiceSetupDeps()); } catch (e) { return mapError(e); } }),
  /** Perfil de la recepcionista de la empresa (personalización) y voces reales disponibles. Solo lectura. */
  profileGet: admin.query(async () => ({
    ...(await readReceptionProfile()), voices: VOICE_CATALOG,
    // big-elephant: Elea se personaliza en «Recepcionista IA»; este perfil no llega a su voz
    managedInReception: isEleaTenant((await defaultVoiceSetupDeps()).tenantId()),
  })),
  /** Guarda el perfil de la empresa en curso (no toca Vapi: aplicar los cambios al asistente es una acción aparte y explícita). */
  profileSave: admin
    .input(z.record(z.string(), z.unknown()))
    .mutation(async ({ ctx, input }) => {
      try { return { profile: await saveReceptionProfile(sanitizeProfile(input as any), ctx.user.id) }; }
      catch (e) { if (e instanceof ProfileNotInstalled) throw new TRPCError({ code: "PRECONDITION_FAILED", message: e.message }); throw e; }
    }),
  /** Crea/actualiza a Elea en la cuenta de Vapi de la empresa (escritura externa: solo con confirmación expresa). */
  eleaApply: admin
    .input(z.object({ confirm: z.literal(true), voiceTransfer: z.union([z.boolean(), z.enum(["100", "101"]), z.string().regex(/^dtmf:(consulta|directa):1\d\d$/)]).optional() }))
    .mutation(async ({ ctx, input }) => applyAssistantForTenant(await defaultVoiceSetupDeps(), { id: ctx.user.id }, {}, input.voiceTransfer).catch(mapError)),
  /** Número al que la voz podría pasar llamadas y si ya se aceptó (consentimiento aparte del chat). Solo lectura. */
  voiceTransfer: admin.query(async () => voiceTransferStatus(await defaultVoiceSetupDeps()).catch(mapError)),
  /** Atención telefónica de Elea (destino SIP de Vapi + interruptor); la centralita la gestiona Elephant Phone. */
  eleaPhoneStatus: admin.query(async () => eleaPhoneStatus(await defaultVoiceSetupDeps()).catch(mapError)),
  /** Estado real de Elea para Phone y para la pantalla: configurada / disponible / atendiendo / probada + actividad. Solo lectura. */
  eleaOverview: admin.query(async () => {
    const st = await eleaPhoneStatus(await defaultVoiceSetupDeps()).catch(mapError);
    const act = await eleaActivity().catch(() => null);
    // Nivel SIP con evidencia de SOLO LECTURA. Lo que aquí no se puede leer (desvío real de la 103, titularidad del número, prueba real) queda
    // sin acreditar, así que el nivel nunca pasa de «configuración de proveedores pendiente» hasta que esas comprobaciones existan.
    const sipReadiness = zadarmaVapiReadiness({ vapiResourceFound: st.provisioned && !st.error, vapiAssistantLinked: st.enabled, vapiWebhookConfigured: st.ready });
    return { ...st, sipReadiness, configured: st.ready, available: st.ready && st.provisioned && !st.error, servingPublic: st.enabled, webTested: act?.webTested ?? false, phoneTested: act?.phoneTested ?? false, activity: act };
  }),
  /** Plan del desvío de Zadarma hacia Vapi para un número de la empresa (solo lectura, no envía nada). Sin titularidad comprobada, sin destino. */
  zadarmaRoutePlan: admin
    .input(z.object({ virtualNumber: z.string().min(5).max(24), condition: z.enum(["always", "noanswer"]).default("always") }))
    .query(async ({ input }) => planZadarmaRoute(input.virtualNumber, { destinationFor: defaultDestinationFor }, input.condition)),
  /** Resultado de IA de una llamada comercial (solo si el vínculo es firme: por identificador, nunca por proximidad). */
  aiResultForCall: admin.input(z.object({ pbxCallId: z.string().min(6).max(64) })).query(async ({ input }) => aiResultForCommercialCall(input.pbxCallId)),
  unreconciled: admin.query(async () => { await reconcilePending().catch(() => undefined); return listUnreconciled(); }),
  confirmLink: admin
    .input(z.object({ vapiCallId: z.string().min(8).max(128), pbxCallId: z.string().min(6).max(64) }))
    .mutation(async ({ input }) => { await confirmLink(input.vapiCallId, input.pbxCallId).catch((e) => { if (e instanceof LinkError) throw new TRPCError({ code: e.code, message: e.message }); throw e; }); return { ok: true as const }; }),
  eleaPhoneProvision: admin
    .input(z.object({ confirm: z.literal(true) }))
    .mutation(async ({ ctx }) => eleaPhoneProvision(await defaultVoiceSetupDeps(), { id: ctx.user.id }).catch(mapError)),
  eleaPhoneSet: admin
    .input(z.object({ enabled: z.boolean(), use: z.literal("native").optional() }))
    .mutation(async ({ ctx, input }) => {
      // Encender exige el módulo operativo (no basta «pendiente de configuración»); apagar se puede siempre
      if (input.enabled && !(await getCapabilityAccess().check(VOICE_CAPABILITY, { write: true })).allowed) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "El módulo aún está pendiente de configuración: márcalo como operativo en Mi Big Elephant antes de encender la atención telefónica." });
      }
      return eleaPhoneSet(await defaultVoiceSetupDeps(), input.enabled, { id: ctx.user.id }, undefined, input.use).catch(mapError);
    }),
  disconnect: admin.mutation(async ({ ctx }) => disconnectVoice(await defaultVoiceSetupDeps(), { id: ctx.user.id }).catch(mapError)),
});

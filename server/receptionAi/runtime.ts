/**
 * Ensamblado de Elephant Reception AI en el proceso: almacén en la BD de la empresa en curso, catálogo y reservas del
 * Core, alta de leads del CRM, IA central del Core (`invokeLLM`: consumo medido y limitado por empresa), la credencial
 * `vapi` de la bóveda DE LA EMPRESA, las URL públicas de su dominio y la licencia `reception-ai`.
 */
import { dtmfKeys, parseDtmfTransfer } from "../voiceDtmfTransfer";
import crypto from "node:crypto";
import { getCapabilityAccess } from "../_core/capabilities/access";
import { getVault } from "../_core/credentials/runtime";
import { meteredFetch } from "../_core/externalMetering";
import { invokeLLM } from "../_core/llm";
import { publicBaseUrl } from "../_core/productIdentity";
import { sessionSecret } from "../_core/sessionSecret";
import { secureEqual } from "../_core/signedLinks";
import { getTenantIdOrDefault, isMultiTenant } from "../_core/tenant";
import { createLead, getLeadMessage } from "../db";
import { legacyPool } from "../_core/legacyDb";
import { claimWebhookEvent, completeWebhookClaim, releaseWebhookClaim, webhookClaimKey } from "../webhookClaim";
import { companyName } from "../tenantBrand";
import { RECEPTION_CAPABILITY } from "../../shared/receptionAi";
import { receptionKnowledgeBlockOrNull } from "../knowledge/adapters/reception";
import { knowledgeFlags } from "../knowledge/flags";
import { knowledgeService } from "../knowledge/runtime";
import { isEleaTenant } from "../voiceElea";
import { publishedCatalog, slotsAndBookings } from "./catalog";
import { ReceptionService, type LlmMessage } from "./service";
import { TenantDbReceptionStore } from "./store";

export const RECEPTION_TOOLS_PATH = "/api/vapi/reception/tools";
export const VAPI_WEBHOOK_PATH = "/api/vapi/webhook";
/** Enlace del chat: `/recepcion/<clave>`; la clave es la firma de la empresa y de la versión del enlace. */
export const CHAT_KEY_RE = /^[A-Za-z0-9_-]{32}$/;
/** Tope de tokens de salida de cada respuesta de la recepcionista (el texto se recorta además a 2000 caracteres). */
export const RECEPTION_MAX_TOKENS = 600;

const store = new TenantDbReceptionStore();
const url = (path: string) => `${publicBaseUrl().replace(/\/+$/, "")}${path}`;

function chatKey(version: number, tenantId: string = getTenantIdOrDefault()): string {
  const secret = sessionSecret();
  if (!secret) return "";
  return crypto.createHmac("sha256", secret).update(`reception-chat:${tenantId}:${version}`).digest("base64url").slice(0, 32);
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p: any) => (p?.type === "text" ? String(p.text ?? "") : "")).join("");
  return "";
}

/** ¿Licencia `reception-ai` en la empresa en curso? (`write`: activa; si no, también en solo lectura). */
export async function receptionLicensed(write: boolean, o: { setup?: boolean } = {}): Promise<boolean> {
  if (!isMultiTenant()) return false;
  try {
    return (await getCapabilityAccess().check(RECEPTION_CAPABILITY, { write, setup: o.setup })).allowed;
  } catch {
    return false;
  }
}

export function receptionService(): ReceptionService {
  return new ReceptionService({
    store,
    behaviourGuide: async (a, strict) => (await import("../knowledge/guideRuntime")).activeGuide(a, strict),
    companyName,
    dtmfKeys: async () => {
      const t = parseDtmfTransfer((await getVault().resolve("vapi")).setupVoiceTransfer);
      return t ? dtmfKeys(t) : null;
    },
    connectedAssistant: async () => {
      const v = await getVault().resolve("vapi");
      if (!v.setupAssistantId) return null;
      return { id: v.setupAssistantId, name: v.setupAssistantName || null, ownInstructions: isEleaTenant(getTenantIdOrDefault()) };
    },
    // Titularidad de Phone (solo lectura): un destino de transferencia que sea un número propio volvería a la asistente.
    // Elephant Knowledge por voz: la empresa sale del contexto; el asistente solo se acepta si es de ESTA empresa. Bandera `voice_tool` por empresa (apagada por defecto).
    voiceKnowledge: {
      enabled: async () => (await knowledgeFlags(getTenantIdOrDefault())).voice_tool === true,
      answer: async (assistantId, args) => {
        const [{ runVoiceKnowledgeTool }, { defaultVoiceToolWiring }] = await Promise.all([import("../knowledge/adapters/voiceTool"), import("../voiceKnowledgeTool")]);
        const w = await defaultVoiceToolWiring();
        return runVoiceKnowledgeTool({ assistantId, args }, { flags: w.flags, resolveTenant: w.resolveTenant });
      },
    },
    ownNumbers: async () => {
      try {
        const { TenantDbZadarmaStore } = await import("../zadarma/store");
        return (await new TenantDbZadarmaStore().numbers()).filter((n) => n.status === "active" || n.status === "suspended").map((n) => n.e164);
      } catch (e) {
        if ((e as Error)?.name === "ZadarmaNotInstalled") return [];
        throw e; // sin poder comprobarlo, el número entrante no se guarda
      }
    },
    tariffs: async (query) => {
      const { liveTariffs, tariffAnswer } = await import("../knowledge/commercial");
      return tariffAnswer(await liveTariffs(), query, 1200);
    },
    // Elephant Knowledge: solo si la bandera de ESTA empresa esta encendida; si no, null y el prompt no cambia.
    knowledgeBlock: (p, channel) => receptionKnowledgeBlockOrNull(p, { flags: knowledgeFlags, tenant: getTenantIdOrDefault(), service: knowledgeService, channel: channel === "voice" ? "voice" : "web_chat" }),
    // Perfil propio de la empresa (0117): si aún no ha guardado nada (o la tabla no existe), el asistente sincronizado es el histórico.
    profile: async () => { const { readReceptionProfile } = await import("../receptionProfile"); const r = await readReceptionProfile(); return { saved: r.saved, profile: r.profile }; },
    catalog: () => publishedCatalog(),
    slots: slotsAndBookings,
    // La misma clave que usa el webhook de Vapi al crear su solicitud: una sola por llamada
    callLead: {
      claim: (id) => claimWebhookEvent(legacyPool(), webhookClaimKey("vapi-lead", id)),
      release: (id) => releaseWebhookClaim(legacyPool(), webhookClaimKey("vapi-lead", id)),
      complete: (id, leadId) => completeWebhookClaim(legacyPool(), webhookClaimKey("vapi-lead", id), { leadId }),
    },
    createLead: async (l) => {
      const r = await createLead({ ...l });
      return typeof r === "number" ? r : r.id;
    },
    leadRequest: async (leadId) => getLeadMessage(leadId),
    crmAvailable: async () => !isMultiTenant() || (await getCapabilityAccess().check("crm-leads", { write: false })).allowed,
    llm: async (messages: LlmMessage[]) => {
      // Respuestas breves de recepción: tope de salida acotado
      const res = await invokeLLM({ messages, maxTokens: RECEPTION_MAX_TOKENS });
      return textOf(res.choices?.[0]?.message?.content).trim();
    },
    backup: async (live) => (await import("../voicePreserve")).saveAssistantBackup(live),
    voiceChoice: async () => (await import("../voiceChoice")).readVoiceChoice(),
    vapi: {
      credentials: async () => {
        const c = await getVault().resolve("vapi");
        return { apiKey: c.apiKey || null, webhookSecret: c.webhookSecret || null };
      },
      fetch: (u, init) => meteredFetch("vapi", u, init, { endpoint: "assistant.upsert" }),
      beforeCall: async () => (await import("../trialRestrictions")).assertIntegrationAllowed("vapi"),
    },
    urls: { tools: () => url(RECEPTION_TOOLS_PATH), webhook: () => url(VAPI_WEBHOOK_PATH), chat: (key) => url(`/recepcion/${key}`) },
    chatKeys: {
      sign: (v) => chatKey(v),
      verify: (key, v) => {
        const expected = chatKey(v);
        return !!expected && CHAT_KEY_RE.test(key) && secureEqual(key, expected);
      },
    },
  });
}

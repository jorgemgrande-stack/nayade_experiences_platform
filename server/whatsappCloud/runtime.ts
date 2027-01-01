/**
 * Ensamblado de Elephant WhatsApp AI en el proceso: almacén en la BD de la empresa en curso, la credencial
 * `whatsapp_cloud` de la bóveda DE LA EMPRESA, la IA central del Core (`invokeLLM`: consumo medido y limitado por
 * empresa), la base de conocimiento y el catálogo publicado que ya usa Reception AI (solo lectura), el cupo diario
 * atómico de reception_ai_cupos (tipo `whatsapp_auto`), la URL pública de su dominio y la licencia `whatsapp-ai`.
 */
import { getCapabilityAccess } from "../_core/capabilities/access";
import { getVault } from "../_core/credentials/runtime";
import { invokeLLM, type JsonSchema } from "../_core/llm";
import { notifyOwner } from "../_core/notification";
import { opsLog } from "../_core/ops/log";
import { getTenantDatabase } from "../_core/dbRegistry";
import { sql } from "drizzle-orm";
import { publicBaseUrl } from "../_core/productIdentity";
import { getTenantIdOrDefault, isMultiTenant } from "../_core/tenant";
import { companyName } from "../tenantBrand";
import { buildKnowledgeBlock } from "../../shared/receptionAi";
import { sendEmail } from "../mailer";
import { HANDOFF_REASON_LABELS, parseHandoffEmails, WHATSAPP_CAPABILITY, WHATSAPP_INBOX_PATH, WHATSAPP_PROVIDER, WHATSAPP_WEBHOOK_PATH } from "../../shared/whatsappCloud";
import { publishedCatalog } from "../receptionAi/catalog";
import { ReceptionNotInstalled, TenantDbReceptionStore } from "../receptionAi/store";
import { aiCreditStatus } from "../ai/credits";
import { disconnectWhatsapp, type DisconnectDeps } from "./disconnect";
import type { PrivacyDeps } from "./privacy";
import { collectWhatsappHealthInput, evaluateWhatsappHealth, type WhatsappHealthView } from "./health";
import type { LifecycleDeps } from "./licenceLifecycle";
import type { GraphFetch } from "./graph";
import { metaPlatform, withPlatformSecret, type MetaPlatform, type SignupDeps } from "./metaSignup";
import { AI_DECISION_SCHEMA } from "./aiDecision";
import { WhatsappService, type LlmMessage } from "./service";
import { knowledgeFlags } from "../knowledge/flags";
import { knowledgeService } from "../knowledge/runtime";
import { whatsappKnowledgeResult } from "../knowledge/adapters/whatsapp";
import { readWhatsappExcluded } from "../knowledge/whatsappExclusions";
import type { KnowledgeResult } from "../../shared/knowledge";
import { TenantDbWhatsappStore } from "./store";
import { WhatsappMedia, defaultMediaDeps } from "./media";

/** Tope de tokens de salida de cada respuesta de WhatsApp (el texto se recorta además a 4096 caracteres). */
export const WHATSAPP_MAX_TOKENS = 400;

const store = new TenantDbWhatsappStore();
const reception = new TenantDbReceptionStore();

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p: any) => (p?.type === "text" ? String(p.text ?? "") : "")).join("");
  return "";
}

/** ¿Licencia `whatsapp-ai` en la empresa en curso? (`write`: activa; si no, también en solo lectura). */
export async function whatsappLicensed(write: boolean, o: { setup?: boolean } = {}): Promise<boolean> {
  if (!isMultiTenant()) return false;
  try {
    return (await getCapabilityAccess().check(WHATSAPP_CAPABILITY, { write, setup: o.setup })).allowed;
  } catch {
    return false;
  }
}

export async function whatsappCredentials(): Promise<Record<string, string>> {
  try {
    return withPlatformSecret(await getVault().resolve(WHATSAPP_PROVIDER));
  } catch {
    return {};
  }
}

/** Conocimiento de la empresa: el de su recepcionista (Reception AI) con el catálogo publicado si lo incluye. */
async function knowledge(): Promise<string> {
  try {
    const settings = await reception.settings();
    const excluded = new Set(await readWhatsappExcluded());
    const [all, catalog] = await Promise.all([reception.knowledge(false), settings.includeCatalog ? publishedCatalog().catch(() => []) : Promise.resolve([])]);
    const items = all.filter((i) => !excluded.has(i.id));
    return buildKnowledgeBlock({ companyName: companyName(), settings, items, catalog });
  } catch (e) {
    // WhatsApp AI no exige Reception AI instalada: sin sus tablas no hay conocimiento heredado (estado «vacío»), no un fallo técnico.
    if (e instanceof ReceptionNotInstalled) return "";
    throw e;
  }
}

/** Cupo diario de respuestas automáticas. Sin las tablas de Reception AI no se concede cupo (nunca hay envío automático sin cupo); la atención manual no se ve afectada. */
export const whatsappQuota = {
  reserve: async (day: string, limit: number) => {
    try {
      return await reception.reserveDaily("whatsapp_auto", day, limit);
    } catch (e) {
      if (e instanceof ReceptionNotInstalled) return false;
      throw e;
    }
  },
  release: async (day: string) => {
    try {
      await reception.releaseDaily("whatsapp_auto", day);
    } catch (e) {
      if (!(e instanceof ReceptionNotInstalled)) throw e;
    }
  },
};

/**
 * Contrato nuevo de Elephant Knowledge para WhatsApp AI (estado explícito). Con la bandera ES_KNOWLEDGE_WHATSAPP apagada
 * (por defecto) devuelve el bloque histórico de `knowledge()` envuelto; con ella encendida usa el servicio común.
 * Si Knowledge falla devuelve estado `error` sin bloque: la bandeja no se cae. Hasta que service.ts lo adopte,
 * `knowledge()` sigue siendo lo que consume el servicio.
 */
export function knowledgeResult(query: string, opts: { lang?: string | null } = {}): Promise<KnowledgeResult> {
  return whatsappKnowledgeResult({ flags: knowledgeFlags, tenant: getTenantIdOrDefault(), legacy: knowledge, service: knowledgeService }, query, opts);
}

const realFetch: GraphFetch = (url, init) => globalThis.fetch(url, init as RequestInit) as unknown as ReturnType<GraphFetch>;
const webhookUrl = () => `${publicBaseUrl().replace(/\/+$/, "")}${WHATSAPP_WEBHOOK_PATH}`;

/** «Conectar con Meta» en la empresa en curso. */
export function metaSignupDeps(platform: MetaPlatform, actor: number, o: { fetch?: GraphFetch } = {}): SignupDeps {
  return {
    platform,
    fetch: o.fetch ?? realFetch,
    credentials: whatsappCredentials,
    save: async (values) => {
      await getVault().save(WHATSAPP_PROVIDER, values, `user:${actor}`);
    },
    webhookUrl,
    activity: (phoneNumberId) => store.activity(phoneNumberId),
    pauseAutoReplies: async () => {
      const { updatedAt: _, ...s } = await store.settings();
      if (s.aiMode === "auto") await store.saveSettings({ ...s, aiMode: "off" }, actor);
    },
  };
}

/** «Quitar datos» en la empresa en curso. */
export function disconnectDeps(o: { fetch?: GraphFetch } = {}): DisconnectDeps {
  return {
    platformAppId: metaPlatform()?.appId ?? null,
    fetch: o.fetch ?? realFetch,
    credentials: () => getVault().resolve(WHATSAPP_PROVIDER),
    webhookUrl,
    clear: () => getVault().clear(WHATSAPP_PROVIDER),
  };
}

/** Ciclo de vida según la licencia en la empresa en curso (lo usa el job `whatsapp-licence`). */
export function lifecycleDeps(o: { fetch?: GraphFetch; now?: () => number } = {}): LifecycleDeps {
  const vault = () => getVault();
  return {
    now: o.now ?? Date.now,
    licence: () => getCapabilityAccess().check(WHATSAPP_CAPABILITY, { write: false }),
    credentials: () => vault().resolve(WHATSAPP_PROVIDER),
    mark: async (values) => {
      await vault().save(WHATSAPP_PROVIDER, values, "system:whatsapp-licence");
    },
    // Misma desconexión que «Quitar datos», pero sin borrar la conexión: así se puede recuperar al reactivarse la licencia
    unsubscribe: async () => {
      const r = await disconnectWhatsapp({ ...disconnectDeps(o), clear: async () => undefined });
      return { ok: r.ok };
    },
    resubscribe: async () => {
      await whatsappService(o).setup({ subscribe: true });
    },
    pauseAi: async () => {
      const { updatedAt: _, ...s } = await store.settings();
      if (s.aiMode !== "off") await store.saveSettings({ ...s, aiMode: "off" }, 0);
    },
    purge: () => getVault().clear(WHATSAPP_PROVIDER),
    log: (event, data) => opsLog("info", "WhatsappLicence", event, data),
  };
}

/** Adjuntos de la empresa en curso: su almacenamiento de objetos, el antivirus del entorno (si está) y ningún acceso de la IA. */
export const whatsappMedia = () => new WhatsappMedia(defaultMediaDeps());

export function whatsappService(o: { fetch?: GraphFetch } = {}): WhatsappService {
  return new WhatsappService({
    store,
    media: whatsappMedia(),
    credentials: whatsappCredentials,
    fetch: o.fetch ?? realFetch,
    llm: async (messages: LlmMessage[], o?: { structured: "decision" }) => {
      const res = await invokeLLM({ messages, maxTokens: WHATSAPP_MAX_TOKENS, ...(o?.structured === "decision" ? { responseFormat: { type: "json_schema" as const, json_schema: AI_DECISION_SCHEMA as unknown as JsonSchema } } : {}) });
      return textOf(res.choices?.[0]?.message?.content).trim();
    },
    knowledge,
    behaviourGuide: async () => (await import("../knowledge/guideRuntime")).activeGuide("whatsapp"),
    // Lectura con estado de Elephant Knowledge. Con ES_KNOWLEDGE_WHATSAPP apagada devuelve el bloque histórico (mismo texto) como `ok`.
    knowledgeReading: (query: string) => knowledgeResult(query),
    companyName,
    quota: whatsappQuota,
    webhookUrl,
    notifyTeam: async ({ reason }) => {
      const title = "WhatsApp: una conversación espera a una persona";
      const content = `${HANDOFF_REASON_LABELS[reason]}\nLa IA queda en pausa en esa conversación hasta que alguien la reactive.\nÁbrela en la bandeja: ${publicBaseUrl().replace(/\/+$/, "")}${WHATSAPP_INBOX_PATH}`;
      // Propietario y destinatarios de la empresa: el fallo de uno no impide los demás
      const owner = await notifyOwner({ title, content });
      const extra = parseHandoffEmails((await whatsappCredentials().catch(() => ({}) as Record<string, string>)).handoffEmails ?? "") ?? [];
      const sent = await Promise.all(extra.map((to) => sendEmail({ to, subject: title, html: `<p>${content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</p>`, text: content, category: "operational" }).catch(() => false)));
      return owner || sent.some(Boolean);
    },
  });
}

/** Salud de WhatsApp IA de la empresa en curso para la supervisión central (solo lectura, sin secretos). null si no se puede leer. */
export async function whatsappHealthSnapshot(): Promise<WhatsappHealthView | null> {
  if (!isMultiTenant()) return null;
  const input = await collectWhatsappHealthInput({
    now: Date.now(),
    vault: whatsappCredentials,
    licence: () => getCapabilityAccess().check(WHATSAPP_CAPABILITY, { write: false }),
    credits: async () => {
      const s = await aiCreditStatus();
      return s ? { used: s.used, limit: s.limit, source: s.source } : null;
    },
  });
  return input ? evaluateWhatsappHealth(input) : null;
}

/** Dependencias de privacidad de la empresa en curso (eliminación, exportación y retención). La auditoría no lleva datos personales. */
export function privacyDeps(): PrivacyDeps & { store: TenantDbWhatsappStore } {
  // Eliminar o caducar una conversación borra también los archivos de sus mensajes (antes que las filas, que dicen cuáles son)
  const media = whatsappMedia();
  const withMedia = Object.create(store) as TenantDbWhatsappStore;
  withMedia.deleteConversation = async (id: number) => {
    await media.purge(await store.messages(id, 100_000)).catch(() => undefined);
    return store.deleteConversation(id);
  };
  return {
    store: withMedia,
    now: () => Date.now(),
    credentials: whatsappCredentials,
    audit: async (e) => {
      const db = await getTenantDatabase().catch(() => null);
      if (!db) return;
      await db
        .execute(sql`INSERT INTO integration_events (provider, kind, outcome, message, actor) VALUES (${WHATSAPP_PROVIDER}, 'privacy', ${e.outcome}, ${e.message.slice(0, 300)}, ${e.actor.slice(0, 100)})`)
        .catch(() => undefined);
      opsLog("info", "WhatsappPrivacy", "audit", { outcome: e.outcome });
    },
  };
}

/** Datos de un contacto para atender una solicitud de acceso (derecho de acceso/portabilidad). */
export async function exportConversationData(id: number) {
  const c = await store.conversation(id);
  if (!c) return null;
  const [messages, aiLog] = await Promise.all([store.messages(id, 5000), store.aiLog({ conversationId: id, limit: 5000 })]);
  // Los archivos no van en el JSON: solo su descripción (tipo, tamaño y nombre); se descargan desde la conversación
  const attachments = await whatsappMedia().viewsFor(messages).catch(() => []);
  return { exportedAt: new Date().toISOString(), conversation: c, messages, attachments, aiLog };
}

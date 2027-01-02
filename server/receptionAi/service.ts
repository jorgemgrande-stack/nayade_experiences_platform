/**
 * Elephant Reception AI — casos de uso, con todas sus dependencias inyectadas (pruebas sin BD, sin Vapi y sin IA).
 *
 *  - Configuración y base de conocimiento de la recepcionista de la empresa.
 *  - Voz: genera la configuración del asistente y la sincroniza con la cuenta de Vapi DE LA EMPRESA (credencial `vapi`
 *    de su bóveda); atiende las herramientas que el asistente llama durante la llamada (disponibilidad orientativa,
 *    crear solicitud, ¿hay alguien del equipo?) y registra el informe final de cada llamada.
 *  - Texto: chat de la web de la empresa con la IA central del Core y el mismo conocimiento, con un máximo de respuestas
 *    al día que elige la empresa (reserva atómica por día natural de su zona horaria, además de la cuota de IA de la
 *    empresa en Resource Manager) y alta de la solicitud en el CRM con un formulario explícito, con un tope diario de
 *    solicitudes por empresa (la IA del chat no tiene herramientas).
 *  - Registro de conversaciones (llamadas y chats) con su resultado; el equipo puede corregirlo.
 */
import { guideBlock, type EvaluationReply } from "../../shared/knowledgeGuide";
import { discountFallback, unbackedOffer } from "../../shared/discountGuard";
import { dtmfKeysSent, hasMaskedValue, isTransferKeys } from "../voiceDtmfTransfer";
import crypto from "node:crypto";
import { effectiveVoice, type ReceptionProfile } from "../../shared/receptionProfile";
import { buildProfileBlock } from "../receptionProfile";
import { markSent, preserveLiveAssistant } from "../voicePreserve";
import { applyVoiceChoice, type VoiceChoice } from "../voiceChoice";
import { usableWebhookSecret } from "../_core/webhookSecret";
import { placeholderEmail } from "../../shared/placeholderEmail";
import {
  DEFAULT_TIMEZONE,
  RECEPTION_LIMITS,
  RECEPTION_MANUAL_OUTCOMES,
  VAPI_TOOL_NAMES,
  buildSystemPrompt,
  buildVapiAssistant,
  cleanText,
  defaultGreeting,
  describeAvailability,
  describeHours,
  isDay,
  isHumanHoursNow,
  isValidTimezone,
  knowledgeProblem,
  localClock,
  matchCatalog,
  customerNumber, normalizePhone,
  oneLine,
  aiNotAttended,
  outcomeFromCallReport,
  settingsProblem,
  sortHours,
  type CatalogEntry,
  type KnowledgeItem,
  type KnowledgeKind,
  type ReceptionChannel,
  type ReceptionOutcome,
  type ReceptionSettings,
  type SettingsInput,
  type SlotInfo,
} from "../../shared/receptionAi";
import { channelPhase, type ChannelPhase } from "../../shared/channelPhase";
import type { Conversation, ConversationFilter, ReceptionStore, StoredMessage } from "./store";
import { ReceptionNotInstalled } from "./store";
import { spokenEmail, spokenPhone } from "../../shared/spokenData";

export const VAPI_BASE_URL = "https://api.vapi.ai";

export class ReceptionError extends Error {
  constructor(
    public readonly code: "invalid_input" | "not_found" | "not_configured" | "unavailable",
    message: string,
  ) {
    super(message);
    this.name = "ReceptionError";
  }
}
const invalid = (m: string) => new ReceptionError("invalid_input", m);

export interface LeadInput {
  name: string;
  email: string;
  phone?: string;
  message: string;
  source: "recepcion_ia_voz" | "recepcion_ia_chat";
  preferredDate?: string;
  numberOfPersons?: number;
}

export type LlmMessage = { role: "system" | "user" | "assistant"; content: string };

/** Aplica el perfil de la empresa al cuerpo del asistente convencional: voz, despedida, nombre y bloque de personalización. */
export function applyProfileToAssistant(base: Record<string, unknown>, s: ReceptionSettings, p: ReceptionProfile, company: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  const model = (base.model ?? {}) as Record<string, unknown>;
  const messages = Array.isArray(model.messages) ? (model.messages as Array<Record<string, unknown>>) : [];
  out.model = { ...model, messages: messages.map((m, i) => (i === 0 && m.role === "system" ? { ...m, content: `${String(m.content ?? "")}\n\n${buildProfileBlock(p)}` } : m)) };
  if (p.voiceId) out.voice = { provider: "azure", voiceId: effectiveVoice(s.language, p.voiceId) };
  if (p.farewell) out.endCallMessage = p.farewell;
  const shown = oneLine(p.displayCompany ?? company);
  if (p.displayCompany && shown) out.name = `Recepción ${shown}`.slice(0, 40).trim();
  return out;
}

export interface ReceptionDeps {
  /** Guía de comportamiento aprobada y encendida para ese canal; null = ninguna. */
  behaviourGuide?: (assistant: "voice" | "web_chat", strict: boolean) => Promise<string | null>;
  store: ReceptionStore;
  companyName: () => string;
  /**
   * Asistente de la empresa ya conectado desde «Llamadas IA» (bóveda). Si existe y la recepcionista no tiene uno propio, se
   * reutiliza ese: aquí no se crea un segundo. `ownInstructions`: sus instrucciones no salen de esta pantalla.
   */
  /** Código de traspaso que la empresa ha elegido marcar, si tiene la transferencia por teclado. */
  dtmfKeys?: () => Promise<string | null>;
  connectedAssistant?: () => Promise<{ id: string; name: string | null; ownInstructions: boolean } | null>;
  /**
   * Reclamo «una solicitud por llamada», compartido con el webhook de Vapi (ambos crean leads). Sin él, uno en memoria.
   */
  callLead?: { claim: (callId: string) => Promise<boolean>; release: (callId: string) => Promise<void>; complete: (callId: string, leadId: number) => Promise<void> };
  /** Números propios de la empresa (Phone, solo lectura) para impedir transferencias que vuelvan a la asistente. Ausente: sin comprobación. */
  ownNumbers?: () => Promise<string[]>;
  /**
   * Elephant Knowledge por voz (`consultar_conocimiento`), tras la bandera `voice_tool` de ESTA empresa. `enabled` decide si el asistente
   * lo publica; `answer` recibe el `assistantId` de la llamada (nunca la empresa, que sale del contexto) y siempre devuelve un texto seguro.
   * Ausente: la herramienta no existe y el asistente es el histórico.
   */
  voiceKnowledge?: { enabled: () => Promise<boolean>; answer: (assistantId: string, args: unknown) => Promise<string> };
  catalog: () => Promise<CatalogEntry[]>;
  slots: (productId: number, date: string) => Promise<{ slots: SlotInfo[]; bookedBySlot: Map<number | null, number> }>;
  createLead: (l: LeadInput) => Promise<number>;
  /** Texto de la solicitud guardada (motivo, fecha, personas): se enseña en la conversación, haya o no CRM. */
  leadRequest?: (leadId: number) => Promise<string | null>;
  /** ¿La empresa puede abrir las solicitudes en el CRM? */
  crmAvailable?: () => Promise<boolean>;
  /** IA central del Core (consumo medido y limitado por empresa). Lanza si no está disponible o se agotó la cuota. */
  llm: (messages: LlmMessage[]) => Promise<string>;
  /** Tarifas vigentes que responden a lo que se pregunta en el chat (dato en vivo); "" si la pregunta no va de eso. */
  tariffs?: (query: string) => Promise<string>;
  vapi: {
    /** Credencial `vapi` de la bóveda de la empresa. */
    credentials: () => Promise<{ apiKey: string | null; webhookSecret: string | null }>;
    fetch: (url: string, init: RequestInit) => Promise<Response>;
    /** Restricciones del periodo de prueba antes de llamar a Vapi. */
    beforeCall?: () => Promise<void>;
  };
  urls: { tools: () => string; webhook: () => string; chat: (key: string) => string };
  chatKeys: { sign: (version: number) => string; verify: (key: string, version: number) => boolean };
  now?: () => Date;
  /**
   * Elephant Knowledge (opcional, tras bandera POR EMPRESA). Devuelve el bloque de conocimiento comun para el prompt o `null`
   * si la bandera de esta empresa esta apagada o no hay base comun utilizable. Ausente o `null`: salida historica intacta.
   */
  /**
   * Perfil propio de la empresa (voz, personalidad, mensajes y reglas). Ausente, o `null` si la empresa aún no ha guardado nada: el
   * asistente que se sincroniza es EXACTAMENTE el histórico (mismo cuerpo y mismo hash).
   */
  profile?: () => Promise<{ saved: boolean; profile: ReceptionProfile } | null>;
  /** Copia del asistente antes de actualizarlo; si no se puede guardar, no se actualiza. */
  backup?: (live: unknown) => Promise<void>;
  /** Voz y velocidad elegidas por la empresa en la pantalla de voz. */
  voiceChoice?: () => Promise<VoiceChoice>;
  knowledgeBlock?: (p: { companyName: string; settings: ReceptionSettings; items: readonly KnowledgeItem[]; catalog: readonly CatalogEntry[] }, channel: ReceptionChannel) => Promise<string | null>;
}

export type VoiceProblem = "apiKey" | "secret" | "disabled";

export interface VoiceStatus {
  hasApiKey: boolean;
  hasWebhookSecret: boolean;
  ready: boolean;
  assistantId: string | null;
  syncedAt: string | null;
  /** null: aún no se ha sincronizado nunca. */
  inSync: boolean | null;
  toolsUrl: string;
  webhookUrl: string;
  problems: string[];
  /** Las mismas incidencias como claves, para que el panel las traduzca. */
  problemKeys: VoiceProblem[];
  /** Asistente ya conectado en «Llamadas IA» que se reutiliza (solo si la recepcionista no tiene uno propio). */
  external: { name: string | null; ownInstructions: boolean } | null;
  /** Fase del canal de voz (contratado → … → activo/desactivado/con incidencias), igual para cualquier empresa. */
  phase: ChannelPhase;
}

export interface ChatView {
  companyName: string;
  assistantName: string;
  greeting: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  canLeaveData: boolean;
  allowInfo: boolean;
  allowCallback: boolean;
  humansNow: boolean;
  humanHours: string | null;
  phone: string | null;
  leadDone: boolean;
  turnsLeft: number;
}

const FALLBACK_REPLY = "Ahora mismo no puedo responder a eso. Si nos dejas tus datos en el formulario de abajo, el equipo te contestará.";
/** Al llegar al máximo diario de solicitudes desde el chat: sin crear nada en el CRM. */
/** Lo que puede usar el asistente conectado en «Llamadas IA» (la disponibilidad no se le publica). */
const CONNECTED_TOOLS: readonly string[] = [VAPI_TOOL_NAMES.humans, VAPI_TOOL_NAMES.knowledge, VAPI_TOOL_NAMES.request];
/** Una gestión fallida nunca se confirma al cliente. */
export const REQUEST_FAILED = "No se ha podido registrar la solicitud. Dile al cliente que NO ha quedado registrada y que puede volver a llamar o escribir por la web.";

export const LEADS_FULL_MESSAGE = "Hoy hemos recibido muchas solicitudes por el chat y no podemos registrar más. Por favor, contacta con nosotros por teléfono o correo electrónico y te atenderemos encantados.";
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

function parseArgs(v: unknown): Record<string, unknown> {
  if (v && typeof v === "object") return v as Record<string, unknown>;
  if (typeof v === "string") {
    try {
      const p = JSON.parse(v);
      return p && typeof p === "object" ? p : {};
    } catch {
      return {};
    }
  }
  return {};
}
const argStr = (a: Record<string, unknown>, k: string, max = 300) => cleanText(a[k], max, false);
/** Qué puede querer quien llama: cada intención distinta es una solicitud propia en el CRM. */
/**
 * Resultado de una llamada según su informe final. Si el análisis dice que pidió que le llamen, queda así aunque el
 * asistente no llegara a registrarlo (salvo que la llamada se pasara al equipo).
 */
function reportedOutcome(current: ReceptionOutcome, endedReason: string | null, durationSeconds: number | null, data: any): ReceptionOutcome {
  const outcome = outcomeFromCallReport(current, endedReason, durationSeconds);
  const asked = (data?.callbackRequested ?? data?.devolverLlamada ?? data?.callback) === true;
  // Con una solicitud ya creada el resultado se conserva aunque la llamada se transfiriera: se mira también el motivo de fin
  const passed = outcome === "derived" || /forward|transfer/i.test(endedReason ?? "") && !aiNotAttended((endedReason ?? "").toLowerCase(), durationSeconds);
  return asked && !passed ? "callback" : outcome;
}

const INTENTS: Record<string, { label: string; callback?: boolean }> = {
  informacion: { label: "Información" },
  presupuesto: { label: "Presupuesto" },
  demo: { label: "Demostración" },
  reserva: { label: "Reserva" },
  llamada: { label: "Devolver la llamada", callback: true },
  persona: { label: "Hablar con una persona", callback: true },
};

const READBACK = "Antes de registrar";

/** Lo que hay que repetir al cliente antes de registrar: el teléfono cifra a cifra y el correo letra a letra. */
const spokenFields = (nombre: string, phone: string, email: string | null): Array<[string, string]> => {
  const spell = (s: string) => [...s].map((c) => ({ "@": "arroba", ".": "punto", "-": "guion", _: "guion bajo" })[c] ?? c).join(" ");
  // Un número español se lee como lo dicta el cliente: sin el 34, que sonaba a cifras de más, y en grupos de tres
  const national = /^\+34\d{9}$/.test(phone) ? phone.slice(3) : null;
  const digits = national ? national.match(/\d{3}/g)!.map(spell).join(", ") : `más ${spell(phone.replace(/^\+/, ""))}`;
  const mail = email?.replace(/@(gmail|hotmail|outlook|yahoo|icloud)\.(com|es)$/, "");
  const domain = email && mail !== email ? ` arroba ${email.slice(mail!.length + 1).replace(".", " punto ")}` : "";
  return [["nombre", nombre], ["teléfono", digits], ...(mail ? [["correo", `${spell(mail)}${domain}`] as [string, string]] : [])];
};

/** Lo último que se le leyó al cliente de ese dato; null si nunca se le leyó. */
const lastRead = (prior: string[], label: string): string | null => {
  const re = new RegExp(`${label} (.*?)(?=; teléfono |; correo |\\. Cuando )`);
  for (let i = prior.length - 1; i >= 0; i--) {
    const value = prior[i].includes(`: ${READBACK}`) ? re.exec(prior[i])?.[1] : undefined;
    if (value !== undefined) return value;
  }
  return null;
};

/** Con el 34 delante y sin «+» también es un número español; lo que no forme un número completo no vale. */
const requestPhone = (raw: string | null): string | null => {
  const s = (raw ?? "").replace(/[\s.\-()]/g, "");
  const phone = normalizePhone(/^34[6789]\d{8}$/.test(s) ? `+${s}` : s);
  // Un número español tiene exactamente nueve cifras: «+34» con ocho está a medias
  return phone?.startsWith("+34") && !/^\+34[6789]\d{8}$/.test(phone) ? null : phone;
};

/** Un dato leído ya tres veces sin acuerdo no se vuelve a leer. */
const MAX_READS = 3;
const timesRead = (prior: string[], label: string): number => prior.filter((m) => m.includes(`: ${READBACK}`) && m.includes(`${label} `)).length;

/** Marca de una ficha cuyos datos se leyeron al cliente y no llegó a confirmar: nada de ello está registrado. */
const UNCONFIRMED = "DATOS SIN CONFIRMAR, solicitud no registrada.";

/** Los datos de contacto que dio el cliente, en el texto de la solicitud: si el CRM ya tiene ese lead, su ficha no cambia. */
const contactData = (name: string, phone: string | null, email: string | null): string =>
  ` · Datos de contacto: ${[name, phone, email].filter(Boolean).join(", ")}`;

/** Qué falta de un correo a medias: se pide solo esa parte, sin dar el dato por bueno. */
const missingEmailPart = (email: string): string => {
  const [local, domain, ...rest] = email.split("@");
  if (domain === undefined) return "falta la arroba y lo que va detrás";
  if (!local) return "falta lo que va antes de la arroba";
  if (!rest.length && !/\.[^.\s]{2,}$/.test(domain)) return "falta lo que va detrás de la arroba, con su terminación";
  return "no tiene forma de correo";
};

const argInt = (a: Record<string, unknown>, k: string) => {
  const n = Number(a[k]);
  return Number.isInteger(n) && n > 0 && n < 10_000 ? n : null;
};

export type ToolResults = { results: Array<{ toolCallId: string; result: string }> };

/** Llamadas a herramientas de una petición `tool-calls` de Vapi (como mucho 5). */
export function toolCallsOf(payload: any): Array<{ id: string; name: string; args: Record<string, unknown> }> {
  const msg = payload?.message ?? payload ?? {};
  const raw: any[] = Array.isArray(msg.toolCallList)
    ? msg.toolCallList
    : Array.isArray(msg.toolWithToolCallList)
      ? msg.toolWithToolCallList.map((t: any) => t?.toolCall).filter(Boolean)
      : [];
  return raw.slice(0, 5).map((tc) => ({ id: String(tc?.id ?? "").slice(0, 120), name: String(tc?.function?.name ?? tc?.name ?? ""), args: parseArgs(tc?.function?.arguments ?? tc?.arguments) }));
}

/** Misma respuesta para cualquier herramienta cuando la recepcionista no está disponible (sin licencia, apagada…). */
export function unavailableToolResults(payload: any): ToolResults {
  return { results: toolCallsOf(payload).map((c) => ({ toolCallId: c.id, result: "Esta función no está disponible ahora. Ofrece al cliente que vuelva a llamar más tarde." })) };
}

export class ReceptionService {
  private readonly now: () => Date;
  constructor(private readonly d: ReceptionDeps) {
    this.now = d.now ?? (() => new Date());
  }

  // ── Configuración y conocimiento ───────────────────────────────────────────────

  async overview() {
    const [settings, knowledge, catalog] = await Promise.all([this.d.store.settings(), this.d.store.knowledge(true), this.safeCatalog()]);
    return {
      settings,
      knowledge,
      catalog: catalog.map((c) => ({ id: c.id, title: c.title, priceFrom: c.priceFrom, currency: c.currency })),
      humansNow: isHumanHoursNow(settings.humanHours, this.now(), settings.timezone),
      chatUrl: this.d.urls.chat(this.d.chatKeys.sign(settings.chatKeyVersion)),
      defaultGreeting: defaultGreeting(settings, this.d.companyName()),
    };
  }

  async saveSettings(input: SettingsInput, actor: number | null): Promise<ReceptionSettings> {
    const s: SettingsInput = {
      enabled: !!input.enabled,
      assistantName: cleanText(input.assistantName, RECEPTION_LIMITS.assistantNameMax + 20, false) ?? "",
      language: input.language,
      tone: input.tone,
      greeting: cleanText(input.greeting, RECEPTION_LIMITS.greetingMax, false),
      businessSummary: cleanText(input.businessSummary, RECEPTION_LIMITS.businessSummaryMax),
      address: cleanText(input.address, RECEPTION_LIMITS.addressMax, false),
      openingHours: cleanText(input.openingHours, RECEPTION_LIMITS.openingHoursMax, false),
      humanHours: sortHours(input.humanHours ?? []),
      timezone: (input.timezone || "Europe/Madrid").trim(),
      includeCatalog: !!input.includeCatalog,
      transferEnabled: !!input.transferEnabled,
      transferNumber: input.transferNumber ? normalizePhone(input.transferNumber) ?? input.transferNumber.trim() : null,
      leadEnabled: !!input.leadEnabled,
      callbackEnabled: !!input.callbackEnabled,
      extraRules: cleanText(input.extraRules, RECEPTION_LIMITS.extraRulesMax),
      chatEnabled: !!input.chatEnabled,
      chatDailyLimit: Number(input.chatDailyLimit),
    };
    const problem = settingsProblem(s, await this.ownNumbersSafe());
    if (problem) throw invalid(problem);
    await this.d.store.saveSettings(s, actor);
    return this.d.store.settings();
  }

  async addKnowledge(k: { kind: KnowledgeKind; question: string; answer: string }, actor: number | null): Promise<number> {
    const item = this.cleanKnowledge(k);
    const all = await this.d.store.knowledge(false);
    if (all.length >= RECEPTION_LIMITS.knowledgeMax) throw invalid(`Como mucho ${RECEPTION_LIMITS.knowledgeMax} contenidos activos: archiva alguno antes de añadir otro.`);
    return this.d.store.addKnowledge({ ...item, sortOrder: all.length ? Math.max(...all.map((i) => i.sortOrder)) + 1 : 0 }, actor);
  }

  async updateKnowledge(id: number, k: { kind: KnowledgeKind; question: string; answer: string; sortOrder?: number }): Promise<void> {
    const item = this.cleanKnowledge(k);
    const current = (await this.d.store.knowledge(true)).find((i) => i.id === id);
    if (!current) throw new ReceptionError("not_found", "Ese contenido no existe.");
    await this.d.store.updateKnowledge(id, { ...item, sortOrder: k.sortOrder ?? current.sortOrder });
  }

  async archiveKnowledge(id: number, archived: boolean): Promise<void> {
    if (!archived && (await this.d.store.knowledge(false)).length >= RECEPTION_LIMITS.knowledgeMax) throw invalid(`Como mucho ${RECEPTION_LIMITS.knowledgeMax} contenidos activos.`);
    if (!(await this.d.store.archiveKnowledge(id, archived))) throw new ReceptionError("not_found", "Ese contenido no existe.");
  }

  private cleanKnowledge(k: { kind: KnowledgeKind; question: string; answer: string }) {
    const question = cleanText(k.question, RECEPTION_LIMITS.questionMax + 1, false) ?? "";
    const answer = cleanText(k.answer, RECEPTION_LIMITS.answerMax + 1) ?? "";
    const problem = knowledgeProblem({ kind: k.kind, question, answer });
    if (problem) throw invalid(problem);
    return { kind: k.kind, question, answer };
  }

  private async safeCatalog(): Promise<CatalogEntry[]> {
    try {
      return await this.d.catalog();
    } catch {
      return [];
    }
  }

  /** Prompt del chat: el de siempre más las tarifas que pida la pregunta, si la empresa comparte su catálogo. */
  private async chatPrompt(question: string, settings?: ReceptionSettings): Promise<{ prompt: string; published: string; held: string }> {
    const s = settings ?? (await this.d.store.settings());
    const out = { published: "" };
    const prompt = await this.promptFor("chat", s, false, out);
    const live = s.includeCatalog && this.d.tariffs ? await this.d.tariffs(question).catch(() => "") : "";
    return {
      prompt: live ? `${prompt}\n\n# Tarifas (parte del Conocimiento: dato en vivo que manda sobre cualquier importe anterior)\n${live}` : prompt,
      published: `${out.published}\n${live}`,
      held: discountFallback(s.language, s.leadEnabled || s.callbackEnabled),
    };
  }

  private async promptFor(channel: ReceptionChannel, settings?: ReceptionSettings, writing = false, out?: { published: string }): Promise<string> {
    const s = settings ?? (await this.d.store.settings());
    const [items, catalog] = await Promise.all([this.d.store.knowledge(false), s.includeCatalog ? this.safeCatalog() : Promise.resolve([])]);
    const companyName = this.d.companyName();
    let knowledgeBlock: string | undefined;
    if (this.d.knowledgeBlock) {
      try {
        knowledgeBlock = (await this.d.knowledgeBlock({ companyName, settings: s, items, catalog }, channel)) ?? undefined;
      } catch {
        knowledgeBlock = undefined; // Knowledge caido: el prompt no cambia
      }
    }
    const prompt = buildSystemPrompt({ channel, companyName, settings: s, items, catalog, humansNow: isHumanHoursNow(s.humanHours, this.now(), s.timezone), ...(knowledgeBlock !== undefined ? { knowledgeBlock } : {}) });
    // Solo la sección «Conocimiento»: ni las reglas, ni las indicaciones del negocio, ni la guía respaldan una oferta
    if (out) out.published = prompt.slice(prompt.indexOf("\n\n# Conocimiento\n"));
    // Al escribir en Vapi un fallo de lectura sube: publicar sin la guía la retiraría diciendo éxito. Al consultar, no rompe la pantalla
    const read = this.d.behaviourGuide?.(channel === "voice" ? "voice" : "web_chat", writing);
    const guide = (await read?.catch(() => {
      if (writing) throw new ReceptionError("unavailable", "No se ha podido leer la guía de comportamiento: no se ha cambiado nada en Vapi. Inténtalo de nuevo.");
      return null;
    })) ?? null;
    return guide ? `${prompt}\n\n${guideBlock(guide)}` : prompt;
  }

  previewPrompt(channel: ReceptionChannel) {
    return this.promptFor(channel);
  }

  /** Prueba del chat desde el panel: misma IA y mismo conocimiento; no guarda nada ni cuenta en el registro. */
  async tryChat(question: string): Promise<{ reply: string; ai: boolean }> {
    const q = cleanText(question, RECEPTION_LIMITS.chatMessageMax, true);
    if (!q) throw invalid("Escribe una pregunta.");
    try {
      const p = await this.chatPrompt(q);
      const reply = cleanText(await this.d.llm([{ role: "system", content: p.prompt }, { role: "user", content: q }]), 2000);
      // La prueba enseña lo mismo que vería el cliente
      if (reply && unbackedOffer(reply, p.published)) return { reply: p.held, ai: false };
      return reply ? { reply, ai: true } : { reply: FALLBACK_REPLY, ai: false };
    } catch (e) {
      throw new ReceptionError("unavailable", e instanceof Error && e.name === "AiUnavailableError" ? e.message : "La IA no ha podido responder ahora mismo. Inténtalo de nuevo en unos minutos.");
    }
  }

  /**
   * Evaluación de la guía desde el panel: el prompt del canal real con la guía indicada en lugar de la encendida, y la
   * conversación de prueba. El último turno es del cliente. Solo lectura: no guarda nada, no consume cupo y no toca Vapi.
   * `instructions`: texto de sistema ya construido (voz del asistente conectado en «Llamadas IA»).
   */
  async evaluationReply(channel: ReceptionChannel, turns: ReadonlyArray<{ role: "customer" | "assistant"; text: string }>, guide: string, instructions?: string): Promise<EvaluationReply> {
    const sandbox = new ReceptionService({ ...this.d, behaviourGuide: async () => guide });
    // Los mismos recortes que el chat real: mensaje del cliente, respuestas anteriores e historial
    const past = turns.slice(-(RECEPTION_LIMITS.chatHistoryMax + 1)).map((t) => ({
      role: t.role === "customer" ? ("user" as const) : ("assistant" as const),
      content: cleanText(t.text, t.role === "customer" ? RECEPTION_LIMITS.chatMessageMax : 2000) ?? "",
    }));
    // La evaluación enseña lo que dice el modelo (para verlo y corregir la guía); la barrera de descuentos actúa en el canal real
    const system = instructions ?? (channel === "chat" ? (await sandbox.chatPrompt(past[past.length - 1].content)).prompt : await this.voiceInstructions(guide));
    const reply = cleanText(await this.d.llm([{ role: "system", content: system }, ...past]), 2000);
    return { kind: "reply", reply: reply ?? "", guideApplied: instructions === undefined || instructions.includes(guideBlock(guide)) };
  }

  /** Las instrucciones que publicaría hoy la recepcionista en su asistente de voz, con la guía indicada. Solo lectura. */
  async voiceInstructions(guide: string): Promise<string> {
    // Lecturas que al publicar se toleran y aquí no: una prueba con instrucciones incompletas parecería fiel
    const settings = await this.d.store.settings();
    const saved = this.d.profile ? await this.d.profile() : null;
    if (settings.includeCatalog) await this.d.catalog();
    const sandbox = new ReceptionService({ ...this.d, behaviourGuide: async () => guide, ...(saved ? { profile: async () => saved } : {}) });
    // Mismo ensamblado que al publicar. Sin clave de verificación: del cuerpo solo sale el texto de sistema
    const payload = await sandbox.assistantPayload(settings, "", false);
    return (payload as unknown as { model: { messages: Array<{ content: string }> } }).model.messages[0].content;
  }

  /** De dónde sale la voz de la empresa: asistente propio de la recepcionista, el conectado en «Llamadas IA» o ninguno aún. */
  async voiceAssistantSource(): Promise<"own" | "connected" | "none"> {
    const own = await this.d.store.settings().then((s) => s.vapiAssistantId).catch((e) => {
      if (e instanceof ReceptionNotInstalled) return null; // sin sus tablas no hay asistente propio
      throw e;
    });
    if (own) return "own";
    return (await this.d.connectedAssistant?.()) ? "connected" : "none";
  }

  // ── Voz: asistente de Vapi ─────────────────────────────────────────────────────

  private async ownNumbersSafe(): Promise<string[] | undefined> {
    try { return this.d.ownNumbers ? await this.d.ownNumbers() : undefined; } catch { return undefined; }
  }

  private async assistantPayload(settings: ReceptionSettings, secret: string, writing = false) {
    const knowledgeTool = await this.d.voiceKnowledge?.enabled().catch(() => false) ?? false;
    const base = buildVapiAssistant({ knowledgeTool, ownNumbers: await this.ownNumbersSafe(), companyName: this.d.companyName(), settings, systemPrompt: await this.promptFor("voice", settings, writing), toolsUrl: this.d.urls.tools(), webhookUrl: this.d.urls.webhook(), secret });
    let saved: { saved: boolean; profile: ReceptionProfile } | null = null;
    try { saved = this.d.profile ? await this.d.profile() : null; } catch { saved = null; } // sin poder leer el perfil: el asistente no cambia
    return saved?.saved ? applyProfileToAssistant(base, settings, saved.profile, this.d.companyName()) : base;
  }

  /** Huella de lo sincronizado; la voz elegida cuenta, para avisar de que aún no se ha aplicado. */
  private async syncHash(payload: unknown): Promise<string> {
    const c = await this.d.voiceChoice?.().catch(() => null);
    return sha(JSON.stringify(payload) + (c && (c.voiceId || c.speed != null) ? JSON.stringify(c) : ""));
  }

  async voiceStatus(): Promise<VoiceStatus> {
    const [settings, creds] = await Promise.all([this.d.store.settings(), this.d.vapi.credentials()]);
    const secret = usableWebhookSecret(creds.webhookSecret);
    const problems: string[] = [];
    const problemKeys: VoiceProblem[] = [];
    if (!creds.apiKey) problemKeys.push("apiKey");
    if (!secret) problemKeys.push("secret");
    if (!settings.enabled) problemKeys.push("disabled");
    const external = settings.vapiAssistantId ? null : ((await this.d.connectedAssistant?.().catch(() => null)) ?? null);
    if (!creds.apiKey) problems.push("Falta la clave de acceso de tu cuenta de Vapi (Configuración › Integraciones › Asistente de voz).");
    if (!secret) problems.push("Falta la clave de verificación de llamadas de Vapi (al menos 24 caracteres), en la misma integración.");
    if (!settings.enabled) problems.push("La recepcionista está desactivada: puedes prepararlo todo, pero no atenderá hasta que la actives en «Configuración».");
    let inSync: boolean | null = null;
    if (settings.vapiSyncedHash && secret) inSync = (await this.syncHash(await this.assistantPayload(settings, secret))) === settings.vapiSyncedHash;
    else if (settings.vapiSyncedHash) inSync = false;
    const credentialsOk = !!creds.apiKey && !!secret;
    const realCallSeen = ((await this.d.store.conversations({ channel: "voice", days: 3650, limit: 1, offset: 0 }).catch(() => ({ total: 0 }))).total ?? 0) > 0;
    const phase = channelPhase({ credentialsOk, connected: !!external || (!!settings.vapiAssistantId && inSync === true), activated: settings.enabled, realCallSeen, incident: !!(settings.vapiAssistantId || external) && !credentialsOk });
    return {
      phase,
      hasApiKey: !!creds.apiKey,
      hasWebhookSecret: !!secret,
      ready: credentialsOk,
      assistantId: settings.vapiAssistantId,
      syncedAt: settings.vapiSyncedAt,
      inSync,
      toolsUrl: this.d.urls.tools(),
      webhookUrl: this.d.urls.webhook(),
      problems,
      problemKeys,
      external: external ? { name: external.name, ownInstructions: external.ownInstructions } : null,
    };
  }

  /** Crea o actualiza el asistente en la cuenta de Vapi de la empresa. */
  async syncVoice(): Promise<{ assistantId: string; created: boolean }> {
    const [settings, creds] = await Promise.all([this.d.store.settings(), this.d.vapi.credentials()]);
    const secret = usableWebhookSecret(creds.webhookSecret);
    if (!creds.apiKey || !secret) throw new ReceptionError("not_configured", "Configura antes la integración de Vapi de tu empresa: clave de acceso y clave de verificación de llamadas (al menos 24 caracteres).");
    // Preparar el asistente no exige activar la recepcionista (desactivada, sus herramientas responden «no disponible»)
    if (!settings.vapiAssistantId && this.d.connectedAssistant) {
      // Si no se puede saber, no se crea: antes ninguno que dos
      const existing = await this.d.connectedAssistant().catch(() => {
        throw new ReceptionError("unavailable", "No se ha podido comprobar si tu empresa ya tiene un asistente conectado. Inténtalo de nuevo en unos minutos.");
      });
      if (existing) throw new ReceptionError("not_configured", `Tu empresa ya tiene el asistente «${existing.name ?? "sin nombre"}» conectado en «Llamadas IA»: se reutiliza ese y aquí no se crea otro.`);
    }
    await this.d.vapi.beforeCall?.();
    const payload = await this.assistantPayload(settings, secret, true);
    const headers = { Authorization: `Bearer ${creds.apiKey}`, "Content-Type": "application/json" };
    const choice = await this.d.voiceChoice?.().catch(() => null);
    const send = (method: "POST" | "PATCH", url: string, body: Record<string, unknown> = payload) => this.d.vapi.fetch(url, { method, headers, body: JSON.stringify(applyVoiceChoice(body, choice)), signal: AbortSignal.timeout(15_000) });
    let res: Response;
    try {
      const url = settings.vapiAssistantId ? `${VAPI_BASE_URL}/assistant/${encodeURIComponent(settings.vapiAssistantId)}` : null;
      if (url) {
        // Sin leer lo que hay no se escribe: se perderían la voz y los ajustes del asistente
        const found = await this.d.vapi.fetch(url, { method: "GET", headers, signal: AbortSignal.timeout(15_000) });
        if (found.ok || found.status === 404) {
          const saved = await this.d.profile?.().catch(() => null);
          const p = saved?.saved ? saved.profile : null;
          const chosen = { voice: !!p?.voiceId, greeting: !!settings.greeting?.trim(), farewell: !!p?.farewell };
          let body: Record<string, unknown> = payload;
          if (found.ok) {
            const live = await found.json();
            body = preserveLiveAssistant(payload, live, chosen);
            if (hasMaskedValue(body)) throw new ReceptionError("unavailable", "Vapi devuelve algún dato oculto de tu asistente y reenviarlo lo borraría. No se ha cambiado nada.");
            await this.d.backup?.(live).catch(() => {
              throw new ReceptionError("unavailable", "No se ha podido guardar la copia de tu asistente: no se ha cambiado nada en Vapi. Inténtalo de nuevo.");
            });
          }
          res = await send("PATCH", url, body);
        } else res = found;
      } else res = await send("POST", `${VAPI_BASE_URL}/assistant`, markSent(payload));
      // El asistente se borró en Vapi: se crea otro
      if (settings.vapiAssistantId && res.status === 404) res = await send("POST", `${VAPI_BASE_URL}/assistant`, markSent(payload));
    } catch (e) {
      if (e instanceof ReceptionError) throw e;
      throw new ReceptionError("unavailable", "No se ha podido conectar con Vapi. Inténtalo de nuevo en unos minutos.");
    }
    if (res.status === 401 || res.status === 403) throw new ReceptionError("not_configured", "Vapi ha rechazado la clave de acceso de tu empresa: revísala en la integración de Vapi.");
    if (!res.ok) throw new ReceptionError("unavailable", `Vapi no ha aceptado la configuración del asistente (HTTP ${res.status}).`);
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const assistantId = typeof body?.id === "string" ? body.id.slice(0, 80) : settings.vapiAssistantId;
    if (!assistantId) throw new ReceptionError("unavailable", "Vapi no ha devuelto el identificador del asistente.");
    await this.d.store.setVapiSync({ assistantId, hash: await this.syncHash(payload) });
    return { assistantId, created: assistantId !== settings.vapiAssistantId };
  }

  // ── Voz: herramientas y registro de llamadas ───────────────────────────────────

  /** Número del cliente de la llamada; si los números propios no se pueden consultar, ninguno. */
  private callerOf(raw: unknown, own: string[] | undefined): string | null {
    if (this.d.ownNumbers && own === undefined) return null;
    return customerNumber(raw, own)?.slice(0, 32) ?? null;
  }

  private readonly claimedCalls = new Set<string>();
  private get callLead() {
    return this.d.callLead ?? {
      claim: async (id: string) => (this.claimedCalls.has(id) ? false : (this.claimedCalls.add(id), true)),
      release: async (id: string) => void this.claimedCalls.delete(id),
      complete: async () => undefined,
    };
  }

  /** ¿Es esta llamada del asistente de la recepcionista de esta empresa? */
  private belongs(settings: ReceptionSettings, assistantId: unknown): boolean {
    return !!settings.vapiAssistantId && (assistantId == null || assistantId === settings.vapiAssistantId);
  }

  /** Respuesta a una petición `tool-calls` de Vapi: `{ results: [{ toolCallId, result }] }`. */
  async handleToolCalls(payload: any): Promise<ToolResults> {
    const call = (payload?.message ?? payload ?? {}).call ?? payload?.call ?? {};
    const calls = toolCallsOf(payload);
    const settings = await this.d.store.settings();
    const own = this.belongs(settings, call.assistantId);
    // El asistente conectado en «Llamadas IA» consulta (equipo y conocimiento) y abre solicitudes. Su historial es el de
    // Llamadas IA: aquí solo se crea registro cuando pide una solicitud (evita duplicarla y deja rastro si falla)
    const connected = !own && typeof call.assistantId === "string" && (await this.d.connectedAssistant?.().catch(() => null))?.id === call.assistantId;
    if (!settings.enabled || (!own && !connected)) return unavailableToolResults(payload);
    const callId = typeof call.id === "string" && call.id ? call.id.slice(0, 128) : null;
    const wantsRequest = calls.some((c) => c.name === VAPI_TOOL_NAMES.request);
    let conv: Conversation | null = null;
    // Sin registro (base caída) la solicitud no se crea: no se podría evitar el duplicado
    if (callId && (own || wantsRequest)) conv = await this.d.store.ensureConversation("voice", callId).catch(() => null);
    const ownNumbers = await this.ownNumbersSafe();
    // Número oculto o de la propia empresa: no se guarda como llamante (no se ofrecería devolver la llamada a la centralita)
    const caller = this.callerOf(call.customer?.number, ownNumbers);
    if (conv && !conv.customerPhone && caller) await this.d.store.updateConversation(conv.id, { customerPhone: caller });

    const results: Array<{ toolCallId: string; result: string }> = [];
    // Lo leído al cliente en turnos ANTERIORES: lo que se añada en este mismo aviso aún no lo ha oído
    const prior = conv && wantsRequest ? (await this.d.store.messages(conv.id, 30)).filter((m) => m.role === "tool").map((m) => m.content) : [];
    for (const c of calls) {
      let result: string;
      try {
        result = connected && !CONNECTED_TOOLS.includes(c.name)
          ? "Herramienta no disponible."
          : c.name === VAPI_TOOL_NAMES.request && !conv
            ? REQUEST_FAILED
            : await this.runTool(settings, c.name, c.args, conv, typeof call.assistantId === "string" ? call.assistantId : null, ownNumbers, { prior, toolCallId: c.id, caller });
      } catch {
        result = c.name === VAPI_TOOL_NAMES.request ? REQUEST_FAILED : "No he podido completar la consulta. Ofrece al cliente dejar una solicitud para que el equipo le conteste.";
      }
      // La lectura de datos se anota con su identificador: un reenvío del mismo aviso no cuenta como confirmación
      if (conv) await this.d.store.addMessage(conv.id, "tool", "tool", `${c.name}: ${result}${result.startsWith(READBACK) ? ` [${c.id}]` : ""}`);
      results.push({ toolCallId: c.id, result });
    }
    return { results };
  }

  private async runTool(settings: ReceptionSettings, name: string, a: Record<string, unknown>, conv: Conversation | null, assistantId: string | null = null, ownNumbers?: string[], turn: { prior: string[]; toolCallId: string; caller?: string | null } = { prior: [], toolCallId: "" }): Promise<string> {
    if (name === VAPI_TOOL_NAMES.knowledge) {
      // Sin la bandera de la empresa o sin assistantId de la llamada: respuesta fija, nunca un dato inventado.
      const NO_DATA = "No tengo ese dato; el equipo le contactará. Ofrece dejar una solicitud.";
      // Registro de uso (sin contenido ni identificadores): solo el resultado y la duración, para trazabilidad en los registros del servicio.
      const t0 = Date.now();
      const note = (outcome: "off" | "answered" | "no_data" | "error") => console.info(JSON.stringify({ ctx: "VoiceKnowledge", event: "consulta", outcome, ms: Date.now() - t0 }));
      if (!this.d.voiceKnowledge || !assistantId) { note("off"); return NO_DATA; }
      let failed = false;
      const out = (await this.d.voiceKnowledge.answer(assistantId, a).catch(() => { failed = true; return NO_DATA; })) || NO_DATA;
      note(failed ? "error" : out === NO_DATA ? "no_data" : "answered");
      return out;
    }
    if (name === VAPI_TOOL_NAMES.availability) {
      const service = argStr(a, "servicio", 160);
      const date = argStr(a, "fecha", 20);
      if (!date || !isDay(date)) return "Necesito la fecha en formato AAAA-MM-DD. Pregunta al cliente qué día quiere.";
      const catalog = await this.safeCatalog();
      const entry = service ? matchCatalog(catalog, service) : null;
      if (!entry) {
        const names = catalog.slice(0, 8).map((c) => c.title).join(", ");
        return names ? `No encuentro ese servicio en el catálogo. Servicios publicados: ${names}.` : "No hay servicios publicados en el catálogo: ofrece una solicitud para el equipo.";
      }
      const { slots, bookedBySlot } = await this.d.slots(entry.id, date);
      return describeAvailability({ entry, date, people: argInt(a, "personas"), slots, bookedBySlot, today: localClock(this.now(), settings.timezone).date }).text;
    }
    if (name === VAPI_TOOL_NAMES.humans) {
      if (!settings.transferEnabled || !normalizePhone(settings.transferNumber)) return "No se pueden pasar llamadas al equipo. Ofrece dejar una solicitud.";
      if (isHumanHoursNow(settings.humanHours, this.now(), settings.timezone)) return "Sí: el equipo está atendiendo ahora. Puedes pasar la llamada.";
      const h = describeHours(settings.humanHours);
      return `No: ahora no hay nadie del equipo atendiendo${h ? ` (horario: ${h})` : ""}. Ofrece dejar una solicitud para que le llamen.`;
    }
    if (name === VAPI_TOOL_NAMES.request) {
      // Sin «tipo» no se adivina: «que me llamen» acababa registrado como información
      const tipo = (argStr(a, "tipo", 20) ?? "").toLowerCase();
      const intent = Object.prototype.hasOwnProperty.call(INTENTS, tipo) ? INTENTS[tipo] : null;
      if (!intent) return `Falta el tipo de solicitud (${Object.keys(INTENTS).join(", ")}). Aclara qué quiere el cliente y vuelve a llamar a la herramienta. Todavía no está registrada.`;
      const isCallback = !!intent.callback;
      if (isCallback ? !settings.callbackEnabled : !settings.leadEnabled) return "Ese tipo de solicitud no está disponible. Indica al cliente el horario del equipo.";
      const nombre = argStr(a, "nombre", 160);
      const saidPhone = argStr(a, "telefono", 200);
      const phoneRaw = saidPhone ? spokenPhone(saidPhone) : null;
      // Sin teléfono en una devolución, o si autoriza «este mismo número»: lo da la red y no hay que leerlo
      const sameNumber = (a.mismo_numero === true ? !/\d/.test(phoneRaw ?? "") : isCallback && !phoneRaw) ? requestPhone(turn.caller ?? null) : null;
      const phone = customerNumber(sameNumber ?? requestPhone(phoneRaw), ownNumbers);
      if (!nombre || !phone) {
        // La oportunidad no se pierde: queda pendiente de revisión aunque falten datos o el número esté oculto
        if (conv && conv.outcomeSource !== "manual") await this.d.store.updateConversation(conv.id, { outcome: "review", ...(nombre ? { customerName: nombre } : {}) });
        const heardDigits = phoneRaw && !phone ? phoneRaw.replace(/\D/g, "").length : 0;
        return `Faltan datos: necesito el nombre y un teléfono completo de contacto (que no sea de la propia empresa; si no es español, con su prefijo).${heardDigits > 0 && heardDigits < 9 ? ` Solo han llegado ${heardDigits} cifras: deja que termine y pide las que faltan.` : ""} Pide solo lo que falte. La solicitud todavía no está registrada.`;
      }
      const saidEmail = argStr(a, "email", 400);
      const emailRaw = saidEmail ? spokenEmail(saidEmail).slice(0, 190) : null;
      const email = emailRaw && EMAIL_RE.test(emailRaw) ? emailRaw.toLowerCase() : null;
      // Un correo mal dictado no se descarta en silencio
      // En una devolución el correo no hace falta: uno dudoso se deja fuera, nunca se completa
      if (emailRaw && !email && !isCallback && a.sin_correo !== true) return `El correo no es válido (${missingEmailPart(emailRaw)}): pide solo eso, deletreado, sin completarlo tú. Si no sale o prefiere no darlo, envía sin_correo=true. Todavía no está registrada.`;
      if (!email && tipo === "presupuesto" && a.sin_correo !== true) return "Para el presupuesto pide el correo y que lo deletree. Si prefiere no darlo, vuelve a llamar con sin_correo=true. Todavía no está registrada.";
      // Confirmación exigida por el servidor: estos mismos datos tienen que haberse leído en un turno anterior, diga lo que
      // diga «confirmado». Quien aún tiene la herramienta antigua (sin ese campo) confirma repitiendo la petición
      // Solo se vuelve a leer lo que sea nuevo o haya cambiado
      const heard = turn.prior.filter((m) => !m.includes(`[${turn.toolCallId}]`));
      // El número de la red no se dicta ni se lee; el nombre y el correo, sí
      const unread = spokenFields(nombre, phone, email).filter(([label, value]) => !(sameNumber && label === "teléfono") && lastRead(heard, label) !== value);
      // Lo que pedía antes de cambiar de canal («mejor que me llamen») no se pierde
      // Con una solicitud ya en el CRM no hay nada anterior que arrastrar
      const asked = conv?.leadId ? null : /^(.+?) sin confirmar: ([\s\S]*)$/.exec(conv?.summary ?? "");
      const earlier = !asked ? "" : asked[1] !== intent.label ? ` · Antes pidió ${asked[1]}: ${asked[2]}` : /( · Antes pidió [\s\S]*)$/.exec(asked[2])?.[1] ?? "";
      const before = earlier.slice(0, 700);
      if (conv && unread.length) {
        const pending = `${intent.label} sin confirmar: ${argStr(a, "motivo", 600) ?? "Sin detalle"}${before}`;
        if (conv.outcomeSource !== "manual") await this.d.store.updateConversation(conv.id, { outcome: "review", customerName: nombre, customerPhone: phone.slice(0, 32), ...(email || !conv.leadId ? { customerEmail: email } : {}), ...(conv.leadId ? {} : { summary: pending }) });
        if (unread.some(([label]) => timesRead(heard, label) >= MAX_READS)) {
          return `No vuelvas a leer los datos ni insistas. ${settings.callbackEnabled && turn.caller ? "Discúlpate en una frase y ofrece que le llamen al número desde el que llama: si acepta, llama a la herramienta con tipo=llamada, sin telefono y confirmado=true." : "Dile que el equipo revisará sus datos."} La solicitud todavía no está registrada.`;
        }
        return `${READBACK}, lee al cliente una sola vez y pide un sí: ${unread.map(([label, value]) => `${label} ${value}`).join("; ")}. Cuando confirme, vuelve a llamar con confirmado=true; si corrige algo, envía el dato corregido. La solicitud todavía no está registrada.`;
      }
      const motivo = `${argStr(a, "motivo", 600) ?? "Sin detalle"}${before}`;
      const fecha = argStr(a, "fecha_preferida", 20);
      const personas = argInt(a, "personas");
      const label = intent.label;
      // Una solicitud por intención y llamada: avisos simultáneos o repetidos no duplican. El reclamo de la llamada entera,
      // compartido con el webhook, impide además que este añada una genérica encima
      const callRef = conv?.externalRef ?? null;
      const intentRef = callRef ? `${callRef}:${tipo}` : null;
      if (intentRef && !(await this.callLead.claim(intentRef))) return "Esa solicitud de esta llamada ya está registrada o en curso: no la repitas. Los cambios posteriores no se le añaden: díselo al cliente si ha corregido algo.";
      let claimedCall = false;
      let current = conv;
      try {
        claimedCall = callRef ? await this.callLead.claim(callRef) : false;
        current = conv ? ((await this.d.store.conversation(conv.id)) ?? conv) : null;
      } catch (e) {
        if (intentRef) await this.callLead.release(intentRef).catch(() => undefined);
        if (claimedCall) await this.callLead.release(callRef!).catch(() => undefined);
        throw e;
      }
      if (callRef && !claimedCall && !current?.leadId) {
        await this.callLead.release(intentRef!).catch(() => undefined);
        if (conv!.outcomeSource !== "manual") await this.d.store.updateConversation(conv!.id, { outcome: "review", customerName: nombre, customerPhone: phone.slice(0, 32) });
        return "Hay otro registro de esta llamada en curso y esta solicitud todavía no está registrada: vuelve a llamar a la herramienta en unos segundos.";
      }
      let leadId: number;
      try {
        leadId = await this.d.createLead({
          name: nombre,
          email: email ?? placeholderEmail("recepcion", `${Date.now()}`),
          phone,
          message: `[Recepcionista IA · llamada] ${label}: ${motivo}${fecha ? ` · Fecha: ${fecha}` : ""}${personas ? ` · Personas: ${personas}` : ""}${contactData(nombre, phone, email)}`,
          source: "recepcion_ia_voz",
          preferredDate: fecha && isDay(fecha) ? fecha : undefined,
          numberOfPersons: personas ?? undefined,
        });
      } catch (e) {
        // No se creó nada: se libera el candado y la llamada queda pendiente con los datos recogidos
        if (intentRef) await this.callLead.release(intentRef).catch(() => undefined);
        if (claimedCall) await this.callLead.release(callRef!).catch(() => undefined);
        if (conv && conv.outcomeSource !== "manual") await this.d.store.updateConversation(conv.id, { outcome: "review", customerName: nombre, customerPhone: phone.slice(0, 32) }).catch(() => undefined);
        throw e;
      }
      if (intentRef) await this.callLead.complete(intentRef, leadId).catch(() => undefined);
      if (claimedCall) await this.callLead.complete(callRef!, leadId).catch(() => undefined);
      if (conv) {
        await this.d.store.updateConversation(conv.id, {
          leadId: current?.leadId ?? leadId,
          customerName: nombre,
          customerPhone: phone.slice(0, 32),
          customerEmail: email,
          ...(conv.outcomeSource === "manual" ? {} : { outcome: (isCallback || current?.outcome === "callback" ? "callback" : "lead_created") as ReceptionOutcome }),
        });
      }
      return `Solicitud registrada. El equipo contactará con ${nombre} en el ${phone}.`;
    }
    return "Herramienta no disponible.";
  }

  /** Informe final de una llamada (`end-of-call-report`) del asistente de la recepcionista. Devuelve si se registró. */
  async recordCallReport(payload: any): Promise<boolean> {
    const msg = payload?.message ?? payload ?? {};
    if (msg.type !== "end-of-call-report") return false;
    const call = msg.call ?? {};
    const settings = await this.d.store.settings();
    const assistantId = call.assistantId ?? msg.assistantId ?? null;
    if (assistantId == null) return false;
    // También las llamadas reales del asistente conectado en «Llamadas IA» (con la recepcionista activada) entran en sus
    // conversaciones: sin esto la pantalla decía «0 conversaciones» aunque hubiera habido llamadas
    const connected = !this.belongs(settings, assistantId) && settings.enabled && (await this.d.connectedAssistant?.().catch(() => null))?.id === assistantId;
    if (!this.belongs(settings, assistantId) && !connected) return false;
    // Las pruebas desde el navegador («Probar mi asistente») no son llamadas de clientes
    if (connected && call.type === "webCall") return false;
    const callId = typeof call.id === "string" && call.id ? call.id.slice(0, 128) : null;
    if (!callId) return false;
    const conv = await this.d.store.ensureConversation("voice", callId);
    let duration: number | null = Number.isFinite(Number(msg.durationSeconds)) ? Math.round(Number(msg.durationSeconds)) : null;
    if (duration == null && call.startedAt && call.endedAt) duration = Math.max(0, Math.round((Date.parse(call.endedAt) - Date.parse(call.startedAt)) / 1000));
    const endedReason = typeof msg.endedReason === "string" ? msg.endedReason.slice(0, 80) : typeof call.endedReason === "string" ? call.endedReason.slice(0, 80) : null;
    const summary = cleanText(msg.analysis?.summary ?? msg.summary, 2000);
    const phone = this.callerOf(call.customer?.number, await this.ownNumbersSafe());
    // Transferencia por teclado: marcar no es que atiendan, así que no tapa un fallo ni una devolución pedida. Cualquier
    // código distinto del elegido se avisa
    const keys = dtmfKeysSent(msg);
    const expected = keys.length ? await this.d.dtmfKeys?.().catch(() => null) : null;
    const isExpected = (k: string) => (expected ? k.replace(/w/gi, "") === expected : isTransferKeys(k));
    if (keys.some((k) => !isExpected(k))) console.warn(JSON.stringify({ ctx: "ReceptionAI", event: "dtmf_unexpected", conversationId: conv.id }));
    let outcome = reportedOutcome(conv.outcome, endedReason, duration, msg.analysis?.structuredData);
    // Marcar no confirma que contestaran: si además pidió una persona, no se da por «devolver la llamada» ni por
    // transferida; queda por revisar. Una solicitud ya registrada o una llamada fallida no cambian
    if (keys.some(isExpected) && outcomeFromCallReport(conv.outcome, endedReason, duration) === "review") outcome = outcome === "callback" || conv.outcome === "review" ? "review" : "derived";
    const unconfirmed = !conv.leadId && /^(DATOS SIN CONFIRMAR|.+? sin confirmar:)/.test(conv.summary ?? "");
    await this.d.store.updateConversation(conv.id, {
      endedReason,
      durationSeconds: duration,
      ...(summary ? { summary: unconfirmed ? `${UNCONFIRMED} ${summary}` : summary } : {}),
      ...(!conv.customerPhone && phone ? { customerPhone: phone } : {}),
      ...(conv.outcomeSource === "manual" ? {} : { outcome }),
    });
    return true;
  }

  /** Lo que la recepcionista recogió en una llamada, para completar su ficha en «Llamadas IA». */
  async callContact(callId: string): Promise<{ leadId: number | null; name: string | null; phone: string | null; email: string | null } | null> {
    const c = await this.d.store.conversationByRef("voice", callId);
    return c ? { leadId: c.leadId, name: c.customerName, phone: c.customerPhone, email: c.customerEmail } : null;
  }

  // ── Texto: chat de la web ──────────────────────────────────────────────────────

  /** Configuración si el enlace del chat vale y el chat está activo; si no, null. */
  async chatGate(key: string): Promise<ReceptionSettings | null> {
    const s = await this.d.store.settings();
    if (!s.enabled || !s.chatEnabled) return null;
    return this.d.chatKeys.verify(key, s.chatKeyVersion) ? s : null;
  }

  /** Fecha de hoy (AAAA-MM-DD) en la zona horaria de la empresa: clave de los cupos diarios del chat. */
  private today(settings: ReceptionSettings): string {
    return localClock(this.now(), isValidTimezone(settings.timezone) ? settings.timezone : DEFAULT_TIMEZONE).date;
  }

  private chatRef(token: string) {
    return sha(`reception-chat:${token}`);
  }

  async chatView(settings: ReceptionSettings, token: string | null): Promise<ChatView> {
    const conv = token ? await this.d.store.conversationByRef("chat", this.chatRef(token)) : null;
    const msgs = conv ? await this.d.store.messages(conv.id, 60) : [];
    const humansNow = isHumanHoursNow(settings.humanHours, this.now(), settings.timezone);
    const phone = settings.transferEnabled ? normalizePhone(settings.transferNumber) : null;
    const turns = msgs.filter((m) => m.role === "user").length;
    return {
      companyName: this.d.companyName(),
      assistantName: settings.assistantName,
      greeting: settings.greeting?.trim() || defaultGreeting(settings, this.d.companyName(), "chat"),
      messages: msgs.filter((m) => m.role !== "tool").map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content })),
      canLeaveData: settings.leadEnabled || settings.callbackEnabled,
      allowInfo: settings.leadEnabled,
      allowCallback: settings.callbackEnabled,
      humansNow,
      humanHours: describeHours(settings.humanHours),
      phone: humansNow ? phone : null,
      leadDone: !!conv?.leadId,
      turnsLeft: Math.max(0, RECEPTION_LIMITS.chatTurnsMax - turns),
    };
  }

  /** Mensaje del cliente en el chat: respuesta de la IA (o una respuesta fija si no se puede) guardada en el registro. */
  async chatSend(settings: ReceptionSettings, token: string, text: string): Promise<{ origin: "ai" | "fallback" }> {
    const content = cleanText(text, RECEPTION_LIMITS.chatMessageMax);
    if (!content) throw invalid("Escribe tu mensaje.");
    const conv = await this.d.store.ensureConversation("chat", this.chatRef(token));
    const history = await this.d.store.messages(conv.id, 200);
    if (history.filter((m) => m.role === "user").length >= RECEPTION_LIMITS.chatTurnsMax) {
      return { origin: "fallback" }; // sin guardar más: la página ya indica que se ha llegado al máximo
    }
    await this.d.store.addMessage(conv.id, "user", "customer", content);
    if (!conv.summary) await this.d.store.updateConversation(conv.id, { summary: oneLine(content).slice(0, 300) });

    let reply: string | null = null;
    let origin: "ai" | "fallback" = "fallback";
    let held = false;
    // Reserva atómica del turno en el cupo diario ANTES de llamar a la IA: dos mensajes a la vez nunca superan el máximo.
    // Si la IA no llega a responder, el turno se devuelve al cupo (como antes, solo cuentan las respuestas de la IA)
    const day = this.today(settings);
    if (await this.d.store.reserveDaily("chat_reply", day, settings.chatDailyLimit)) {
      try {
        const past = history.filter((m): m is StoredMessage & { role: "user" | "assistant" } => m.role !== "tool").slice(-RECEPTION_LIMITS.chatHistoryMax);
        const p = await this.chatPrompt(content, settings);
        const messages: LlmMessage[] = [{ role: "system", content: p.prompt }, ...past.map((m) => ({ role: m.role, content: m.content })), { role: "user", content }];
        reply = cleanText(await this.d.llm(messages), 2000);
        if (reply) origin = "ai";
        // Oferta sin respaldo: no se enseña. El turno sí cuenta (la IA se ha usado: si no, se podría insistir sin límite)
        if (reply && unbackedOffer(reply, p.published)) {
          reply = p.held;
          origin = "fallback";
          held = true;
        }
      } catch {
        reply = null;
      }
      if (origin !== "ai" && !held) await this.d.store.releaseDaily("chat_reply", day).catch(() => undefined);
    }
    await this.d.store.addMessage(conv.id, "assistant", origin, reply ?? FALLBACK_REPLY);
    if ((origin === "ai" || held) && conv.outcome === "open" && conv.outcomeSource === "auto") await this.d.store.updateConversation(conv.id, { outcome: "review" });
    return { origin };
  }

  /** Formulario «Déjanos tus datos» del chat: solicitud en el CRM (una por conversación). */
  async chatLead(settings: ReceptionSettings, token: string, f: { kind: "info" | "callback"; name: string; phone: string; email: string; note: string; consent: boolean }): Promise<{ leadId: number; already: boolean }> {
    const isCallback = f.kind === "callback";
    if (isCallback ? !settings.callbackEnabled : !settings.leadEnabled) throw invalid("Ese tipo de solicitud no está disponible.");
    const name = cleanText(f.name, 160, false);
    const phoneRaw = cleanText(f.phone, 40, false);
    const phone = normalizePhone(phoneRaw) ?? (phoneRaw && phoneRaw.replace(/\D/g, "").length >= 6 ? phoneRaw : null);
    const emailRaw = cleanText(f.email, 190, false);
    const email = emailRaw ? (EMAIL_RE.test(emailRaw) ? emailRaw.toLowerCase() : undefined) : null;
    if (!name) throw invalid("Escribe tu nombre.");
    if (email === undefined) throw invalid("El correo electrónico no es válido.");
    if (isCallback && !phone) throw invalid("Para que te llamemos necesitamos un teléfono.");
    if (!phone && !email) throw invalid("Déjanos un teléfono o un correo electrónico.");
    if (!f.consent) throw invalid("Para contactarte necesitamos que aceptes el uso de tus datos para responder a tu solicitud.");

    const conv = await this.d.store.ensureConversation("chat", this.chatRef(token));
    if (conv.leadId) return { leadId: conv.leadId, already: true };
    const note = cleanText(f.note, RECEPTION_LIMITS.noteMax);
    const msgs = (await this.d.store.messages(conv.id, 10)).filter((m) => m.role !== "tool");
    const transcript = msgs.map((m) => `${m.role === "user" ? "Cliente" : "IA"}: ${oneLine(m.content).slice(0, 200)}`).join(" | ");
    const message = `[Recepcionista IA · chat web] ${isCallback ? "Pide que le llamen" : "Solicitud de información"}${contactData(name, phone, email)}${note ? `: ${note}` : ""}${transcript ? `\nConversación: ${transcript}` : ""}`.slice(0, 2500);
    // Tope diario de solicitudes desde el chat por empresa (reserva atómica justo antes de crearla): al superarlo no se
    // crea nada en el CRM; si la creación falla, la plaza vuelve al cupo
    const day = this.today(settings);
    if (!(await this.d.store.reserveDaily("chat_lead", day, RECEPTION_LIMITS.chatLeadsPerDay))) throw invalid(LEADS_FULL_MESSAGE);
    let leadId: number;
    try {
      leadId = await this.d.createLead({ name, email: email ?? placeholderEmail("recepcion", `${Date.now()}`), phone: phone ?? undefined, message, source: "recepcion_ia_chat" });
    } catch (e) {
      await this.d.store.releaseDaily("chat_lead", day).catch(() => undefined); // no se creó nada: la plaza vuelve al cupo
      throw e;
    }
    await this.d.store.updateConversation(conv.id, {
      leadId,
      customerName: name,
      customerPhone: phone ? phone.slice(0, 32) : null,
      customerEmail: email,
      ...(conv.outcomeSource === "manual" ? {} : { outcome: (isCallback ? "callback" : "lead_created") as ReceptionOutcome }),
    });
    return { leadId, already: false };
  }

  async regenerateChatKey(): Promise<{ chatUrl: string }> {
    const v = await this.d.store.bumpChatKey();
    return { chatUrl: this.d.urls.chat(this.d.chatKeys.sign(v)) };
  }

  // ── Registro ───────────────────────────────────────────────────────────────────

  conversations(f: ConversationFilter) {
    return this.d.store.conversations(f);
  }

  async conversation(id: number) {
    const c = await this.d.store.conversation(id);
    if (!c) throw new ReceptionError("not_found", "Esa conversación no existe.");
    const request = c.leadId && this.d.leadRequest ? await this.d.leadRequest(c.leadId).catch(() => null) : null;
    const crm = this.d.crmAvailable ? await this.d.crmAvailable().catch(() => false) : false;
    return { conversation: c, messages: await this.d.store.messages(id, 200), request, crm };
  }

  async setOutcome(id: number, outcome: ReceptionOutcome): Promise<void> {
    if (!RECEPTION_MANUAL_OUTCOMES.includes(outcome)) throw invalid("Resultado no válido.");
    if (!(await this.d.store.conversation(id))) throw new ReceptionError("not_found", "Esa conversación no existe.");
    await this.d.store.updateConversation(id, { outcome, outcomeSource: "manual" });
  }

  async stats(days: number) {
    const rows = await this.d.store.stats(days);
    const total = rows.reduce((a, r) => a + r.n, 0);
    const by = (k: (r: (typeof rows)[number]) => boolean) => rows.filter(k).reduce((a, r) => a + r.n, 0);
    return {
      total,
      voice: by((r) => r.channel === "voice"),
      chat: by((r) => r.channel === "chat"),
      outcomes: Object.fromEntries((["open", "review", "resolved", "lead_created", "callback", "derived", "unresolved"] as ReceptionOutcome[]).map((o) => [o, by((r) => r.outcome === o)])) as Record<ReceptionOutcome, number>,
      aiRepliesLast24h: await this.d.store.aiRepliesSince(86_400),
    };
  }
}

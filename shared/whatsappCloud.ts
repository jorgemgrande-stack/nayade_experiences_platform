/**
 * Elephant WhatsApp AI — lógica pura compartida (servidor, panel y pruebas): WhatsApp Cloud API de Meta con el número
 * PROPIO de cada empresa, ventana de atención de 24 h, plantillas aprobadas y modos de la IA (apagada por defecto).
 */
import { hoursProblem, isValidTimezone, type HoursRange } from "./receptionAi";

export const WHATSAPP_CAPABILITY = "whatsapp-ai";
/** Proveedor de la bóveda de cada empresa (server/_core/credentials/catalog.ts). */
export const WHATSAPP_PROVIDER = "whatsapp_cloud";
/** Ruta pública del webhook (en el dominio de la empresa) que se configura en la app de Meta. */
export const WHATSAPP_WEBHOOK_PATH = "/api/whatsapp/webhook";
/** Bandeja de WhatsApp en el panel. */
export const WHATSAPP_INBOX_PATH = "/admin/atencion-comercial/whatsapp-business";
export const GRAPH_VERSION = "v27.0";
/** Ventana intermedia de «Conectar con Meta» y tipo del mensaje que devuelve al panel. */
export const META_SIGNUP_PATH = "/api/whatsapp/conectar";
export const META_SIGNUP_MESSAGE = "es-whatsapp-signup";

/** Dónde está la conexión de la empresa: la ficha del módulo y su pantalla eligen con esto el siguiente paso. */
export type ConnectionStage = "none" | "partial" | "connected";
export const WHATSAPP_PAGE_PATH = "/admin/atencion-comercial/whatsapp-business";
export function whatsappNextStep(stage: ConnectionStage): { label: string; href: string } {
  if (stage === "connected") return { label: "Abrir la bandeja", href: WHATSAPP_PAGE_PATH };
  return { label: stage === "partial" ? "Continuar conexión" : "Conectar WhatsApp", href: `${WHATSAPP_PAGE_PATH}?tab=conexion` };
}

/** Lo que Meta dice que impide o limita el envío de mensajes (consulta `health_status`, solo lectura). */
export interface MetaRequirement {
  entity: "number" | "account" | "business" | "app" | "other";
  blocked: boolean;
  /** Texto de Meta (llega en inglés). */
  text: string;
  solution: string | null;
}
export interface MetaRequirements {
  canSend: "available" | "limited" | "blocked" | "unknown";
  items: MetaRequirement[];
}

export interface MetaSignupProgress {
  stage: "not_started" | "in_progress" | "connected";
  /** Hay una conexión configurada a mano: el botón no la sobrescribe. */
  manualInUse: boolean;
  numberConnected: boolean;
  /** Meta exige volver a verificar el número con un código antes de activarlo. */
  needsVerification: boolean;
  firstMessageReceived: boolean;
  replyDelivered: boolean;
  failure: { message: string; fix: string } | null;
}
/** Resultado de «Quitar datos» en WhatsApp. Con `ok: false` no se ha borrado nada y se puede reintentar. */
export interface WhatsappDisconnectResult {
  ok: boolean;
  meta: "unsubscribed" | "already_removed" | "shared" | "skipped" | "pending";
  message: string;
  /** Lo que queda por hacer. */
  pending: string[];
}

export const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

/** off: sin IA · suggest: la IA propone y el agente revisa y envía · auto: además responde sola en su horario y con tope. */
export const WHATSAPP_AI_MODES = ["off", "suggest", "auto"] as const;
export type WhatsappAiMode = (typeof WHATSAPP_AI_MODES)[number];
export const WHATSAPP_AI_MODE_LABELS: Record<WhatsappAiMode, string> = {
  off: "Apagada",
  suggest: "Sugerencias (el equipo revisa y envía)",
  auto: "Sugerencias y respuesta automática en su horario",
};

export type MessageDirection = "in" | "out";
/** customer: el cliente · agent: el equipo · ai_suggested: sugerencia de la IA revisada y enviada por el equipo · ai_auto: la IA, sola. */
export type MessageOrigin = "customer" | "agent" | "ai_suggested" | "ai_auto";
export const MESSAGE_ORIGIN_LABELS: Record<MessageOrigin, string> = { customer: "Cliente", agent: "Equipo", ai_suggested: "Sugerencia de la IA revisada", ai_auto: "IA (automática)" };
export const MESSAGE_STATUSES = ["received", "pending", "sent", "delivered", "read", "failed"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const MESSAGE_STATUS_LABELS: Record<MessageStatus, string> = { received: "Recibido", pending: "Enviando", sent: "Enviado", delivered: "Entregado", read: "Leído", failed: "No entregado" };

export type AiLogMode = "suggest" | "auto";
/** suggested: propuesta al agente · sent: enviada sola · handoff: pasó a una persona · discarded: borrador sin enviar porque
 * una persona tomó el control mientras la IA lo escribía · skipped_*: no respondió · error. */
export const AI_LOG_OUTCOMES = ["suggested", "sent", "handoff", "handoff_asked", "handoff_ai", "handoff_limit", "discarded", "skipped_hours", "skipped_quota", "skipped_credits", "skipped_window", "skipped_knowledge", "error"] as const;
export type AiLogOutcome = (typeof AI_LOG_OUTCOMES)[number];
export const AI_LOG_OUTCOME_LABELS: Record<AiLogOutcome, string> = {
  suggested: "Sugerencia al equipo",
  sent: "Respondida sola",
  handoff: "Pasada a una persona",
  handoff_asked: "Pasada a una persona: el cliente lo ha pedido",
  handoff_ai: "Pasada a una persona: la IA no sabe responder a la consulta",
  handoff_limit: "Pasada a una persona: máximo de respuestas por conversación (se ajusta en «Avisos y límite por conversación»)",
  discarded: "Borrador no enviado: lo atiende una persona",
  skipped_hours: "Fuera del horario de la IA: no respondió; atiende una persona (el horario se ajusta en «Modo de la IA»)",
  skipped_quota: "Tope diario de respuestas alcanzado: sube el máximo diario en «Modo de la IA»",
  skipped_credits: "Sin créditos de IA este mes: amplía la bolsa o espera a que se renueve; la conversación no se pausa",
  skipped_window: "Fuera de la ventana de 24 h",
  skipped_knowledge: "La IA no respondió: falta información en el conocimiento de la empresa o no se ha podido consultar",
  error: "La IA no respondió",
};

/**
 * Motivo por el que la IA no usó el conocimiento de la empresa (`reason` de `skipped_knowledge`). Sin datos personales:
 * es un código, nunca un texto del cliente. Un error técnico (`error`, `unavailable`) no es contenido que el empresario deba
 * redactar: solo se registra para el equipo técnico.
 */
export const KNOWLEDGE_SKIP_REASONS = ["unconfigured", "empty", "restricted", "unavailable", "error"] as const;
export type KnowledgeSkipReason = (typeof KNOWLEDGE_SKIP_REASONS)[number];
export const isKnowledgeTechnicalReason = (r: KnowledgeSkipReason | null | undefined): boolean => r === "unavailable" || r === "error";

export const WHATSAPP_LIMITS = {
  textMax: 4096,
  /** Ventana de atención: desde el último mensaje del cliente se puede responder con texto libre durante 24 h. */
  windowMs: 24 * 60 * 60 * 1000,
  autoDailyMin: 1,
  autoDailyMax: 2000,
  autoDailyDefault: 50,
  /** Respuestas automáticas por conversación (después pasa a una persona): por defecto, mínimo y máximo configurables. */
  autoPerConversation: 10,
  autoPerConversationMin: 1,
  autoPerConversationMax: 30,
  /** Mensajes anteriores que se envían a la IA. */
  historyMax: 12,
  keywordsMax: 400,
  extraRulesMax: 1500,
  templateParamsMax: 10,
  templateParamMax: 300,
} as const;

/** Sin «persona» suelta: «personas», «por persona» o «para 4 personas» son preguntas normales de reserva. */
export const DEFAULT_HANDOFF_KEYWORDS = "hablar con una persona, persona real, humano, agente, reclamación, queja";

export interface WhatsappSettings {
  aiMode: WhatsappAiMode;
  autoHours: HoursRange[];
  autoDailyLimit: number;
  handoffKeywords: string | null;
  extraRules: string | null;
  timezone: string;
  updatedAt: string | null;
}

export const DEFAULT_WHATSAPP_SETTINGS: WhatsappSettings = {
  aiMode: "off",
  autoHours: [],
  autoDailyLimit: WHATSAPP_LIMITS.autoDailyDefault,
  handoffKeywords: DEFAULT_HANDOFF_KEYWORDS,
  extraRules: null,
  timezone: "Europe/Madrid",
  updatedAt: null,
};

export type WhatsappSettingsInput = Omit<WhatsappSettings, "updatedAt">;

/** Problema de la configuración (texto para el panel) o null si se puede guardar. */
export function whatsappSettingsProblem(s: WhatsappSettingsInput): string | null {
  if (!WHATSAPP_AI_MODES.includes(s.aiMode)) return "Modo de la IA no válido.";
  if (!Number.isInteger(s.autoDailyLimit) || s.autoDailyLimit < WHATSAPP_LIMITS.autoDailyMin || s.autoDailyLimit > WHATSAPP_LIMITS.autoDailyMax)
    return `El máximo de respuestas automáticas al día va de ${WHATSAPP_LIMITS.autoDailyMin} a ${WHATSAPP_LIMITS.autoDailyMax}.`;
  if (!isValidTimezone(s.timezone)) return "Zona horaria no válida.";
  const h = hoursProblem(s.autoHours);
  if (h) return h;
  if (s.aiMode === "auto" && !s.autoHours.length) return "Para que la IA responda sola, indica en qué horario puede hacerlo.";
  if ((s.handoffKeywords ?? "").length > WHATSAPP_LIMITS.keywordsMax) return `Las palabras de traspaso ocupan como mucho ${WHATSAPP_LIMITS.keywordsMax} caracteres.`;
  if ((s.extraRules ?? "").length > WHATSAPP_LIMITS.extraRulesMax) return `Las indicaciones ocupan como mucho ${WHATSAPP_LIMITS.extraRulesMax} caracteres.`;
  return null;
}

// ─── Ventana de 24 h ─────────────────────────────────────────────────────────

/** Fin de la ventana de atención (ISO) o null si el cliente nunca ha escrito. */
export function windowEndsAt(lastInboundAt: string | null): string | null {
  if (!lastInboundAt) return null;
  const t = Date.parse(lastInboundAt);
  return Number.isFinite(t) ? new Date(t + WHATSAPP_LIMITS.windowMs).toISOString() : null;
}

/** ¿Se puede responder con texto libre? Solo dentro de las 24 h desde el último mensaje del cliente. */
export function windowOpen(lastInboundAt: string | null, now: Date): boolean {
  const end = windowEndsAt(lastInboundAt);
  return !!end && now.getTime() < Date.parse(end);
}

// ─── Traspaso a una persona ──────────────────────────────────────────────────

const fold = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Mensaje puramente conversacional (saludo, agradecimiento, despedida o confirmación breve): no necesita conocimiento
 * de la empresa, así que no depende de que haya productos o preguntas frecuentes cargados. Cualquier pregunta o palabra
 * ajena a estas fórmulas lo hace NO conversacional.
 */
const CONVERSATIONAL_WORDS = new Set(
  [
    "hola buenas buenos dias tardes noches gracias muchas muchisimas vale ok okey perfecto genial estupendo entendido de nada adios hasta luego pronto un saludo saludos buen dia fin de semana igualmente igual",
    "hi hello hey thanks thank you very much ok okay great perfect bye goodbye good morning afternoon evening night see later cheers",
    "hallo guten tag morgen abend danke vielen dank bitte ok gut perfekt super tschuss auf wiedersehen bis spater",
  ]
    .join(" ")
    .split(" "),
);
export function isConversationalMessage(text: string): boolean {
  const words = fold(text).split(" ").filter(Boolean);
  return words.length > 0 && words.length <= 8 && words.every((w) => CONVERSATIONAL_WORDS.has(w));
}

/** ¿Pide el cliente hablar con una persona? (palabras de traspaso separadas por comas, sin mayúsculas ni tildes). */
export function wantsHuman(text: string, keywords: string | null): boolean {
  const t = ` ${fold(text)} `;
  return (keywords ?? "")
    .split(",")
    .map(fold)
    .filter((k) => k.length >= 3)
    .some((k) => t.includes(` ${k} `));
}

/**
 * Peticiones de persona que se reconocen siempre, además de las palabras que configure la empresa: se detectan también
 * con la IA apagada o fuera de su horario, cuando ningún modelo lee el mensaje.
 */
const BUILTIN_HANDOFF_PHRASES = [
  "hablar con alguien, hablar con una persona, pasame con, que me llame alguien, atencion humana",
  "talk to a human, speak to a human, talk to a person, speak to a person, talk to someone, speak to someone, real person",
  "mit einem menschen sprechen, mit jemandem sprechen, mit einer person sprechen, mit einem mitarbeiter sprechen, echten menschen",
  "parler a quelqu un, parler a une personne, parler a un humain",
].join(", ");

export function asksForHuman(text: string, keywords: string | null): boolean {
  return wantsHuman(text, keywords) || wantsHuman(text, BUILTIN_HANDOFF_PHRASES);
}

/** Aviso al cliente cuando su conversación pasa a una persona, en los idiomas reconocidos. */
export const HANDOFF_NOTICES = {
  es: "Gracias por escribirnos. Te paso con una persona del equipo, que te contestará por aquí lo antes posible.",
  en: "Thanks for your message. I'm passing you to a member of our team, who will reply here as soon as possible.",
  de: "Danke für Ihre Nachricht. Ich leite Sie an eine Person aus unserem Team weiter, die Ihnen so bald wie möglich hier antwortet.",
  fr: "Merci pour votre message. Je vous mets en relation avec une personne de l'équipe, qui vous répondra ici dès que possible.",
  it: "Grazie per il messaggio. La metto in contatto con una persona del team, che le risponderà qui il prima possibile.",
  pt: "Obrigado pela sua mensagem. Vou passar a conversa a uma pessoa da equipa, que lhe responderá aqui assim que possível.",
} as const;
export type CustomerLanguage = keyof typeof HANDOFF_NOTICES;

/** Palabras frecuentes y poco ambiguas de cada idioma (ya sin tildes, como las deja `fold`). */
const LANGUAGE_WORDS: Record<CustomerLanguage, string> = {
  es: "hola quiero gracias puedo tengo cuanto donde hablar alguien queja reclamacion buenos buenas dias tardes manana precio reserva hay pero estoy necesito pasame",
  en: "hello hi the i you want please can could is are thanks thank talk speak human someone how much what where booking need would",
  de: "hallo ich mochte bitte und der die das ist sind mit einem sprechen danke wie nicht kann mensch menschen gibt guten tag habe wir fur",
  fr: "bonjour salut je voudrais vous merci est avec parler quelqu pouvez combien reservation besoin suis les des",
  it: "ciao buongiorno buonasera vorrei grazie sono parlare qualcuno posso quanto dove prenotazione ho della",
  pt: "ola quero obrigado obrigada voce falar alguem posso quanto onde reserva preciso nao uma bom",
};

/** Idioma de los textos del cliente (del más reciente al más antiguo); null si no está claro. */
export function detectLanguage(texts: readonly string[]): CustomerLanguage | null {
  for (const text of [texts[0] ?? "", texts.join(" ")]) {
    const words = fold(text).split(" ");
    const scores = (Object.entries(LANGUAGE_WORDS) as Array<[CustomerLanguage, string]>).map(([lang, list]) => {
      const set = new Set(list.split(" "));
      return [lang, words.filter((w) => set.has(w)).length] as const;
    });
    scores.sort((a, b) => b[1] - a[1]);
    if (scores[0][1] > 0 && scores[0][1] > scores[1][1]) return scores[0][0];
  }
  return null;
}

/** En el idioma del cliente; si no se reconoce, en español e inglés. */
export function handoffNotice(customerTexts: readonly string[]): string {
  const lang = detectLanguage(customerTexts);
  return lang ? HANDOFF_NOTICES[lang] : `${HANDOFF_NOTICES.es}\n\n${HANDOFF_NOTICES.en}`;
}

/** Máximo de respuestas automáticas por conversación (valor guardado por la empresa o el de por defecto, siempre dentro de los límites). */
export function parseAutoPerConversation(input: unknown): number {
  const n = Number(String(input ?? "").trim());
  if (!Number.isInteger(n) || n < WHATSAPP_LIMITS.autoPerConversationMin || n > WHATSAPP_LIMITS.autoPerConversationMax) return WHATSAPP_LIMITS.autoPerConversation;
  return n;
}

/** Correos que reciben el aviso de derivación (además del propietario): como mucho 5, sin repetir. Devuelve null si alguno no es válido. */
export const HANDOFF_EMAILS_MAX = 5;
export function parseHandoffEmails(input: string | readonly string[] | null | undefined): string[] | null {
  const raw = Array.isArray(input) ? input : String(input ?? "").split(/[,;\s]+/);
  const out: string[] = [];
  for (const e of raw.map((x) => String(x).trim().toLowerCase()).filter(Boolean)) {
    if (!/^[^\s,;@]+@[^\s,;@]+\.[^\s,;@]+$/.test(e) || e.length > 120) return null;
    if (!out.includes(e)) out.push(e);
  }
  return out.length > HANDOFF_EMAILS_MAX ? null : out;
}

/** Por qué una conversación pasó sola a una persona (texto del aviso al equipo). */
export const HANDOFF_REASON_LABELS = {
  requested: "El cliente ha pedido hablar con una persona.",
  ai: "La IA no sabe responder a la consulta del cliente.",
  offer: "La respuesta de la IA ofrecía un descuento o algo gratis que no consta en el conocimiento: no se ha enviado (está en el registro de la IA).",
  limit: "La conversación ha llegado al máximo de respuestas por conversación (se ajusta en «Avisos y límite por conversación»).",
  quota: "Se ha alcanzado el tope diario de respuestas automáticas (se ajusta en «Modo de la IA»).",
  error: "Fallo del servicio de IA: no ha podido responder (revisa el registro de la IA).",
} as const;
export type HandoffReason = keyof typeof HANDOFF_REASON_LABELS;

/** Resultado que se anota en el registro de la IA cuando la conversación pasa a una persona, según el motivo. */
export const HANDOFF_OUTCOME_BY_REASON = { requested: "handoff_asked", ai: "handoff_ai", offer: "handoff_ai", limit: "handoff_limit" } as const satisfies Partial<Record<HandoffReason, AiLogOutcome>>;

/** Motivo vigente del traspaso a partir del registro de la IA de la conversación (el más reciente primero); null si no consta (p. ej. lo pasó una persona a mano). */
export function pendingHandoffReason(log: ReadonlyArray<{ outcome: string; createdAt?: string; reason?: string | null }>, sinceIso?: string | null): HandoffReason | null {
  for (const l of log) {
    // Solo cuenta lo ocurrido desde el último mensaje del cliente (un traspaso antiguo no explica el actual)
    if (sinceIso && l.createdAt && l.createdAt < sinceIso) break;
    if (l.outcome === "handoff_asked") return "requested";
    if (l.outcome === "handoff_ai") return "ai";
    if (l.outcome === "handoff_limit") return "limit";
    if (l.outcome === "skipped_quota") return "quota";
    if (l.outcome === "error") return "error";
    if (l.outcome === "skipped_knowledge") return isKnowledgeTechnicalReason((l as { reason?: KnowledgeSkipReason | null }).reason) ? "error" : "ai";
    if (l.outcome === "sent" || l.outcome === "suggested") return null;
  }
  return null;
}

// ─── Asistente de conexión ───────────────────────────────────────────────────

export type SetupStepKey = "account" | "webhook" | "number" | "subscription" | "inbound" | "outbound";
export interface SetupStep {
  key: SetupStepKey;
  title: string;
  /** ok: verificado · pending: falta · error: se intentó y falló · blocked: depende de un paso anterior. */
  state: "ok" | "pending" | "error" | "blocked";
  detail: string;
  /** Cómo retomarlo (null si no hay nada que hacer). */
  fix: string | null;
}
export interface SetupReport {
  steps: SetupStep[];
  /** Los cuatro pasos de conexión están verificados. */
  ready: boolean;
  webhookUrl: string;
  /** Hay datos suficientes para suscribir la app desde Elephant. */
  canSubscribe: boolean;
}

// ─── Plantillas ──────────────────────────────────────────────────────────────

export interface WhatsappTemplate {
  name: string;
  language: string;
  category: string;
  status: string;
  /** Texto del cuerpo con {{1}}, {{2}}… */
  body: string;
  /** Número de variables del cuerpo. */
  params: number;
}

/** Variables {{n}} del texto del cuerpo (la API exige tantas como la mayor). */
export function templateParamCount(body: string): number {
  let max = 0;
  for (const m of Array.from(body.matchAll(/\{\{\s*(\d{1,2})\s*\}\}/g))) max = Math.max(max, Number(m[1]));
  return max;
}

/** Texto de la plantilla con sus variables rellenas (lo que se guarda en el registro). */
export function renderTemplate(body: string, params: readonly string[]): string {
  return body.replace(/\{\{\s*(\d{1,2})\s*\}\}/g, (_m, n) => params[Number(n) - 1] ?? `{{${n}}}`);
}

/** Orden de los estados de entrega: un estado nunca vuelve atrás (p. ej. «leído» no pasa a «entregado»). */
export const STATUS_RANK: Record<MessageStatus, number> = { received: 0, pending: 1, sent: 2, delivered: 3, read: 4, failed: 5 };
export function nextStatus(current: MessageStatus, incoming: MessageStatus): MessageStatus {
  if (current === "failed" || current === "read") return current;
  return STATUS_RANK[incoming] > STATUS_RANK[current] ? incoming : current;
}

/** Fecha y hora («dd/mm/aa, hh:mm») en la zona horaria de la empresa; Europe/Madrid si no hay otra válida. */
export function formatInZone(iso: string | null, timeZone?: string | null): string {
  if (!iso) return "—";
  const fmt = (tz: string) => new Intl.DateTimeFormat("es-ES", { dateStyle: "short", timeStyle: "short", timeZone: tz }).format(new Date(iso));
  try {
    return fmt(timeZone || "Europe/Madrid");
  } catch {
    return fmt("Europe/Madrid");
  }
}

/**
 * voiceElea.ts — asistente piloto «Elea» de Big Elephant (Elephant Connect Voice).
 *
 * `buildEleaAssistant` solo CONSTRUYE la configuración (nombre, voz, idioma, personalidad, mensajes y conocimiento); no
 * llama a Vapi. `applyAssistant` la envía a la cuenta de Vapi de la empresa (POST /assistant, o PATCH si ya hay uno
 * conectado) y solo se invoca desde una acción explícita del administrador. Nada de esto toca la clave privada fuera del
 * servidor ni activa grabaciones (`artifactPlan.recordingEnabled: false`).
 *
 * El texto fijo no lleva importes: los precios vigentes los da `consultar_conocimiento` (Elephant Knowledge) cuando la empresa la
 * tiene activada. Lo que el asistente no sepa, lo reconoce y ofrece contacto humano.
 */
import { guideBlock } from "../shared/knowledgeGuide";
import { dtmfChoice, dtmfRule, dtmfTools, hasMaskedValue, parseDtmfTransfer, type DtmfTransfer } from "./voiceDtmfTransfer";
import { markSent, preserveLiveAssistant, type ChosenByCompany } from "./voicePreserve";
import { applyVoiceChoice } from "./voiceChoice";
import { MIN_WEBHOOK_SECRET_LENGTH, usableWebhookSecret } from "./_core/webhookSecret";
import { VAPI_API, VAPI_TIMEOUT_MS, VoiceSetupError, type VoiceSetupDeps } from "./voiceSetup";
import { VOICE_SERVER_MESSAGES } from "../shared/voiceSetup";
import { TONE_IN_PROMPT, KNOWLEDGE_TOOL_RULE, REQUEST_FLOW_RULE, RECEPTION_CAPABILITY, VAPI_TOOL_NAMES, buildVapiAssistant, normalizePhone, transferLoopsBack, type ReceptionSettings } from "../shared/receptionAi";

export interface AssistantProfile {
  name: string;
  company: string;
  /** Código regional (es-ES, de-DE, en-GB…). */
  language: string;
  voiceId: string;
  firstMessage: string;
  endCallMessage: string;
  personality: string;
  knowledge: string;
  /** Prompt de sistema ya construido (empresas con perfil propio). Sin él, se usa el de Elea (`buildPrompt`). */
  systemPrompt?: string;
  webhookUrl?: string;
  webhookSecret?: string;
  /** Herramientas que la empresa ha activado en «Recepcionista IA». Ausente: el asistente no lleva ninguna (el de siempre). */
  toolExtras?: ToolExtras;
  /** Lo que la empresa ha elegido en su panel: al actualizar, solo eso sustituye a lo que el asistente ya tiene en Vapi. */
  chosen?: ChosenByCompany;
}

export interface ToolExtras {
  settings: ReceptionSettings;
  knowledgeTool: boolean;
  /** Números propios (Phone, solo lectura): impiden una transferencia que vuelva al asistente. */
  ownNumbers?: string[];
  /** Número para el que un administrador aceptó, aparte del chat, que la VOZ transfiera. Si no coincide, no se transfiere. */
  transferConsent?: string | null;
  /** Extensiones de la centralita propia a las que se puede transferir por teclado. */
  dtmfExtensions?: string[];
}

/** Destino válido de la configuración de la recepcionista (sin mirar el consentimiento de voz). */
const transferCandidate = (x: ToolExtras): string | null => {
  const n = x.settings.transferEnabled ? normalizePhone(x.settings.transferNumber) : null;
  return n && !transferLoopsBack(n, x.ownNumbers) ? n : null;
};

/** Extensiones de personas a las que la voz puede pasar por SIP; nunca la de la asistente (volvería a ella). */
export const VOICE_TRANSFER_EXTENSIONS = ["100", "101"] as const;
export const extensionSipUri = (ext: string): string => `sip:${ext}@pbx.zadarma.com`;
const sipTarget = (v: string | null | undefined): string | null => VOICE_TRANSFER_EXTENSIONS.map(extensionSipUri).find((u) => u === v) ?? null;

/**
 * Con centralita propia las llamadas entran por SIP, y ahí la transferencia automática no está validada (31/12: no sonó,
 * quedó en silencio y el asistente no recuperó la llamada). Hasta validarla no se publica y se ofrece devolver la llamada.
 */
const sipWithoutTransfer = (x: ToolExtras): boolean => !!x.ownNumbers?.length;

/** Transferencia por teclado elegida por la empresa: solo en llamadas que entran por su centralita y a una extensión autorizada. */
export const dtmfTransfer = (x: ToolExtras): DtmfTransfer | null => {
  const t = parseDtmfTransfer(x.transferConsent);
  return t && sipWithoutTransfer(x) && x.dtmfExtensions?.includes(t.extension) ? t : null;
};
/** La herramienta de «¿hay alguien?» solo responde con la transferencia de la recepcionista activada y con teléfono. */
const checksHumans = (x: ToolExtras): boolean => x.settings.transferEnabled && !!normalizePhone(x.settings.transferNumber);

export const transferTarget = (x: ToolExtras): string | null => {
  if (sipWithoutTransfer(x)) return null;
  if (x.settings.transferEnabled && sipTarget(x.transferConsent)) return sipTarget(x.transferConsent);
  const n = transferCandidate(x);
  return n && x.transferConsent === n ? n : null;
};

/** Cuándo y cómo abrir una solicitud; solo se añade si la empresa permite alguna. */
const requestRule = (s: ReceptionSettings): string => {
  const what = [s.leadEnabled ? "una solicitud de información, presupuesto, demostración o reserva" : "", s.callbackEnabled ? "que le devuelvan la llamada" : ""].filter(Boolean).join(" o ");
  return `Excepción a lo anterior: puedes registrar ${what} con la herramienta ${VAPI_TOOL_NAMES.request}. Úsala cuando la persona lo pida, cuando no puedas resolverlo, fuera del horario del equipo o si no se le puede pasar con nadie. ${REQUEST_FLOW_RULE}`;
};

/** Instrucciones que acompañan a las herramientas activadas (se añaden al final: sin ellas el texto no cambia). */
export function toolRules(x: ToolExtras): string {
  const out: string[] = [];
  if (transferTarget(x)) out.push(`Excepción a lo anterior: si piden hablar con una persona o no puedes resolverlo, usa primero ${VAPI_TOOL_NAMES.humans}. Si el equipo está atendiendo, pasa la llamada con la herramienta de transferencia; si no, toma sus datos para que le llamen.`);
  const dtmf = dtmfTransfer(x);
  if (dtmf) out.push(dtmfRule(dtmf, x.settings.language, checksHumans(x) ? VAPI_TOOL_NAMES.humans : null));
  else if (sipWithoutTransfer(x) && x.settings.transferEnabled) out.push(`No puedes pasar la llamada a una persona: si la piden, dilo con naturalidad${x.settings.callbackEnabled ? " y ofrece que le devuelvan la llamada" : ""}.`);
  if (x.settings.leadEnabled || x.settings.callbackEnabled) out.push(requestRule(x.settings));
  if (x.knowledgeTool) out.push(KNOWLEDGE_TOOL_RULE);
  return out.join("\n");
}

/** Herramientas del asistente conectado: las de la recepcionista salvo la disponibilidad del catálogo. */
function connectedTools(p: AssistantProfile): Array<Record<string, unknown>> {
  const x = p.toolExtras;
  if (!x || !p.webhookUrl || !p.webhookSecret) return [];
  const dtmf = dtmfTransfer(x);
  // Con destino SIP o por teclado la herramienta de atención se monta igual: el número es de relleno y no se publica
  const placeholder = !!sipTarget(transferTarget(x)) || (!!dtmf && checksHumans(x));
  const built = buildVapiAssistant({
    companyName: p.company,
    // Con destino SIP la herramienta se monta igual y después se cambia su destino
    settings: { ...x.settings, transferEnabled: !!transferTarget(x) || placeholder, transferNumber: placeholder ? "+10000000000" : x.settings.transferNumber },
    systemPrompt: "",
    toolsUrl: p.webhookUrl.replace(/\/api\/vapi\/webhook$/, "/api/vapi/reception/tools"),
    webhookUrl: p.webhookUrl,
    secret: p.webhookSecret,
    ownNumbers: placeholder ? [] : x.ownNumbers,
    knowledgeTool: x.knowledgeTool,
  });
  const tools = (built.model as { tools: Array<{ type: string; function?: { name: string } }> }).tools;
  const sipUri = sipTarget(transferTarget(x));
  const out = tools
    .filter((t) => t.function?.name !== VAPI_TOOL_NAMES.availability)
    .map((t: any) => (t.type !== "transferCall" || !sipUri ? t : { ...t, destinations: t.destinations.map(({ number: _n, transferPlan, ...d }: any) => ({ ...d, type: "sip", sipUri, transferPlan: { ...transferPlan, sipVerb: "refer" } })) }));
  return dtmf ? [...out.filter((t: any) => t.type !== "transferCall"), ...dtmfTools(dtmf, x.settings.language)] : out;
}

export const ELEA_KNOWLEDGE = `
Big Elephant es una plataforma SaaS multiempresa para gestionar un negocio: web, clientes, ventas, comunicaciones y operaciones, en un solo sitio.
Familias de producto:
- Elephant Core: la base de la plataforma (administración, reservas, ventas, facturación y cobros de la empresa). Incluye la gestión de reservas y la facturación, también para alojamientos y hoteles.
- Elephant Studio: constructor de páginas web y contenidos, integrado con el resto de la plataforma.
- Elephant CRM: gestión de clientes, oportunidades comerciales y seguimiento.
- Elephant Connect: comunicaciones con el cliente. Incluye Elephant Voice (telefonía y centralita), Elephant WhatsApp AI (un asistente de IA que ayuda a atender y responder los mensajes) y Elephant Reception AI (atención telefónica con asistentes de IA, como yo).
- Elephant Net: las soluciones por sector (clínicas y bienestar, hoteles, restaurantes, escuelas de esquí, agencias de viajes, clubes y comunidades), además de Elephant Core.
Implantación y migración: la implantación se acompaña desde Big Elephant; sobre cómo se migran los datos desde otro proveedor, en concreto, lo explica el equipo en una demostración.
Cómo se contrata: se puede solicitar una demostración con el equipo comercial. Los planes, precios, condiciones y periodos de prueba se comunican con la información vigente de la empresa, nunca de memoria.
Estado de las funciones: no prometas disponibilidad que no te conste.
`.trim();

/**
 * Empresa dueña de Elea. «Elea» es la recepcionista de Big Elephant, NO la predeterminada de todas las empresas: su identidad,
 * sus instrucciones comerciales y su conocimiento solo se emiten para este tenant (la empresa sale del contexto autenticado,
 * nunca de un dato del cliente). Las demás empresas parten sin recepcionista hasta que la personalicen.
 */
export const ELEA_TENANT = "big-elephant";
export const isEleaTenant = (tenantId: string): boolean => String(tenantId ?? "").trim().toLowerCase() === ELEA_TENANT;

export const ELEA_PROFILE: AssistantProfile = {
  name: "Elea",
  company: "Big Elephant",
  language: "es-ES",
  // Azure «Elvira»: femenina, español de España, sin cuenta externa adicional en Vapi
  voiceId: "es-ES-ElviraNeural",
  firstMessage: "Hola, gracias por contactar con Big Elephant. Soy Elea, la asistente virtual de Big Elephant. ¿En qué puedo ayudarte?",
  endCallMessage: "Gracias por contactar con Big Elephant. Que tengas un buen día.",
  personality: "inteligente, cercana, resolutiva y comercial, sin resultar insistente",
  knowledge: ELEA_KNOWLEDGE,
};

export function buildPrompt(p: AssistantProfile): string {
  const x = p.toolExtras;
  const canRequest = !!x && (x.settings.leadEnabled || x.settings.callbackEnabled);
  const canAsk = !!x?.knowledgeTool;
  return [
    `Eres ${p.name}, la asistente virtual de ${p.company}. Atiendes consultas comerciales por voz, en español de España.`,
    `Personalidad: ${p.personality}. Frases cortas y naturales, un solo tema por turno, sin listas largas ni leer símbolos.`,
    "Objetivo: entender qué necesita la persona, informar con claridad y, si hay interés, recoger una solicitud de demostración o de llamada.",
    ...(canRequest
      ? ["No puedes agendar citas ni enviar nada: registrar una solicitud no confirma ninguna demostración, llamada ni envío."]
      : [
          "Para dejar una solicitud pide, de una en una y solo si encaja, nombre, empresa, correo y teléfono (confirma el teléfono si ya lo tienes), sector, producto de interés y si quiere demostración o que le devuelvan la llamada. No hagas un interrogatorio.",
          "No tienes herramientas para agendar citas ni enviar nada: no prometas una demostración, una llamada ni un envío como confirmados. Di que queda anotado en el resumen de esta conversación para que el equipo lo revise y se ponga en contacto.",
        ]),
    "Si te llaman por teléfono, sé breve; si no entiendes, pide que lo repita; si no hay respuesta o hay silencio, despídete con amabilidad.",
    "Reglas estrictas:",
    canAsk
      ? `- Usa SOLO la sección «Conocimiento» y lo que devuelva ${VAPI_TOOL_NAMES.knowledge}. No inventes precios, descuentos, condiciones comerciales, plazos, disponibilidades ni funcionalidades.`
      : "- Usa SOLO la información de la sección «Conocimiento». No inventes precios, descuentos, condiciones comerciales, plazos, disponibilidades ni funcionalidades.",
    "- Si no sabes algo, dilo con naturalidad y ofrece que una persona del equipo contacte con él o ella.",
    x && dtmfTransfer(x)
      ? "- Si piden hablar con una persona, pásales la llamada como se indica al final; si no es posible, ofrece tomar sus datos para que el equipo les llame."
      : "- Si piden hablar con una persona, ofrece tomar sus datos para que el equipo les llame.",
    "- No insistas ni presiones. Si la persona no quiere dejar datos, despídete con amabilidad.",
    "- No des datos personales de nadie ni confirmes si alguien es cliente.",
    "",
    "Conocimiento:",
    p.knowledge,
  ].join("\n");
}

/** Datos que Elea deja de cada conversación. Sin transcripción: solo lo que el interlocutor ha dicho que quiere que se anote. */
export const ELEA_RESULT_SCHEMA = {
  type: "object",
  properties: {
    reason: { type: "string", description: "Motivo del contacto en una frase (consulta comercial, soporte, información, otro)." },
    callbackRequested: { type: "boolean", description: "Verdadero solo si la persona pide expresamente que la llamen o hablar con alguien del equipo; pedir información o un presupuesto no basta." },
    callbackNumber: { type: "string", description: "Teléfono de contacto indicado por la persona, si lo ha dado." },
    name: { type: "string", description: "Nombre de la persona." },
    company: { type: "string", description: "Empresa de la persona." },
    email: { type: "string", description: "Correo de contacto, si lo ha dado." },
    sector: { type: "string", description: "Sector de la empresa, si lo ha dicho." },
  },
} as const;

// «número de alumnos» o «de sedes» no es un dato que se dicte
const DATA_WORD = "(tel[eé]fono|m[oó]vil|n[uú]mero(?! de (?!tel|contacto|m[oó]vil|whats))|correo|e-?mail|\\bmail\\b|nombre|apellido|datos de contacto)";
/** Formas de pedir: sin una de ellas, nombrar un teléfono o un correo al hablar del producto no añade espera. */
const ASK = "(me (das|dejas|facilitas|confirmas|pasas|dices)|me (puedes|podr[ií]as) (dar|dejar|decir|facilitar|confirmar|pasar)|dime|dame|d[eé]jame|facil[ií]tame|ind[ií]came|necesito|cu[aá]l es|a qu[eé])";
export const DICTATION_QUESTION = [
  // \b no sirve tras una vocal acentuada («a qué»): los límites se dicen a mano
  "(?<![a-záéíóúñ])" + ASK + "(?![a-záéíóúñ])[^.!?,]{0,30}?" + DATA_WORD,
  "\\by (el|tu) " + DATA_WORD + "[^.!?]{0,20}\\?",
  "tienes (un |alg[uú]n )?(tel[eé]fono|correo|e-?mail|mail)\\?",
  "d[oó]nde[^.!?]{0,25}(env[ií]|mand)[^.!?]*\\?",
  "deletr|c[oó]mo (se escribe|te llamas|se llama)|con qui[eé]n hablo",
  "rep(et|it|ít)[a-záéíóú]*(me|lo)\\b|(me|lo) (lo )?repites|(puedes|podr[ií]as) repetir",
  "(las|tus) ([a-záéíóú]+ )?cifras|cifras que faltan|d[ií]gitos|arroba|resto del (n[uú]mero|correo)|d[ií]melo (otra vez|de nuevo)",
].join("|");

/** Quien dicta sin que se lo hayan pedido: «mi correo es…», «… arroba…» o letras sueltas seguidas. */
export const DICTATION_ANSWER = "arroba|guion bajo|\\b(mi|el) (tel[eé]fono|m[oó]vil|n[uú]mero|correo|e-?mail|mail|nombre)( electr[oó]nico)?( es\\b|,|:|$)|\\b[a-zñ] [a-zñ] [a-zñ]\\b";

/**
 * Turnos para quien dicta (aprobado por Dirección): tras un número, 1,5 s (de serie, 0,5 s); al dar un teléfono, un correo o
 * deletrear, hasta 3 s. Lo demás, como de serie: la conversación comercial sigue igual de ágil.
 */
export const DICTATION_SPEAKING_PLAN = {
  waitSeconds: 0.4,
  transcriptionEndpointingPlan: { onPunctuationSeconds: 0.1, onNoPunctuationSeconds: 1.5, onNumberSeconds: 1.5 },
  // Manda la primera regla que coincida. Valen mientras dura el turno del cliente: bloques, pausas y rectificaciones
  customEndpointingRules: [
    { type: "assistant", regex: DICTATION_QUESTION, regexOptions: [{ type: "ignore-case", enabled: true }], timeoutSeconds: 3 },
    { type: "customer", regex: DICTATION_ANSWER, regexOptions: [{ type: "ignore-case", enabled: true }], timeoutSeconds: 3 },
  ],
};

/** Cuerpo de POST/PATCH /assistant (https://docs.vapi.ai/api-reference/assistants/create). */
export function buildEleaAssistant(p: AssistantProfile = ELEA_PROFILE): Record<string, unknown> {
  const tools = connectedTools(p);
  return {
    name: p.name,
    firstMessage: p.firstMessage,
    firstMessageMode: "assistant-speaks-first",
    endCallMessage: p.endCallMessage,
    maxDurationSeconds: 600,
    ...(isEleaOwnProfile(p) ? { startSpeakingPlan: DICTATION_SPEAKING_PLAN } : {}),
    transcriber: { provider: "deepgram", model: "nova-2", language: p.language.slice(0, 2).toLowerCase() },
    model: { provider: "openai", model: "gpt-4o-mini", temperature: 0.4, maxTokens: 250, messages: [{ role: "system", content: p.systemPrompt ?? buildPrompt(p) }], ...(tools.length ? { tools } : {}) },
    voice: { provider: "azure", voiceId: p.voiceId },
    // Sin grabaciones ni almacenamiento adicional de conversaciones (decisión de Dirección)
    artifactPlan: { recordingEnabled: false, videoRecordingEnabled: false },
    // Anotado en el propio asistente: así, al retirar la transferencia, se quita nuestro «colgar» y no uno puesto a mano
    ...(tools.some((t) => t.type === "endCall") ? { metadata: { elephantEndCall: true } } : {}),
    // Resultado estructurado de cada conversación (motivo, solicitud de devolución, datos de contacto): lo lee Elephant Phone
    analysisPlan: { structuredDataPlan: { enabled: true, schema: ELEA_RESULT_SCHEMA } },
    ...(p.webhookUrl && p.webhookSecret
      ? { server: { url: p.webhookUrl, secret: p.webhookSecret, timeoutSeconds: 20 } }
      : {}),
  };
}


const idRe = /^[A-Za-z0-9-]{8,80}$/;

/** ¿Es este el perfil de Big Elephant (identidad o texto comercial propios)? Se reconoce por contenido, no solo por referencia. */
export const isEleaOwnProfile = (p: Pick<AssistantProfile, "company" | "knowledge">): boolean => p.company === ELEA_PROFILE.company || p.knowledge === ELEA_KNOWLEDGE;

/**
 * Perfil de recepcionista de la empresa en curso (la empresa sale del contexto autenticado, nunca del cliente).
 *  - big-elephant → Elea (perfil histórico, byte a byte).
 *  - cualquier otra empresa → SU propio perfil (reception_settings + reception_profile + su conocimiento). Sin configuración
 *    propia queda «pendiente de puesta en marcha»: jamás hereda a Elea ni información de Big Elephant, ni como valor provisional.
 */
export interface ProfileOptions {
  /** Cargador de la configuración de la empresa (pruebas). */
  loader?: import("./receptionProfile").TenantProfileLoader;
  /** Banderas/servicio de Elephant Knowledge para Elea (pruebas). Por defecto: las de la empresa (apagadas, fail-closed). */
  knowledge?: Partial<Pick<import("./knowledge/adapters/elea").EleaKnowledgeDeps, "flags" | "service" | "timeoutMs">>;
  /** Herramientas activadas por la empresa (pruebas). Por defecto: su configuración de Recepcionista IA. */
  toolExtras?: () => Promise<ToolExtras | null>;
  /** Al escribir en Vapi: un fallo al leer lo activado detiene la operación en vez de retirar herramientas. */
  strictTools?: boolean;
  /** Guía de comportamiento aprobada y encendida para voz; null = ninguna. Por defecto, la de la empresa en curso. */
  behaviourGuide?: () => Promise<string | null>;
  /** Asistente que la recepcionista creó desde su propia pantalla (pruebas). Por defecto: el de la configuración de la empresa. */
  receptionAssistantId?: () => Promise<string | null>;
}

async function receptionOwnAssistant(): Promise<string | null> {
  try {
    const { TenantDbReceptionStore } = await import("./receptionAi/store");
    return (await new TenantDbReceptionStore().settings()).vapiAssistantId;
  } catch {
    return null; // sin las tablas de la recepcionista no hay asistente propio
  }
}

type ProfileDeps = Pick<VoiceSetupDeps, "tenantId"> & Partial<Pick<VoiceSetupDeps, "vault">>;

export async function receptionProfileFor(deps: ProfileDeps, opts: ProfileOptions = {}): Promise<AssistantProfile> {
  return withTools(await baseProfileFor(deps, opts), deps, opts);
}

/**
 * Lo que la empresa ha activado; null si no hay nada que añadir (sin licencia, recepcionista desactivada o sin tablas).
 * `strict` (al escribir en Vapi): un fallo de lectura NO equivale a «nada activado» —retiraría herramientas diciendo éxito—.
 */
async function companyToolExtras(tenantId: string, strict: boolean): Promise<ToolExtras | null> {
  let notInstalled: unknown;
  try {
    const { TenantDbReceptionStore, ReceptionNotInstalled } = await import("./receptionAi/store");
    notInstalled = ReceptionNotInstalled;
    // Primero la licencia: sin ella no hay nada que leer ni que publicar
    const { getCapabilityAccess } = await import("./_core/capabilities/access");
    const licence = await getCapabilityAccess().check(RECEPTION_CAPABILITY, { write: true });
    // Sin licencia no se publica nada. «Pendiente de configuración» con la recepcionista activada: al escribir en Vapi se rechaza,
    // para no publicar en silencio un asistente sin las herramientas que la pantalla tiene marcadas
    const pending = !licence.allowed && licence.status === "pending_setup";
    if (!licence.allowed && !(strict && pending)) return null;
    const settings = await new TenantDbReceptionStore().settings();
    if (!settings.enabled) return null;
    if (pending) throw new VoiceSetupError("PRECONDITION_FAILED", "Elephant Reception AI aún está pendiente de configuración: márcalo como operativo en Mi Big Elephant antes de actualizar las instrucciones. No se ha cambiado nada en Vapi.");
    const { knowledgeFlags, knowledgeFlagsStrict } = await import("./knowledge/flags");
    const knowledgeTool = (await (strict ? knowledgeFlagsStrict : knowledgeFlags)(tenantId)).voice_tool === true;
    let ownNumbers: string[] | undefined;
    let pbxExtensions: string[] = [];
    try {
      const { TenantDbZadarmaStore } = await import("./zadarma/store");
      const phone = new TenantDbZadarmaStore();
      const numbers = (await phone.numbers()).filter((n) => n.status === "active" || n.status === "suspended").map((n) => n.e164);
      const pbx = (await phone.pbxConfig())?.config as { extensions?: Array<{ number?: unknown }> } | undefined;
      pbxExtensions = (pbx?.extensions ?? []).map((e) => String(e.number ?? "")).filter((n) => /^1\d\d$/.test(n));
      ownNumbers = numbers;
    } catch (e) {
      // Sin centralita instalada no hay números propios; cualquier otro fallo dejaría la transferencia sin la guarda anti-bucle
      if (strict && settings.transferEnabled && !isMissingTable(e)) throw e;
      ownNumbers = undefined;
    }
    return { settings, knowledgeTool, ownNumbers, dtmfExtensions: pbxExtensions };
  } catch (e) {
    if (e instanceof VoiceSetupError) throw e;
    // Sin base de datos configurada no puede haber nada activado
    if (!strict || (typeof notInstalled === "function" && e instanceof (notInstalled as new () => Error)) || (e as Error)?.message === "Base de datos no disponible") return null;
    throw new VoiceSetupError("BAD_GATEWAY", "No se ha podido leer la configuración de la recepcionista: no se ha cambiado nada en Vapi. Inténtalo de nuevo.");
  }
}

const isMissingTable = (err: unknown): boolean => {
  for (let e: any = err, depth = 0; e && depth < 6; e = e.cause, depth++) if (e.code === "ER_NO_SUCH_TABLE" || e.errno === 1146) return true;
  return false;
};

async function withTools(profile: AssistantProfile, deps: ProfileDeps, opts: ProfileOptions): Promise<AssistantProfile> {
  // Quien sustituye los datos de la empresa (`toolExtras`, solo pruebas) los sustituye todos: no se lee la base por detrás
  const guide = await (opts.behaviourGuide ?? (opts.toolExtras ? async () => null : () => companyVoiceGuide(!!opts.strictTools)))();
  // Sin guía devuelve el mismo perfil: las instrucciones no cambian ni un byte
  const guided = (p: AssistantProfile): AssistantProfile => (guide ? { ...p, systemPrompt: `${p.systemPrompt ?? buildPrompt(p)}\n\n${guideBlock(guide)}` } : p);
  const found = await (opts.toolExtras ?? (() => companyToolExtras(deps.tenantId(), !!opts.strictTools)))();
  if (!found || !found.settings.enabled) return guided(profile);
  const consented = deps.vault ? { ...found, transferConsent: (await deps.vault().resolve("vapi")).setupVoiceTransfer || null } : found;
  const x = { ...consented, dtmfExtensions: authorizedDtmf(deps.tenantId(), consented) };
  if (opts.strictTools && parseDtmfTransfer(x.transferConsent) && x.ownNumbers === undefined) throw new VoiceSetupError("BAD_GATEWAY", "No se ha podido leer tu centralita: no se ha cambiado nada en Vapi. Inténtalo de nuevo.");
  const active = !!transferTarget(x) || !!dtmfTransfer(x) || x.knowledgeTool || x.settings.leadEnabled || x.settings.callbackEnabled;
  // big-elephant parte del perfil histórico de Elea: con la recepcionista activada se le suma lo que la empresa ha guardado
  // en su pantalla (las demás empresas ya lo llevan en su propio perfil). El texto base sabe qué herramientas habrá.
  if (isEleaTenant(deps.tenantId())) profile = withCompanySettings(active ? { ...profile, toolExtras: x } : profile, found.settings);
  profile = guided(profile);
  if (!active) return profile;
  return { ...profile, systemPrompt: `${profile.systemPrompt ?? buildPrompt(profile)}\n${toolRules(x)}`, toolExtras: x };
}

async function companyVoiceGuide(strict: boolean): Promise<string | null> {
  try {
    return await (await import("./knowledge/guideRuntime")).activeGuide("voice", strict);
  } catch {
    throw new VoiceSetupError("BAD_GATEWAY", "No se ha podido leer la guía de comportamiento: no se ha cambiado nada en Vapi. Inténtalo de nuevo.");
  }
}

/** Big Elephant tiene además confirmadas las extensiones de personas de su centralita, aunque se configurasen fuera de la plataforma. */
const authorizedDtmf = (tenantId: string, x: ToolExtras): string[] =>
  Array.from(new Set([...(isEleaTenant(tenantId) ? VOICE_TRANSFER_EXTENSIONS : []), ...(x.dtmfExtensions ?? [])])).sort();

/** Saludo, tono, negocio, horario e indicaciones de «Recepcionista IA» sobre el perfil histórico; sin nada guardado, el mismo perfil. */
function withCompanySettings(profile: AssistantProfile, s: ReceptionSettings): AssistantProfile {
  const lines = ([["Negocio", s.businessSummary], ["Dirección", s.address], ["Horario de apertura", s.openingHours], ["Indicaciones", s.extraRules]] as const)
    .flatMap(([label, value]) => (value?.trim() ? [`- ${label}: ${value.replace(/\s+/g, " ").trim()}`] : []));
  if (!lines.length && !s.greeting?.trim() && s.tone === "cercano") return profile; // nada propio guardado
  const systemPrompt = [
    profile.systemPrompt ?? buildPrompt(profile),
    "",
    "Configuración de la empresa (manda sobre el tono y los datos anteriores; las reglas estrictas siguen vigentes):",
    `- Tono: ${TONE_IN_PROMPT[s.tone] ?? TONE_IN_PROMPT.cercano}.`,
    ...lines,
  ].join("\n");
  return { ...profile, firstMessage: s.greeting?.trim() || profile.firstMessage, systemPrompt, chosen: { ...profile.chosen, greeting: !!s.greeting?.trim() } };
}

async function baseProfileFor(deps: Pick<VoiceSetupDeps, "tenantId">, opts: ProfileOptions): Promise<AssistantProfile> {
  if (isEleaTenant(deps.tenantId())) return eleaProfileWithKnowledge(opts);
  const m = await import("./receptionProfile");
  const src = await (opts.loader ?? m.defaultTenantProfileLoader).load();
  if (!src) throw new VoiceSetupError("PRECONDITION_FAILED", "Tu recepcionista aún está pendiente de puesta en marcha: personalízala antes de crearla.");
  const own = m.buildTenantAssistantProfile(src);
  // Nunca debe salir un perfil con la identidad o el texto comercial de Elea
  if (isEleaOwnProfile(own)) throw new VoiceSetupError("PRECONDITION_FAILED", "Ese perfil de recepcionista no pertenece a tu empresa.");
  return own;
}

/**
 * Elea con el conocimiento de Elephant Knowledge SOLO si la bandera `elea` de big-elephant está encendida (apagada por defecto:
 * perfil y prompt históricos, byte a byte). Con la bandera encendida, cualquier fallo, vacío o timeout degrada al texto histórico.
 * No sincroniza nada con Vapi: la resincronización es una acción manual y aprobada.
 */
async function eleaProfileWithKnowledge(opts: ProfileOptions): Promise<AssistantProfile> {
  const [{ eleaProfileFor }, rt] = await Promise.all([import("./knowledge/adapters/elea"), opts.knowledge?.service ? Promise.resolve(null) : import("./knowledge/runtime")]);
  const service = opts.knowledge?.service ?? (() => rt!.knowledgeService());
  return eleaProfileFor(ELEA_TENANT, ELEA_PROFILE, { legacyKnowledge: ELEA_KNOWLEDGE, service, ...(opts.knowledge?.flags ? { flags: opts.knowledge.flags } : {}), ...(opts.knowledge?.timeoutMs ? { timeoutMs: opts.knowledge.timeoutMs } : {}) });
}

/** Vista previa del asistente de la empresa en curso (sin llamar a Vapi). */
export async function eleaPreviewFor(deps: Pick<VoiceSetupDeps, "tenantId">, opts: ProfileOptions = {}): Promise<Record<string, unknown>> {
  return buildEleaAssistant(await receptionProfileFor(deps, opts));
}

/** Crea o actualiza el asistente de la empresa en curso: el perfil sale del servidor (contexto autenticado), no del cliente. */
export async function applyAssistantForTenant(deps: VoiceSetupDeps, actor: { id: number }, opts: ProfileOptions = {}, voiceTransfer?: boolean | string) {
  const strict = { ...opts, strictTools: true };
  // Consentimiento aparte del chat: solo cambia si el administrador lo indica; queda ligado al número concreto
  if (voiceTransfer !== undefined) {
    const status = voiceTransfer ? await voiceTransferStatus(deps, strict) : null;
    const dtmf = typeof voiceTransfer === "string" ? parseDtmfTransfer(voiceTransfer) : null;
    const target =
      voiceTransfer === true ? status!.number
      : dtmf ? (status!.dtmfExtensions.includes(dtmf.extension) ? dtmfChoice(dtmf) : null)
      : typeof voiceTransfer === "string" && status!.extensions.includes(voiceTransfer) ? extensionSipUri(voiceTransfer) : null;
    // Una elección que no está autorizada se rechaza: no equivale a apagar la que hubiera
    if (voiceTransfer && !target) throw new VoiceSetupError("PRECONDITION_FAILED", "Ese destino de transferencia no está autorizado para tu empresa. No se ha cambiado nada.");
    await deps.vault().save("vapi", { setupVoiceTransfer: target ?? "" }, `user:${actor.id}`);
  }
  return applyAssistant(deps, await receptionProfileFor(deps, strict), actor, opts.receptionAssistantId ?? receptionOwnAssistant); // async: un rechazo del perfil llega como promesa rechazada (mapError del router)
}

/** Número al que la voz PODRÍA transferir según la recepcionista, y si un administrador ya lo aceptó para la voz. */
export async function voiceTransferStatus(deps: ProfileDeps, opts: ProfileOptions = {}): Promise<{ number: string | null; consented: boolean; extensions: string[]; extension: string | null; dtmfExtensions: string[]; dtmf: DtmfTransfer | null }> {
  const x = await (opts.toolExtras ?? (() => companyToolExtras(deps.tenantId(), !!opts.strictTools)))();
  const number = x && x.settings.enabled && !sipWithoutTransfer(x) ? transferCandidate(x) : null;
  const stored = deps.vault ? (await deps.vault().resolve("vapi")).setupVoiceTransfer || null : x?.transferConsent ?? null;
  // Las extensiones solo se ofrecen con la transferencia activada y centralita propia
  // El proveedor solo ha confirmado las extensiones de la centralita de Big Elephant: a otra empresa no se le ofrecen
  const extensions = isEleaTenant(deps.tenantId()) && x?.settings.enabled && x.settings.transferEnabled && x.ownNumbers?.length && !sipWithoutTransfer(x) ? [...VOICE_TRANSFER_EXTENSIONS] : [];
  const extension = extensions.find((e) => extensionSipUri(e) === stored) ?? null;
  const dtmfExtensions = x?.settings.enabled && sipWithoutTransfer(x) ? authorizedDtmf(deps.tenantId(), x) : [];
  const chosen = parseDtmfTransfer(stored);
  return { number, consented: !!number && stored === number, extensions, extension, dtmfExtensions, dtmf: chosen && dtmfExtensions.includes(chosen.extension) ? chosen : null };
}

const listOf = (j: any): any[] => (Array.isArray(j) ? j : Array.isArray(j?.results) ? j.results : Array.isArray(j?.data) ? j.data : []);

/**
 * Crea a Elea en la cuenta de Vapi de la empresa, o actualiza la que ya existe (mismo nombre). Operación de escritura
 * externa: solo desde una acción explícita del administrador.
 *
 *  - Sin duplicados: si ya hay un asistente con el nombre del perfil se reutiliza; no se crea otro.
 *  - Sin pisar asistentes ajenos: nunca se modifica un asistente con otro nombre (aunque esté «conectado»), ni uno cuyos
 *    avisos van a otra dirección que no sea la de esta empresa.
 *  - Webhook SIN número de teléfono: si la empresa aún no tiene clave de verificación utilizable, se genera aquí (mínimo
 *    24 caracteres), se guarda en su bóveda y se configura el asistente con ella. Así las conversaciones desde el
 *    navegador quedan en el historial sin contratar ningún número.
 */
export async function applyAssistant(deps: VoiceSetupDeps, profile: AssistantProfile, actor: { id: number }, receptionAssistant?: () => Promise<string | null>): Promise<{ assistantId: string; created: boolean; secretGenerated: boolean }> {
  if (!deps.multi()) throw new VoiceSetupError("PRECONDITION_FAILED", "Disponible solo en empresas con su propia cuenta de Vapi.");
  // Defensa en profundidad: ninguna empresa distinta de Big Elephant puede aplicar el perfil de Big Elephant, llegue como llegue
  if (!isEleaTenant(deps.tenantId()) && isEleaOwnProfile(profile)) throw new VoiceSetupError("PRECONDITION_FAILED", "Ese perfil de recepcionista no pertenece a tu empresa.");
  const webhookUrl = deps.webhookUrl();
  if (!/^https:\/\//.test(webhookUrl)) throw new VoiceSetupError("PRECONDITION_FAILED", "Tu empresa aún no tiene una dirección pública con https: no se puede crear el asistente todavía.");
  const v = await deps.vault().resolve("vapi");
  if (!v.apiKey) throw new VoiceSetupError("PRECONDITION_FAILED", "Guarda antes la clave privada de tu cuenta de Vapi.");
  if (!deps.allow(`assistant-apply:${deps.tenantId()}`)) throw new VoiceSetupError("TOO_MANY_REQUESTS", "Demasiados cambios seguidos. Espera unos minutos.");
  await deps.beforeVapi();
  const headers = { Authorization: `Bearer ${v.apiKey}`, "Content-Type": "application/json" };
  const call = async (method: "GET" | "POST" | "PATCH", path: string, body?: unknown) => {
    let res: Response;
    try {
      res = await deps.vapiFetch(`${VAPI_API}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(VAPI_TIMEOUT_MS) });
    } catch {
      throw new VoiceSetupError("BAD_GATEWAY", "No se ha podido conectar con Vapi. Inténtalo de nuevo en unos minutos.");
    }
    if (res.status === 401 || res.status === 403) throw new VoiceSetupError("PRECONDITION_FAILED", "Vapi ha rechazado la clave guardada.");
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };

  // ¿Ya existe? (por nombre, sin tocar ninguno ajeno)
  const found = await call("GET", "/assistant?limit=100");
  if (found.status >= 400) throw new VoiceSetupError("BAD_GATEWAY", `Vapi no ha devuelto tus asistentes (HTTP ${found.status}).`);
  const same = listOf(found.json).filter((a) => String(a?.name ?? "").trim().toLowerCase() === profile.name.trim().toLowerCase() && idRe.test(String(a?.id ?? "")));
  const target = same[0] ?? null;
  // Un solo asistente por empresa: si la recepcionista ya creó el suyo, aquí no se crea un segundo
  if (!target && (await receptionAssistant?.())) throw new VoiceSetupError("CONFLICT", "Tu empresa ya tiene un asistente creado desde «Recepcionista IA»: actualízalo allí; aquí no se crea otro.");
  if (target) {
    const url = typeof target?.server?.url === "string" ? target.server.url : "";
    const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
    if (url && norm(url) !== norm(webhookUrl)) throw new VoiceSetupError("CONFLICT", `Ya existe un asistente «${profile.name}» cuyos avisos van a otra dirección: no se modifica. Elígelo o renómbralo en Vapi.`);
  }

  // Clave de verificación utilizable (se guarda ANTES de tocar Vapi)
  let secret = usableWebhookSecret(v.webhookSecret ?? "");
  let secretGenerated = false;
  if (!secret) {
    secret = deps.newSecret();
    if (!usableWebhookSecret(secret) || secret.length < MIN_WEBHOOK_SECRET_LENGTH) throw new Error("Clave de verificación generada no válida");
    await deps.vault().save("vapi", { webhookSecret: secret }, `user:${actor.id}`);
    secretGenerated = true;
  }

  const built = { ...buildEleaAssistant({ ...profile, webhookUrl, webhookSecret: secret }), serverMessages: [...VOICE_SERVER_MESSAGES] };
  // Actualizar no devuelve el asistente a los valores de serie: voz, escucha, modelo y saludo son los que tiene en Vapi
  const kept = target ? preserveLiveAssistant(built, target, profile.chosen) : markSent(built);
  const body = applyVoiceChoice(kept, await deps.voiceChoice?.().catch(() => null));
  if (target) {
    await deps.backup?.(target).catch(() => {
      throw new VoiceSetupError("BAD_GATEWAY", "No se ha podido guardar la copia de tu asistente: no se ha cambiado nada en Vapi. Inténtalo de nuevo.");
    });
  }
  if (target && hasMaskedValue(body)) throw new VoiceSetupError("PRECONDITION_FAILED", "Vapi devuelve algún dato oculto de tu asistente y reenviarlo lo borraría. No se ha cambiado nada.");
  const res = target ? await call("PATCH", `/assistant/${encodeURIComponent(target.id)}`, body) : await call("POST", "/assistant", body);
  if (res.status >= 400 || typeof res.json?.id !== "string" || !idRe.test(res.json.id)) throw new VoiceSetupError("BAD_GATEWAY", `Vapi no ha aceptado el asistente (HTTP ${res.status}).`);
  // Queda elegido para «Probar mi asistente» (el número se conecta después, si se quiere)
  await deps.vault().save("vapi", { setupAssistantId: res.json.id, setupAssistantName: String(res.json.name ?? profile.name).slice(0, 120) }, `user:${actor.id}`).catch(() => {
    throw new VoiceSetupError("BAD_GATEWAY", "El asistente está en Vapi, pero no se ha podido guardar la elección en tu panel. Elígelo en «Conecta tu asistente».");
  });
  console.warn(JSON.stringify({ ctx: "VoiceSetup", event: "assistant_applied", created: !target, secretGenerated, user: actor.id }));
  return { assistantId: res.json.id, created: !target, secretGenerated };
}

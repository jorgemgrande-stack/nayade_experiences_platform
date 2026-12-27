/**
 * Elephant Voice («Llamadas IA», capacidad `voice-ai`): puesta en marcha del asistente de Vapi de la empresa. Función
 * pura que usan el servidor (voiceSetup.status) y el panel: a partir de los datos reales de la empresa decide qué pasos
 * están hechos.
 *
 * Pasos: clave privada de Vapi guardada y aceptada por Vapi → asistente elegido → número elegido → avisos de llamadas
 * (webhook) configurados en Vapi hacia el dominio de la empresa con su clave de verificación → primera llamada recibida.
 * «Listo» = los cinco hechos. Nada de esto cobra: los minutos de Vapi los factura Vapi en la cuenta de la empresa.
 */

export const VOICE_CAPABILITY = "voice-ai";
export const VOICE_CALLS_PATH = "/admin/atencion-comercial/agente-ia";
export const VOICE_SETUP_PATH = "/admin/atencion-comercial/agente-ia/puesta-en-marcha";
/** Endpoint del Core que recibe los avisos de Vapi (server/vapiWebhookRouter.ts). */
export const VOICE_WEBHOOK_PATH = "/api/vapi/webhook";
/** Mensajes que el asistente envía al Core: el informe final de cada llamada (registro, lead y minutos). */
export const VOICE_SERVER_MESSAGES = ["end-of-call-report"] as const;

export type VoiceStepId = "apiKey" | "assistant" | "phoneNumber" | "webhook" | "testCall";
/** done: hecho · todo: pendiente · blocked: necesita antes otro paso · attention: algo falla */
export type VoiceStepStatus = "done" | "todo" | "blocked" | "attention" | "optional";

export interface VoiceStep {
  id: VoiceStepId;
  title: string;
  description: string;
  status: VoiceStepStatus;
  detail: string;
  /** Clave del texto de «detail» para traducirlo en el cliente (el texto en español queda como respaldo). */
  detailKey?: string;
  /** Valores del texto (fechas en ISO, nombres): el cliente los formatea en su idioma. */
  detailArgs?: Record<string, string>;
}

export interface VoiceSetupFacts {
  /** Bóveda por empresa disponible (multiempresa). */
  available: boolean;
  key: {
    saved: boolean;
    /** Resultado de la última comprobación de la clave posterior a guardarla (null: sin comprobar). */
    check: "connected" | "rejected" | "error" | null;
    checkMessage: string | null;
  };
  assistant: { id: string | null; name: string | null };
  phoneNumber: { id: string | null; number: string | null };
  /** Clave de verificación de llamadas utilizable (al menos 24 caracteres). */
  secretUsable: boolean;
  /** Clave guardada pero demasiado corta para el Core (el webhook la rechaza). */
  secretTooShort: boolean;
  /** Cuándo se configuraron los avisos en Vapi por última vez (ISO). */
  connectedAt: string | null;
  /** Último aviso de Vapi aceptado por el Core para esta empresa (ISO). Es de la cuenta, no de un asistente: no sirve de evidencia. */
  lastEventAt: string | null;
  /** Última vez que cambió la clave de Vapi o la clave de verificación (ISO). Una llamada anterior no prueba la configuración actual. */
  credentialsChangedAt?: string | null;
  /** Última vez que se eligió o reconfiguró el asistente (ISO). */
  assistantChangedAt?: string | null;
  /** Última llamada registrada del asistente conectado (o de la empresa, si aún no hay ninguno). */
  lastCall: { at: string; durationSeconds: number | null; status: string | null } | null;
}

export interface VoiceSetup {
  steps: VoiceStep[];
  completed: number;
  total: number;
  ready: boolean;
  missing: string[];
  /** Identificadores de lo que falta (para traducir la lista en el cliente). */
  missingIds: VoiceMissingId[];
}

export type VoiceMissingId = "key" | "assistant" | "webhook" | "testCall";

/** Texto de detalle con clave de traducción: `detail` es el español de siempre. */
const det = (detailKey: string, detail: string, detailArgs?: Record<string, string>) => ({ detail, detailKey, ...(detailArgs ? { detailArgs } : {}) });

const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);

/**
 * Evidencia de que los avisos llegan CON LA CONFIGURACIÓN VIGENTE: una llamada del asistente elegido registrada después
 * del último cambio de clave de Vapi, de clave de verificación o de asistente. Un aviso o llamada anteriores no se
 * borran (siguen en el historial) pero no prueban lo actual: el estado queda «pendiente de comprobar». El aviso suelto
 * de la cuenta (lastEventAt) no es de un asistente concreto y no cuenta. Si no se puede determinar, null.
 */
export function webhookEvidenceAt(f: Pick<VoiceSetupFacts, "lastCall" | "credentialsChangedAt" | "assistantChangedAt">): string | null {
  const at = f.lastCall?.at ?? null;
  if (!at || Number.isNaN(Date.parse(at))) return null;
  for (const changed of [f.credentialsChangedAt, f.assistantChangedAt]) if (changed && sec(at) < sec(changed)) return null;
  return at;
}

/** La conexión guiada sigue vigente: no se cambiaron la clave de Vapi ni la de verificación después de hacerla. */
export function connectionStillValid(f: Pick<VoiceSetupFacts, "connectedAt" | "credentialsChangedAt">): boolean {
  if (!f.connectedAt) return false;
  return !f.credentialsChangedAt || sec(f.connectedAt) >= sec(f.credentialsChangedAt);
}

const fmt = (iso: string) =>
  new Date(iso).toLocaleString("es-ES", { timeZone: "Europe/Madrid", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * ¿Entró la llamada de prueba? Una llamada del asistente conectado registrada después de conectar (un aviso de otro
 * asistente, o anterior, no cuenta).
 */
export function testCallReceived(f: Pick<VoiceSetupFacts, "connectedAt" | "lastCall">): boolean {
  if (!f.lastCall) return false;
  // Sin fecha de «conexión» (el asistente se configuró con «Actualizar instrucciones», que no la registra) no se
  // inventa una: cuenta cualquier llamada del asistente elegido, que ya es de la empresa y de ese asistente.
  if (!f.connectedAt) return true;
  // Al segundo: vapi_calls.createdAt no guarda milisegundos y la conexión sí
  return Math.floor(Date.parse(f.lastCall.at) / 1000) >= Math.floor(Date.parse(f.connectedAt) / 1000);
}

/** El número elegido es el destino SIP propio (Elea por la centralita), no un número telefónico de la cuenta de Vapi. */
export const isSipDestination = (n: string | null | undefined): boolean => /^sip:/i.test((n ?? "").trim());

export function voiceSetup(f: VoiceSetupFacts): VoiceSetup {
  const keyOk = f.key.saved && f.key.check === "connected";
  const keyStatus: VoiceStepStatus = keyOk ? "done" : f.key.saved && f.key.check === "rejected" ? "attention" : "todo";
  const assistantDone = keyOk && !!f.assistant.id;
  const phoneChosen = keyOk && !!f.phoneNumber.id;
  // Avisos de Vapi: configurados si la conexión guiada lo registró, o si hay EVIDENCIA real de que llegan (un aviso o una
  // llamada aceptados por el Core exigen la clave de verificación de la empresa). La fecha de «conexión» solo existe si
  // se registró: nunca se deduce de la fecha del último aviso.
  const evidenceAt = webhookEvidenceAt(f);
  const connected = connectionStillValid(f);
  const webhookDone = assistantDone && f.secretUsable && (connected || !!evidenceAt);
  const callDone = webhookDone && !!evidenceAt && testCallReceived(f);
  const after = (cond: boolean, done: boolean): VoiceStepStatus => (done ? "done" : cond ? "todo" : "blocked");

  const steps: VoiceStep[] = [
    {
      id: "apiKey",
      title: "Pega la clave privada de tu cuenta de Vapi",
      description: "Está en dashboard.vapi.ai, en «API Keys»: usa la «Private Key». Se guarda cifrada en la bóveda de tu empresa y no se vuelve a mostrar.",
      status: keyStatus,
      ...(!f.available
        ? det("keyTechnical", "En esta instalación la cuenta de Vapi la configura el equipo técnico.")
        : !f.key.saved
          ? det("keyNone", "Todavía no hay ninguna clave guardada.")
          : keyOk
            ? det("keyOk", "Clave guardada y aceptada por Vapi.")
            : f.key.check === "rejected"
              ? det("keyRejected", "Vapi rechazó la clave guardada: pega la clave privada (no la pública).")
              : det("keyUnchecked", `Clave guardada sin comprobar${f.key.checkMessage ? `: ${f.key.checkMessage}` : "."}`)),
    },
    {
      id: "assistant",
      title: "Elige el asistente que atiende las llamadas",
      description: "Uno de los asistentes que ya tienes creados en Vapi, o el que crea la plataforma con «Crear mi recepcionista».",
      status: after(keyOk, assistantDone),
      ...(assistantDone ? det("assistantChosen", `Asistente: ${f.assistant.name ?? f.assistant.id}.`, { name: f.assistant.name ?? f.assistant.id ?? "" }) : keyOk ? det("assistantNone", "Sin elegir.") : det("assistantBlocked", "Disponible cuando Vapi acepte la clave.")),
    },
    {
      id: "webhook",
      title: "Recepción de los avisos de cada conversación",
      description:
        "Vapi envía a tu panel el informe de cada conversación terminada, con una clave de verificación de al menos 24 caracteres: llega a «Llamadas IA» de tu empresa (y solo de la tuya).",
      status: f.secretTooShort && !webhookDone ? "attention" : after(assistantDone, webhookDone),
      ...(connected && webhookDone
        ? det("webhookConfigured", `Configurada el ${fmt(f.connectedAt!)}.`, { at: f.connectedAt! })
        : webhookDone && evidenceAt
          ? det("webhookVerified", `Verificada: ha llegado un aviso de Vapi el ${fmt(evidenceAt)}.`, { at: evidenceAt })
          : f.secretTooShort
            ? det("webhookShort", "La clave de verificación guardada tiene menos de 24 caracteres y la plataforma la rechaza: «Actualizar instrucciones» o «Conectar con Vapi» generan una nueva.")
            : assistantDone
              ? det("webhookNoEvidence", "Sin evidencia todavía: pulsa «Comprobar en Vapi» o haz una conversación de prueba.")
              : det("webhookBlocked", "Disponible cuando haya un asistente elegido.")),
    },
    {
      id: "testCall",
      title: "Haz una conversación de prueba",
      description: "Habla con el asistente desde el navegador (o llama a su número) y cuelga cuando quieras: al terminar, Vapi envía el informe y aparece aquí.",
      status: after(webhookDone, callDone),
      ...(callDone
        ? det("callReceived", `Conversación de prueba recibida el ${fmt(f.lastCall!.at)}.`, { at: f.lastCall!.at })
        : webhookDone
          ? f.lastEventAt
            ? det("callNoneLastEvent", `Aún no ha llegado ninguna conversación de este asistente (último aviso: ${fmt(f.lastEventAt)}).`, { at: f.lastEventAt })
            : det("callNone", "Aún no ha llegado ninguna conversación.")
          : det("callBlocked", "Disponible cuando se reciban los avisos.")),
    },
    {
      id: "phoneNumber",
      title: "Destino telefónico (opcional)",
      description:
        "Solo si el asistente va a recibir llamadas: un número de tu cuenta de Vapi, o el destino SIP que se entrega a tu centralita. No hace falta para las pruebas desde el navegador ni para usar la centralita por SIP.",
      status: phoneChosen ? "done" : "optional",
      ...(phoneChosen
        ? isSipDestination(f.phoneNumber.number)
          ? det("phoneSip", "Destino SIP preparado (el enlace se muestra solo a los administradores, en «Recepción de llamadas telefónicas»).")
          : det("phoneNumber", `Número: ${f.phoneNumber.number ?? f.phoneNumber.id}.`, { number: f.phoneNumber.number ?? f.phoneNumber.id ?? "" })
        : det("phoneNone", "Sin destino telefónico: no es necesario para probar desde el navegador.")),
    },
  ];

  const required = steps.filter((s) => s.id !== "phoneNumber");
  const missing: string[] = [];
  const missingIds: VoiceMissingId[] = [];
  if (!keyOk) { missing.push("Guardar la clave privada de Vapi (y que Vapi la acepte)."); missingIds.push("key"); }
  if (!assistantDone) { missing.push("Elegir o crear el asistente."); missingIds.push("assistant"); }
  if (!webhookDone) { missing.push("Recibir los avisos de las conversaciones (comprobar en Vapi o hacer una prueba)."); missingIds.push("webhook"); }
  if (!callDone) { missing.push("Completar una conversación de prueba."); missingIds.push("testCall"); }
  return { steps, completed: required.filter((s) => s.status === "done").length, total: required.length, ready: missing.length === 0, missing, missingIds };
}

// ─── Estado funcional de Elephant Reception AI ───────────────────────────────────────────────────────────────────────
// Un indicador por cosa que se puede afirmar con evidencia real; ninguno depende de otro número en Vapi ni de Elephant
// Voice. `unknown` = no se puede comprobar desde aquí (no se presenta como hecho ni como fallo).

export type ReceptionStateId =
  | "licence"
  | "vapiAccount"
  | "assistant"
  | "instructions"
  | "webhookConfigured"
  | "webhookVerified"
  | "webTestAvailable"
  | "webConversation"
  | "phoneTarget"
  | "pbxIntegration"
  | "autoAttention"
  | "phoneTested";
export type ReceptionStateValue = "yes" | "no" | "unknown";
export interface ReceptionState { id: ReceptionStateId; value: ReceptionStateValue; /** Fecha de la evidencia, si la hay (ISO). */ at: string | null }

/** Lo que Vapi devuelve al LEER el asistente (GET): nada se escribe para obtenerlo. */
export interface AssistantEvidence {
  /** Los avisos del asistente van a la dirección de esta empresa y piden el informe final. */
  webhookOk: boolean;
  /** Resultado estructurado activo e instrucciones vigentes de la plataforma; null si el asistente es propio de la empresa (no se juzga). */
  instructionsCurrent: boolean | null;
  /** Sin grabaciones. */
  recordingOff: boolean;
}

export interface ReceptionInput {
  setup: Pick<VoiceSetupFacts, "key" | "assistant" | "secretUsable" | "connectedAt" | "lastCall" | "credentialsChangedAt" | "assistantChangedAt">;
  /** null: no se pudo leer de Vapi (no se afirma ni se niega). */
  assistantEvidence: AssistantEvidence | null;
  phone: { provisioned: boolean; enabled: boolean; error: string | null };
  /** null: sin datos de actividad. */
  activity: { webTested: boolean; phoneTested: boolean } | null;
}

export function receptionAiStates(i: ReceptionInput): ReceptionState[] {
  const keyOk = i.setup.key.saved && i.setup.key.check === "connected";
  const assistant = keyOk && !!i.setup.assistant.id;
  const evidenceAt = webhookEvidenceAt(i.setup);
  const connected = connectionStillValid(i.setup);
  const yn = (b: boolean): ReceptionStateValue => (b ? "yes" : "no");
  const e = i.assistantEvidence;
  const webhookConfigured: ReceptionStateValue = !assistant
    ? "no"
    : !i.setup.secretUsable
      ? "no"
      : connected || evidenceAt || e?.webhookOk
        ? "yes"
        : e
          ? "no"
          : "unknown";
  const phoneTested = i.activity?.phoneTested === true;
  return [
    { id: "licence", value: "yes", at: null },
    { id: "vapiAccount", value: yn(keyOk), at: null },
    { id: "assistant", value: yn(assistant), at: null },
    { id: "instructions", value: !assistant ? "no" : e && e.instructionsCurrent !== null ? yn(e.instructionsCurrent) : "unknown", at: null },
    { id: "webhookConfigured", value: webhookConfigured, at: connected ? i.setup.connectedAt : null },
    // Nunca «verificada» con una clave de verificación inutilizable ni con evidencia anterior a la configuración vigente
    { id: "webhookVerified", value: yn(assistant && i.setup.secretUsable && !!evidenceAt), at: assistant && i.setup.secretUsable ? evidenceAt : null },
    { id: "webTestAvailable", value: yn(assistant && webhookConfigured === "yes"), at: null },
    { id: "webConversation", value: i.activity ? yn(i.activity.webTested) : "unknown", at: null },
    { id: "phoneTarget", value: yn(i.phone.provisioned && !i.phone.error), at: null },
    // La centralita (Elephant Voice u otra) no es observable desde aquí: solo una llamada real que llegue por ella lo prueba
    { id: "pbxIntegration", value: phoneTested ? "yes" : "unknown", at: null },
    // Solo es el interruptor: no demuestra que la centralita entregue llamadas (eso lo prueban pbxIntegration y phoneTested)
    { id: "autoAttention", value: yn(i.phone.enabled), at: null },
    { id: "phoneTested", value: i.activity ? yn(phoneTested) : "unknown", at: null },
  ];
}

/** Recurso de Vapi tal y como se muestra en el panel (sin secretos: ni claves ni direcciones completas de terceros). */
export interface VoiceAssistantOption {
  id: string;
  name: string;
  /** core: ya envía sus avisos a esta empresa · other: a otra dirección (se muestra solo su dominio) · none: a ninguna */
  serverTarget: "core" | "other" | "none";
  otherHost: string | null;
}

export interface VoicePhoneOption {
  id: string;
  number: string | null;
  name: string | null;
  provider: string | null;
  assistantId: string | null;
}

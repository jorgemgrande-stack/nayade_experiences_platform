/**
 * Zadarma en Elephant Connect: modelo común (compartido por servidor y panel) de la numeración y de los cuatro módulos que la
 * consumen: Elephant Voice, Elephant WhatsApp AI, Elephant Centralita y Elephant SMS. Todo son funciones puras y tipos.
 *
 * Una sola gestión de numeración por empresa («Mis números»): un número pertenece a la empresa y puede asignarse a varios
 * módulos a la vez. Quitar una asignación NUNCA libera el número ni toca las demás asignaciones; liberar el número ante el
 * proveedor es una acción distinta, explícita y hoy no se ofrece.
 */

export const ZADARMA_PROVIDER = "zadarma";
/** Dirección (en el dominio de CADA empresa) a la que Zadarma envía los avisos de llamadas y SMS. */
export const ZADARMA_WEBHOOK_PATH = "/api/zadarma/webhook";
export const NUMBERS_PATH = "/admin/atencion-comercial/mis-numeros";
export const TELEPHONY_PATH = "/admin/atencion-comercial/telefonia";
export const TELEPHONY_SETUP_PATH = "/admin/atencion-comercial/telefonia/configurar";
export const TELEPHONY_USAGE_PATH = "/admin/atencion-comercial/telefonia/consumo";
export const PBX_PATH = "/admin/atencion-comercial/centralita";
export const SMS_PATH = "/admin/atencion-comercial/sms";

/** Módulos que consumen la integración. `pbx` y `sms` son interfaces nuevas aún sin producto comercial propio. */
export const ZADARMA_MODULES = ["voice", "whatsapp", "pbx", "sms"] as const;
export type ZadarmaModule = (typeof ZADARMA_MODULES)[number];

export const MODULE_LABELS: Record<ZadarmaModule, string> = {
  voice: "Elephant Voice",
  whatsapp: "Elephant WhatsApp AI",
  pbx: "Elephant Centralita",
  sms: "Elephant SMS",
};

/**
 * Capacidad de licencia que abre cada módulo (16/12/2026, Elephant Phone):
 *  - Centralita y SMS son telefonía convencional: los abre `phone` (Elephant Phone), que funciona SIN inteligencia artificial.
 *  - Elephant Voice (`voice-ai`) INCLUYE la telefonía convencional: abre también Centralita y SMS, de modo que quien ya tenía
 *    Voice conserva todo sin cambiar su licencia, y quien tiene Voice y Phone no duplica nada (basta una de las dos).
 *  - El módulo de voz con IA solo lo abre `voice-ai`: Phone no concede inteligencia artificial.
 *  - SMS exige además el interruptor técnico `ZADARMA_SMS_ENABLED` (apagado por defecto).
 * Desactivar un producto solo retira lo que ese producto concedía: si la otra licencia sigue vigente, la telefonía sigue abierta.
 */
export const PHONE_CAPABILITY = "phone";
export const MODULE_CAPABILITY: Record<ZadarmaModule, string> = {
  voice: "voice-ai",
  whatsapp: "whatsapp-ai",
  pbx: PHONE_CAPABILITY,
  sms: PHONE_CAPABILITY,
};
/** Otras capacidades que también abren el módulo (productos que INCLUYEN la telefonía convencional). */
export const MODULE_CAPABILITY_ALTERNATIVES: Record<ZadarmaModule, readonly string[]> = {
  voice: [],
  whatsapp: [],
  pbx: ["voice-ai"],
  sms: ["voice-ai"],
};
/** Capacidades que abren un módulo, por orden de preferencia. */
export const capabilitiesFor = (m: ZadarmaModule): readonly string[] => [MODULE_CAPABILITY[m], ...MODULE_CAPABILITY_ALTERNATIVES[m]];
/** Capacidades que abren la telefonía convencional: la propia y las de los productos que la incluyen. */
export const PHONE_SATISFIED_BY: readonly string[] = [PHONE_CAPABILITY, "voice-ai"];

// ── Estado del número ──────────────────────────────────────────────────────────────

/**
 * requested: pedido enviado a Zadarma, sin respuesta definitiva · docs_pending: faltan documentos del titular ·
 * reserved: reservado, no activo · pending_activation: activación en curso en Zadarma · active: usable ·
 * suspended: suspendido (impago, documentos caducados…) · failed: el pedido no prosperó · released: dejó de ser de la empresa.
 */
export const NUMBER_STATUSES = ["requested", "docs_pending", "reserved", "pending_activation", "active", "suspended", "failed", "released"] as const;
export type NumberStatus = (typeof NUMBER_STATUSES)[number];

export const NUMBER_STATUS_LABELS: Record<NumberStatus, string> = {
  requested: "Solicitud enviada",
  docs_pending: "Faltan documentos del titular",
  reserved: "Reservado",
  pending_activation: "Activándose",
  active: "Activo",
  suspended: "Suspendido",
  failed: "No se pudo contratar",
  released: "Liberado",
};

/** Qué puede hacer un número (lo declara el proveedor por número; nunca se supone). */
export interface NumberCapabilities {
  voiceIn: boolean;
  voiceOut: boolean;
  smsOut: boolean;
  /** Recepción de SMS. Un número puede admitir voz y no SMS entrantes. */
  smsIn: boolean;
}
export const NO_CAPABILITIES: NumberCapabilities = { voiceIn: false, voiceOut: false, smsOut: false, smsIn: false };

export interface ZadarmaNumber {
  id: number;
  e164: string;
  country: string;
  /** Zona o destino que muestra el catálogo (p. ej. «Madrid (91)»). */
  destination: string | null;
  status: NumberStatus;
  /** Último estado literal de Zadarma (para diagnóstico). */
  providerStatus: string | null;
  capabilities: NumberCapabilities;
  setupFee: number | null;
  monthlyFee: number | null;
  currency: string;
  /** Hasta cuándo está pagado (ISO). */
  paidUntil: string | null;
  autoRenew: boolean;
  /** Documentación del titular exigida por el destino y su estado. */
  documents: { required: boolean; state: "not_required" | "missing" | "submitted" | "approved" | "rejected"; note: string | null };
  /** Verificación de Meta de este número: pasos distintos del alta en Zadarma. */
  createdAt: string;
  assignments: ZadarmaAssignment[];
}

export interface ZadarmaAssignment {
  module: ZadarmaModule;
  /** Destino dentro del módulo (agente de voz, extensión principal…); opcional. */
  target: string | null;
  createdAt: string;
}

// ── Aptitud de un número para cada módulo ───────────────────────────────────────────

export type Eligibility = { ok: true } | { ok: false; reason: string };

/**
 * Para WhatsApp, Meta verifica el número recibiendo un código por SMS o por llamada: necesita un número ACTIVO que reciba
 * voz o SMS. «Reservado» o «activándose» se muestran, pero «Conectar WhatsApp» solo se habilita con el número activo.
 */
export function eligibleFor(module: ZadarmaModule, n: Pick<ZadarmaNumber, "status" | "capabilities">): Eligibility {
  if (n.status !== "active") return { ok: false, reason: `El número aún no está activo (${NUMBER_STATUS_LABELS[n.status].toLowerCase()}).` };
  const c = n.capabilities;
  switch (module) {
    case "voice":
    case "pbx":
      return c.voiceIn ? { ok: true } : { ok: false, reason: "Este número no recibe llamadas." };
    case "whatsapp":
      return c.voiceIn || c.smsIn ? { ok: true } : { ok: false, reason: "Meta necesita recibir un código por llamada o por SMS y este número no recibe ninguno." };
    case "sms":
      return c.smsOut ? { ok: true } : { ok: false, reason: "Este número no puede enviar SMS." };
  }
}

/** ¿Puede ya abrirse «Conectar WhatsApp» con este número? (activo y apto). */
export const canConnectWhatsapp = (n: Pick<ZadarmaNumber, "status" | "capabilities">): boolean => eligibleFor("whatsapp", n).ok;

/** Números que se muestran ANTES de ofrecer contratar otro, para un módulo: los ya aptos o a punto de serlo. */
export function reusableNumbers<T extends Pick<ZadarmaNumber, "status" | "capabilities">>(module: ZadarmaModule, numbers: T[]): { ready: T[]; coming: T[] } {
  const ready: T[] = [];
  const coming: T[] = [];
  for (const n of numbers) {
    if (eligibleFor(module, n).ok) ready.push(n);
    else if (["requested", "docs_pending", "reserved", "pending_activation"].includes(n.status)) coming.push(n);
  }
  return { ready, coming };
}

/**
 * Efecto de quitar una asignación: solo cambia la lista de asignaciones. El número sigue siendo de la empresa (estado,
 * renovación y demás módulos intactos).
 */
export function withoutAssignment(assignments: ZadarmaAssignment[], module: ZadarmaModule): ZadarmaAssignment[] {
  return assignments.filter((a) => a.module !== module);
}

// ── Cuenta del proveedor y pedidos ──────────────────────────────────────────────────

/**
 * none: sin cuenta · registering: alta enviada a Zadarma, aún sin respuesta clara (se comprueba antes de repetir) · pending_code: Zadarma envió un código al correo que se introduce en el panel · pending_link: Zadarma
 * exige abrir un enlace del correo (se refleja tal cual) · active · disconnected: la empresa retiró las claves desde Telefonía (conserva números, asignaciones y la reserva de la cuenta; se reconecta con la misma clave) · rejected.
 */
export const ACCOUNT_STATES = ["none", "registering", "pending_code", "pending_link", "active", "disconnected", "rejected"] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];
export type ConfirmationMode = "code" | "link" | "unknown";

export const ACCOUNT_STATE_LABELS: Record<AccountState, string> = {
  none: "Sin cuenta de telefonía",
  registering: "Alta en curso: se está comprobando con Zadarma",
  pending_code: "Falta confirmar el correo con el código",
  pending_link: "Falta confirmar el correo con el enlace",
  active: "Cuenta de telefonía activa",
  disconnected: "Cuenta desconectada: sin claves guardadas",
  rejected: "Cuenta rechazada",
};

export interface ZadarmaHolder {
  kind: "company" | "individual";
  name: string;
  taxId: string;
  email: string;
  phone: string | null;
  address: string;
  city: string;
  postalCode: string;
  country: string;
}

/** Pedido de un número: se registra ANTES de llamar al proveedor para no comprar dos veces. */
export const ORDER_STATES = ["draft", "submitting", "uncertain", "submitted", "active", "failed", "cancelled"] as const;
export type OrderState = (typeof ORDER_STATES)[number];
export const ORDER_STATE_LABELS: Record<OrderState, string> = {
  draft: "Borrador",
  submitting: "Enviando",
  uncertain: "Sin respuesta clara: se comprobará antes de repetir",
  submitted: "Enviado, en tramitación",
  active: "Completado",
  failed: "No prosperó",
  cancelled: "Cancelado",
};

/** Estados del pedido en los que NO se puede enviar otro igual (ya se envió o puede haberse enviado). */
export const ORDER_BLOCKS_RESUBMIT: readonly OrderState[] = ["submitting", "uncertain", "submitted", "active"];

/** Clave estable de un pedido: mismo número y mismo periodo de la misma empresa = mismo pedido. */
export const orderKey = (e164: string, period: "monthly" | "yearly"): string => `${e164.replace(/\D/g, "")}:${period}`;

// ── Llamadas ────────────────────────────────────────────────────────────────────────

export const CALL_DIRECTIONS = ["in", "out", "internal"] as const;
export type CallDirection = (typeof CALL_DIRECTIONS)[number];
/** Orden lógico: un estado nunca retrocede aunque los avisos lleguen desordenados o repetidos. */
export const CALL_STATES = ["ringing", "answered", "ended"] as const;
export type CallState = (typeof CALL_STATES)[number];
export const callRank = (s: CallState): number => CALL_STATES.indexOf(s);

export const CALL_DISPOSITIONS = ["answered", "busy", "cancel", "no answer", "failed", "no money", "unallocated number", "no limit", "no day limit", "line limit", "no money, no limit"] as const;
/** Disposición literal de Zadarma → ¿llamada perdida? (solo las entrantes que nadie contestó). */
export const isMissed = (direction: CallDirection, disposition: string | null): boolean => direction === "in" && disposition != null && disposition !== "answered";

export const MODULE_LIMITS = {
  smsMax: 1600,
  smsRecipientsMax: 50,
  templateMax: 40,
  extensionsMax: 50,
  groupsMax: 10,
  greetingMax: 400,
} as const;

// ── Matriz del resto del catálogo de Zadarma ────────────────────────────────────────

export type Readiness = "implemented" | "simulated" | "prepared" | "pending_validation" | "out_of_scope";
export interface CatalogRow {
  service: string;
  methods: string;
  requirements: string;
  usefulness: string;
  readiness: Readiness;
  note: string;
}

// ── Documentación del titular (grupos de documentos) ────────────────────────────────

/** draft: grupo creado, sin documentos · incomplete: faltan documentos o datos · in_review: Zadarma los está revisando · approved · rejected: Zadarma indica qué corregir. */
export const DOC_GROUP_STATES = ["draft", "incomplete", "in_review", "approved", "rejected"] as const;
export type DocGroupState = (typeof DOC_GROUP_STATES)[number];
export const DOC_GROUP_STATE_LABELS: Record<DocGroupState, string> = {
  draft: "Sin documentos todavía",
  incomplete: "Faltan documentos o datos",
  in_review: "En revisión por Zadarma",
  approved: "Documentación aprobada",
  rejected: "Documentación rechazada: hay que corregirla",
};
/** Tipos de documento que acepta Zadarma al subir (documents/upload). */
export const DOC_TYPES = ["passport", "photo_with_passport", "photo_with_doc", "receipt", "phone_bill", "contract", "company_letter", "certificate", "driver_id_other"] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const DOC_TYPE_LABELS: Record<DocType, string> = {
  passport: "Pasaporte o documento de identidad",
  photo_with_passport: "Foto sosteniendo el pasaporte",
  photo_with_doc: "Foto sosteniendo el documento",
  receipt: "Justificante de domicilio (recibo)",
  phone_bill: "Factura de teléfono",
  contract: "Contrato",
  company_letter: "Carta o escritura de la empresa",
  certificate: "Certificado de registro mercantil",
  driver_id_other: "Carné de conducir",
};
export const DOC_FILE_LIMIT_BYTES = 6 * 1024 * 1024;
export const DOC_FILE_MIMES = ["image/jpeg", "image/png", "application/pdf"] as const;

export interface DocFile { id: number; type: DocType; name: string; size: number; verified: boolean; uploadedAt: string }
export interface DocIssue { type: string | null; message: string }
export interface DocGroup {
  id: number;
  directionId: string;
  label: string;
  state: DocGroupState;
  issues: DocIssue[];
  files: DocFile[];
  /** Pedido al que está vinculado (null si aún no se ha pedido ningún número con él). */
  orderId: number | null;
  createdAt: string;
  updatedAt: string;
}

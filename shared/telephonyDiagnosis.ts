/**
 * Diagnóstico de comunicaciones: ocho estados INDEPENDIENTES y verificables (lógica pura, sin consultas).
 *
 * Distingue tres niveles que nunca se confunden:
 *  - conexión técnica   (¿el proveedor responde y la cuenta está vinculada?)
 *  - configuración      (¿está preparado lo que ese servicio necesita?)
 *  - funcionamiento verificado (¿hay constancia de que funciona?)
 * Una licencia nunca basta para declarar un servicio operativo, y una cuenta de telefonía conectada sin numeración ni
 * asistente NO convierte a Voice AI en operativo: cada servicio exige lo suyo.
 */
import { eligibleFor, type AccountState, type NumberCapabilities, type NumberStatus, type ZadarmaModule } from "./zadarma";

export const DIAG_SERVICES = ["account", "numbers", "pbx", "sip", "voice_ai", "reception_ai", "whatsapp_ai", "sms"] as const;
export type DiagService = (typeof DIAG_SERVICES)[number];

export const DIAG_LABELS: Record<DiagService, string> = {
  account: "Cuenta de telefonía",
  numbers: "Numeración",
  pbx: "Centralita",
  sip: "Extensiones SIP",
  voice_ai: "Voice AI",
  reception_ai: "Reception AI",
  whatsapp_ai: "WhatsApp AI",
  sms: "SMS",
};

/** Estado de un servicio, de peor a mejor. `unknown` = no se pudo comprobar (no se afirma nada). */
export type DiagState = "not_licensed" | "error" | "not_configured" | "pending" | "configured" | "operational" | "unknown" | "stale";
/** Una comprobación con el proveedor más antigua que esto ya no acredita que funcione hoy. */
export const PROVIDER_CHECK_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const DIAG_STATE_LABELS: Record<DiagState, string> = {
  not_licensed: "No incluido en la licencia",
  error: "Con incidencia",
  not_configured: "Sin configurar",
  pending: "Pendiente",
  configured: "Configurado, sin verificar",
  operational: "Operativo",
  unknown: "Sin comprobar",
  stale: "Comprobación caducada",
};
const RANK: Record<DiagState, number> = { error: 0, not_configured: 1, pending: 2, unknown: 3, stale: 3, configured: 4, operational: 5, not_licensed: 6 };

export interface DiagCheck {
  label: string;
  status: "ok" | "pending" | "missing" | "unknown";
  /** Qué hacer si falta (frase para una persona no técnica). */
  hint: string | null;
}
export interface DiagItem {
  service: DiagService;
  label: string;
  state: DiagState;
  stateLabel: string;
  /** Los tres niveles, por separado. */
  connection: boolean | null;
  configured: boolean | null;
  verified: boolean | null;
  checks: DiagCheck[];
}

export interface DiagNumber {
  status: NumberStatus;
  capabilities: NumberCapabilities;
  modules: ZadarmaModule[];
}
export interface TelephonyFacts {
  account: AccountState;
  /** Resultado de la última lectura o sincronización real con el proveedor (null = nunca comprobada). */
  providerOk: boolean | null;
  /** Antigüedad de esa comprobación (ms); null = se desconoce. Pasado `PROVIDER_CHECK_MAX_AGE_MS` el resultado caduca. */
  providerAgeMs?: number | null;
  lowBalance: boolean;
  numbers: DiagNumber[];
  pbx: { applied: boolean; extensions: number; extensionsWithPerson: number; sipSlots: number };
  /** null = no se pudo comprobar. */
  voiceEngine: boolean | null;
  voiceAssistant: boolean | null;
  voiceTransfer: boolean;
  /** El agente tiene guardada una extensión SIP de la centralita (atiende sin número propio). */
  voiceViaExtension?: boolean;
  receptionConfigured: boolean | null;
  whatsappMeta: boolean | null;
  smsSender: boolean;
  licensed: { telephony: boolean; phone?: boolean; pbx: boolean; voice: boolean; reception: boolean; whatsapp: boolean; sms: boolean };
}

const chk = (label: string, ok: boolean | null, hint: string): DiagCheck => ({ label, status: ok === null ? "unknown" : ok ? "ok" : "missing", hint: ok === true ? null : hint });

function item(service: DiagService, state: DiagState, flags: { connection: boolean | null; configured: boolean | null; verified: boolean | null }, checks: DiagCheck[]): DiagItem {
  return { service, label: DIAG_LABELS[service], state, stateLabel: DIAG_STATE_LABELS[state], ...flags, checks };
}
const done = (checks: DiagCheck[]) => checks.every((c) => c.status === "ok");

export function diagnoseTelephony(f: TelephonyFacts): DiagItem[] {
  const out: DiagItem[] = [];
  const linked = f.account === "active";
  const disconnected = f.account === "disconnected" || f.account === "rejected";
  const stale = f.providerOk === true && f.providerAgeMs != null && f.providerAgeMs > PROVIDER_CHECK_MAX_AGE_MS;
  const providerVerified = linked && f.providerOk === true && !stale;

  // Cuenta
  {
    const checks = [chk("Cuenta vinculada", linked, "Vincula tu cuenta de telefonía en el asistente."), chk("Credenciales aceptadas por el proveedor", linked ? f.providerOk : false, "Comprueba o actualiza las claves en el asistente."), chk("Saldo suficiente", linked ? !f.lowBalance : null, "Recarga el saldo directamente en el proveedor.")];
    const state: DiagState = disconnected || (linked && f.providerOk === false) ? "error" : !linked ? "not_configured" : f.providerOk === null ? "configured" : stale ? "stale" : f.lowBalance ? "pending" : "operational";
    out.push(item("account", f.licensed.telephony ? state : "not_licensed", { connection: linked ? f.providerOk : false, configured: linked, verified: providerVerified }, checks));
  }
  // Numeración
  const active = f.numbers.filter((n) => n.status === "active");
  const withVoice = active.filter((n) => n.capabilities.voiceIn);
  {
    const checks = [chk("Número contratado y sincronizado", f.numbers.length > 0, "Contrata un número en el proveedor y sincronízalo."), chk("Número activo", active.length > 0, "Espera la activación o completa la documentación."), chk("Capacidades conocidas (llamadas, SMS)", active.length > 0 ? active.some((n) => n.capabilities.voiceIn || n.capabilities.smsOut) : null, "Sincroniza de nuevo para leer las capacidades.")];
    const state: DiagState = !linked ? "not_configured" : active.length === 0 ? (f.numbers.length ? "pending" : "not_configured") : "operational";
    out.push(item("numbers", f.licensed.telephony ? state : "not_licensed", { connection: linked, configured: f.numbers.length > 0, verified: active.length > 0 && providerVerified }, checks));
  }
  // Centralita
  {
    const assigned = f.numbers.some((n) => n.modules.includes("pbx"));
    const checks = [chk("Número asignado a la centralita", assigned, "Asigna un número en «Mis números»."), chk("Configuración aplicada", f.pbx.applied, "Guarda y aplica la centralita."), chk("Extensiones creadas", f.pbx.extensions > 0, "Crea al menos una extensión.")];
    const state: DiagState = !f.licensed.pbx ? "not_licensed" : !linked ? "not_configured" : done(checks) ? (providerVerified ? "operational" : "configured") : assigned || f.pbx.applied ? "pending" : "not_configured";
    out.push(item("pbx", state, { connection: linked, configured: done(checks), verified: done(checks) && providerVerified }, checks));
  }
  // Extensiones SIP
  {
    const checks = [chk("Extensiones SIP disponibles en la cuenta", f.pbx.sipSlots > 0, "Tu tarifa debe incluir extensiones SIP."), chk("Extensión asignada a una persona", f.pbx.extensionsWithPerson > 0, "Asigna cada extensión a una persona.")];
    const state: DiagState = !f.licensed.pbx ? "not_licensed" : !linked ? "not_configured" : done(checks) ? (providerVerified ? "operational" : "configured") : f.pbx.extensions > 0 ? "pending" : "not_configured";
    out.push(item("sip", state, { connection: linked, configured: done(checks), verified: done(checks) && providerVerified }, checks));
  }
  // Voice AI: NUNCA operativo solo por tener cuenta o licencia
  {
    const own = f.numbers.some((n) => n.modules.includes("voice") && eligibleFor("voice", n).ok);
    const num = own || !!f.voiceViaExtension;
    const checks = [chk(!own && f.voiceViaExtension ? "Extensión de la centralita para el agente" : "Número que recibe llamadas asignado al agente", num, "Elige un número apto en «Mis números», o guarda la extensión SIP del agente si tu centralita ya usa el número."), chk("Motor de voz conectado", f.voiceEngine, "Complétalo en «Llamadas IA» › Puesta en marcha."), chk("Agente de voz configurado", f.voiceAssistant, "Crea y configura el asistente de voz."), chk("Transferencia a una persona", f.voiceTransfer, "Indica una extensión o un teléfono de destino.")];
    const configured = done(checks);
    const none = !num && f.voiceEngine !== true && f.voiceAssistant !== true;
    // Como extensión de la centralita nada confirma que la llamada llegue al agente: queda pendiente, nunca «operativo».
    const state: DiagState = !f.licensed.voice ? "not_licensed" : configured ? (!own ? "pending" : providerVerified ? "operational" : "configured") : none ? "not_configured" : checks.some((c) => c.status === "unknown") && !checks.some((c) => c.status === "missing") ? "unknown" : "pending";
    out.push(item("voice_ai", state, { connection: f.voiceEngine, configured, verified: configured && providerVerified }, checks));
  }
  // Reception AI (producto distinto: mismos recursos, configuración propia)
  {
    const checks = [chk("Recepcionista configurada", f.receptionConfigured, "Configura el asistente de recepción."), chk("Motor de voz conectado", f.voiceEngine, "Complétalo en «Llamadas IA» › Puesta en marcha.")];
    const configured = done(checks);
    const state: DiagState = !f.licensed.reception ? "not_licensed" : configured ? (f.voiceEngine ? "operational" : "configured") : checks.every((c) => c.status === "missing") ? "not_configured" : checks.some((c) => c.status === "unknown") ? "unknown" : "pending";
    out.push(item("reception_ai", state, { connection: f.voiceEngine, configured, verified: configured && f.voiceEngine === true }, checks));
  }
  // WhatsApp AI: no exige Elephant Phone, solo un número compatible y la conexión con Meta
  {
    // Sin número de Zadarma asignado y con Meta conectado, la empresa usa un número propio: no falta nada que elegir.
    const assigned = f.numbers.filter((n) => n.modules.includes("whatsapp"));
    const num = assigned.length ? assigned.some((n) => eligibleFor("whatsapp", n).ok) : f.whatsappMeta === true;
    const checks = [chk("Número compatible asignado", num, "Elige un número que reciba llamadas o SMS de verificación."), chk("Número conectado con Meta", f.whatsappMeta, "Completa la vinculación con WhatsApp Business.")];
    const configured = done(checks);
    const state: DiagState = !f.licensed.whatsapp ? "not_licensed" : configured ? "operational" : !num && f.whatsappMeta !== true ? "not_configured" : checks.some((c) => c.status === "unknown") ? "unknown" : "pending";
    out.push(item("whatsapp_ai", state, { connection: f.whatsappMeta, configured, verified: configured }, checks));
  }
  // SMS
  {
    const num = f.numbers.some((n) => n.modules.includes("sms") && eligibleFor("sms", n).ok);
    const checks = [chk("Número con capacidad de SMS", f.numbers.some((n) => n.status === "active" && n.capabilities.smsOut), "Usa un número que admita SMS."), chk("Remitente asignado", num || f.smsSender, "Asigna el número como remitente.")];
    const configured = done(checks);
    const state: DiagState = !f.licensed.sms ? "not_licensed" : !linked ? "not_configured" : configured ? (providerVerified ? "operational" : "configured") : "pending";
    out.push(item("sms", state, { connection: linked, configured, verified: configured && providerVerified }, checks));
  }
  return out;
}

/** Estado general de un producto que agrupa varios servicios (p. ej. Elephant Voice), con su detalle. */
export function rollup(items: readonly DiagItem[], services: readonly DiagService[]): { state: DiagState; label: string; summary: string; detail: Array<{ service: DiagService; label: string; stateLabel: string; state: DiagState }> } {
  const own = items.filter((i) => services.includes(i.service) && i.state !== "not_licensed");
  const detail = own.map((i) => ({ service: i.service, label: i.label, stateLabel: i.stateLabel, state: i.state }));
  if (own.length === 0) return { state: "not_licensed", label: DIAG_STATE_LABELS.not_licensed, summary: "Ningún servicio incluido.", detail };
  const ops = own.filter((i) => i.state === "operational").length;
  const worst = own.reduce((a, b) => (RANK[b.state] < RANK[a.state] ? b : a));
  if (ops === own.length) return { state: "operational", label: "Operativo", summary: `${ops} de ${own.length} servicios operativos.`, detail };
  if (ops === 0 && own.every((i) => i.state === "not_configured")) return { state: "not_configured", label: "Sin configurar", summary: "Ningún servicio está configurado todavía.", detail };
  return { state: worst.state === "error" ? "error" : "pending", label: worst.state === "error" ? "Con incidencia" : "Parcial", summary: `${ops} de ${own.length} servicios operativos; falta: ${own.filter((i) => i.state !== "operational").map((i) => i.label).join(", ")}.`, detail };
}

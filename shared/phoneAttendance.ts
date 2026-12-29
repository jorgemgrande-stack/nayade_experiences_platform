/**
 * phoneAttendance.ts — quién atendió una llamada de empresa (persona, IA, nadie) y con qué evidencia.
 *
 * Función pura: solo lee lo que ya guarda Elephant Phone (extensión que contestó, intentos por extensión, disposición del
 * proveedor) y, si existe, el vínculo firme de la conversación de Reception AI. NO inventa nada:
 *  - «human»: contestó una extensión que no es la de la asistente. Evidencia del proveedor (NOTIFY_ANSWER/END).
 *  - «ai»: contestó la extensión de la asistente. `confirmation: "vapi_linked"` solo con vínculo firme por identificador de llamada
 *    (o confirmado a mano); sin él queda `"extension_only"`: la extensión contestó, pero no consta conversación de IA.
 *  - «missed» / «cancelled» / «rejected» / «forward_failed» / «technical»: nadie atendió; la causa sale de la disposición.
 *  - «unidentified»: la evidencia no basta (contestada sin extensión, terminada sin disposición…).
 * Nunca se atribuye una llamada a la IA por coincidencia horaria ni por el número del llamante.
 */

export type AttendanceKind =
  | "human" | "ai" | "missed" | "cancelled" | "rejected" | "forward_failed" | "technical" | "unidentified"
  | "ringing" | "in_progress" | "outbound" | "internal";

/** Qué respalda la atribución. `provider` = aviso de la centralita; `vapi_linked` = además, conversación de IA vinculada;
 *  `vapi_inferred` = vinculada por evidencias coincidentes y únicas (sin identificador común): una persona puede corregirla. */
export type AttendanceConfirmation = "provider" | "vapi_linked" | "vapi_inferred" | "extension_only" | "insufficient";

export interface Attendance {
  kind: AttendanceKind;
  /** Extensión que atendió (o desde la que se llamó, en salientes). */
  extension: string | null;
  /** Nombre de la extensión según la configuración de la empresa, si consta. */
  extensionName: string | null;
  /** Extensiones por las que sonó, en orden. */
  ringedExtensions: string[];
  confirmation: AttendanceConfirmation;
  /** Disposición del proveedor que explica un resultado sin atender («cancel», «busy», «no answer»…). */
  detail: string | null;
}

export interface AttendanceCall {
  direction: "in" | "out" | "internal";
  state: "ringing" | "answered" | "ended";
  from: string | null;
  disposition: string | null;
  answeredBy: string | null;
  extensions: string[];
  attempts: Array<{ extension: string; outcome: string }>;
}

export interface AttendanceContext {
  aiExtension: string;
  /** Nombre por extensión (configuración de la empresa). */
  extensionNames?: Record<string, string>;
  /** Vínculo firme de la conversación de IA con ESTA llamada (por identificador o confirmación manual). */
  aiLinked?: boolean;
  /** El vínculo `aiLinked` es inferido (evidencia única y coincidente), no por identificador común. */
  aiInferred?: boolean;
}

/** Fallos de la cuenta o de la línea, no de atención (mismo criterio que `isTechnicalFailure` del almacén). */
export const TECHNICAL_DISPOSITIONS: ReadonlySet<string> = new Set(["no money", "no limit", "no day limit", "line limit", "no money, no limit", "unallocated number"]);

const norm = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function classifyAttendance(c: AttendanceCall, ctx: AttendanceContext): Attendance {
  const names = ctx.extensionNames ?? {};
  const base = (kind: AttendanceKind, extension: string | null, confirmation: AttendanceConfirmation, detail: string | null = null): Attendance => ({
    kind, extension, extensionName: extension ? names[extension] ?? null : null, ringedExtensions: [...c.extensions], confirmation, detail,
  });
  if (c.direction === "internal") return base("internal", c.answeredBy ?? null, "provider");
  if (c.direction === "out") return base("outbound", c.from, "provider", c.disposition);

  const answeredAttempt = c.attempts.find((a) => a.outcome === "answered")?.extension ?? null;
  const who = c.answeredBy ?? answeredAttempt;
  if (who) {
    if (who === ctx.aiExtension) return base("ai", who, ctx.aiLinked ? (ctx.aiInferred ? "vapi_inferred" : "vapi_linked") : "extension_only");
    return base("human", who, "provider");
  }
  if (c.state === "ringing") return base("ringing", null, "provider");
  if (c.state === "answered") return base("in_progress", null, "insufficient");

  // Terminada y sin extensión que contestara.
  const disp = norm(c.disposition);
  if (!disp) return base("unidentified", null, "insufficient");
  // «answered» sin ninguna extensión conocida: el proveedor dice que se atendió pero no sabemos quién. No se adivina.
  if (disp === "answered") return base("unidentified", null, "insufficient", "answered");
  if (TECHNICAL_DISPOSITIONS.has(disp)) return base("technical", null, "provider", disp);
  if (disp === "cancel") return base("cancelled", null, "provider", disp);
  // La llamada llegó a la extensión de la asistente y no se completó: el desvío falló (no es una simple perdida).
  const reachedAi = c.extensions.includes(ctx.aiExtension) || c.attempts.some((a) => a.extension === ctx.aiExtension);
  if (reachedAi) {
    // El motivo es el resultado de la propia extensión de la asistente (el de la llamada es el primero conocido, p. ej. el de la 100).
    const own = norm(c.attempts.find((a) => a.extension === ctx.aiExtension)?.outcome);
    return base("forward_failed", ctx.aiExtension, "provider", own && own !== "ringing" ? own : disp);
  }
  if (disp === "busy") return base("rejected", null, "provider", disp);
  return base("missed", null, "provider", disp);
}

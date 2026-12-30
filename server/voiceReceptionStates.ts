/**
 * voiceReceptionStates.ts — estado funcional de Elephant Reception AI, SOLO LECTURA y con evidencia real.
 *
 *  - Lee el asistente en Vapi (GET): avisos hacia la dirección de la empresa, informe final pedido, resultado
 *    estructurado, instrucciones vigentes y grabaciones apagadas. No escribe nada en Vapi ni en la centralita.
 *  - Comprueba que `vapi_calls` tiene las columnas de la migración 0109 (information_schema): sin ellas el registro de
 *    llamadas y el historial fallarían en esa empresa.
 *  - No exige un segundo número en Vapi ni Elephant Voice: cada modalidad (navegador, número de Vapi, destino SIP por la
 *    centralita) se evalúa con sus propios requisitos.
 */
import { receptionAiStates, type AssistantEvidence, type ReceptionState } from "../shared/voiceSetup";
import { buildPrompt, ELEA_PROFILE, receptionProfileFor, transferTarget, type AssistantProfile } from "./voiceElea";
import { voiceConnectionInfo, type VoiceConnectionInfo } from "../shared/voiceProvider";
import { eleaPhoneStatus } from "./voiceElaPhone";
import { eleaActivity } from "./voiceCallLinkDb";
import { getVoiceSetup, serverTargetOf, vapiCall, VAPI_PROVIDER, type VoiceSetupDeps } from "./voiceSetup";

/** Columnas que añade la migración 0109 a `vapi_calls`. */
export const VAPI_CALLS_0109_COLUMNS = ["callOrigin", "pbxCallId", "linkState", "linkMethod", "linkEvidence", "linkedAt"] as const;

export interface VoiceSchemaCheck { ok: boolean; missing: string[]; checked: boolean }

/** Evidencia a partir del asistente que devuelve Vapi (función pura, comprobable sin red). */
export function assistantEvidence(a: any, webhookUrl: string, profile: AssistantProfile | null = ELEA_PROFILE): AssistantEvidence {
  const target = serverTargetOf(a, webhookUrl).serverTarget;
  const messages: unknown[] = Array.isArray(a?.serverMessages) ? a.serverMessages : [];
  const isElea = !!profile && String(a?.name ?? "").trim().toLowerCase() === profile.name.trim().toLowerCase();
  const prompt = a?.model?.messages?.find?.((m: any) => m?.role === "system")?.content;
  // Cambiar o quitar el número no altera el texto: el destino publicado se compara aparte
  const published = (a?.model?.tools ?? []).filter((t: any) => t?.type === "transferCall").flatMap((t: any) => t.destinations ?? []).map((d: any) => d?.number ?? d?.sipUri).join(",");
  const expected = (profile?.toolExtras && transferTarget(profile.toolExtras)) || "";
  return {
    webhookOk: target === "core" && messages.includes("end-of-call-report"),
    // Las instrucciones vigentes solo se pueden afirmar del asistente que crea la plataforma; de uno propio de la empresa, no
    instructionsCurrent: isElea ? a?.analysisPlan?.structuredDataPlan?.enabled === true && prompt === (profile!.systemPrompt ?? buildPrompt(profile!)) && published === expected : null,
    recordingOff: a?.artifactPlan?.recordingEnabled === false,
  };
}

export async function vapiCallsSchema(): Promise<VoiceSchemaCheck> {
  try {
    const [{ getDb }, { sql }] = await Promise.all([import("./db"), import("drizzle-orm")]);
    const db = await getDb();
    if (!db) return { ok: false, missing: [], checked: false };
    const [rows] = (await (db as any).execute(sql`SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vapi_calls'`)) as [Array<{ c?: string; C?: string }>];
    const have = new Set((rows ?? []).map((r) => String(r.c ?? r.C ?? "")));
    const missing = VAPI_CALLS_0109_COLUMNS.filter((c) => !have.has(c));
    return { ok: missing.length === 0, missing, checked: true };
  } catch {
    return { ok: false, missing: [], checked: false };
  }
}

export interface ReceptionOverview {
  states: ReceptionState[];
  recordingOff: boolean | null;
  schema: VoiceSchemaCheck;
  /** Proveedor, modalidad de aprovisionamiento y titularidad de la cuenta (hoy: cuenta propia del cliente). */
  connection: VoiceConnectionInfo;
  /**
   * Alcance de estos estados: SOLO el servicio de IA (cuenta del proveedor, asistente, destino SIP del proveedor). La centralita
   * (numeración, extensiones, timbrado, escenarios) es de Elephant Phone y NO se evalúa aquí: un fallo de IA no se presenta como
   * avería de la centralita ni al revés, y no tener Voice no es una incidencia de Reception AI.
   */
  scope: { evaluates: "ai"; telephonyEvaluated: false };
}

/** Perfil con el que se comparan las instrucciones vivas: el de Elea (big-elephant) o el propio de la empresa; null si aún no tiene. */
async function ownProfile(deps: VoiceSetupDeps): Promise<AssistantProfile | null> {
  try { return await receptionProfileFor(deps); } catch { return null; }
}

export async function receptionOverview(deps: VoiceSetupDeps): Promise<ReceptionOverview> {
  const setup = await getVoiceSetup(deps);
  const keyOk = setup.steps.find((s) => s.id === "apiKey")?.status === "done";
  const phone = await eleaPhoneStatus(deps).catch(() => ({ provisioned: false, enabled: false, error: "unavailable" as string | null }));
  const [activity, schema] = await Promise.all([eleaActivity().catch(() => null), vapiCallsSchema()]);
  let evidence: AssistantEvidence | null = null;
  if (keyOk && setup.assistant.id && deps.multi() && deps.allow(`reception-states:${deps.tenantId()}`)) {
    try {
      const v = await deps.vault().resolve(VAPI_PROVIDER);
      const r = await vapiCall(deps, v.apiKey, "GET", `/assistant/${encodeURIComponent(setup.assistant.id)}`);
      if (r.status < 400 && r.json) evidence = assistantEvidence(r.json, deps.webhookUrl(), await ownProfile(deps));
    } catch {
      evidence = null;
    }
  }
  const states = receptionAiStates({
    setup: {
      key: { saved: keyOk, check: keyOk ? "connected" : null, checkMessage: null },
      assistant: setup.assistant,
      secretUsable: setup.secret.usable,
      connectedAt: setup.connectedAt,
      lastCall: setup.lastCall,
      credentialsChangedAt: setup.credentialsChangedAt,
      assistantChangedAt: setup.assistantChangedAt,
    },
    assistantEvidence: evidence,
    phone: { provisioned: phone.provisioned, enabled: phone.enabled, error: phone.error },
    activity: activity ? { webTested: activity.webTested, phoneTested: activity.phoneTested } : null,
  });
  return { states, recordingOff: evidence ? evidence.recordingOff : null, schema, connection: voiceConnectionInfo(), scope: { evaluates: "ai", telephonyEvaluated: false } };
}

/**
 * vapiPrivacy.ts — qué se guarda de una llamada de Vapi. Por defecto NO se guardan grabaciones (ni su dirección), ni la
 * transcripción completa, ni el historial de mensajes: solo lo necesario para el registro (identificador, teléfono, duración,
 * motivo de fin, resumen, datos estructurados, coste y desglose). Guardar transcripciones exige activarlo expresamente
 * (variable VAPI_STORE_TRANSCRIPTS=1 en el servicio); las grabaciones nunca.
 */
const DROP_TOP = ["transcript", "messages", "recordingUrl", "stereoRecordingUrl", "artifact", "logUrl", "monitor"];
const DROP_CALL = ["artifact", "messages", "transcript", "recordingUrl", "stereoRecordingUrl", "monitor"];

export function storeTranscripts(env: Record<string, string | undefined> = process.env): boolean {
  return env.VAPI_STORE_TRANSCRIPTS === "1";
}

/** Copia del payload sin transcripción, mensajes ni grabaciones (conserva coste, desglose, análisis y datos de la llamada). */
export function scrubVapiPayload<T>(payload: T, keepTranscript = storeTranscripts()): T {
  if (!payload || typeof payload !== "object") return payload;
  const clone: any = JSON.parse(JSON.stringify(payload));
  const clean = (o: any, keys: string[]) => {
    if (!o || typeof o !== "object") return;
    for (const k of keys) {
      if (keepTranscript && (k === "transcript" || k === "messages")) continue;
      delete o[k];
    }
    // El artefacto solo se conserva sin grabaciones ni mensajes cuando se permite la transcripción
    if (keepTranscript && o.artifact && typeof o.artifact === "object") for (const k of ["recording", "recordingUrl", "stereoRecordingUrl", "logUrl"]) delete o.artifact[k];
  };
  const msg = clone.message && typeof clone.message === "object" ? clone.message : null;
  clean(clone, DROP_TOP.filter((k) => !(keepTranscript && k === "artifact")));
  if (msg) clean(msg, DROP_TOP.filter((k) => !(keepTranscript && k === "artifact")));
  clean(clone.call, DROP_CALL.filter((k) => !(keepTranscript && k === "artifact")));
  if (msg) clean(msg.call, DROP_CALL.filter((k) => !(keepTranscript && k === "artifact")));
  // Cabeceras SIP e INVITE completos no se conservan: solo el identificador SIP (X-CID), para comparar en la primera llamada
  for (const o of [clone, msg, clone.call, msg?.call]) {
    if (!o || typeof o !== "object" || !o.phoneCallProviderDetails) continue;
    const cid = sipCallId(o.phoneCallProviderDetails, 0);
    delete o.phoneCallProviderDetails;
    if (cid) o.sipCid = cid;
  }
  return clone;
}

const SIP_ID = /^[A-Za-z0-9._@:-]{6,128}$/;
function sipCallId(v: unknown, depth: number): string | null {
  if (!v || typeof v !== "object" || depth > 4) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.name === "string" && /^x-cid$/i.test(o.name) && typeof o.value === "string" && SIP_ID.test(o.value)) return o.value;
  for (const [k, val] of Object.entries(o)) {
    if (/^x-cid$/i.test(k) && typeof val === "string" && SIP_ID.test(val)) return val;
    const r = sipCallId(val, depth + 1);
    if (r) return r;
  }
  return null;
}

/** Transcripción a guardar en la tabla (null salvo autorización expresa). */
export function persistedTranscript(t: string | null | undefined, keep = storeTranscripts()): string | null {
  return keep && t ? t : null;
}

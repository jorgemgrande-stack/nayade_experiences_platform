/**
 * voiceCallLinkDb.ts — persistencia del vínculo Elea↔llamada comercial y lectura del historial de Elephant Phone (solo lectura).
 * La lógica de decisión está en `voiceCallLink.ts`; aquí solo se conecta con la base de datos de la empresa.
 */
import { and, desc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { aiNotAttended, customerNumber } from "../shared/receptionAi";
import { keepHandled, type LinkEvidence } from "./voiceCallLink";
import { vapiCalls } from "../drizzle/schema";
import { legacyDb } from "./_core/legacyDb";
import { TenantDbZadarmaStore } from "./zadarma/store";
import { DEFAULT_AI_EXTENSION } from "./zadarma/phoneDesk";
import { inferLink, INFER_WINDOW_SECONDS, type VapiSide } from "./voiceCallInference";
import { assertManualLink, callOrigin, CANDIDATE_WINDOW_SECONDS, extractPbxCallId, resolveLink, type Candidate, type CommercialCallLookup, type LinkResult } from "./voiceCallLink";

const digits = (v: string | null | undefined) => (v ?? "").replace(/\D+/g, "");

/** Llamadas comerciales de esta empresa (las guarda Phone). Solo lectura: nunca escribe en el historial telefónico. */
export function zadarmaCommercialLookup(store: Pick<TenantDbZadarmaStore, "call" | "calls"> = new TenantDbZadarmaStore(), aiExtension: string = DEFAULT_AI_EXTENSION): CommercialCallLookup {
  return {
    async exists(id) { return !!(await store.call(id)); },
    async candidates({ number, around, windowSeconds }) {
      const want = digits(number);
      if (!want) return [];
      const rows = await store.calls({ limit: 100 });
      const t0 = around.getTime();
      const out: Candidate[] = [];
      for (const c of rows) {
        if (c.direction !== "in" || digits(c.from) !== want || !c.startedAt) continue;
        // Evidencia de la centralita: una llamada que contestó OTRA extensión (una persona) no puede ser una conversación de la asistente.
        if (c.answeredBy && c.answeredBy !== aiExtension) continue;
        const dt = Math.abs(new Date(c.startedAt).getTime() - t0) / 1000;
        if (Number.isFinite(dt) && dt <= windowSeconds) out.push({ pbxCallId: c.key, startedAt: c.startedAt, from: c.from });
      }
      return out;
    },
  };
}

const db = () => legacyDb();

/**
 * Vínculo INFERIDO (sin identificador común): solo con una pareja única y coincidente (ver `voiceCallInference.ts`). Solo lectura sobre
 * la centralita; escribe únicamente en la conversación de Reception AI y nunca degrada un vínculo firme.
 */
export async function inferForCall(vapiCallId: string, store: Pick<TenantDbZadarmaStore, "calls"> = new TenantDbZadarmaStore(), aiExtension: string = DEFAULT_AI_EXTENSION): Promise<ReturnType<typeof inferLink> | null> {
  const [r] = await db().select().from(vapiCalls).where(eq(vapiCalls.vapiCallId, vapiCallId)).limit(1);
  if (!r || r.linkState === "linked" || r.callOrigin !== "phone" || r.pbxCallId) return null;
  const t = r.startedAt ? new Date(r.startedAt) : null;
  const w = (INFER_WINDOW_SECONDS + 60) * 1000;
  const near = t ? await db().select().from(vapiCalls).where(and(eq(vapiCalls.callOrigin, "phone"), gte(vapiCalls.startedAt, new Date(t.getTime() - w)), lte(vapiCalls.startedAt, new Date(t.getTime() + w)))) : [];
  const others: VapiSide[] = near.map((o) => ({ vapiCallId: o.vapiCallId, number: o.phoneNumber ?? null, startedAt: o.startedAt ? new Date(o.startedAt) : null }));
  const taken = await db().select({ id: vapiCalls.pbxCallId }).from(vapiCalls).where(and(eq(vapiCalls.linkState, "linked"), ne(vapiCalls.vapiCallId, vapiCallId)));
  const res = inferLink({ origin: "phone", v: { vapiCallId, number: r.phoneNumber ?? null, startedAt: t }, pbxCalls: await store.calls({ limit: 100 }), otherVapi: others, takenIds: new Set(taken.map((x) => x.id).filter((x): x is string => !!x)), aiExtension });
  if (res.state === "linked") {
    await db().update(vapiCalls).set({ pbxCallId: res.pbxCallId, linkState: "linked", linkMethod: "inferred", linkEvidence: keepHandled(r.linkEvidence, { reason: "single_match" }), linkedAt: new Date() }).where(and(eq(vapiCalls.vapiCallId, vapiCallId), ne(vapiCalls.linkState, "linked")));
    await syncAiFollowup(vapiCallId).catch(() => undefined);
  } else if (res.state === "ambiguous") {
    await db().update(vapiCalls).set({ linkState: "ambiguous", linkEvidence: keepHandled(r.linkEvidence, { reason: res.reason, candidates: res.candidates ?? [] }) }).where(and(eq(vapiCalls.vapiCallId, vapiCallId), ne(vapiCalls.linkState, "linked")));
  }
  return res;
}

/** ¿Ese identificador de llamada comercial ya está vinculado a otra conversación? */
async function takenByOther(pbxCallId: string, vapiCallId: string): Promise<boolean> {
  const rows = await db().select({ id: vapiCalls.id }).from(vapiCalls)
    .where(and(eq(vapiCalls.pbxCallId, pbxCallId), eq(vapiCalls.linkState, "linked"), ne(vapiCalls.vapiCallId, vapiCallId))).limit(1);
  return rows.length > 0;
}

/**
 * Se llama con cada aviso de Vapi: fija el origen y calcula el vínculo. Nunca degrada un vínculo ya confirmado ni toca el historial
 * telefónico. Un fallo aquí no debe romper la recepción del webhook: el llamante lo captura.
 */
export async function recordLinkForCall(payload: any, vapiCallId: string, number: string | null, startedAt: Date | null, lookup: CommercialCallLookup | null = zadarmaCommercialLookup()): Promise<LinkResult | null> {
  const [cur] = await db().select({ linkState: vapiCalls.linkState, callOrigin: vapiCalls.callOrigin, linkEvidence: vapiCalls.linkEvidence }).from(vapiCalls).where(eq(vapiCalls.vapiCallId, vapiCallId)).limit(1);
  if (!cur) return null;
  if (cur.linkState === "linked") return null;
  const origin = callOrigin(payload) === "unknown" ? (cur.callOrigin as any) : callOrigin(payload);
  const res = await resolveLink({ origin, pbxCallId: extractPbxCallId(payload), number, startedAt, lookup, takenByOther: (id) => takenByOther(id, vapiCallId) });
  await db().update(vapiCalls).set({
    callOrigin: origin,
    pbxCallId: res.pbxCallId,
    linkState: res.state,
    linkMethod: res.method,
    linkEvidence: keepHandled(cur?.linkEvidence, res.evidence ?? null),
    linkedAt: res.state === "linked" ? new Date() : null,
  }).where(and(eq(vapiCalls.vapiCallId, vapiCallId), ne(vapiCalls.linkState, "linked")));
  if (res.state !== "linked" && !res.pbxCallId) await inferForCall(vapiCallId).catch(() => undefined);
  return res;
}

/**
 * Seguimiento comercial de una llamada atendida por la asistente: si la conversación está vinculada de forma FIRME a la llamada comercial
 * y el análisis dice que el cliente pidió que le devuelvan la llamada, esa llamada debe tener un pendiente de devolución (motivo «ai»).
 * Sin vínculo firme o sin esa petición expresa no se crea nada. Devuelve el identificador de la llamada comercial, o null.
 */
export function aiFollowupTarget(r: Pick<typeof vapiCalls.$inferSelect, "linkState" | "pbxCallId" | "structuredData" | "rawPayload" | "vapiCallId"> & { endedReason?: string | null; durationSeconds?: number | null; linkEvidence?: unknown }): string | null {
  if (r.linkState !== "linked" || !r.pbxCallId) return null;
  // Ya la atendió una persona desde la lista de llamadas sin atención: no se abre un segundo pendiente
  if ((r.linkEvidence as LinkEvidence | null | undefined)?.handled) return null;
  const sd: any = (r.structuredData && typeof r.structuredData === "object") ? r.structuredData : {};
  const cb = sd.callbackRequested ?? sd.devolverLlamada ?? sd.callback;
  // También si la IA falló: la centralita la da por contestada, pero nadie atendió al cliente
  return cb === true || aiNotAttended(r.endedReason, r.durationSeconds) ? r.pbxCallId : null;
}

/** Abre (una sola vez) el pendiente de devolución de la llamada comercial vinculada a esta conversación, si procede. Idempotente. */
export async function syncAiFollowup(vapiCallId: string, store: Pick<TenantDbZadarmaStore, "call" | "ensureFollowup"> = new TenantDbZadarmaStore()): Promise<boolean> {
  const [r] = await db().select().from(vapiCalls).where(eq(vapiCalls.vapiCallId, vapiCallId)).limit(1);
  const key = r ? aiFollowupTarget(r) : null;
  if (!key || !(await store.call(key))) return false;
  await store.ensureFollowup(key, "ai");
  return true;
}

/** Reintenta las pendientes con identificador (el aviso de la centralita puede llegar después que el de Vapi). */
export async function reconcilePending(limit = 50, lookup: CommercialCallLookup = zadarmaCommercialLookup()): Promise<{ checked: number; linked: number }> {
  const rows = await db().select().from(vapiCalls).where(and(eq(vapiCalls.linkState, "pending"), eq(vapiCalls.callOrigin, "phone"))).orderBy(desc(vapiCalls.createdAt)).limit(limit);
  let linked = 0;
  for (const r of rows) {
    if (!r.pbxCallId) {
      // El aviso de la centralita puede llegar después que el de Vapi: se reintenta la inferencia conservadora.
      const inf = await inferForCall(r.vapiCallId).catch(() => null);
      if (inf?.state === "linked") linked++;
      continue;
    }
    const res = await resolveLink({ origin: "phone", pbxCallId: r.pbxCallId, number: r.phoneNumber, startedAt: r.startedAt, lookup, takenByOther: (id) => takenByOther(id, r.vapiCallId) });
    if (res.state === "linked") {
      await db().update(vapiCalls).set({ linkState: "linked", linkMethod: "pbx_call_id", linkEvidence: keepHandled(r.linkEvidence, null), linkedAt: new Date() }).where(and(eq(vapiCalls.id, r.id), ne(vapiCalls.linkState, "linked")));
      linked++;
      await syncAiFollowup(r.vapiCallId).catch(() => undefined);
    }
  }
  return { checked: rows.length, linked };
}

/** Confirmación MANUAL de una persona (única vía además del identificador inequívoco). */
export async function confirmLink(vapiCallId: string, pbxCallId: string, lookup: CommercialCallLookup = zadarmaCommercialLookup()): Promise<void> {
  const [call] = await db().select({ linkState: vapiCalls.linkState, linkEvidence: vapiCalls.linkEvidence }).from(vapiCalls).where(eq(vapiCalls.vapiCallId, vapiCallId)).limit(1);
  const exists = await lookup.exists(pbxCallId).catch(() => false);
  assertManualLink({ call: call ?? null, pbxCallId, exists, takenByOther: await takenByOther(pbxCallId, vapiCallId) });
  await db().update(vapiCalls).set({ pbxCallId, linkState: "linked", linkMethod: "manual", linkEvidence: keepHandled(call?.linkEvidence, null), linkedAt: new Date() }).where(eq(vapiCalls.vapiCallId, vapiCallId));
  await syncAiFollowup(vapiCallId).catch(() => undefined);
}

export interface AiResult {
  vapiCallId: string;
  linkState: string;
  startedAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  endedReason: string | null;
  summary: string | null;
  reason: string | null;
  callbackRequested: boolean | null;
  costUsd: number | null;
  customerName: string | null;
  linkedLeadId: number | null;
  /** `inferred`: vínculo por evidencia única coincidente, no por identificador común ni confirmado a mano. */
  linkMethod: string | null;
}

const asNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Resultado de IA adjunto a una fila de `vapi_calls` (sin transcripción ni datos de acceso). */
export function toAiResult(r: typeof vapiCalls.$inferSelect): AiResult {
  const sd: any = (r.structuredData && typeof r.structuredData === "object") ? r.structuredData : {};
  const raw: any = r.rawPayload ?? {};
  const rep = raw.message ?? raw;
  const cb = sd.callbackRequested ?? sd.devolverLlamada ?? sd.callback;
  return {
    vapiCallId: r.vapiCallId,
    linkState: r.linkState,
    startedAt: r.startedAt ? r.startedAt.toISOString() : null,
    endedAt: r.endedAt ? r.endedAt.toISOString() : null,
    durationSeconds: r.durationSeconds ?? null,
    endedReason: r.endedReason ?? null,
    summary: r.summary ?? null,
    reason: typeof (sd.reason ?? sd.motivo) === "string" ? String(sd.reason ?? sd.motivo) : null,
    callbackRequested: typeof cb === "boolean" ? cb : null,
    costUsd: asNum(rep?.cost) ?? asNum(rep?.call?.cost),
    customerName: r.customerName ?? null,
    linkedLeadId: r.linkedLeadId ?? null,
    linkMethod: r.linkMethod ?? null,
  };
}

/** Lo que consume Phone: el resultado de IA de UNA llamada comercial, solo si el vínculo es firme. */
export async function aiResultForCommercialCall(pbxCallId: string): Promise<AiResult | null> {
  const [r] = await db().select().from(vapiCalls).where(and(eq(vapiCalls.pbxCallId, pbxCallId), eq(vapiCalls.linkState, "linked"))).limit(1);
  return r ? toAiResult(r) : null;
}

/** De estas llamadas comerciales, las que tienen una conversación de IA con vínculo FIRME. Solo lectura; el historial telefónico no se toca. */
export async function linkedPbxCallIds(pbxCallIds: string[]): Promise<Set<string>> {
  const ids = Array.from(new Set(pbxCallIds)).slice(0, 500);
  if (!ids.length) return new Set();
  const rows = await db().select({ id: vapiCalls.pbxCallId }).from(vapiCalls).where(and(inArray(vapiCalls.pbxCallId, ids), eq(vapiCalls.linkState, "linked")));
  return new Set(rows.map((r) => r.id).filter((x): x is string => !!x));
}

/** De los identificadores dados, los vinculados por inferencia (no por identificador común). */
export async function inferredPbxCallIds(pbxCallIds: string[]): Promise<Set<string>> {
  const ids = Array.from(new Set(pbxCallIds)).slice(0, 500);
  if (!ids.length) return new Set();
  const rows = await db().select({ id: vapiCalls.pbxCallId }).from(vapiCalls).where(and(inArray(vapiCalls.pbxCallId, ids), eq(vapiCalls.linkState, "linked"), eq(vapiCalls.linkMethod, "inferred")));
  return new Set(rows.map((r) => r.id).filter((x): x is string => !!x));
}

/** Conversaciones telefónicas de Elea sin vínculo firme, para conciliar a mano. */
export async function listUnreconciled(limit = 50) {
  const rows = await db().select().from(vapiCalls).where(and(eq(vapiCalls.callOrigin, "phone"), inArray(vapiCalls.linkState, ["pending", "ambiguous"]))).orderBy(desc(vapiCalls.createdAt)).limit(limit);
  return rows.map((r) => ({ ...toAiResult(r), phoneNumber: r.phoneNumber ?? null, evidence: r.linkEvidence ?? null }));
}

export interface UnattendedAiCall { vapiCallId: string; startedAt: string | null; durationSeconds: number | null; phoneNumber: string | null; summary: string | null; reason: string | null }

/**
 * Llamadas telefónicas de la asistente SIN atención efectiva y sin vínculo firme: la centralita puede darlas por contestadas, así que
 * no generan pendiente allí. (Las vinculadas ya tienen el suyo.) Un número propio u oculto no se ofrece para devolver.
 */
export function unattendedAiCalls(rows: ReadonlyArray<typeof vapiCalls.$inferSelect>, ownNumbers: ReadonlyArray<string> | undefined): UnattendedAiCall[] {
  return rows
    .filter((r) => r.callOrigin === "phone" && r.status === "ended" && r.linkState !== "linked" && !(r.linkEvidence as LinkEvidence | null)?.handled && aiNotAttended(r.endedReason, r.durationSeconds))
    .map((r) => { const a = toAiResult(r); return { vapiCallId: r.vapiCallId, startedAt: a.startedAt, durationSeconds: a.durationSeconds, phoneNumber: customerNumber(r.phoneNumber, ownNumbers), summary: a.summary, reason: a.reason }; });
}

/** Sin caducidad: una llamada no atendida sigue visible hasta que alguien la marca. Se recorre por páginas antes de filtrar. */
export async function listAiUnattended(ownNumbers: ReadonlyArray<string> | undefined): Promise<UnattendedAiCall[]> {
  const PAGE = 500;
  const out: UnattendedAiCall[] = [];
  for (let page = 0; page < 100; page++) {
    const rows = await db().select().from(vapiCalls).where(and(eq(vapiCalls.callOrigin, "phone"), eq(vapiCalls.status, "ended"), ne(vapiCalls.linkState, "linked"))).orderBy(desc(vapiCalls.createdAt), desc(vapiCalls.id)).limit(PAGE).offset(page * PAGE);
    out.push(...unattendedAiCalls(rows, ownNumbers));
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function markAiAttended(vapiCallId: string, userId: number): Promise<boolean> {
  const [r] = await db().select({ linkEvidence: vapiCalls.linkEvidence }).from(vapiCalls).where(eq(vapiCalls.vapiCallId, vapiCallId)).limit(1);
  if (!r) return false;
  const prev = (r.linkEvidence as LinkEvidence | null) ?? { reason: "reviewed" };
  await db().update(vapiCalls).set({ linkEvidence: { ...prev, handled: prev.handled ?? { at: new Date().toISOString(), by: userId } } }).where(eq(vapiCalls.vapiCallId, vapiCallId));
  return true;
}

export { CANDIDATE_WINDOW_SECONDS };

export interface EleaActivity { webTested: boolean; phoneCalls: number; phoneTested: boolean; pendingReconciliation: number; callbackPending: number; costUsd: number | null }

/** Resumen de actividad para el estado de Elea (lo lee Phone y la pantalla de Voice). Sin datos personales. */
export async function eleaActivity(): Promise<EleaActivity> {
  const rows = await db().select().from(vapiCalls).orderBy(desc(vapiCalls.createdAt)).limit(500);
  let phoneCalls = 0, phoneEnded = 0, pending = 0, callbacks = 0, web = false; let cost = 0, costSeen = false;
  for (const r of rows) {
    const ended = r.status === "ended";
    // Las llamadas anteriores a la migración 0109 quedan como «unknown»: el origen se lee de su propio informe (solo lectura)
    const origin = r.callOrigin !== "unknown" ? r.callOrigin : callOrigin(r.rawPayload);
    if (origin === "web" && ended) web = true;
    if (origin === "phone") {
      phoneCalls++;
      if (ended) phoneEnded++;
      if (r.linkState === "pending" || r.linkState === "ambiguous") pending++;
      if (toAiResult(r).callbackRequested === true) callbacks++;
    }
    const c = toAiResult(r).costUsd;
    if (c != null) { cost += c; costSeen = true; }
  }
  return { webTested: web, phoneCalls, phoneTested: phoneEnded > 0, pendingReconciliation: pending, callbackPending: callbacks, costUsd: costSeen ? Math.round(cost * 10000) / 10000 : null };
}

export interface AiComplement { linkState: "linked" | "pending" | "ambiguous"; summary: string | null; reason: string | null; needsCallback: boolean | null; durationSeconds: number | null; cost: number | null; inferred: boolean; transferred: boolean; failed: boolean }

/** La conversación terminó porque Elea la transfirió (motivo de fin «assistant-forwarded-call» de Vapi). Solo indica que se transfirió, no que una persona respondiera. */
export function endedWithTransfer(endedReason: string | null | undefined): boolean {
  return typeof endedReason === "string" && endedReason.trim().toLowerCase() === "assistant-forwarded-call";
}

/** Contrato con Elephant Phone: complemento de IA de una llamada comercial (callKey = pbx_call_id). Sin vínculo firme no devuelve datos. */
export async function getAiComplement(callKey: string): Promise<AiComplement> {
  const r = await aiResultForCommercialCall(callKey).catch(() => null);
  if (!r) return { linkState: "pending", summary: null, reason: null, needsCallback: null, durationSeconds: null, cost: null, inferred: false, transferred: false, failed: false };
  return { linkState: "linked", summary: r.summary, reason: r.reason, needsCallback: aiNotAttended(r.endedReason, r.durationSeconds) ? true : r.callbackRequested, failed: aiNotAttended(r.endedReason, r.durationSeconds), durationSeconds: r.durationSeconds, cost: r.costUsd, inferred: r.linkMethod === "inferred", transferred: endedWithTransfer(r.endedReason) };
}

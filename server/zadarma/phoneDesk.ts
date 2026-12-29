/**
 * Puesto de trabajo de Elephant Voice: resumen del día, historial comercial y pendientes de devolución.
 *
 * Todo sale de los datos reales que ya guarda la plataforma (una fila por llamada de empresa). Nada se inventa: cuando el
 * proveedor no informa de algo, la respuesta lo dice con un estado explícito en vez de mostrar cero o «todo bien».
 * No depende de un proveedor concreto: solo del modelo de llamada (ver CallRow).
 */
import type { ZadarmaDeps } from "./deps";
import { ZadarmaServiceError } from "./deps";
import { DEFAULT_ACCOUNT_TIME_ZONE, wallTimeToUtcMs } from "./calls";
import { CAPABILITY_LIMITS, PROVIDER_CAPABILITIES } from "../../shared/phoneCapabilities";
import { WebPhoneService, parseWebPhone } from "./webPhone";
import { classifyAttendance, type Attendance } from "../../shared/phoneAttendance";
import { isMissedCall, type CallNoteRow, type CallRow, type FollowupRow } from "./store";

/** Extensión reservada a la asistente de voz (Elea). Es un valor de la empresa, no del código: por defecto 103. */
export const DEFAULT_AI_EXTENSION = "103";

export type CallResult = "answered" | "missed" | "ai" | "internal" | "other";
/** Por qué la lista puede estar vacía: cada causa tiene su propio mensaje en la pantalla. */
export type SyncState = "not_connected" | "waiting_first_event" | "ok" | "no_results_for_filters";

export interface DeskCall extends CallRow {
  missed: boolean;
  result: CallResult;
  followup: FollowupRow | null;
  noteCount: number;
  hasRecording: boolean;
  /** Quién atendió la llamada y con qué evidencia (ver shared/phoneAttendance.ts). */
  attendance: Attendance;
}
export interface HistoryFilter {
  since?: string; until?: string; direction?: "in" | "out" | "internal"; result?: CallResult; extension?: string; ai?: boolean; limit?: number;
}

/** Medianoche (hora local de la cuenta) del día de `now`, en ISO UTC. Respeta el cambio de horario. */
export function startOfLocalDay(now: Date, zone: string): string {
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now).map((x) => [x.type, x.value]));
  } catch {
    return startOfLocalDay(now, DEFAULT_ACCOUNT_TIME_ZONE);
  }
  const ms = wallTimeToUtcMs(+parts.year, +parts.month, +parts.day, 0, 0, 0, zone);
  return new Date(ms ?? now.getTime() - (now.getTime() % 86_400_000)).toISOString();
}

export const resultOf = (c: CallRow, aiExt: string): CallResult => {
  if (c.direction === "internal") return "internal";
  if (c.answeredBy === aiExt) return "ai";
  if (isMissedCall(c)) return "missed";
  if (c.disposition === "answered") return "answered";
  return "other";
};

export class PhoneDeskService {
  constructor(private readonly d: ZadarmaDeps, private readonly aiExtension: string = DEFAULT_AI_EXTENSION) {}
  private zone() { return this.d.accountTimeZone?.() ?? DEFAULT_ACCOUNT_TIME_ZONE; }

  private async decorate(rows: CallRow[]): Promise<DeskCall[]> {
    const keys = rows.map((c) => c.key);
    const [fus, notes] = await Promise.all([this.d.store.followups({ callKeys: keys, limit: 1000 }), this.d.store.callNotes(keys)]);
    const byKey = new Map(fus.map((f) => [f.callKey, f]));
    const saved = (await this.d.store.pbxConfig().catch(() => null))?.config as { extensions?: Array<{ number: string; name: string }> } | undefined;
    const extensionNames = Object.fromEntries((saved?.extensions ?? []).filter((e) => e?.number).map((e) => [String(e.number), String(e.name ?? "")]).filter(([, n]) => n));
    // Solo se consulta el vínculo de IA de las llamadas que contestó la extensión de la asistente: nada más puede ser «IA confirmada».
    const aiKeys = rows.filter((c) => c.direction === "in" && c.answeredBy === this.aiExtension).map((c) => c.key);
    const linked = aiKeys.length && this.d.aiLinkedCalls ? await this.d.aiLinkedCalls(aiKeys).catch(() => new Set<string>()) : new Set<string>();
    const inferred = linked.size && this.d.aiInferredCalls ? await this.d.aiInferredCalls(Array.from(linked)).catch(() => new Set<string>()) : new Set<string>();
    const counts = new Map<string, number>();
    for (const n of notes) counts.set(n.callKey, (counts.get(n.callKey) ?? 0) + 1);
    return rows.map((c) => ({ ...c, missed: isMissedCall(c), result: resultOf(c, this.aiExtension), followup: byKey.get(c.key) ?? null, noteCount: counts.get(c.key) ?? 0, hasRecording: !!c.recordingRef, attendance: classifyAttendance(c, { aiExtension: this.aiExtension, extensionNames, aiLinked: linked.has(c.key), aiInferred: inferred.has(c.key) }) }));
  }

  /** Resumen de «hoy» (día natural de la cuenta) y estado de la recepción de avisos. */
  async overview() {
    const since = startOfLocalDay(this.d.now(), this.zone());
    const [today, pending, stats, nums, recentRows] = await Promise.all([
      this.d.store.calls({ limit: 1000, since }),
      this.d.store.followups({ state: "pending", limit: 1000 }),
      this.d.store.eventStats(),
      this.d.store.numbers(),
      this.d.store.calls({ limit: 8 }),
    ]);
    const res = today.map((c) => resultOf(c, this.aiExtension));
    const count = (r: CallResult) => res.filter((x) => x === r).length;
    return {
      since,
      timeZone: this.zone(),
      counts: {
        received: today.filter((c) => c.direction === "in").length,
        made: today.filter((c) => c.direction === "out").length,
        missed: count("missed"),
        answeredByAi: count("ai"),
        answered: count("answered"),
        pendingCallbacks: pending.length,
      },
      sync: this.syncState(nums.length, stats, today.length),
      recent: await this.decorate(recentRows),
      aiExtension: this.aiExtension,
      provider: "zadarma" as const,
      capabilities: PROVIDER_CAPABILITIES.zadarma,
      capabilityLimits: CAPABILITY_LIMITS,
    };
  }

  /**
   * Primeros pasos: qué falta para tener el teléfono operativo, calculado con datos reales de la empresa. Una empresa ya
   * configurada (todo hecho) no vuelve a ver el asistente.
   */
  async setup() {
    const [nums, stats, saved] = await Promise.all([this.d.store.numbers(), this.d.store.eventStats(), this.d.store.pbxConfig()]);
    const cfg = (saved?.config ?? {}) as { extensions?: unknown[]; groups?: Array<{ members?: string[] }> };
    const wp = parseWebPhone((saved?.config as { webPhone?: unknown } | undefined)?.webPhone);
    const steps = [
      { id: "number", done: nums.some((n) => n.status === "active" && n.capabilities.voiceIn) },
      { id: "extensions", done: (cfg.extensions?.length ?? 0) > 0 },
      { id: "people", done: Object.keys(wp.userExtensions).length > 0 || !!wp.extension },
      { id: "distribution", done: (cfg.groups ?? []).some((g) => (g.members?.length ?? 0) > 0) },
      { id: "webPhone", done: wp.enabled },
      { id: "testCall", done: stats.total > 0 },
    ];
    return { steps, complete: steps.every((s) => s.done) };
  }

  private syncState(numberCount: number, stats: { total: number; lastAt: string | null }, rows: number, filtered = false): { state: SyncState; lastEventAt: string | null; events: number } {
    const base = { lastEventAt: stats.lastAt, events: stats.total };
    if (numberCount === 0) return { state: "not_connected", ...base };
    if (stats.total === 0) return { state: "waiting_first_event", ...base };
    if (filtered && rows === 0) return { state: "no_results_for_filters", ...base };
    return { state: "ok", ...base };
  }

  /** Historial comercial: una fila por llamada de empresa, con filtros de fecha, dirección, resultado, extensión y asistente. */
  async history(f: HistoryFilter) {
    const limit = Math.min(Math.max(f.limit ?? 100, 1), 300);
    const [rows, stats, nums] = await Promise.all([this.d.store.calls({ limit: 1000, since: f.since }), this.d.store.eventStats(), this.d.store.numbers()]);
    const filtered = rows.filter((c) =>
      (!f.until || (c.startedAt ?? "") <= f.until) &&
      (!f.direction || c.direction === f.direction) &&
      (!f.result || resultOf(c, this.aiExtension) === f.result) &&
      (!f.extension || c.extensions.includes(f.extension) || c.answeredBy === f.extension) &&
      (f.ai === undefined || (c.answeredBy === this.aiExtension) === f.ai));
    const hasFilter = !!(f.since || f.until || f.direction || f.result || f.extension || f.ai !== undefined);
    return { rows: await this.decorate(filtered.slice(0, limit)), sync: this.syncState(nums.length, stats, filtered.length, hasFilter), total: filtered.length };
  }

  /** Pendientes de devolución (perdidas, devoluciones pedidas, revisiones de la asistente, manuales). Abrirlos NO los resuelve. */
  async pending(state: FollowupRow["state"] = "pending") {
    const fus = await this.d.store.followups({ state, limit: 300 });
    const rows = await Promise.all(fus.map((f) => this.d.store.call(f.callKey)));
    const calls = await this.decorate(rows.filter((c): c is CallRow => !!c));
    const order = new Map(fus.map((f, i) => [f.callKey, i]));
    return calls.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
  }

  /**
   * Llamadas entrantes que están sonando AHORA a la extensión de esta persona, según los avisos oficiales del proveedor.
   * Sirve de aviso visible aunque el teléfono web no esté cargado en esta pestaña. Una llamada deja de aparecer en cuanto consta
   * contestada (por cualquiera) o terminada, o pasados 90 s sin noticias (un aviso de fin perdido no deja el aviso colgado).
   */
  async incoming(userId: number) {
    const cfg = parseWebPhone(((await this.d.store.pbxConfig())?.config as { webPhone?: unknown } | undefined)?.webPhone);
    const mine = cfg.userExtensions[String(userId)] ?? cfg.extension;
    if (!mine) return [];
    const nowMs = this.d.now().getTime();
    const rows = await this.d.store.calls({ limit: 20, since: new Date(nowMs - 300_000).toISOString() });
    const live = rows.filter((c) => c.direction === "in" && c.state === "ringing" && !c.answeredBy && c.extensions.includes(mine) && c.startedAt && nowMs - Date.parse(c.startedAt) <= 90_000);
    const phone = new WebPhoneService(this.d);
    return Promise.all(live.map(async (c) => {
      const id = c.from ? await phone.identify(c.from).catch(() => null) : null;
      return { key: c.key, from: c.from, line: c.did, startedAt: c.startedAt, extension: mine, contactName: id?.found ? id.name : null, contactPath: id?.found ? id.path : null, ringingFor: Math.max(0, Math.round((nowMs - Date.parse(c.startedAt!)) / 1000)) };
    }));
  }

  /**
   * Equipo y extensiones: quién atiende qué extensión y qué actividad real tuvo cada una hoy. NUNCA devuelve contraseñas SIP ni
   * datos de acceso. La disponibilidad en vivo (registrada / ocupada) no la informa el proveedor por avisos: se dice «desconocida».
   */
  async team(userId: number, staff: Array<{ id: number; name: string }>) {
    const saved = (await this.d.store.pbxConfig())?.config as { webPhone?: unknown; extensions?: Array<{ number: string; name: string }> } | undefined;
    const wp = parseWebPhone(saved?.webPhone);
    const exts = (saved?.extensions ?? []).map((e) => ({ number: String(e.number), name: String(e.name ?? "") }));
    const since = startOfLocalDay(this.d.now(), this.zone());
    const today = await this.d.store.calls({ limit: 1000, since });
    const nameOf = new Map(staff.map((u) => [String(u.id), u.name]));
    const numbers = new Set([...exts.map((e) => e.number), ...(wp.extension ? [wp.extension] : []), ...Object.values(wp.userExtensions)]);
    const list = Array.from(numbers).sort().map((n) => {
      const people = Object.entries(wp.userExtensions).filter(([, ext]) => ext === n).map(([uid]) => ({ id: Number(uid), name: nameOf.get(uid) ?? `#${uid}` }));
      return {
        number: n,
        name: exts.find((e) => e.number === n)?.name ?? "",
        kind: n === this.aiExtension ? ("ai" as const) : ("human" as const),
        isGeneral: wp.extension === n,
        people,
        mine: (wp.userExtensions[String(userId)] ?? wp.extension) === n,
        answeredToday: today.filter((c) => c.answeredBy === n && c.direction === "in").length,
        ringedToday: today.filter((c) => c.extensions.includes(n)).length,
        presence: "unknown" as const,
      };
    });
    return { extensions: list, webPhoneEnabled: wp.enabled };
  }

  async addNote(callKey: string, author: number | null, body: string): Promise<CallNoteRow> {
    const text = body.trim();
    if (!text) throw new ZadarmaServiceError("invalid_input", "La nota está vacía.");
    if (!(await this.d.store.call(callKey))) throw new ZadarmaServiceError("not_found", "Llamada no encontrada.");
    return this.d.store.addCallNote(callKey, author, text.slice(0, 2000));
  }
  async notes(callKey: string) { return this.d.store.callNotes([callKey]); }

  /** Crea (si no existe) o actualiza el seguimiento de una llamada: asignar, anotar un intento de devolución, resolver o reabrir. */
  async updateFollowup(callKey: string, actor: number | null, p: { state?: FollowupRow["state"]; assignedTo?: number | null; attempt?: boolean; reason?: FollowupRow["reason"] }) {
    const c = await this.d.store.call(callKey);
    if (!c) throw new ZadarmaServiceError("not_found", "Llamada no encontrada.");
    await this.d.store.ensureFollowup(callKey, p.reason ?? (isMissedCall(c) ? "missed" : "manual"));
    const r = await this.d.store.updateFollowup(callKey, { state: p.state, assignedTo: p.assignedTo, addAttempt: p.attempt, by: actor });
    return r;
  }
}

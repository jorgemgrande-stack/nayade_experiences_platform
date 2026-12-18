/**
 * Llamadas: avisos de Zadarma (webhooks) → UN registro lógico por llamada (pbx_call_id), con historial, llamadas perdidas y
 * grabaciones. Los avisos pueden llegar repetidos o desordenados (Zadarma no documenta reintentos ni orden): el estado solo
 * avanza, los datos conocidos no se pisan con vacíos y el mismo aviso repetido no se aplica dos veces.
 *
 * Aislamiento: el aviso llega al dominio de CADA empresa y se firma con el secreto de SU cuenta (server/zadarma/httpRoute.ts);
 * aquí además se descarta lo que se refiera a un número que no es de la empresa.
 */
import { callRank, isMissed, type CallDirection } from "../../shared/zadarma";
import type { UsageDecision } from "../../shared/zadarmaCallUsage";
import { ZadarmaServiceError, assertRealActions, type ZadarmaDeps } from "./deps";
import { eventHash, type CallPatch, type CallRow } from "./store";
import { ZadarmaError } from "./client";

const s = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));
/** Zadarma envía la hora como «2026-12-12 10:00:00» (hora de la cuenta); sin zona documentada se trata como UTC. NO CONFIRMADO. */
const at = (v: unknown): string | null => {
  const t = s(v);
  if (!t) return null;
  const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : `${t.replace(" ", "T")}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};
const digits = (v: string | null) => (v ?? "").replace(/\D/g, "");

export type WebhookOutcome = "applied" | "duplicate" | "ignored" | "foreign";

/**
 * Lo que de un aviso de fin de llamada es consumo NUEVO: la llamada cuenta una sola vez (aunque lleguen varios avisos de fin con
 * huellas distintas) y los minutos solo cuentan por encima de lo ya medido; el dato guardado es siempre el último que acredita el proveedor.
 */
/** `extraSeconds` lleva signo: una corrección a la baja del registro es un ajuste negativo de los minutos medidos. */
export interface BillableDelta { newCall: boolean; extraSeconds: number }

export class CallsService {
  constructor(private readonly d: ZadarmaDeps) {}

  /** Aplica un aviso ya verificado (firma y empresa). Nunca lanza por datos raros: devuelve «ignored». */
  async handle(body: Record<string, unknown>): Promise<WebhookOutcome> {
    return (await this.handleDetailed(body)).outcome;
  }

  /** Igual que `handle`, y además indica el consumo nuevo de los avisos de fin de llamada (para el medidor). */
  async handleDetailed(body: Record<string, unknown>, opts: { providerVersion?: number | null } = {}): Promise<{ outcome: WebhookOutcome; billable: BillableDelta | null; usage: UsageDecision | null }> {
    const none = (outcome: WebhookOutcome) => ({ outcome, billable: null, usage: null });
    const ev = s(body.event);
    if (!ev) return none("ignored");
    if (ev === "SMS") return none("ignored"); // lo trata SmsService
    const key = s(body.pbx_call_id);
    if (!key) return none("ignored");
    const hash = eventHash([ev, key, body.call_start, body.internal, body.destination, body.called_did, body.caller_id, body.duration, body.disposition, body.call_id_with_rec]);

    const mine = (await this.d.store.numbers()).map((n) => digits(n.e164));
    const did = s(body.called_did);
    if (did && mine.length && !mine.includes(digits(did))) return none("foreign");

    let direction: CallDirection = "in";
    const patch: CallPatch = {};
    const ext = s(body.internal);
    switch (ev) {
      case "NOTIFY_START":
        Object.assign(patch, { from: s(body.caller_id), did, startedAt: at(body.call_start), state: "ringing" });
        break;
      case "NOTIFY_INTERNAL":
        Object.assign(patch, { from: s(body.caller_id), did, startedAt: at(body.call_start), state: "ringing", addExtension: ext ?? undefined });
        break;
      case "NOTIFY_ANSWER":
        direction = "internal"; // se corrige cuando llegue el inicio
        Object.assign(patch, { from: s(body.caller_id), to: s(body.destination), startedAt: at(body.call_start), answeredAt: this.d.now().toISOString(), state: "answered", addExtension: ext ?? undefined });
        break;
      case "NOTIFY_END":
        Object.assign(patch, this.endPatch(body, ext), { from: s(body.caller_id), did, startedAt: at(body.call_start) });
        break;
      case "NOTIFY_OUT_START":
        direction = "out";
        Object.assign(patch, { direction: "out", from: ext, to: s(body.destination), startedAt: at(body.call_start), state: "ringing", addExtension: ext ?? undefined });
        break;
      case "NOTIFY_OUT_END":
        direction = "out";
        Object.assign(patch, this.endPatch(body, ext), { direction: "out", from: ext ?? s(body.caller_id), to: s(body.destination), startedAt: at(body.call_start) });
        break;
      case "NOTIFY_RECORD":
        patch.recordingRef = s(body.call_id_with_rec) ?? undefined;
        break;
      default:
        return none("ignored");
    }
    if (ev === "NOTIFY_START" || ev === "NOTIFY_INTERNAL" || ev === "NOTIFY_END") patch.direction = "in";
    const external = direction === "out" ? patch.to : patch.from;
    if (external) {
      const c = await this.d.contactLookup(external).catch(() => null);
      if (c) patch.contactRef = c.ref;
    }
    // Huella y efecto en UNA transacción: si guardar falla, no queda marcado como procesado y el reintento de Zadarma se aplica.
    const isEnd = ev === "NOTIFY_END" || ev === "NOTIFY_OUT_END";
    // El estado anterior lo da la propia transacción que guarda el aviso (fila bloqueada): nunca una lectura aparte que pueda fallar
    // o quedar desfasada. Si esa transacción falla, no queda huella y el reintento de Zadarma se aplica (y se mide) una sola vez.
    // Lo contestado de un aviso de fin es una OBSERVACIÓN de consumo. La versión del proveedor es `null` mientras Zadarma no documente
    // ninguna en sus avisos (ver shared/zadarmaCallUsage.ts): sin ella, dos cifras distintas de la misma llamada quedan en conflicto.
    const answered = body.disposition === "answered" && Number.isFinite(Number(body.duration)) ? Math.max(0, Number(body.duration)) : 0;
    const observation = isEnd ? { seconds: answered, version: opts.providerVersion ?? null } : null;
    const r = await this.d.store.processCallEvent(hash, key, direction, patch, observation);
    if (!r.fresh) return none("duplicate");
    if (!isEnd || !r.usage) return none("applied");
    // El medidor en memoria solo recibe lo que se SUMA; las correcciones a la baja y los conflictos los resuelve la reconciliación.
    return { outcome: "applied", billable: { newCall: r.usage.deltaCalls > 0, extraSeconds: r.usage.deltaSeconds }, usage: r.usage };
  }

  private endPatch(body: Record<string, unknown>, ext: string | null): CallPatch {
    const dur = Number(body.duration);
    return {
      state: "ended", durationSeconds: Number.isFinite(dur) ? dur : undefined, disposition: s(body.disposition) ?? undefined,
      recordingRef: String(body.is_recorded) === "1" ? s(body.call_id_with_rec) ?? undefined : undefined,
      addExtension: s(body.last_internal) ?? ext ?? undefined,
    };
  }

  /** Historial para el panel, con la marca de llamada perdida y el contacto ya asociado. */
  async list(f: { limit?: number; missedOnly?: boolean; did?: string }) {
    const rows = await this.d.store.calls({ limit: Math.min(Math.max(f.limit ?? 50, 1), 200), missedOnly: f.missedOnly, did: f.did });
    return rows.map((c: CallRow) => ({ ...c, missed: isMissed(c.direction, c.disposition) && c.state === "ended", hasRecording: !!c.recordingRef }));
  }

  /** Enlace temporal a la grabación (nunca se guarda): solo si la llamada es de esta empresa y la grabación consta. */
  async recording(callKey: string) {
    const c = await this.d.store.call(callKey);
    if (!c) throw new ZadarmaServiceError("not_found", "Llamada no encontrada.");
    if (!c.recordingRef) throw new ZadarmaServiceError("precondition", "La grabación de esta llamada todavía no está lista (suele tardar menos de un minuto tras colgar).");
    try {
      return await (await this.d.api()).recordingLink(callKey);
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", "No se pudo pedir la grabación a Zadarma.") : e;
    }
  }

  /** Llamada saliente desde una extensión (devolución de llamada de Zadarma). Cerrada con dinero real: solo simulada. */
  async place(from: string, to: string) {
    assertRealActions(this.d, "Hacer llamadas reales");
    if (!/^\+?\d{6,15}$/.test(to.replace(/[\s-]/g, ""))) throw new ZadarmaServiceError("invalid_input", "Número de destino no válido.");
    try {
      return await (await this.d.api()).callback(from, to);
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }
}

export { callRank };

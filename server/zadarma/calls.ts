/**
 * Llamadas: avisos de Zadarma (webhooks) → UN registro lógico por llamada (pbx_call_id), con historial, llamadas perdidas y
 * grabaciones. Los avisos pueden llegar repetidos o desordenados (Zadarma no documenta reintentos ni orden): el estado solo
 * avanza, los datos conocidos no se pisan con vacíos y el mismo aviso repetido no se aplica dos veces.
 *
 * Aislamiento: el aviso llega al dominio de CADA empresa y se firma con el secreto de SU cuenta (server/zadarma/httpRoute.ts);
 * aquí además se descarta lo que se refiera a un número que no es de la empresa.
 */
import { callRank, type CallDirection } from "../../shared/zadarma";
import type { UsageDecision } from "../../shared/zadarmaCallUsage";
import { ZadarmaServiceError, assertRealActions, type ZadarmaDeps } from "./deps";
import { eventHash, isMissedCall, isTechnicalFailure, type CallPatch, type CallRow } from "./store";
import { ZadarmaError } from "./client";

/** Una extensión de la centralita son 3-4 dígitos (100, 101…); un teléfono externo trae prefijo o más cifras. */
const isExtension = (v: string | null): boolean => !!v && /^\d{3,4}$/.test(v);
const s = (v: unknown): string | null => (v === undefined || v === null || v === "" ? null : String(v));
/** Zona por defecto de la cuenta de Zadarma (la de /v1/info/timezone/ de la cuenta piloto). Configurable por cuenta en `ZadarmaDeps.accountTimeZone`. */
export const DEFAULT_ACCOUNT_TIME_ZONE = "Europe/Madrid";

/** Milisegundos UTC de una hora «de pared» (sin zona) en la zona IANA indicada; null si la zona no es válida. */
export function wallTimeToUtcMs(y: number, mo: number, d: number, h: number, mi: number, sec: number, zone: string): number | null {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, sec);
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const offsetAt = (ms: number) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
      return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
    };
    // Dos pasadas: la segunda corrige el cambio de horario entre la hora supuesta y la real.
    const first = asUtc - offsetAt(asUtc);
    return asUtc - offsetAt(first);
  } catch {
    return null;
  }
}

/**
 * Zadarma envía la hora como «2026-12-12 10:00:00»: es la hora de la CUENTA (zona de /v1/info/timezone/), no UTC. Con zona explícita
 * (Z, +01:00) se respeta; sin ella se convierte a UTC desde la zona de la cuenta. Hora no interpretable → null.
 */
const at = (v: unknown, zone: string = DEFAULT_ACCOUNT_TIME_ZONE): string | null => {
  const t = s(v);
  if (!t) return null;
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(t)) {
    const d = new Date(t.replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(t);
  if (!m) return null;
  const ms = wallTimeToUtcMs(+m[1], +m[2], +m[3], +m[4], +m[5], +m[6], zone);
  return ms === null || Number.isNaN(ms) ? null : new Date(ms).toISOString();
};
const digits = (v: string | null) => (v ?? "").replace(/\D/g, "");

/** Tiempo máximo que el camino crítico del aviso espera a la búsqueda de contacto (el resto del presupuesto es la persistencia). */
export const CONTACT_LOOKUP_BUDGET_MS = 700;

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
    // Resolución estricta: un número que no está en la numeración SINCRONIZADA de esta empresa no se le asocia, tampoco mientras
    // aún no se ha sincronizado ninguna (sin numeración conocida no se puede acreditar que sea suya).
    if (did && !mine.includes(digits(did))) return none("foreign");

    const zone = this.d.accountTimeZone?.() ?? DEFAULT_ACCOUNT_TIME_ZONE;
    const when = (v: unknown) => at(v, zone);
    let direction: CallDirection = "in";
    const patch: CallPatch = {};
    const ext = s(body.internal);
    switch (ev) {
      case "NOTIFY_START":
        Object.assign(patch, { from: s(body.caller_id), did, startedAt: when(body.call_start), state: "ringing" });
        break;
      case "NOTIFY_INTERNAL":
        // Cada extensión que suena es un INTENTO de la misma llamada de empresa, no una llamada distinta.
        Object.assign(patch, { from: s(body.caller_id), did, startedAt: when(body.call_start), state: "ringing", addExtension: ext ?? undefined, attempt: ext ? { extension: ext, outcome: "ringing" } : undefined });
        break;
      case "NOTIFY_ANSWER":
        direction = "internal"; // marcador «dirección aún desconocida»: el aviso de inicio la fija
        Object.assign(patch, { from: s(body.caller_id), to: s(body.destination), startedAt: when(body.call_start), state: "answered", addExtension: ext ?? undefined, attempt: ext ? { extension: ext, outcome: "answered" } : undefined });
        break;
      case "NOTIFY_END":
        Object.assign(patch, this.endPatch(body, ext), { from: s(body.caller_id), did, startedAt: when(body.call_start) });
        break;
      case "NOTIFY_OUT_START":
        direction = "out";
        Object.assign(patch, { direction: "out", from: ext, to: s(body.destination), startedAt: when(body.call_start), state: "ringing", addExtension: ext ?? undefined });
        break;
      case "NOTIFY_OUT_END":
        direction = "out";
        Object.assign(patch, this.endPatch(body, ext), { direction: "out", from: ext ?? s(body.caller_id), to: s(body.destination), startedAt: when(body.call_start) });
        break;
      case "NOTIFY_RECORD":
        patch.recordingRef = s(body.call_id_with_rec) ?? undefined;
        break;
      default:
        return none("ignored");
    }
    if (ev === "NOTIFY_START" || ev === "NOTIFY_INTERNAL" || ev === "NOTIFY_END") {
      // Llamada entre extensiones de la empresa: la origina una extensión (3-4 dígitos) y no entra por ningún número de la empresa.
      const internalCall = !did && isExtension(s(body.caller_id));
      patch.direction = internalCall ? "internal" : "in";
      if (internalCall) direction = "internal";
    }
    // Una llamada entre extensiones llega a Zadarma como «saliente» de la extensión origen hacia el número corto de destino: no entra
    // ni sale por ninguna línea de la empresa, así que es interna (no se mide como consumo de telefonía externa ni cuenta como comercial).
    if ((ev === "NOTIFY_OUT_START" || ev === "NOTIFY_OUT_END") && isExtension(s(body.destination)) && isExtension(ext ?? s(body.caller_id))) {
      direction = "internal";
      patch.direction = "internal";
    }
    const external = direction === "internal" ? null : direction === "out" ? patch.to : patch.from;
    if (external) {
      // Camino crítico: el aviso se persiste sin esperar a un CRM lento. Si la búsqueda no responde a tiempo, la llamada se guarda sin
      // contacto y un aviso posterior de la misma llamada (el fin trae los mismos números) lo asocia; nunca se pierde el aviso por ello.
      const c = await Promise.race([
        this.d.contactLookup(external).catch(() => null),
        new Promise<null>((r) => setTimeout(() => r(null), CONTACT_LOOKUP_BUDGET_MS)),
      ]);
      if (c) patch.contactRef = c.ref;
    }
    // Huella y efecto en UNA transacción: si guardar falla, no queda marcado como procesado y el reintento de Zadarma se aplica.
    const isEnd = ev === "NOTIFY_END" || ev === "NOTIFY_OUT_END";
    // El estado anterior lo da la propia transacción que guarda el aviso (fila bloqueada): nunca una lectura aparte que pueda fallar
    // o quedar desfasada. Si esa transacción falla, no queda huella y el reintento de Zadarma se aplica (y se mide) una sola vez.
    // Lo contestado de un aviso de fin es una OBSERVACIÓN de consumo. La versión del proveedor es `null` mientras Zadarma no documente
    // ninguna en sus avisos (ver shared/zadarmaCallUsage.ts): sin ella, dos cifras distintas de la misma llamada quedan en conflicto.
    const answered = body.disposition === "answered" && Number.isFinite(Number(body.duration)) ? Math.max(0, Number(body.duration)) : 0;
    // Una llamada entre extensiones de la propia empresa no es tráfico de red: no se mide como llamada ni minutos.
    const observation = isEnd && direction !== "internal" ? { seconds: answered, version: opts.providerVersion ?? null, answered: body.disposition === "answered" } : null;
    const r = await this.d.store.processCallEvent(hash, key, direction, patch, observation);
    if (!r.fresh) return none("duplicate");
    if (r.call) await this.syncFollowup(r.call).catch(() => undefined);
    if (!isEnd || !r.usage) return none("applied");
    // El medidor en memoria solo recibe lo que se SUMA; las correcciones a la baja y los conflictos los resuelve la reconciliación.
    return { outcome: "applied", billable: { newCall: r.usage.deltaCalls > 0, extraSeconds: r.usage.deltaSeconds }, usage: r.usage };
  }

  /** Seguimiento automático: una llamada entrante perdida abre un pendiente (una sola vez); si luego consta contestada, se cierra solo. */
  private async syncFollowup(c: CallRow): Promise<void> {
    if (c.direction !== "in" || c.state !== "ended") return;
    if (isMissedCall(c)) { await this.d.store.ensureFollowup(c.key, "missed"); return; }
    if (c.disposition === "answered") {
      const [f] = await this.d.store.followups({ callKeys: [c.key], limit: 1 });
      // Solo el pendiente que abrió el sistema y nadie ha tocado: ni asignado, ni con intentos, ni con otro motivo.
      if (f && f.state === "pending" && f.reason === "missed" && f.attempts === 0 && f.assignedTo == null) await this.d.store.updateFollowup(c.key, { state: "resolved", auto: true });
    }
  }

  private endPatch(body: Record<string, unknown>, ext: string | null): CallPatch {
    const dur = Number(body.duration);
    const who = s(body.last_internal) ?? ext;
    const disp = s(body.disposition);
    return {
      attempt: who && disp ? { extension: who, outcome: disp } : undefined,
      state: "ended", durationSeconds: Number.isFinite(dur) ? dur : undefined, disposition: s(body.disposition) ?? undefined,
      recordingRef: String(body.is_recorded) === "1" ? s(body.call_id_with_rec) ?? undefined : undefined,
      addExtension: s(body.last_internal) ?? ext ?? undefined,
    };
  }

  /** Historial para el panel, con la marca de llamada perdida y el contacto ya asociado. */
  async list(f: { limit?: number; missedOnly?: boolean; did?: string }) {
    const rows = await this.d.store.calls({ limit: Math.min(Math.max(f.limit ?? 50, 1), 200), missedOnly: f.missedOnly, did: f.did });
    return rows.map((c: CallRow) => ({ ...c, missed: isMissedCall(c), technicalFailure: isTechnicalFailure(c), hasRecording: !!c.recordingRef }));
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
    assertRealActions(this.d, "Hacer llamadas reales", "calls");
    if (!/^\+?\d{6,15}$/.test(to.replace(/[\s-]/g, ""))) throw new ZadarmaServiceError("invalid_input", "Número de destino no válido.");
    try {
      return await (await this.d.api()).callback(from, to);
    } catch (e) {
      throw e instanceof ZadarmaError ? new ZadarmaServiceError("unavailable", e.message) : e;
    }
  }
}

export { callRank };

/**
 * Aviso de revisión del alcance «General con revisión» de los adjuntos de soporte (cada 90 días).
 *
 * El vencimiento SOLO avisa: nunca corta ni degrada el servicio. Mientras la revisión siga vencida se recuerda una vez a la
 * semana (el estado vive en `admin_alert_state`, así que un reinicio no repite el aviso del mismo día). Confirmar la revisión
 * en el CRM mueve el vencimiento 90 días y reinicia el ciclo. Para el equipo técnico: sin nombres de empresa ni documentos.
 */
import type { AlertFacts } from "./catalog";
import type { AdminAlertStore } from "./store";
import { dateTime } from "./templates";

type Raise = (alertId: string, f: AlertFacts) => Promise<unknown>;
type StateStore = Pick<AdminAlertStore, "getState" | "setState">;

export const SCOPE_REVIEW_REMIND_MS = 7 * 24 * 3600_000;
const STATE_KEY = "attscope:review";

export interface ScopeReviewView { standing: boolean; reviewDueAt: number | null; reviewOverdue: boolean }

export class AttachmentScopeReviewWatcher {
  constructor(private d: { scope: () => Promise<ScopeReviewView | null>; store: StateStore; raise: Raise; now?: () => number }) {}

  /** Devuelve cuántos avisos se lanzaron. */
  async tick(): Promise<number> {
    const now = (this.d.now ?? Date.now)();
    const sc = await this.d.scope().catch(() => null);
    if (!sc) return 0;
    const last = (await this.d.store.getState(STATE_KEY)) ?? 0;
    if (!sc.standing || !sc.reviewOverdue || sc.reviewDueAt === null) {
      if (last) await this.d.store.setState(STATE_KEY, 0, now);
      return 0;
    }
    if (last && now - last < SCOPE_REVIEW_REMIND_MS) return 0;
    await this.d.raise("admin.attachments_scope_review", {
      key: `attscope:review:${now}`,
      occurredAt: now,
      summary: "Toca revisar el alcance general de los adjuntos de soporte. El servicio sigue funcionando; confirma la revisión en el CRM.",
      status: { label: "Revisión vencida", tone: "warning" },
      reference: "Adjuntos de soporte",
      link: "#/soporte",
      details: [{ label: "Venció el", value: dateTime(sc.reviewDueAt) }],
    });
    await this.d.store.setState(STATE_KEY, now, now);
    return 1;
  }
}

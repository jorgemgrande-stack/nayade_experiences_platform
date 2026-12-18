/**
 * Vigilancia del antivirus centralizado (ClamAV) para las alertas administrativas.
 *
 * Una condición se DECLARA una sola vez (el aviso) y queda anotada en `admin_alert_state` (`av:<condición>` = desde
 * cuándo; 0 = en orden), así que un reinicio a mitad de una incidencia no repite el aviso. Cuando todas las condiciones
 * vuelven a la normalidad se envía UN aviso de recuperación. Si el antivirus está caído no se avisa además de la cola
 * acumulada (es una consecuencia): una sola alerta por causa.
 *
 * Las alertas son para el equipo técnico de Big Elephant y NUNCA incluyen nombres de archivo, contenido ni datos de
 * empresas: solo cifras y, para un hallazgo, el nombre de la firma (p. ej. «Win.Test.EICAR_HDB-1»).
 * El estado simple para la empresa (Analizando / Disponible / Bloqueado / No se pudo analizar) vive en su panel.
 */
import type { AlertFacts } from "./catalog";
import type { AdminAlertStore } from "./store";
import { dateTime } from "./templates";

type Raise = (alertId: string, f: AlertFacts) => Promise<unknown>;
type StateStore = Pick<AdminAlertStore, "getState" | "setState">;

/** Forma mínima del estado del análisis (la de `ScanWorker.status()`). */
export interface AvStatus {
  scanner: { up: boolean; signaturesAt: number | null };
  queue: { pending: number; oldestPendingAt: number | null; blocked: number; failed: number };
  metrics: { scanned: number; blocked: number; failed: number; retried: number; lastLatencyMs: number | null };
  signaturesStale: boolean;
}

const MIN = 60_000;
type Cond = "down" | "stale" | "backlog" | "timeouts" | "saturation";
export const AV_DOWN_AFTER_MS = 5 * MIN;
export const AV_BACKLOG_AGE_MS = 15 * MIN;
export const AV_BACKLOG_COUNT = 100;
export const AV_TIMEOUTS_WINDOW_MS = 30 * MIN;
export const AV_TIMEOUTS_THRESHOLD = 5;
export const AV_SLOW_MS = 20_000;
export const AV_SLOW_TICKS = 3;

export class AntivirusWatcher {
  private declared = new Map<Cond, number>();
  private downSince: number | null = null;
  private slowTicks = 0;
  private samples: Array<{ at: number; errors: number }> = [];
  private lastBlocked: number | null = null;
  private startedAt: number | null = null;
  private ticks = 0;

  constructor(private d: { status: () => Promise<AvStatus | null>; store: StateStore; raise: Raise; now?: () => number }) {}

  private async since(c: Cond): Promise<number> {
    if (!this.declared.has(c)) this.declared.set(c, (await this.d.store.getState(`av:${c}`)) ?? 0);
    return this.declared.get(c)!;
  }
  private async set(c: Cond, v: number, now: number) {
    await this.d.store.setState(`av:${c}`, v, now);
    this.declared.set(c, v);
  }

  /** Las condiciones con ventana en memoria no se dan por resueltas hasta tener historia propia (evita falsas recuperaciones tras un reinicio). */
  private canClear(c: Cond, now: number): boolean {
    if (c === "timeouts") return now - (this.startedAt ?? now) >= AV_TIMEOUTS_WINDOW_MS || this.samples.length > 1 && now - this.samples[0].at >= AV_TIMEOUTS_WINDOW_MS - MIN;
    if (c === "saturation") return this.ticks >= AV_SLOW_TICKS;
    return true;
  }

  /** Devuelve cuántos avisos se lanzaron. */
  async tick(): Promise<number> {
    const now = (this.d.now ?? Date.now)();
    const st = await this.d.status();
    if (!st) return 0; // el antivirus no está configurado: nada que vigilar
    this.startedAt ??= now;
    this.ticks++;
    let raised = 0;
    const base = { occurredAt: now, link: "#/soporte", reference: "Antivirus" };

    // ── Condiciones ──
    // Tras un reinicio, una caída ya declarada sigue contando desde su inicio (no se confunde con una recuperación)
    if (!st.scanner.up) this.downSince ??= (await this.since("down")) || now;
    else this.downSince = null;
    const down = this.downSince !== null && now - this.downSince >= AV_DOWN_AFTER_MS;
    const errors = st.metrics.retried + st.metrics.failed;
    this.samples.push({ at: now, errors });
    this.samples = this.samples.filter((s) => now - s.at <= AV_TIMEOUTS_WINDOW_MS);
    const recentErrors = errors - this.samples[0].errors;
    const timeouts = st.scanner.up && recentErrors >= AV_TIMEOUTS_THRESHOLD;
    const stale = st.scanner.up && st.signaturesStale;
    const oldestAge = st.queue.oldestPendingAt === null ? 0 : now - st.queue.oldestPendingAt;
    // Con el servicio caído la cola es una consecuencia, no una causa distinta
    const backlog = st.scanner.up && st.queue.pending > 0 && (oldestAge >= AV_BACKLOG_AGE_MS || st.queue.pending >= AV_BACKLOG_COUNT);
    this.slowTicks = st.scanner.up && (st.metrics.lastLatencyMs ?? 0) >= AV_SLOW_MS ? this.slowTicks + 1 : 0;
    const saturation = this.slowTicks >= AV_SLOW_TICKS;

    const rules: Array<{ c: Cond; active: boolean; id: string; facts: () => Omit<AlertFacts, "key" | "occurredAt"> }> = [
      { c: "down", active: down, id: "admin.antivirus_down", facts: () => ({ summary: "El antivirus no responde: los archivos nuevos siguen en cuarentena y no se pueden descargar.", status: { label: "No disponible", tone: "error" }, details: [{ label: "Sin respuesta desde", value: dateTime(this.downSince ?? now) }, { label: "Archivos en cola", value: String(st.queue.pending) }] }) },
      { c: "stale", active: stale, id: "admin.antivirus_signatures_stale", facts: () => ({ summary: "Las firmas del antivirus llevan más de 48 horas sin actualizarse.", status: { label: "Firmas obsoletas", tone: "warning" }, details: [{ label: "Última actualización", value: st.scanner.signaturesAt ? dateTime(st.scanner.signaturesAt) : "desconocida" }] }) },
      { c: "backlog", active: backlog, id: "admin.antivirus_backlog", facts: () => ({ summary: `Hay ${st.queue.pending} archivo(s) esperando análisis; el más antiguo lleva ${Math.round(oldestAge / MIN)} minutos.`, status: { label: "Cola acumulada", tone: "warning" }, details: [{ label: "Pendientes", value: String(st.queue.pending) }, { label: "Sin analizar (agotados)", value: String(st.queue.failed) }] }) },
      { c: "timeouts", active: timeouts, id: "admin.antivirus_timeouts", facts: () => ({ summary: `${recentErrors} análisis han fallado o agotado el tiempo en los últimos ${AV_TIMEOUTS_WINDOW_MS / MIN} minutos.`, status: { label: "Errores reiterados", tone: "warning" }, details: [{ label: "Fallos en la ventana", value: String(recentErrors) }] }) },
      { c: "saturation", active: saturation, id: "admin.antivirus_saturation", facts: () => ({ summary: `El antivirus tarda más de ${AV_SLOW_MS / 1000} s por archivo de forma sostenida: posible saturación de recursos.`, status: { label: "Posible saturación", tone: "warning" }, details: [{ label: "Último análisis", value: `${Math.round((st.metrics.lastLatencyMs ?? 0) / 1000)} s` }] }) },
    ];
    let cleared = false;
    for (const r of rules) {
      const since = await this.since(r.c);
      if (r.active && !since) {
        await this.d.raise(r.id, { ...base, ...r.facts(), key: `av:${r.c}:${now}` });
        await this.set(r.c, now, now);
        raised++;
      } else if (!r.active && since && this.canClear(r.c, now)) {
        await this.set(r.c, 0, now);
        cleared = true;
      }
    }
    // Recuperación: un solo aviso cuando TODAS las condiciones están en orden tras haber habido alguna
    if (cleared) {
      let any = false;
      for (const r of rules) if (await this.since(r.c)) any = true;
      if (!any) {
        await this.d.raise("admin.antivirus_recovered", { ...base, key: `av:recovered:${now}`, summary: "El antivirus vuelve a funcionar con normalidad; la cola se procesa sola.", status: { label: "Recuperado", tone: "success" }, intervention: false, details: [{ label: "Archivos en cola", value: String(st.queue.pending) }] });
        raised++;
      }
    }

    // Hallazgos: se avisa por cada tanda de archivos bloqueados desde la última comprobación (sin nombres ni contenido)
    if (this.lastBlocked !== null && st.metrics.blocked > this.lastBlocked) {
      const n = st.metrics.blocked - this.lastBlocked;
      await this.d.raise("admin.antivirus_threat", { ...base, key: `av:threat:${now}`, summary: `El antivirus ha bloqueado ${n} archivo(s) potencialmente peligroso(s). No se pueden descargar.`, status: { label: "Bloqueado", tone: "warning" }, details: [{ label: "Archivos bloqueados", value: String(n) }, { label: "Dónde verlo", value: "Soporte → ticket → archivo «Bloqueado por seguridad»" }] });
      raised++;
    }
    this.lastBlocked = st.metrics.blocked;
    return raised;
  }
}

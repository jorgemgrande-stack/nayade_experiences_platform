/**
 * Cola de análisis genérica. Cada módulo aporta un `ScanStore` (adaptador de su tabla): reclamar trabajos con un
 * «lease» (varias réplicas sin pisarse), leer el archivo y anotar el veredicto. El worker aplica concurrencia máxima,
 * reintentos con espera creciente y FAIL-CLOSED: nunca marca «limpio» salvo veredicto explícito de limpio.
 */
import type { FileScanner, ScannerHealth } from "./scanner";

export interface ScanJob { id: number; attempts: number }
export interface ScanStore {
  /** Reclama hasta `limit` trabajos pendientes cuyo turno ya llegó y les pone un lease (otras réplicas no los ven). */
  claim(limit: number, now: number, leaseMs: number): Promise<ScanJob[]>;
  /** Contenido del archivo (null = ya no existe o fue retirado: se descarta el trabajo). */
  read(id: number): Promise<Buffer | null>;
  /** Veredicto definitivo. `blocked` = infectado; `clean` = limpio; `failed` = se agotaron los reintentos. */
  finish(id: number, status: "clean" | "blocked" | "failed", detail: string | null, now: number): Promise<void>;
  /** Fallo transitorio: se reintenta más tarde. */
  retryLater(id: number, nextAt: number, detail: string, now: number): Promise<void>;
  /** Resumen para el panel de estado. */
  summary(now: number): Promise<{ pending: number; oldestPendingAt: number | null; blocked: number; failed: number }>;
}

/** Reintento mientras el servicio antivirus está caído: corto, para analizar en cuanto vuelva. */
export const OUTAGE_RETRY_MS = 5 * 60_000;
export const SCAN_BACKOFF_MS =[60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 60 * 60_000, 60 * 60_000, 60 * 60_000, 60 * 60_000];

export interface ScanMetrics { scanned: number; clean: number; blocked: number; failed: number; retried: number; lastVerdictAt: number | null; lastLatencyMs: number | null }

export class ScanWorker {
  readonly metrics: ScanMetrics = { scanned: 0, clean: 0, blocked: 0, failed: 0, retried: 0, lastVerdictAt: null, lastLatencyMs: null };
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  constructor(
    private store: ScanStore,
    private scanner: FileScanner,
    private o: { now?: () => number; concurrency?: number; leaseMs?: number; maxAttempts?: number; log?: (event: string, data: Record<string, unknown>) => void } = {},
  ) {}

  private now() { return (this.o.now ?? Date.now)(); }
  private log(event: string, data: Record<string, unknown> = {}) { this.o.log?.(event, data); }

  /** Una pasada: reclama y analiza. Devuelve cuántos trabajos procesó. Nunca lanza. */
  async tick(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const jobs = await this.store.claim(this.o.concurrency ?? 2, this.now(), this.o.leaseMs ?? 120_000);
      await Promise.all(jobs.map((j) => this.handle(j)));
      return jobs.length;
    } catch (e) {
      this.log("scan_tick_failed", { error: e instanceof Error ? e.name : "error" });
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async handle(job: ScanJob): Promise<void> {
    const t0 = this.now();
    try {
      const data = await this.store.read(job.id);
      if (!data) return; // retirado o borrado entretanto
      const r = await this.scanner.scan(data);
      this.metrics.scanned++;
      this.metrics.lastLatencyMs = this.now() - t0;
      this.metrics.lastVerdictAt = this.now();
      if (r.verdict === "clean") {
        this.metrics.clean++;
        await this.store.finish(job.id, "clean", null, this.now());
        this.log("scan_clean", { id: job.id, ms: this.metrics.lastLatencyMs });
      } else if (r.verdict === "infected") {
        this.metrics.blocked++;
        await this.store.finish(job.id, "blocked", r.signature, this.now());
        this.log("scan_blocked", { id: job.id, signature: r.signature });
      } else {
        await this.fail(job, r.reason);
      }
    } catch (e) {
      await this.fail(job, e instanceof Error ? e.message.slice(0, 80) : "error").catch(() => undefined);
    }
  }

  private async serviceUp(): Promise<boolean> {
    try {
      return (await this.scanner.health()).up === true;
    } catch {
      return false;
    }
  }

  private async fail(job: ScanJob, reason: string): Promise<void> {
    const max = this.o.maxAttempts ?? SCAN_BACKOFF_MS.length;
    // Antivirus caído: el archivo NO se da por fallido (no es culpa del archivo); sigue pendiente, en cuarentena, y se reintenta
    // con cadencia corta hasta que el servicio vuelva. Solo se agotan los reintentos con el servicio sano.
    if (job.attempts >= max && !(await this.serviceUp())) {
      this.metrics.retried++;
      await this.store.retryLater(job.id, this.now() + OUTAGE_RETRY_MS, `servicio_no_disponible:${reason}`.slice(0, 200), this.now());
      this.log("scan_retry_outage", { id: job.id, reason, inMs: OUTAGE_RETRY_MS });
      return;
    }
    if (job.attempts >= max) {
      this.metrics.failed++;
      await this.store.finish(job.id, "failed", `agotados_reintentos:${reason}`.slice(0, 200), this.now());
      this.log("scan_failed", { id: job.id, reason });
      return;
    }
    this.metrics.retried++;
    const wait = SCAN_BACKOFF_MS[Math.min(job.attempts, SCAN_BACKOFF_MS.length) - 1] ?? SCAN_BACKOFF_MS[SCAN_BACKOFF_MS.length - 1];
    await this.store.retryLater(job.id, this.now() + wait, reason.slice(0, 200), this.now());
    this.log("scan_retry", { id: job.id, reason, inMs: wait });
  }

  start(everyMs = 5_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), everyMs);
    this.timer.unref?.();
  }
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async status(): Promise<{ scanner: ScannerHealth; queue: Awaited<ReturnType<ScanStore["summary"]>>; metrics: ScanMetrics; signaturesStale: boolean }> {
    const [scanner, queue] = await Promise.all([this.scanner.health(), this.store.summary(this.now())]);
    const stale = scanner.up && scanner.signaturesAt !== null && this.now() - scanner.signaturesAt > 48 * 3600_000;
    return { scanner, queue, metrics: { ...this.metrics }, signaturesStale: stale };
  }
}

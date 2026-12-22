/**
 * CAP-09 — autoridad de la proyección del cotizador: la versión PUBLICADA persistente del catálogo central, con caché invalidable.
 * Misma regla que `PlanCatalogAuthority`: con sonda se revalida la versión en cada lectura y, si la sonda cae, no hay lectura.
 */
import type { PublishedSiteLoader, VersionProbe } from "./planCatalogAuthority";
import { projectQuoteCatalog } from "./quoteCatalogProjection";
import type { QuoteCatalogView } from "../../shared/studio/quoteCatalogView";

export class QuoteCatalogAuthority {
  private current: QuoteCatalogView | null = null;
  private loadedAt = Number.NEGATIVE_INFINITY;
  private probeToken: string | null = null;
  constructor(private load: PublishedSiteLoader, private opts: { ttlMs?: number; now?: () => number; probe?: VersionProbe } = {}) {}
  private now() { return (this.opts.now ?? Date.now)(); }

  async fresh(): Promise<QuoteCatalogView> {
    const next = projectQuoteCatalog(await this.load());
    this.current = next;
    this.loadedAt = this.now();
    return next;
  }

  async read(): Promise<QuoteCatalogView> {
    if (this.opts.probe) {
      const token = await this.opts.probe();
      if (this.current && token === this.probeToken) return this.current;
      const p = await this.fresh();
      this.probeToken = token;
      return p;
    }
    if (this.current && this.now() - this.loadedAt < (this.opts.ttlMs ?? 30_000)) return this.current;
    return this.fresh();
  }

  invalidate(): void { this.loadedAt = Number.NEGATIVE_INFINITY; this.probeToken = null; }
}

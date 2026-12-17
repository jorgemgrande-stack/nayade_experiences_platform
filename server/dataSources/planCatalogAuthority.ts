/**
 * D2 — Autoridad de la proyección de planes: la versión PUBLICADA PERSISTENTE del catálogo central.
 *
 * La verdad vive en el almacenamiento que ya existe (`WebStore` → `WebService.site("published")`, MySQL compartido por
 * todas las réplicas). Aquí NO se guarda nada: la memoria es solo una caché invalidable de lo que la base ya dice.
 *  - `read()`: lectura tolerante (listados, escaparate). Puede servir la caché hasta `ttlMs`.
 *  - `fresh()`: relee SIEMPRE de la base. Es lo que usa cualquier decisión de contratar.
 *  - Cada lectura nueva compara la versión (huella del contenido publicado): si cambió, la caché se sustituye y se anota
 *    lo retirado. Una réplica recién arrancada (reinicio) no necesita estado previo.
 */
import type { SiteDocument } from "../web/service";
import { ProjectionHolder, contractableTariff, projectPlans, type ContractableOptions, type PlanCatalogProjection, type PlanPrice } from "./planCatalogProjection";

export type PublishedSiteLoader = () => Promise<Pick<SiteDocument, "version" | "generatedAt" | "preview" | "catalog">>;

export class PlanCatalogAuthority {
  private holder = new ProjectionHolder();
  private loadedAt = Number.NEGATIVE_INFINITY;
  constructor(private load: PublishedSiteLoader, private opts: { ttlMs?: number; now?: () => number } = {}) {}

  private now() {
    return (this.opts.now ?? Date.now)();
  }

  /** Relee de la base y deja la caché al día (devuelve lo retirado respecto de la versión anterior). */
  async fresh(): Promise<PlanCatalogProjection> {
    const next = projectPlans(await this.load());
    if (this.holder.version !== next.version) this.holder.apply(next);
    this.loadedAt = this.now();
    return this.holder.projection!;
  }

  /** Lectura tolerante: caché si es reciente; si no, relee. Nunca para contratar. */
  async read(): Promise<PlanCatalogProjection> {
    const ttl = this.opts.ttlMs ?? 30_000;
    if (this.holder.projection && this.now() - this.loadedAt < ttl) return this.holder.projection;
    return this.fresh();
  }

  /** Invalidación explícita (p. ej. tras publicar o retirar en esta réplica): la próxima lectura va a la base. */
  invalidate(): void {
    this.loadedAt = Number.NEGATIVE_INFINITY;
  }

  /** Tarifa contratable: SIEMPRE tras releer de la base. No recibe importes. */
  async tariffForContract(planKey: string, kind: PlanPrice["kind"], opts: ContractableOptions = {}): Promise<PlanPrice> {
    await this.fresh();
    return contractableTariff(this.holder, planKey, kind, opts);
  }
}

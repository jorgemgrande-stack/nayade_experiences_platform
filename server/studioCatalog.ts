/**
 * Catálogo propio de la empresa: reglas de negocio (Fase A). Puerto `OwnCatalogStore` (SQL en `studioCatalogDb.ts`, memoria en pruebas).
 * El servicio no sabe de empresas: trabaja sobre el almacén de LA empresa en curso; el aislamiento lo da el almacén (una base por empresa).
 *
 * Reglas:
 *  - La clave del plan es estable e inmutable (las páginas la guardan); el nombre y el resto sí se editan.
 *  - Una tarifa publicada nunca cambia de importe: se crea otra en borrador y se publica; la anterior queda retirada (misma operación).
 *  - Un plan «disponible» no se publica sin al menos una tarifa publicada (una página lo mostraría sin precio).
 *  - Se borra solo lo que nunca estuvo publicado.
 */
import {
  OWN_PLAN_KEY_RE, checkPlanFields, checkPriceFields, planKeyFromName,
  type OwnPlan, type OwnPrice, type PlanFields, type PriceFields,
} from "../shared/studio/ownCatalog";

export type CatalogErrorCode = "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "PRECONDITION_FAILED";
export class CatalogError extends Error {
  constructor(readonly code: CatalogErrorCode, message: string) { super(message); this.name = "CatalogError"; }
}
/** El almacén lo lanza si la clave del plan ya existe. */
export class DuplicatePlanKey extends Error {}

export interface OwnCatalogStore {
  listPlans(): Promise<OwnPlan[]>;
  listPrices(): Promise<OwnPrice[]>;
  getPlan(id: number): Promise<OwnPlan | null>;
  getPrice(id: number): Promise<OwnPrice | null>;
  insertPlan(p: PlanFields & { key: string; createdBy: number | null; now: number }): Promise<OwnPlan>;
  /** null = otra persona lo cambió antes (versión distinta). */
  updatePlan(id: number, expectedVersion: number, p: PlanFields, now: number): Promise<OwnPlan | null>;
  setPlanStatus(id: number, status: "draft" | "published", now: number): Promise<OwnPlan | null>;
  deletePlan(id: number): Promise<void>;
  insertPrice(p: PriceFields & { planId: number; createdBy: number | null; now: number }): Promise<OwnPrice>;
  updateDraftPrice(id: number, p: PriceFields): Promise<OwnPrice | null>;
  deleteDraftPrice(id: number): Promise<void>;
  /** Publica la tarifa en borrador y retira, en la misma transacción, la que estaba publicada para ese plan y periodicidad. */
  publishPrice(id: number, now: number): Promise<OwnPrice | null>;
  retirePrice(id: number, now: number): Promise<OwnPrice | null>;
}

const must = <T>(v: T | null, what: string): T => { if (!v) throw new CatalogError("NOT_FOUND", `${what} no existe.`); return v; };

export class OwnCatalogService {
  constructor(private readonly store: OwnCatalogStore, private readonly now: () => number = Date.now, private readonly onChange: () => void = () => {}) {}

  /** Todo el catálogo para el editor (borradores incluidos). */
  async overview(): Promise<{ plans: OwnPlan[]; prices: OwnPrice[] }> {
    const [plans, prices] = await Promise.all([this.store.listPlans(), this.store.listPrices()]);
    return { plans, prices };
  }

  async createPlan(input: Record<string, unknown>, userId: number | null): Promise<OwnPlan> {
    const f = checkPlanFields(input);
    if (!f.ok) throw new CatalogError("BAD_REQUEST", f.error);
    const rawKey = typeof input.key === "string" && input.key.trim() ? input.key.trim() : planKeyFromName(f.value.name);
    if (!OWN_PLAN_KEY_RE.test(rawKey)) throw new CatalogError("BAD_REQUEST", "La clave del plan solo admite minúsculas, números, guiones y guiones bajos.");
    try {
      const p = await this.store.insertPlan({ ...f.value, key: rawKey, createdBy: userId, now: this.now() });
      this.onChange();
      return p;
    } catch (e) {
      if (e instanceof DuplicatePlanKey) throw new CatalogError("CONFLICT", "Ya existe un plan con esa clave.");
      throw e;
    }
  }

  async updatePlan(id: number, expectedVersion: number, input: Record<string, unknown>): Promise<OwnPlan> {
    const f = checkPlanFields(input);
    if (!f.ok) throw new CatalogError("BAD_REQUEST", f.error);
    const cur = must(await this.store.getPlan(id), "El plan");
    if (cur.status === "published" && f.value.commercialStatus === "available") {
      const prices = await this.store.listPrices();
      if (!prices.some((x) => x.planId === id && x.status === "published")) throw new CatalogError("PRECONDITION_FAILED", "Un plan disponible necesita al menos una tarifa publicada.");
    }
    const upd = await this.store.updatePlan(id, expectedVersion, f.value, this.now());
    if (!upd) throw new CatalogError("CONFLICT", "Otra persona ha cambiado este plan. Recarga para ver los cambios.");
    this.onChange();
    return upd;
  }

  async setPlanPublished(id: number, published: boolean): Promise<OwnPlan> {
    const cur = must(await this.store.getPlan(id), "El plan");
    if (published && cur.commercialStatus === "available") {
      const prices = await this.store.listPrices();
      if (!prices.some((x) => x.planId === id && x.status === "published")) throw new CatalogError("PRECONDITION_FAILED", "Publica antes una tarifa de este plan, o márcalo como «Bajo petición» o «Próximamente».");
    }
    const upd = must(await this.store.setPlanStatus(id, published ? "published" : "draft", this.now()), "El plan");
    this.onChange();
    return upd;
  }

  async deletePlan(id: number): Promise<void> {
    const cur = must(await this.store.getPlan(id), "El plan");
    if (cur.status !== "draft" || cur.publishedAt != null) throw new CatalogError("PRECONDITION_FAILED", "Un plan que ya se publicó no se borra: despublícalo para ocultarlo.");
    const prices = (await this.store.listPrices()).filter((x) => x.planId === id);
    if (prices.some((x) => x.status !== "draft")) throw new CatalogError("PRECONDITION_FAILED", "Este plan tiene tarifas que ya se publicaron: no se puede borrar.");
    for (const x of prices) await this.store.deleteDraftPrice(x.id);
    await this.store.deletePlan(id);
    this.onChange();
  }

  async createPrice(planId: number, input: Record<string, unknown>, userId: number | null): Promise<OwnPrice> {
    must(await this.store.getPlan(planId), "El plan");
    const f = checkPriceFields(input);
    if (!f.ok) throw new CatalogError("BAD_REQUEST", f.error);
    const prices = await this.store.listPrices();
    if (prices.some((x) => x.planId === planId && x.kind === f.value.kind && x.status === "draft")) throw new CatalogError("CONFLICT", "Ya hay una tarifa en borrador para esa periodicidad: edítala o bórrala.");
    const p = await this.store.insertPrice({ ...f.value, planId, createdBy: userId, now: this.now() });
    this.onChange();
    return p;
  }

  async updatePrice(id: number, input: Record<string, unknown>): Promise<OwnPrice> {
    const cur = must(await this.store.getPrice(id), "La tarifa");
    if (cur.status !== "draft") throw new CatalogError("PRECONDITION_FAILED", "Una tarifa publicada no se edita: crea otra y publícala.");
    const f = checkPriceFields(input);
    if (!f.ok) throw new CatalogError("BAD_REQUEST", f.error);
    const prices = await this.store.listPrices();
    if (prices.some((x) => x.id !== id && x.planId === cur.planId && x.kind === f.value.kind && x.status === "draft")) throw new CatalogError("CONFLICT", "Ya hay una tarifa en borrador para esa periodicidad.");
    const upd = must(await this.store.updateDraftPrice(id, f.value), "La tarifa");
    this.onChange();
    return upd;
  }

  async deletePrice(id: number): Promise<void> {
    const cur = must(await this.store.getPrice(id), "La tarifa");
    if (cur.status !== "draft") throw new CatalogError("PRECONDITION_FAILED", "Solo se borran tarifas en borrador; una publicada se retira.");
    await this.store.deleteDraftPrice(id);
    this.onChange();
  }

  async publishPrice(id: number): Promise<OwnPrice> {
    const cur = must(await this.store.getPrice(id), "La tarifa");
    if (cur.status !== "draft") throw new CatalogError("PRECONDITION_FAILED", "Solo se publican tarifas en borrador.");
    const upd = must(await this.store.publishPrice(id, this.now()), "La tarifa");
    this.onChange();
    return upd;
  }

  async retirePrice(id: number): Promise<OwnPrice> {
    const cur = must(await this.store.getPrice(id), "La tarifa");
    if (cur.status !== "published") throw new CatalogError("PRECONDITION_FAILED", "Solo se retiran tarifas publicadas.");
    const upd = must(await this.store.retirePrice(id, this.now()), "La tarifa");
    this.onChange();
    return upd;
  }
}

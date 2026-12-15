/**
 * Elephant Connect corporativo: el mismo catálogo que ve un cliente, con una diferencia en la contratación.
 *   Cliente comercial → Contratar.   Empresa interna → Activar directamente.
 * Activar = concesión sin cargo, sin vencimiento y revocable (sistema de cortesías): no hay checkout, pedido, factura,
 * cobro, suscripción, comisión ni conversión. La clase interna concede el DERECHO a activar; cada producto se activa
 * individualmente y bajo demanda. Activar un producto con costes de terceros exige reconocerlos expresamente: no es
 * autorizar un gasto externo.
 */
import type { QuoteCatalog, QuoteCatalogProduct } from "../catalog/quote";
import type { Actor } from "../_core/tenantRegistry/service";
import type { CourtesyPreview, CourtesyView, GrantableProduct } from "../courtesy/service";
import { isActiveDesignation } from "./model";
import { activeInternalModules, type InternalModuleEntry } from "./modules";
import type { InternalTenantStore } from "./store";

export class InternalActivationError extends Error {
  constructor(public code: "not_found" | "invalid_input" | "invalid_state" | "conflict", message: string, public details?: unknown) {
    super(message);
    this.name = "InternalActivationError";
  }
}

/** Lo que necesitamos del sistema de cortesías (lo cumple `CourtesyService`). */
export interface CourtesyPort {
  context(companyId: number): Promise<{ plan: string | null; grants: CourtesyView[]; products: GrantableProduct[] }>;
  preview(companyId: number, input: { productKey: string; quantity?: number; endsAt: number | null }): Promise<CourtesyPreview>;
  grant(companyId: number, input: { productKey: string; quantity?: number; endsAt: number | null; reason: string }, actor: Actor): Promise<{ grant: CourtesyView }>;
  revoke(grantId: number, reason: string, actor: Actor): Promise<CourtesyView>;
  markOperational(grantId: number, actor: Actor): Promise<CourtesyView>;
}

export type TechnicalStatus = "available" | "partial" | "planned";
export type LicenseState = "none" | "active" | "revoked";
export type ItemAction = "activate" | "activate_pilot" | "open" | "complete_setup" | "see_requirements" | "reactivate" | "none";

export interface MarketplaceItem {
  key: string;
  name: string;
  family: string;
  group: string | null;
  /** Seis estados distintos: catálogo, técnica, derecho, licencia, configuración y servicio. */
  states: {
    catalog: boolean;
    technical: TechnicalStatus;
    right: boolean;
    license: LicenseState;
    configured: boolean | null;
    operational: boolean;
  };
  commercialStatus: string;
  dependencies: Array<{ key: string; name: string; met: boolean }>;
  thirdPartyCosts: string | null;
  needsSetup: boolean;
  blockers: string[];
  action: ItemAction;
  actionLabel: string;
  grantId: number | null;
}

export interface MarketplaceView {
  tenantId: string;
  companyId: number | null;
  /** Por qué no se puede activar nada todavía (sin ficha enlazada, etc.). */
  notice: string | null;
  items: MarketplaceItem[];
}

const LABEL: Record<ItemAction, string> = {
  activate: "Activar",
  activate_pilot: "Activar piloto",
  open: "Abrir / Configurar",
  complete_setup: "Completar configuración",
  see_requirements: "Consultar requisitos",
  reactivate: "Reactivar",
  none: "En desarrollo",
};

const tech = (p: QuoteCatalogProduct): TechnicalStatus => (p.technicalStatus === "available" || p.technicalStatus === "partial" ? p.technicalStatus : "planned");

export interface InternalActivationDeps {
  designations: InternalTenantStore;
  courtesy: CourtesyPort;
  catalog: () => Promise<QuoteCatalog>;
  now?: () => number;
}

export class InternalActivationService {
  constructor(private d: InternalActivationDeps) {}

  private async designation(tenantId: string) {
    const des = await this.d.designations.get(tenantId);
    if (!isActiveDesignation(des)) throw new InternalActivationError("invalid_state", "La empresa no figura como interna");
    return des;
  }

  async marketplace(tenantId: string): Promise<MarketplaceView> {
    const des = await this.designation(tenantId);
    const catalog = await this.d.catalog();
    const byKey = new Map(catalog.products.map((p) => [p.key, p]));
    if (des.companyId === null) {
      return { tenantId, companyId: null, notice: "Enlaza la ficha de la propia empresa en el CRM para poder activar productos.", items: [] };
    }
    const ctx = await this.d.courtesy.context(des.companyId);
    const grantable = new Set(ctx.products.map((p) => p.key));
    const live = new Map<string, CourtesyView>();
    const closed = new Map<string, CourtesyView>();
    for (const g of ctx.grants) (g.state === "active" ? live : closed).set(g.productKey, g);
    const items = await Promise.all(
      catalog.products
        .filter((p) => grantable.has(p.key) || live.has(p.key))
        .map(async (p): Promise<MarketplaceItem> => {
          const grant = live.get(p.key) ?? null;
          const technical = tech(p);
          let blockers: string[] = [];
          if (!grant) {
            try {
              blockers = (await this.d.courtesy.preview(des.companyId!, { productKey: p.key, endsAt: null })).blockers;
            } catch (e) {
              blockers = [e instanceof Error ? e.message : "No se puede activar"];
            }
          }
          const needsSetup = ctx.products.find((x) => x.key === p.key)?.needsSetup ?? false;
          const deps = p.dependencies.map((k) => ({ key: k, name: byKey.get(k)?.name ?? k, met: live.has(k) }));
          let action: ItemAction;
          if (grant) action = grant.setupPending ? "complete_setup" : "open";
          else if (technical === "planned") action = "none";
          else if (blockers.length) action = "see_requirements";
          else if (closed.has(p.key)) action = "reactivate";
          else action = p.commercialStatus === "available" ? "activate" : "activate_pilot";
          return {
            key: p.key,
            name: p.name,
            family: p.family,
            group: p.group,
            states: {
              catalog: true,
              technical,
              right: true,
              license: grant ? "active" : closed.has(p.key) ? "revoked" : "none",
              configured: grant ? !grant.setupPending : null,
              operational: !!grant && !grant.setupPending && technical !== "planned",
            },
            commercialStatus: p.commercialStatus,
            dependencies: deps,
            thirdPartyCosts: p.thirdPartyCosts,
            needsSetup,
            blockers,
            action,
            actionLabel: LABEL[action],
            grantId: grant?.id ?? null,
          };
        }),
    );
    return { tenantId, companyId: des.companyId, notice: null, items };
  }

  /** Lo que se mostrará antes de activar: requisitos, dependencias y costes externos. */
  async preview(tenantId: string, productKey: string) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const catalog = await this.d.catalog();
    const p = catalog.products.find((x) => x.key === productKey);
    if (!p) throw new InternalActivationError("not_found", "Producto no encontrado en el catálogo");
    const pre = await this.d.courtesy.preview(des.companyId, { productKey, endsAt: null });
    return { preview: pre, technical: tech(p), thirdPartyCosts: p.thirdPartyCosts, requiresCostAck: !!p.thirdPartyCosts };
  }

  async activate(tenantId: string, productKey: string, input: { acknowledgeExternalCosts?: boolean; reason?: string }, actor: Actor) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const catalog = await this.d.catalog();
    const p = catalog.products.find((x) => x.key === productKey);
    if (!p) throw new InternalActivationError("not_found", "Producto no encontrado en el catálogo");
    if (tech(p) === "planned") throw new InternalActivationError("invalid_state", "El producto está en desarrollo: todavía no se puede activar");
    const ctx = await this.d.courtesy.context(des.companyId);
    const existing = ctx.grants.find((g) => g.productKey === productKey && g.state === "active");
    if (existing) return { grant: existing, changed: false };
    if (p.thirdPartyCosts && !input.acknowledgeExternalCosts) {
      throw new InternalActivationError("invalid_input", "Este producto tiene costes de terceros: reconócelos para activarlo. Activar no autoriza ningún gasto externo.", { thirdPartyCosts: p.thirdPartyCosts });
    }
    const reason = input.reason?.trim() || `Activación interna de «${p.name}»`;
    const { grant } = await this.d.courtesy.grant(des.companyId, { productKey, endsAt: null, reason }, actor);
    return { grant, changed: true };
  }

  /** Desactiva sin borrar datos. Si otro producto activo depende de este, se pide desactivar antes ese. */
  async deactivate(tenantId: string, productKey: string, reason: string, actor: Actor) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const catalog = await this.d.catalog();
    const ctx = await this.d.courtesy.context(des.companyId);
    const grant = ctx.grants.find((g) => g.productKey === productKey && g.state === "active");
    if (!grant) throw new InternalActivationError("invalid_state", "El producto no está activo");
    const dependents = ctx.grants
      .filter((g) => g.state === "active" && g.productKey !== productKey)
      .map((g) => catalog.products.find((p) => p.key === g.productKey))
      .filter((p): p is QuoteCatalogProduct => !!p && p.dependencies.includes(productKey))
      .map((p) => ({ key: p.key, name: p.name }));
    if (dependents.length) throw new InternalActivationError("conflict", `Desactiva antes: ${dependents.map((x) => x.name).join(", ")}.`, { dependents });
    const r = await this.d.courtesy.revoke(grant.id, reason.trim() || `Desactivación interna de «${grant.productName}»`, actor);
    return { grant: r, dataKept: true };
  }

  /** Menú dinámico de Mi Big Elephant: los módulos cuya licencia está activa, con la ruta de su pantalla original. */
  async navigation(tenantId: string): Promise<InternalModuleEntry[]> {
    const des = await this.designation(tenantId);
    if (des.companyId === null) return [];
    const ctx = await this.d.courtesy.context(des.companyId);
    const granted = new Set<string>();
    for (const g of ctx.grants) if (g.state === "active") for (const c of g.capabilities) granted.add(c);
    return activeInternalModules(granted);
  }

  async markOperational(tenantId: string, productKey: string, actor: Actor) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const ctx = await this.d.courtesy.context(des.companyId);
    const grant = ctx.grants.find((g) => g.productKey === productKey && g.state === "active");
    if (!grant) throw new InternalActivationError("invalid_state", "El producto no está activo");
    return { grant: await this.d.courtesy.markOperational(grant.id, actor) };
  }
}

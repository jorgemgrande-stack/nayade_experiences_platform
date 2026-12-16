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
import type { CourtesyView, GrantableProduct } from "../courtesy/service";
import { capabilitiesOf } from "../licensing/service";
import { readinessOf, serviceReady, type ProviderHealth, type Readiness } from "../../shared/connectReadiness";
import { isActiveDesignation } from "./model";
import { isInternalPilot, pilotOf } from "./pilots";
import { activeInternalModules, type InternalModuleEntry } from "./modules";
import type { InternalTenantStore } from "./store";

export class InternalActivationError extends Error {
  constructor(public code: "not_found" | "invalid_input" | "invalid_state" | "conflict" | "forbidden_capability", message: string, public details?: unknown) {
    super(message);
    this.name = "InternalActivationError";
  }
}

/** Lo que necesitamos del sistema de cortesías (lo cumple `CourtesyService`). */
export interface CourtesyPort {
  context(companyId: number): Promise<{ plan: string | null; grants: CourtesyView[]; products: GrantableProduct[] }>;
  /** Concesión corporativa: las capacidades de ESE producto y nada más (sin exigir plan base ni sumar el de un plan). */
  grantDirect(companyId: number, input: { productKey: string; productName: string; family: string; capabilities: string[]; needsSetup: boolean; reason: string }, actor: Actor): Promise<{ grant: CourtesyView }>;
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
  /** Piloto interno habilitado (independiente del estado comercial); null si no lo es. */
  pilot: { scope: string; reviewedAt: string } | null;
  dependencies: Array<{ key: string; name: string; met: boolean }>;
  thirdPartyCosts: string | null;
  needsSetup: boolean;
  blockers: string[];
  action: ItemAction;
  actionLabel: string;
  grantId: number | null;
  /** Licencia interna vigente concedida con menos capacidades que las actuales del producto: actualizable de forma controlada. */
  capabilityUpdate: { missing: string[] } | null;
  /** Estado real del conector (solo lectura); `not_applicable` si el producto no depende de uno. */
  readiness: Readiness;
  /** Lo mismo, para MOSTRAR «Activo»: en productos que agrupan servicios (Elephant Voice) deben responder todos. */
  fullReadiness: Readiness;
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
  activate_pilot: "Activar piloto interno",
  open: "Abrir / Configurar",
  complete_setup: "Completar configuración",
  see_requirements: "Consultar requisitos",
  reactivate: "Reactivar",
  none: "En desarrollo",
};

/**
 * Capacidades del constructor web (Elephant Studio) en la licencia interna. Todas las propias del constructor, sin depender
 * de un plan comercial (decisión de Dirección 16/12/2026): editor visual, páginas y formularios, multimedia, blog y gestión
 * editorial, multidioma, dominio propio y SEO técnico integrado (previsualización, publicación y versionado van con el
 * editor). Quedan FUERA, por tener licencia propia: tienda y catálogo de productos (shop-*), CRM, facturación, y los
 * productos de marketing como «SEO Control». Auditoría de dependencias: ninguna de estas capacidades declara otra; el
 * dominio propio y el multidioma comprueban además su propio estado comercial en el servicio que los atiende.
 */
export const INTERNAL_STUDIO_CAPABILITIES = ["cms-pages-forms", "cms-editor", "cms-blog", "cms-domain", "cms-seo", "web-multilang"] as const;

/**
 * Capacidades del catálogo propio de la empresa (Productos y servicios, Categorías, Variantes y precios, Lugares de servicio,
 * Descuentos y cupones). Es el catálogo del TENANT para sus propios productos: los planes, precios de suscripción y condiciones
 * de contratación de Big Elephant siguen en el CRM central y las fichas públicas de los módulos siguen leyendo de allí.
 * Quedan FUERA: tienda online, checkout y pedidos (shop-store, shop-checkout, shop-orders), facturación y CRM de tenant.
 */
export const INTERNAL_COMMERCE_CAPABILITIES = ["shop-catalog", "shop-variants", "shop-coupons"] as const;

/**
 * Módulos propios de la casa que no son un producto de catálogo. Elephant Studio (CMS y editor) hoy solo se vende dentro
 * de los planes base; internamente se activa por sí solo con las capacidades del constructor web y NADA más
 * (sin CRM, tienda, facturación ni el resto del plan).
 */
export const INTERNAL_VIRTUAL_PRODUCTS: readonly QuoteCatalogProduct[] = [
  {
    key: "internal-studio",
    name: "Elephant Studio",
    family: "internal_module",
    technicalStatus: "partial",
    commercialStatus: "available",
    capabilities: [...INTERNAL_STUDIO_CAPABILITIES],
    inherits: null,
    group: "web",
    scope: "company",
    bundleOf: [],
    dependencies: [],
    compatibleWith: [],
    quotas: [],
    addonFor: null,
    thirdPartyCosts: null,
    prices: [],
  },
  {
    key: "internal-commerce",
    name: "Catálogo y comercio",
    family: "internal_module",
    technicalStatus: "partial",
    commercialStatus: "available",
    capabilities: [...INTERNAL_COMMERCE_CAPABILITIES],
    inherits: null,
    group: "web",
    scope: "company",
    bundleOf: [],
    dependencies: [],
    compatibleWith: [],
    quotas: [],
    addonFor: null,
    thirdPartyCosts: null,
    prices: [],
  },
];

/** Oferta corporativa: el catálogo único menos los planes base, ampliaciones y heredados (la licencia interna no depende de un plan comercial). */
export function internalOffer(catalog: QuoteCatalog): QuoteCatalogProduct[] {
  const byKey = new Map(catalog.products.map((p) => [p.key, p]));
  const own = catalog.products.filter((p) => p.family !== "core_plan" && p.family !== "addon" && p.family !== "service" && (!p.legacy || isInternalPilot(p.key)) && capabilitiesOf(p, byKey).size > 0);
  return [...INTERNAL_VIRTUAL_PRODUCTS, ...own];
}

const tech = (p: QuoteCatalogProduct): TechnicalStatus => (p.technicalStatus === "available" || p.technicalStatus === "partial" ? p.technicalStatus : "planned");

export interface InternalActivationDeps {
  designations: InternalTenantStore;
  courtesy: CourtesyPort;
  catalog: () => Promise<QuoteCatalog>;
  /** Estado de las integraciones de la empresa (solo lectura); null si no se pudo consultar. Sin esta dependencia no se comprueba nada. */
  health?: (tenantId: string) => Promise<readonly ProviderHealth[] | null>;
  now?: () => number;
}

export class InternalActivationService {
  constructor(private d: InternalActivationDeps) {}

  private async designation(tenantId: string) {
    const des = await this.d.designations.get(tenantId);
    if (!isActiveDesignation(des)) throw new InternalActivationError("invalid_state", "La empresa no figura como interna");
    return des;
  }

  private async offer() {
    const catalog = await this.d.catalog();
    const byKey = new Map(catalog.products.concat(INTERNAL_VIRTUAL_PRODUCTS.slice()).map((p) => [p.key, p] as const));
    const products = internalOffer(catalog);
    return { byKey, products, find: (k: string) => products.find((p) => p.key === k) };
  }

  /** Historial de activaciones y desactivaciones de módulos (todas las licencias internas, vigentes o retiradas). */
  async history(tenantId: string): Promise<Array<{ id: number; productKey: string; name: string; state: string; at: number; by: string; reason: string; closedReason: string | null; closedAt: number | null }>> {
    const des = await this.designation(tenantId);
    if (des.companyId === null) return [];
    const ctx = await this.d.courtesy.context(des.companyId);
    return ctx.grants
      .map((g) => ({ id: g.id, productKey: g.productKey, name: g.productName, state: g.state, at: g.createdAt, by: g.createdBy, reason: g.reason, closedReason: g.closedReason, closedAt: g.state === "active" ? null : g.updatedAt }))
      .sort((a, b) => b.at - a.at);
  }

  /** Valor de lista mensual de los módulos activos (referencia analítica: la empresa interna no paga ni factura). Solo si el catálogo tiene precio. */
  async commercialEquivalent(tenantId: string): Promise<{ monthlyCents: number | null; items: Array<{ key: string; name: string; monthlyCents: number | null }>; note: string }> {
    const des = await this.designation(tenantId);
    const note = "Referencia analítica con el precio de lista mensual del catálogo (sin IVA incluido). La empresa propia no paga ni se factura.";
    if (des.companyId === null) return { monthlyCents: null, items: [], note };
    const ctx = await this.d.courtesy.context(des.companyId);
    const { byKey } = await this.offer();
    const items = ctx.grants
      .filter((g) => g.state === "active")
      .map((g) => {
        const p = byKey.get(g.productKey);
        const price = p?.prices.find((x) => x.kind === "monthly");
        return { key: g.productKey, name: p?.name ?? g.productName, monthlyCents: price ? price.amountCents : null };
      });
    const priced = items.filter((i) => i.monthlyCents !== null);
    return { monthlyCents: priced.length ? priced.reduce((s, i) => s + (i.monthlyCents ?? 0), 0) : null, items, note };
  }

  /** Capacidades que concede ESTE producto, solo las suyas (incluidos sus componentes si es un paquete). */
  private caps(p: QuoteCatalogProduct, byKey: Map<string, QuoteCatalogProduct>): string[] {
    return Array.from(capabilitiesOf(p, byKey)).sort();
  }

  /** Capacidades actuales del producto que la licencia vigente aún no tiene (solo si no concede nada fuera de las actuales). */
  private outdated(granted: readonly string[], current: readonly string[]): { missing: string[] } | null {
    const have = new Set(granted);
    if (granted.some((c) => !current.includes(c))) return null;
    const missing = current.filter((c) => !have.has(c));
    return missing.length ? { missing } : null;
  }

  /** Dependencias que no son un plan comercial: la empresa interna no necesita plan; sí necesita sus otros módulos. */
  private moduleDeps(p: QuoteCatalogProduct, byKey: Map<string, QuoteCatalogProduct>) {
    return p.dependencies.filter((k) => byKey.get(k)?.family !== "core_plan");
  }

  async marketplace(tenantId: string): Promise<MarketplaceView> {
    const des = await this.designation(tenantId);
    const { byKey, products } = await this.offer();
    if (des.companyId === null) {
      return { tenantId, companyId: null, notice: "Enlaza la ficha de la propia empresa en el CRM para poder activar productos.", items: [] };
    }
    const ctx = await this.d.courtesy.context(des.companyId);
    // Una sola consulta por carga; si falla o no existe, no se contradice la licencia
    const health = this.d.health ? await this.d.health(tenantId).catch(() => null) : null;
    const live = new Map<string, CourtesyView>();
    const closed = new Map<string, CourtesyView>();
    for (const g of ctx.grants) (g.state === "active" ? live : closed).set(g.productKey, g);
    const items = products.map((p): MarketplaceItem => {
      const grant = live.get(p.key) ?? null;
      const technical = tech(p);
      const pilot = isInternalPilot(p.key);
      const deps = this.moduleDeps(p, byKey).map((k) => ({ key: k, name: byKey.get(k)?.name ?? k, met: live.has(k) }));
      const blockers = grant ? [] : deps.filter((x) => !x.met).map((x) => `Requiere antes «${x.name}».`);
      const needsSetup = ctx.products.find((x) => x.key === p.key)?.needsSetup ?? false;
      let action: ItemAction;
      if (grant) action = grant.setupPending ? "complete_setup" : "open";
      else if (technical === "planned" && !pilot) action = "none";
      else if (blockers.length) action = "see_requirements";
      else if (closed.has(p.key)) action = "reactivate";
      else action = p.commercialStatus === "available" && !pilot ? "activate" : "activate_pilot";
      const readiness: Readiness = this.d.health ? readinessOf(this.caps(p, byKey), health) : { kind: "not_applicable" };
      const fullReadiness: Readiness = this.d.health ? readinessOf(this.caps(p, byKey), health, { display: true }) : { kind: "not_applicable" };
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
          operational: !!grant && !grant.setupPending && (technical !== "planned" || pilot) && serviceReady(fullReadiness) !== false,
        },
        commercialStatus: p.commercialStatus,
        pilot: pilot ? { scope: pilotOf(p.key)?.scope ?? "", reviewedAt: pilotOf(p.key)?.reviewedAt ?? "" } : null,
        dependencies: deps,
        thirdPartyCosts: p.thirdPartyCosts,
        needsSetup,
        blockers,
        action,
        actionLabel: LABEL[action],
        grantId: grant?.id ?? null,
        capabilityUpdate: grant ? this.outdated(grant.capabilities, this.caps(p, byKey)) : null,
        readiness,
        fullReadiness,
      };
    });
    return { tenantId, companyId: des.companyId, notice: null, items };
  }

  /** Lo que se mostrará antes de activar: exactamente qué capacidades concede, requisitos y costes externos. */
  async preview(tenantId: string, productKey: string) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const { byKey, find } = await this.offer();
    const p = find(productKey);
    if (!p) throw new InternalActivationError("not_found", "Producto no disponible en la oferta corporativa");
    const ctx = await this.d.courtesy.context(des.companyId);
    const live = new Set(ctx.grants.filter((g) => g.state === "active").map((g) => g.productKey));
    const blockers = this.moduleDeps(p, byKey).filter((k) => !live.has(k)).map((k) => `Requiere antes «${byKey.get(k)?.name ?? k}».`);
    const capabilities = this.caps(p, byKey);
    const warnings = [`Concede solo: ${capabilities.join(", ")}. No activa ningún otro producto.`];
    const pilot = pilotOf(p.key);
    if (pilot) warnings.push(`Piloto interno: ${pilot.scope} No cambia su estado comercial («${p.commercialStatus}»).`);
    return { preview: { product: { key: p.key, name: p.name }, capabilities, blockers, warnings }, technical: tech(p), thirdPartyCosts: p.thirdPartyCosts, requiresCostAck: !!p.thirdPartyCosts };
  }

  async activate(tenantId: string, productKey: string, input: { acknowledgeExternalCosts?: boolean; reason?: string }, actor: Actor) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const { byKey, find } = await this.offer();
    const p = find(productKey);
    if (!p) throw new InternalActivationError("not_found", "Producto no disponible en la oferta corporativa");
    if (tech(p) === "planned" && !isInternalPilot(p.key)) throw new InternalActivationError("invalid_state", "El producto está en desarrollo: todavía no se puede activar");
    const ctx = await this.d.courtesy.context(des.companyId);
    const existing = ctx.grants.find((g) => g.productKey === productKey && g.state === "active");
    if (existing) return { grant: existing, changed: false };
    const live = new Set(ctx.grants.filter((g) => g.state === "active").map((g) => g.productKey));
    const missing = this.moduleDeps(p, byKey).filter((k) => !live.has(k));
    if (missing.length) throw new InternalActivationError("invalid_state", `Requiere antes: ${missing.map((k) => byKey.get(k)?.name ?? k).join(", ")}.`);
    if (p.thirdPartyCosts && !input.acknowledgeExternalCosts) {
      throw new InternalActivationError("invalid_input", "Este producto tiene costes de terceros: reconócelos para activarlo. Activar no autoriza ningún gasto externo.", { thirdPartyCosts: p.thirdPartyCosts });
    }
    const reason = input.reason?.trim() || `Activación interna de «${p.name}»`;
    const needsSetup = ctx.products.find((x) => x.key === p.key)?.needsSetup ?? false;
    const { grant } = await this.d.courtesy.grantDirect(des.companyId, { productKey, productName: p.name, family: p.family, capabilities: this.caps(p, byKey), needsSetup, reason }, actor);
    return { grant, changed: true };
  }

  /**
   * Actualiza, de forma controlada, una licencia INTERNA vigente concedida con menos capacidades que las actuales del producto
   * (p. ej. Elephant Studio antes de la ampliación a seis capacidades). Solo la empresa designada como interna, solo ese
   * producto, solo añadiendo capacidades de su definición actual (si la licencia concede algo fuera de ella, no se toca);
   * conserva el estado de configuración. Sustituye la concesión (revoca y concede de nuevo), con rastro en el historial.
   * No toca ninguna licencia comercial: opera únicamente sobre la ficha enlazada a la designación interna.
   */
  async refreshCapabilities(tenantId: string, productKey: string, actor: Actor) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const { byKey, find } = await this.offer();
    const p = find(productKey);
    if (!p) throw new InternalActivationError("not_found", "Producto no disponible en la oferta corporativa");
    const ctx = await this.d.courtesy.context(des.companyId);
    const grant = ctx.grants.find((g) => g.productKey === productKey && g.state === "active");
    if (!grant) throw new InternalActivationError("invalid_state", "El producto no está activo");
    const current = this.caps(p, byKey);
    const upd = this.outdated(grant.capabilities, current);
    if (!upd) return { grant, changed: false, added: [] as string[] };
    await this.d.courtesy.revoke(grant.id, `Actualización de capacidades de «${p.name}» (se añaden: ${upd.missing.join(", ")})`, actor);
    const { grant: next } = await this.d.courtesy.grantDirect(des.companyId, { productKey, productName: p.name, family: p.family, capabilities: current, needsSetup: grant.setupPending, reason: `Actualización de capacidades de «${p.name}»` }, actor);
    return { grant: next, changed: true, added: upd.missing };
  }

  /** Desactiva sin borrar datos. Si otro producto activo depende de este, se pide desactivar antes ese. */
  async deactivate(tenantId: string, productKey: string, reason: string, actor: Actor) {
    const des = await this.designation(tenantId);
    if (des.companyId === null) throw new InternalActivationError("invalid_state", "Enlaza antes la ficha de la empresa en el CRM");
    const { products } = await this.offer();
    const ctx = await this.d.courtesy.context(des.companyId);
    const grant = ctx.grants.find((g) => g.productKey === productKey && g.state === "active");
    if (!grant) throw new InternalActivationError("invalid_state", "El producto no está activo");
    const dependents = ctx.grants
      .filter((g) => g.state === "active" && g.productKey !== productKey)
      .map((g) => products.find((p) => p.key === g.productKey))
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
    // La confirmación manual no sustituye a la comprobación: si el conector no responde, no se declara operativo
    if (this.d.health) {
      const { byKey, find } = await this.offer();
      const p = find(productKey);
      const r = p ? readinessOf(this.caps(p, byKey), await this.d.health(tenantId).catch(() => null)) : ({ kind: "not_applicable" } as Readiness);
      if (r.kind === "not_ready") throw new InternalActivationError("invalid_state", `No se puede marcar como operativo: ${r.reason} Comprueba la conexión en Integraciones y vuelve a intentarlo.`);
    }
    return { grant: await this.d.courtesy.markOperational(grant.id, actor) };
  }
}

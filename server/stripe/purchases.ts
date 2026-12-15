/**
 * Compra de módulos y ampliaciones desde la plataforma (PR 5 del diseño DISENO_COMPRA_MODULOS.md).
 *
 *   petición (empresa de la SESIÓN) → validación → pedido de cambio → cambio de partidas en Stripe con cobro
 *   condicionado → cobro verificado (factura releída) → derechos → evento → aviso
 *
 * Reglas:
 *  - La empresa sale siempre de la sesión del Core (tenant), nunca del cuerpo. Importes, precios y derechos los
 *    calcula el servidor con el catálogo aprobado y el cotizador: el navegador solo dice QUÉ quiere.
 *  - Solo se vende lo que está en estado comercial «available» (terminado, probado y aprobado para venta libre)
 *    y tiene Price enlazado en Stripe. Lo «bajo solicitud» o «próximamente» queda deshabilitado.
 *  - Solo ALTAS y AUMENTOS (módulo nuevo, más usuarios, sedes o almacenamiento). Bajas y reducciones van por el
 *    camino de fin de periodo (PR 6), nunca por aquí. Única excepción, acotada: un PAQUETE que sustituye a
 *    componentes suyos ya contratados (p. ej. Comunidades → Social Token Net Complete). En la MISMA operación de
 *    Stripe el paquete entra y los componentes salen, con el prorrateo de siempre (abono de lo no consumido de los
 *    componentes + cargo del paquete: se paga solo la diferencia). Los cambios pendientes de cobro de Stripe no
 *    admiten borrar partidas: la primera partida sustituida cambia al precio del paquete y las demás quedan a
 *    cantidad 0 (sin importe). En cuanto el cambio queda confirmado, esa partida a 0 se retira con una
 *    actualización SIN prorrateo (./swapCleanup.ts): la suscripción queda solo con la partida del paquete.
 *    Cualquier otra partida que desaparezca se rechaza.
 *    Si la sustitución sale más barata (los dos módulos → el paquete), el pedido se confirma con la confirmación
 *    heredada (sin importe y sin capacidades nuevas) y el cambio de Stripe se reenvía siempre CON prorrateo.
 *  - Stripe aplica el cambio SOLO si cobra el prorrateo (`pending_if_incomplete` + `always_invoice`). Ningún
 *    derecho se concede antes: lo concede el circuito de siempre (pago verificado → confirmar → suscripción →
 *    licencias) cuando el procesador de eventos relee la factura PAGADA y las partidas esperadas.
 *  - Cobro pendiente (autenticación 3DS o fallo): no cambia nada; se devuelve la página de pago de Stripe. Si
 *    caduca (23 h) el pedido se rechaza y no se concede nada. Reintentar no cobra dos veces (idempotencia por
 *    pedido; un solo cambio pendiente por suscripción).
 *  - Métodos asíncronos (adeudo SEPA): `pending_if_incomplete` no los admite. No se compra en línea con ellos
 *    salvo que se habilite la vía asíncrona (`asyncPayments`, desactivada; ver diseño §14): nunca se concede
 *    nada antes de confirmar el cobro.
 */
import type { QuoteRequest, QuoteResult } from "../catalog/quote";
import type { CrmStore } from "../crm/store";
import type { CommercialOrchestrator } from "../orchestrator/service";
import type { OrderStore } from "../orchestrator/store";
import { OrderError, type CommercialOrder } from "../orchestrator/types";
import type { CatalogPort } from "../subscriptions/ports";
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";
import type { SubscriptionService } from "../subscriptions/service";
import type { SubscriptionStore } from "../subscriptions/store";
import type { PlanMove } from "./billingMove";
import { MODULE_PURCHASE_PLANS, PURCHASABLE_FAMILIES } from "./catalog";
import type { StripeBillingMode, StripeMode } from "./config";
import type { GwInvoice, GwSubscription, StripeGateway } from "./gateway";
import { intervalCompatible, itemChanges, supportsPendingUpdate } from "./multipart";
import type { StripeStore } from "./store";
import { SubscriptionChangeError, sameItems, type ExpectedItem, type SubscriptionChange, type SubscriptionChangeStore } from "./changes";
import { bundleReplaces, legacyProductText } from "../catalog/quote";
import { legacyExtensionText } from "../../shared/netProducts";
import { SWAP_SUFFIX, cleanupSwapZeros } from "./swapCleanup";
import type { CapabilityReader } from "../_core/capabilities/store";
import type { CourtesyReader } from "../_core/courtesy/store";
import { alreadyHeld, heldMessage } from "../licensing/heldCapabilities";
import type { BuyerProfileInput, ConsentInput } from "./buyerProfile";
import { customTermsText } from "../../shared/connectMarketplace";
import { ACADEMY_PRODUCT_KEY, ACADEMY_TIERS, isAcademyTierKey } from "../../shared/academyTiers";
import { productTier, twoOfOneFamily } from "../../shared/productTiers";
import type { CourtesyModuleService } from "../courtesyModules/service";
import { isCourtesyPurchaseId } from "../courtesyModules/store";

type ItemChange = { id?: string; priceId?: string; quantity?: number; deleted?: true };

/**
 * Partidas de una compra en la forma que Stripe acepta en un cambio pendiente de cobro (precio y cantidad, nunca
 * borrados). En una sustitución por paquete, la primera partida de los componentes pasa al precio del paquete (Stripe
 * prorratea el cambio de precio en esa partida) y las demás quedan a 0. Las partidas a 0 que ya hubiera se conservan.
 * Devuelve el cambio y las partidas esperadas después.
 */
export function substitutionItems(
  current: Array<{ id: string; priceId: string; quantity: number }>,
  desired: Map<string, number>,
  swaps: Array<{ bundlePriceId: string; componentPriceIds: string[] }>,
): { items: ItemChange[]; expected: ExpectedItem[] } {
  const zero = new Set(current.filter((i) => i.quantity === 0).map((i) => i.id));
  const items: ItemChange[] = itemChanges(current, Array.from(desired.entries()).map(([priceId, quantity]) => ({ priceId, quantity }))).filter((c) => !(c.deleted && c.id && zero.has(c.id)));
  const expected = new Map(Array.from(desired.entries()).filter(([, q]) => q > 0));
  for (const i of current) if (zero.has(i.id) && !expected.has(i.priceId)) expected.set(i.priceId, 0);
  const out: ItemChange[] = [];
  const used = new Set<ItemChange>();
  for (const s of swaps) {
    const add = items.find((c) => !c.id && c.priceId === s.bundlePriceId);
    const removed = s.componentPriceIds.map((p) => items.find((c) => c.deleted && c.id === current.find((i) => i.priceId === p)?.id));
    if (!add || removed.some((x) => !x)) continue;
    used.add(add);
    removed.forEach((x, n) => {
      used.add(x!);
      if (n === 0) out.push({ id: x!.id, priceId: s.bundlePriceId, quantity: add.quantity ?? 1 });
      else {
        out.push({ id: x!.id, quantity: 0 });
        expected.set(s.componentPriceIds[n], 0);
      }
    });
  }
  return { items: [...items.filter((c) => !used.has(c)), ...out], expected: Array.from(expected.entries()).map(([priceId, quantity]) => ({ priceId, quantity })) };
}

export type PurchaseErrorCode = "disabled" | "not_found" | "invalid_input" | "invalid_state" | "unavailable" | "conflict" | "async_payment_method";
export class PurchaseError extends Error {
  constructor(
    public readonly code: PurchaseErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PurchaseError";
  }
}

/** Lo que pide el cliente: módulos a añadir y totales deseados de usuarios, sedes y almacenamiento. */
export interface PurchaseInput {
  add?: string[];
  users?: number;
  sites?: number;
  storageGb?: number;
  /** Solo la primera compra suelta de módulos (cortesía o autorización): perfil fiscal y consentimientos. */
  billing?: BuyerProfileInput;
  consents?: ConsentInput;
}

/** Lo que se quita a fin de periodo: módulos y totales deseados (menores) de usuarios, sedes y almacenamiento. */
export interface ReductionInput {
  remove?: string[];
  users?: number;
  sites?: number;
  storageGb?: number;
}

export interface PurchaseLine {
  productKey: string;
  name: string;
  kind: "module" | "quantity";
  stripePriceId: string;
  fromQuantity: number;
  toQuantity: number;
  /** Periodicidad de la partida (puede ser mensual con un plan anual) y precio unitario aprobado (sin IVA). */
  interval?: "month" | "year";
  unitAmountCents?: number;
}

export interface PurchasePreview {
  /** Plan pagado fuera de Stripe que pasará a cobrarse con la misma tarjeta (./billingMove.ts). */
  planMove?: PlanMove;
  orderId: number;
  subscriptionId: string;
  currency: string;
  /** Prorrateo a pagar ahora (céntimos, con impuestos si Stripe los calcula). */
  amountDueCents: number;
  subtotalCents: number;
  taxCents: number | null;
  lines: PurchaseLine[];
  /** Importe recurrente de las partidas nuevas por periodo (sin impuestos). */
  recurringDeltaCents: number;
  /** El mismo importe separado por periodicidad (un plan anual puede llevar partidas mensuales). */
  recurringDelta: { monthlyCents: number; yearlyCents: number };
  interval: "month" | "year";
  /** Importe de cada renovación con su IVA (compra suelta de módulos; en la de siempre no se calcula aquí). */
  renewal?: { netCents: number; taxCents: number; totalCents: number; taxRateBp: number };
  /** Compra por la vía de un plan concedido por cortesía (sin suscripción base): importe y fechas del propio módulo. */
  standalone?: { periodStart: number; periodEnd: number; firstChargeCents: number; /** Presente en la primera compra: hay que pedir los datos de facturación y la aceptación. */ buyer?: { termsVersion: string | null; privacyVersion: string | null } };
}

export type PurchaseStatus = "applied" | "payment_pending" | "processing" | "expired" | "failed";
export interface PurchaseResult {
  status: PurchaseStatus;
  orderId: number;
  changeId: number;
  /** Página de Stripe para pagar o autenticar (solo con cobro pendiente). */
  paymentUrl: string | null;
  expiresAt: number | null;
  amountDueCents: number | null;
  created: boolean;
}

export interface PurchaseDeps {
  /** Interruptor de la compra en línea (CP_COMMERCE_PURCHASES_ENABLED). Apagado: 503 sin tocar nada. */
  enabled: boolean;
  /** Empresas de prueba que pueden comprar productos internos (`catalog.internalOnly`). Vacío: ninguna. */
  internalTenants?: ReadonlySet<string>;
  /**
   * SOLO PRUEBAS: permite comprar las antiguas extensiones de Elephant Net para simular contratos anteriores al
   * 07/11/2026 (las pruebas de sustitución por el producto). En producción no se define: nunca se venden sueltas.
   */
  legacyNetSales?: boolean;
  /** Vía asíncrona (SEPA). Desactivada: con un método asíncrono no se compra en línea. */
  asyncPayments?: boolean;
  mode: StripeMode;
  namespace: string;
  billingMode: StripeBillingMode;
  orchestrator: Pick<CommercialOrchestrator, "create" | "accept" | "advance" | "reject" | "must" | "list">;
  orders: Pick<OrderStore, "byKey">;
  crmStore: Pick<CrmStore, "list">;
  catalog: CatalogPort;
  quote: (r: QuoteRequest) => Promise<QuoteResult>;
  gateway: StripeGateway;
  stripeStore: Pick<StripeStore, "priceForWebPrice" | "customerByCompany" | "subscriptionsOfCompany">;
  changes: SubscriptionChangeStore;
  /** Comprobación previa de uso real (reducciones) y partidas internas (bajas programadas). */
  subscriptions?: Pick<SubscriptionService, "checkReduction" | "must"> & Partial<Pick<SubscriptionService, "hasCustomTerms">>;
  subscriptionItems?: Pick<SubscriptionStore, "items">;
  /** Procesa ya la suscripción releída (el procesador de eventos): el webhook lo repetiría igual. */
  settle?: (subscriptionId: string, invoice?: GwInvoice) => Promise<unknown>;
  /**
   * Compra enviada a Stripe con el cobro pendiente (autenticación o pago fallido): aviso al cliente con el enlace de
   * pago de Stripe (plantilla module.purchase_requested). Solo al enviarla; un fallo del aviso no afecta a la compra.
   */
  onPaymentPending?: (i: { orderId: number; paymentUrl: string | null; amountDueCents: number | null }) => Promise<void>;
  /**
   * Licencias vigentes de la empresa (registro): con ellas, un producto cuyas capacidades la empresa YA tiene por otro
   * origen (otra suscripción o condiciones personalizadas, activación del equipo, derechos adquiridos) no se vende.
   */
  capabilities?: CapabilityReader | null;
  /** Concesiones sin cargo: lo ya concedido tampoco se vende. */
  courtesy?: CourtesyReader | null;
  /**
   * ¿La empresa tiene un contrato con condiciones personalizadas vigente? Se mira ANTES que el pedido: esos contratos no
   * tienen un pedido activo ni admiten partidas sueltas (el acuerdo las retiraría de Stripe), así que se rechaza con el
   * mismo texto que muestra el panel. Sin definir: solo actúa la comprobación posterior sobre la suscripción interna.
   */
  customTerms?: (tenantId: string) => Promise<boolean>;
  /**
   * Compra de módulos de empresas con un plan CONCEDIDO por cortesía (sin pedido ni suscripción base): su propia
   * suscripción de Stripe solo de módulos. Sin él, esas empresas siguen sin poder comprar.
   */
  courtesyModules?: Pick<CourtesyModuleService, "applies" | "preview" | "purchase" | "status" | "previewReduction" | "reduce" | "syncPending" | "appliesCustom" | "offer" | "externalPayer">;
  now?: () => number;
}

/**
 * Empresas de prueba que pueden comprar productos internos (`CP_COMMERCE_INTERNAL_TENANTS`, ids separados por comas).
 * Vacío o sin definir: ninguna. Un id con forma no válida impide arrancar (mejor que abrir la compra a quien no es).
 */
export function internalTenantsFromEnv(env: NodeJS.ProcessEnv): ReadonlySet<string> {
  const ids = (env.CP_COMMERCE_INTERNAL_TENANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const bad = ids.filter((x) => !/^[a-z0-9][a-z0-9-]{1,62}$/.test(x));
  if (bad.length) throw new Error("CP_COMMERCE_INTERNAL_TENANTS contiene ids de empresa no válidos");
  return new Set(ids);
}

const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
const METRICS = { users: "users", sites: "sites", storageGb: "storage_gb" } as const;
const HOUR = 3600_000;

export class ModulePurchaseService {
  private now: () => number;
  constructor(private d: PurchaseDeps) {
    this.now = d.now ?? Date.now;
  }

  get status() {
    return { enabled: this.d.enabled, asyncPayments: !!this.d.asyncPayments, billingMode: this.d.billingMode, mode: this.d.mode };
  }

  /** ¿Puede esta empresa comprar productos internos de pruebas? Solo las de la lista explícita. */
  private internalAllowed(tenantId: string | null) {
    return !!tenantId && !!this.d.internalTenants?.has(tenantId);
  }

  /**
   * ¿Va la empresa por la vía de la cortesía? Solo si no tiene un pedido vivo (activo, en impago, suspendido o con baja
   * programada: esos siguen el recorrido de siempre y su mensaje) y tiene o tuvo un plan concedido.
   */
  private async viaCourtesy(tenantId: string): Promise<boolean> {
    const cm = this.d.courtesyModules;
    if (!cm || !/^[a-z0-9][a-z0-9-]{1,62}$/.test(tenantId)) return false;
    // Condiciones personalizadas con autorización expresa: suscripción propia del módulo, haya o no pedido del plan
    if (await cm.appliesCustom(tenantId)) return true;
    // Plan pagado fuera de Stripe: el módulo se paga aparte y el plan pasa a Stripe desde su próximo vencimiento
    if (await cm.externalPayer(tenantId)) return true;
    const company = (await this.d.crmStore.list("companies", { tenantId }, { limit: 2 }))[0];
    if (!company) return false;
    const orders = await this.d.orchestrator.list({ companyId: company.id });
    if (orders.some((o) => o.tenantId === tenantId && ["active", "past_due", "suspended", "cancel_scheduled"].includes(o.state))) return false;
    return cm.applies(tenantId);
  }

  /**
   * Corrección del catálogo del panel para ESTA empresa, con las reglas de la compra (nunca ofrece lo que se
   * rechazaría). null: la empresa sigue el recorrido de siempre.
   */
  async tenantOffer(tenantId: string): Promise<{ closed: boolean; anyPlan: boolean } | null> {
    return (await this.viaCourtesy(tenantId)) ? this.d.courtesyModules!.offer(tenantId) : null;
  }

  private assertEnabled() {
    if (!this.d.enabled) throw new PurchaseError("disabled", "La compra de módulos en línea no está habilitada");
  }

  /** Tenant de una empresa (compras de un operador desde el CRM). Sin plataforma todavía, no hay nada que ampliar. */
  async tenantOfCompany(companyId: number): Promise<string> {
    const c = (await this.d.crmStore.list("companies", { id: companyId }, { limit: 2 }))[0] as { id: number; tenantId?: string | null } | undefined;
    if (!c || c.id !== companyId) throw new PurchaseError("not_found", "Empresa no encontrada");
    if (!c.tenantId) throw new PurchaseError("invalid_state", "La empresa todavía no tiene plataforma: contrata primero el plan");
    return c.tenantId;
  }

  /** Empresa del tenant de la sesión y su pedido vigente (solo activo: en gracia, suspendido o en baja no se compra). */
  private async context(tenantId: string, input?: PurchaseInput) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(tenantId)) throw new PurchaseError("invalid_input", "Empresa no válida");
    if (await this.d.customTerms?.(tenantId)) throw new PurchaseError("unavailable", await this.customTermsMessage(input));
    const company = (await this.d.crmStore.list("companies", { tenantId }, { limit: 2 }))[0];
    if (!company) throw new PurchaseError("not_found", "Empresa no encontrada");
    const orders = await this.d.orchestrator.list({ companyId: company.id });
    const current = orders.filter((o) => o.state === "active" && o.tenantId === tenantId).sort((a, b) => b.id - a.id)[0];
    if (!current) {
      const blocked = orders.find((o) => ["past_due", "suspended", "cancel_scheduled"].includes(o.state));
      throw new PurchaseError("invalid_state", blocked ? `La suscripción está en «${blocked.state}»: regulariza el cobro o reactívala antes de comprar` : "La empresa no tiene una suscripción activa");
    }
    const link = await this.d.stripeStore.customerByCompany(company.id);
    if (!link) throw new PurchaseError("unavailable", "La suscripción no se cobra en Stripe: las ampliaciones se contratan con tu gestor");
    const subs = await this.d.stripeStore.subscriptionsOfCompany(company.id);
    if (subs.length !== 1) throw new PurchaseError("unavailable", subs.length ? "Hay más de una suscripción en Stripe: lo revisa el equipo" : "La suscripción no se cobra en Stripe");
    const sub = await this.d.gateway.subscription(subs[0]);
    if (!sub || sub.customerId !== link.stripeCustomerId) throw new PurchaseError("unavailable", "La suscripción de Stripe no corresponde a la empresa");
    if (sub.status !== "active") throw new PurchaseError("invalid_state", `La suscripción de Stripe está en «${sub.status}»`);
    if (sub.pendingUpdate) throw new PurchaseError("conflict", "Hay un cambio pendiente de pago: complétalo o espera a que caduque");
    if (sub.cancelAtPeriodEnd || sub.cancelAt) throw new PurchaseError("invalid_state", "La suscripción tiene la baja programada: reactívala antes de comprar");
    // Con una renovación vencida sin aplicar, el cambio interno no se podría hacer: se cobraría sin conceder nada
    if (current.subscriptionId && this.d.subscriptions) {
      const internal = await this.d.subscriptions.must(current.subscriptionId);
      if (internal.currentPeriodEnd <= this.now()) throw new PurchaseError("conflict", "Estamos aplicando la renovación de tu suscripción: inténtalo de nuevo en unos minutos");
      // Con condiciones personalizadas, la suscripción se cambia desde su acuerdo: se cobraría en Stripe y el alta
      // interna se rechazaría (assertNoTerms). La ampliación va por «Contratar e iniciar implantación»
      if (await this.d.subscriptions.hasCustomTerms?.(current.subscriptionId)) throw new PurchaseError("unavailable", await this.customTermsMessage(input));
    }
    return { company, current, sub };
  }

  /** Texto de un contrato personalizado: nombra el producto que se quería añadir (si es uno) o habla de la contratación. */
  private async customTermsMessage(input?: PurchaseInput) {
    const keys = Array.from(new Set((input?.add ?? []).map((k) => String(k).trim()).filter(Boolean)));
    const names = keys.length === 1 ? [(await this.d.catalog.product(keys[0]).catch(() => null))?.name ?? null] : [];
    return customTermsText(names[0] ?? null);
  }

  /** Petición nueva (la vigente + lo pedido), validada con el catálogo y el cotizador. */
  private async plan(current: CommercialOrder, sub: GwSubscription, input: PurchaseInput) {
    // Un complemento se añade a Essential, Business o Enterprise (nunca sustituye al plan ni va sin él)
    if (!(MODULE_PURCHASE_PLANS as readonly string[]).includes(current.request.plan)) throw new PurchaseError("unavailable", "Los complementos en línea se añaden a Essential, Business o Enterprise: con tu plan los contrata tu gestor");
    const add = Array.from(new Set((input.add ?? []).map((k) => String(k).trim()).filter(Boolean)));
    if (add.length > 20) throw new PurchaseError("invalid_input", "Demasiados productos en una compra");
    const have = new Set(current.request.items.map((i) => i.key));
    for (const key of add) {
      if (have.has(key)) throw new PurchaseError("invalid_input", `«${key}» ya está contratado`);
      if (current.subscriptionId && this.d.subscriptionItems) {
        const at = this.now();
        const live = (await this.d.subscriptionItems.items(current.subscriptionId)).find((i) => i.productKey === key && i.effectiveFrom <= at && (i.effectiveTo === null || i.effectiveTo > at));
        if (live) throw new PurchaseError("invalid_state", `«${key}» tiene la baja programada y sigue activo hasta el fin del periodo: se podrá volver a contratar después`);
      }
      // Elephant Net (07/11/2026): las antiguas extensiones sectoriales no se venden sueltas; se contrata el producto
      const legacy = legacyExtensionText(key);
      if (legacy && !this.d.legacyNetSales) throw new PurchaseError("unavailable", legacy);
      const p = await this.d.catalog.product(key);
      // Producto heredado en el catálogo (09/11/2026): retirado de la venta
      if (p?.legacy && !this.d.legacyNetSales) throw new PurchaseError("unavailable", legacyProductText(p.name, (await this.d.catalog.product(p.legacy.replacedBy))?.name ?? p.legacy.replacedBy));
      if (!p || p.commercialStatus !== "available" || !PURCHASABLE_FAMILIES.has(p.family) || p.addonFor || (p.internalOnly && !this.internalAllowed(current.tenantId))) throw new PurchaseError("unavailable", `«${key}» no está disponible para compra en línea`);
    }
    // Academy se contrata por cupo de alumnos: con los tramos a la venta, el producto suelto no se vende
    if (add.includes(ACADEMY_PRODUCT_KEY) && (await this.tiersOnSale())) throw new PurchaseError("invalid_input", "Elige un cupo de alumnos para contratar Elephant Academy");
    if (twoOfOneFamily(add)) throw new PurchaseError("invalid_input", "Elige un solo tramo de cada producto");
    // Quien contrató Academy antes de los tramos no tiene límite: un tramo se lo recortaría
    if (add.some(isAcademyTierKey) && have.has(ACADEMY_PRODUCT_KEY)) throw new PurchaseError("invalid_input", "Tu Academy no tiene límite de alumnos: no hace falta contratar un cupo");
    // Doble cobro: lo que la empresa ya tiene activo por OTRO origen (no la suscripción de este pedido) no se vende
    const held = await alreadyHeld({ capabilities: this.d.capabilities, courtesy: this.d.courtesy, catalog: this.d.catalog }, current.tenantId, add, { now: this.now(), ignoreSource: (s) => current.subscriptionId !== null && s === `subscription:${current.subscriptionId}` });
    if (held.length) throw new PurchaseError("conflict", heldMessage(held[0]));
    // Paquetes y componentes: nunca los dos a la vez. Un paquete que sustituye componentes ya contratados los quita
    // de la configuración (y de Stripe, en la misma operación)
    const replacedBy = new Map<string, string>();
    for (const key of add) {
      const p = (await this.d.catalog.product(key))!;
      const both = add.find((c) => c !== key && p.bundleOf.includes(c));
      if (both) throw new PurchaseError("invalid_input", `«${both}» ya va incluido en «${p.name}»: elige el paquete o el módulo, no los dos`);
      for (const c of bundleReplaces(p.bundleOf, have)) replacedBy.set(c, key);
      for (const h of Array.from(have)) {
        const b = await this.d.catalog.product(h);
        if (b?.bundleOf.includes(key)) throw new PurchaseError("invalid_input", `«${p.name}» ya está incluido en «${b.name}», que ya tienes contratado`);
      }
    }
    const r = current.request as CommercialOrder["request"] & { users?: number; sites?: number; storageGb?: number };
    const request: CommercialOrder["request"] & { users?: number; sites?: number; storageGb?: number } = { ...structuredClone(r), items: [...r.items.filter((i) => !replacedBy.has(i.key)), ...add.map((key) => ({ key }))] };
    for (const f of Object.keys(METRICS) as Array<keyof typeof METRICS>) {
      const v = input[f];
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 0 || v > 100_000) throw new PurchaseError("invalid_input", `Cantidad no válida (${METRICS[f]})`);
      request[f] = v;
    }
    const q = await this.d.quote(request);
    if (!q.ok) throw new PurchaseError("invalid_input", `Configuración no válida: ${q.errors.join("; ")}`);
    if (q.blocking.length) throw new PurchaseError("unavailable", `Incluye productos que aún no se pueden contratar: ${q.blocking.join(", ")}`);
    const before = await this.d.quote(r);
    const qtyBefore = new Map(before.ok ? before.lines.filter((l) => l.family === "addon").map((l) => [l.key, l.quantity]) : []);
    const offer = await this.d.catalog.offer();
    const curItems = new Map((sub.items ?? []).map((i) => [i.priceId, i.quantity]));
    const desired = new Map(curItems);
    const lines: PurchaseLine[] = [];
    let recurringDeltaCents = 0;
    const recurringDelta = { monthlyCents: 0, yearlyCents: 0 };
    for (const l of q.lines) {
      const isAddon = l.family === "addon";
      if (!isAddon && !add.includes(l.key)) continue;
      const product = offer.find((p) => p.key === l.key);
      if (!product || product.commercialStatus !== "available" || (product.internalOnly && !this.internalAllowed(current.tenantId))) throw new PurchaseError("unavailable", `«${l.name}» no está disponible para compra en línea`);
      // Cada partida con el precio de SU periodicidad (un módulo sin tarifa anual es mensual también en un plan anual)
      const kind = l.interval === "year" ? "yearly" : "monthly";
      const price = product.prices.find((p) => p.kind === kind && p.status === "approved" && p.currency.toUpperCase() === "EUR");
      if (!price) throw new PurchaseError("unavailable", `«${l.name}» no tiene precio ${l.interval === "year" ? "anual" : "mensual"} aprobado`);
      // Mezclar periodicidades exige el modo flexible de Stripe (las suscripciones de Checkout lo están; las antiguas, no)
      if (!intervalCompatible(sub.billingMode ?? "classic", request.interval, l.interval)) throw new PurchaseError("unavailable", `«${l.name}» se cobra ${l.interval === "year" ? "anualmente" : "mensualmente"} y esta suscripción de Stripe no admite periodicidades distintas: lo contrata tu gestor`);
      const link = await this.d.stripeStore.priceForWebPrice(price.id);
      if (!link || link.status !== "active") throw new PurchaseError("unavailable", `«${l.name}» no tiene precio enlazado en Stripe`);
      const from = isAddon ? (qtyBefore.get(l.key) ?? 0) : 0;
      if (l.quantity < from) throw new PurchaseError("invalid_input", `Para reducir «${l.name}» usa la reducción a fin de periodo`);
      if (l.quantity === from) continue;
      if (isAddon && (curItems.get(link.stripePriceId) ?? 0) !== from) throw new PurchaseError("conflict", `Las unidades de «${l.name}» en Stripe no coinciden con las contratadas: lo revisa el equipo`);
      desired.set(link.stripePriceId, l.quantity);
      lines.push({ productKey: l.key, name: l.name, kind: isAddon ? "quantity" : "module", stripePriceId: link.stripePriceId, fromQuantity: from, toQuantity: l.quantity, interval: l.interval, unitAmountCents: price.amountCents });
      recurringDeltaCents += price.amountCents * (l.quantity - from);
      recurringDelta[l.interval === "year" ? "yearlyCents" : "monthlyCents"] += price.amountCents * (l.quantity - from);
    }
    // Una reducción declarada (menos usuarios que ahora) nunca entra por aquí
    for (const [key, qty] of Array.from(qtyBefore.entries())) if (!q.lines.some((l) => l.key === key && l.quantity >= qty)) throw new PurchaseError("invalid_input", "Para reducir una ampliación usa la reducción a fin de periodo");
    if (!lines.length) throw new PurchaseError("invalid_input", "No hay nada nuevo que comprar");
    // Componentes sustituidos por su paquete: sale su partida de Stripe (la contratada, con su precio aprobado)
    const swaps: Array<{ bundlePriceId: string; componentPriceIds: string[] }> = [];
    const intervalBefore = new Map(before.ok ? before.lines.map((l) => [l.key, l.interval]) : []);
    for (const [key, bundleKey] of Array.from(replacedBy.entries())) {
      const bundle = lines.find((l) => l.productKey === bundleKey)!;
      const product = offer.find((p) => p.key === key);
      const name = product?.name ?? key;
      const interval = intervalBefore.get(key) ?? request.interval;
      if (interval !== bundle.interval) throw new PurchaseError("unavailable", `«${bundle.name}» y «${name}» se cobran con periodicidades distintas: la sustitución la hace tu gestor`);
      const kind = interval === "year" ? "yearly" : "monthly";
      const price = product?.prices.find((p) => p.kind === kind && p.status === "approved" && p.currency.toUpperCase() === "EUR");
      const link = price ? await this.d.stripeStore.priceForWebPrice(price.id) : null;
      if (!price || !link || (curItems.get(link.stripePriceId) ?? 0) !== 1) throw new PurchaseError("conflict", `«${name}» en Stripe no coincide con lo contratado: lo revisa el equipo`);
      desired.delete(link.stripePriceId);
      const swap = swaps.find((s) => s.bundlePriceId === bundle.stripePriceId);
      if (swap) swap.componentPriceIds.push(link.stripePriceId);
      else swaps.push({ bundlePriceId: bundle.stripePriceId, componentPriceIds: [link.stripePriceId] });
      lines.push({ productKey: key, name, kind: "module", stripePriceId: link.stripePriceId, fromQuantity: 1, toQuantity: 0, interval, unitAmountCents: price.amountCents });
      recurringDeltaCents -= price.amountCents;
      recurringDelta[interval === "year" ? "yearlyCents" : "monthlyCents"] -= price.amountCents;
    }
    const { items, expected } = substitutionItems(sub.items ?? [], desired, swaps);
    if (items.some((i) => i.deleted)) throw new PurchaseError("invalid_state", "La compra quitaría partidas de la suscripción: lo revisa el equipo");
    // «Bajo solicitud» solo puede ser lo ya contratado (aprobado en el pedido vigente): lo nuevo es «available»
    const owned = new Set([current.request.plan, ...current.request.items.map((i) => i.key)]);
    const onRequest = q.lines.filter((l) => l.commercialStatus === "on_request");
    if (onRequest.some((l) => !owned.has(l.key))) throw new PurchaseError("unavailable", "La compra incluye productos que requieren aprobación comercial");
    const approvalReason = onRequest.length ? `Ya aprobado en el pedido vigente ${current.reference ?? current.id}; la compra solo añade productos disponibles` : undefined;
    return { request, lines, expected, items, recurringDeltaCents, recurringDelta, approvalReason, substitution: swaps.length > 0 };
  }

  private async tiersOnSale(): Promise<boolean> {
    for (const t of ACADEMY_TIERS) if ((await this.d.catalog.product(t.key))?.commercialStatus === "available") return true;
    return false;
  }

  /** Importe de cada renovación tras la compra (con el IVA de referencia), si toda la suscripción es mensual y conocida. */
  private async renewalOf(items: Array<{ priceId: string; quantity: number }>): Promise<PurchasePreview["renewal"]> {
    const known = new Map<string, { cents: number; rate: number }>();
    for (const o of await this.d.catalog.offer()) {
      for (const p of o.prices) {
        if (p.kind !== "monthly" || p.status !== "approved") continue;
        const link = await this.d.stripeStore.priceForWebPrice(p.id);
        if (link) known.set(link.stripePriceId, { cents: p.amountCents, rate: p.taxIncluded ? 0 : (p.taxRateBp ?? 0) });
      }
    }
    const live = items.filter((i) => i.quantity > 0);
    if (!live.length || live.some((i) => !known.has(i.priceId))) return undefined;
    const netCents = live.reduce((a, i) => a + known.get(i.priceId)!.cents * i.quantity, 0);
    const taxRateBp = known.get(live[0].priceId)!.rate;
    const taxCents = live.reduce((a, i) => a + Math.round((known.get(i.priceId)!.cents * i.quantity * known.get(i.priceId)!.rate) / 10_000), 0);
    return { netCents, taxCents, totalCents: netCents + taxCents, taxRateBp };
  }

  private async assertPaymentMethod(sub: GwSubscription) {
    const type = await this.d.gateway.paymentMethodTypeOf(sub.id);
    if (supportsPendingUpdate(type)) return;
    if (this.d.asyncPayments) throw new PurchaseError("unavailable", "La vía de pago asíncrona aún no está implementada");
    throw new PurchaseError("async_payment_method", type ? "Tu método de pago (adeudo bancario) no permite comprar en línea: añade una tarjeta o pídeselo a tu gestor" : "No hay método de pago: añade una tarjeta en el portal de facturación");
  }

  /** Importe y partidas de la compra, calculados por Stripe con el prorrateo real. No cambia nada. */
  async preview(tenantId: string, input: PurchaseInput): Promise<PurchasePreview> {
    this.assertEnabled();
    if (await this.viaCourtesy(tenantId)) return this.d.courtesyModules!.preview(tenantId, input);
    const { current, sub } = await this.context(tenantId, input);
    const p = await this.plan(current, sub, input);
    const inv = await this.d.gateway.previewSubscriptionChange({ subscriptionId: sub.id, items: p.items, prorationBehavior: "always_invoice" });
    const renewal = await this.renewalOf(p.expected);
    return { ...(renewal ? { renewal } : {}), orderId: current.id, subscriptionId: sub.id, currency: inv.currency, amountDueCents: inv.amountDue, subtotalCents: inv.subtotal, taxCents: inv.taxCents, lines: p.lines, recurringDeltaCents: p.recurringDeltaCents, recurringDelta: p.recurringDelta, interval: current.request.interval };
  }

  /**
   * Compra. Idempotente por `idempotencyKey` (del cliente): repetirla devuelve el mismo pedido y el mismo cambio,
   * nunca otro cobro.
   */
  async purchase(tenantId: string, input: PurchaseInput, opts: { idempotencyKey: string; actor: string }): Promise<PurchaseResult> {
    this.assertEnabled();
    if (!KEY_RE.test(opts.idempotencyKey ?? "")) throw new PurchaseError("invalid_input", "Clave de idempotencia no válida");
    const orderKey = `purchase-${tenantId}-${opts.idempotencyKey}`.slice(0, 80);
    if (await this.viaCourtesy(tenantId)) return this.d.courtesyModules!.purchase(tenantId, input, opts);
    // Repetición de una compra ya enviada (antes de mirar la suscripción: ahora puede tener el cambio pendiente)
    const replay = await this.replay(tenantId, orderKey);
    if (replay) return replay;
    const { company, current, sub } = await this.context(tenantId, input);
    const p = await this.plan(current, sub, input);
    await this.assertPaymentMethod(sub);
    // Una sustitución puede quedar activa al aceptarla (confirmación heredada): el conflicto se mira ANTES de crear nada
    if (p.substitution && (await this.d.changes.ofSubscription(sub.id)).some((c) => c.status === "pending")) throw new PurchaseError("conflict", "Hay otro cambio pendiente en la suscripción: espera a que termine");
    let order: CommercialOrder;
    try {
      const created = await this.d.orchestrator.create({ idempotencyKey: orderKey, changeOf: current.id, request: p.request }, opts.actor);
      order = created.order;
      if (order.state === "requested" || order.state === "quoted") order = (await this.d.orchestrator.accept(order.id, { signatureRef: `platform-purchase:${opts.actor}`.slice(0, 120), ...(p.approvalReason ? { approvalReason: p.approvalReason } : {}) }, opts.actor)).order;
    } catch (e) {
      if (e instanceof OrderError) throw new PurchaseError(e.code === "conflict" ? "conflict" : e.code === "invalid_input" ? "invalid_input" : "invalid_state", e.message);
      throw e;
    }
    // Una sustitución más barata (sin importe ni capacidades nuevas) queda activa con la confirmación heredada: Stripe
    // la aplica igualmente con su prorrateo (abono) y, si no llegara, se reenvía (nunca sin prorrateo)
    const inheritedSwap = p.substitution && order.state === "active" && order.confirmation?.kind === "inherited";
    if (order.state !== "contracted" && !inheritedSwap) throw new PurchaseError("invalid_state", `El pedido de la compra quedó en «${order.state}»${order.lastError ? `: ${order.lastError}` : ""}`);
    let change: SubscriptionChange;
    try {
      change = (
        await this.d.changes.insert({
          orderId: order.id,
          companyId: company.id,
          stripeSubscriptionId: sub.id,
          idempotencyKey: `es-${this.d.namespace}-order-${order.id}-items${p.substitution ? SWAP_SUFFIX : "-v1"}`,
          items: p.items,
          expectedItems: p.expected,
          createdBy: opts.actor,
          createdAt: this.now(),
        })
      ).change;
    } catch (e) {
      if (e instanceof SubscriptionChangeError) {
        await this.d.orchestrator.reject(order.id, { reason: "Otra compra pendiente de pago en la misma suscripción", code: "conflict" }, "system:purchases").catch(() => undefined);
        throw new PurchaseError("conflict", e.message);
      }
      throw e;
    }
    return { ...(await this.send(change, order.id)), created: true };
  }

  /** Envía (o reenvía, con la misma clave: Stripe devuelve lo mismo) el cambio a Stripe y lee el resultado. */
  private async send(change: SubscriptionChange, orderId: number): Promise<PurchaseResult> {
    let r: { subscription: GwSubscription; invoice: GwInvoice | null };
    try {
      r = await this.d.gateway.updateSubscriptionItems(
        { subscriptionId: change.stripeSubscriptionId, items: change.items, prorationBehavior: "always_invoice", paymentBehavior: "pending_if_incomplete", metadata: { es_change_order_id: String(orderId) } },
        change.idempotencyKey,
      );
    } catch (e) {
      const retryable = (e as { retryable?: boolean }).retryable === true;
      if (retryable) {
        // No se sabe si llegó: el cambio queda pendiente y la conciliación (`sync`) lo resuelve releyendo Stripe
        opsLog("warn", "Purchases", "send_uncertain", { orderId, changeId: change.id });
        return this.result(change, orderId, "processing", false);
      }
      // Sustitución ya vigente (confirmación heredada): lo interno no se deshace en silencio; queda pendiente, con
      // alerta, y la conciliación la reenvía con su prorrateo
      if (change.idempotencyKey.endsWith(SWAP_SUFFIX) && (await this.d.orchestrator.must(orderId)).state === "active") {
        opsLog("error", "Purchases", "swap_stripe_pending", { orderId, changeId: change.id });
        recordFailure("purchases.swap_stripe_pending");
        return this.result(change, orderId, "processing", false);
      }
      await this.d.changes.resolve(change.id, "failed", e instanceof Error ? e.message : "error", this.now());
      await this.d.orchestrator.reject(orderId, { reason: `Stripe rechazó el cambio: ${e instanceof Error ? e.message : "error"}`.slice(0, 300), code: "payment_failed" }, "system:purchases").catch(() => undefined);
      opsLog("warn", "Purchases", "change_rejected", { orderId, changeId: change.id });
      return this.result({ ...change, status: "failed" }, orderId, "failed", true);
    }
    const inv = r.invoice;
    const pending = !!r.subscription.pendingUpdate;
    change = await this.d.changes.setInvoice(
      change.id,
      { stripeInvoiceId: inv?.id ?? null, amountDueCents: inv ? (inv.total ?? inv.subtotal ?? null) : 0, expiresAt: pending ? r.subscription.pendingUpdate!.expiresAt * 1000 : null },
      this.now(),
    );
    if (pending) {
      opsLog("info", "Purchases", "payment_pending", { orderId, changeId: change.id });
      if (this.d.onPaymentPending) await this.d.onPaymentPending({ orderId, paymentUrl: inv?.hostedInvoiceUrl ?? null, amountDueCents: change.amountDueCents ?? null }).catch(() => undefined);
      return { ...this.result(change, orderId, "payment_pending", true), paymentUrl: inv?.hostedInvoiceUrl ?? null };
    }
    if (sameItems(r.subscription.items ?? [], change.expectedItems) && inv?.status === "paid" && this.d.settle) {
      await this.d.settle(change.stripeSubscriptionId, inv).catch((e) => opsLog("warn", "Purchases", "settle_deferred", { orderId, error: e instanceof Error ? e.name : "error" }));
    }
    return this.sync(change.id, orderId);
  }

  /**
   * Estado de una compra releyendo Stripe (también lo usa la conciliación): aplicada (pedido activo), pendiente
   * de pago, caducada (pedido rechazado, nada concedido) o en proceso.
   */
  async sync(changeId: number, orderId: number): Promise<PurchaseResult> {
    const change = (await this.d.changes.byOrder(orderId))!;
    if (change.id !== changeId) throw new PurchaseError("conflict", "Cambio y pedido no corresponden");
    let order = await this.d.orchestrator.must(orderId);
    if (change.status !== "pending") return this.result(change, orderId, change.status === "applied" ? "applied" : change.status, false);
    const sub = await this.d.gateway.subscription(change.stripeSubscriptionId);
    if (!sub) return this.result(change, orderId, "processing", false);
    if (sameItems(sub.items ?? [], change.expectedItems)) {
      if (order.state !== "active" && this.d.settle) {
        await this.d.settle(sub.id).catch(() => undefined);
        order = await this.d.orchestrator.must(orderId);
      }
      if (order.state === "active" || order.state === "superseded") return this.applied(change, orderId, sub);
      return this.result(change, orderId, "processing", false);
    }
    // Pedido ya vigente y Stripe sin las partidas: solo puede ser una reducción (una compra no se activa sin
    // cobro) o una sustitución más barata ya vigente. Se reenvía con la misma clave (la sustitución, con su
    // prorrateo: el abono de los componentes); nunca caduca
    if (["active", "past_due", "suspended", "cancel_scheduled"].includes(order.state)) return change.idempotencyKey.endsWith(SWAP_SUFFIX) ? this.resendSwap(change, orderId) : this.sendReduction(change, orderId);
    if (sub.pendingUpdate) {
      const inv = change.stripeInvoiceId ? await this.d.gateway.invoice(change.stripeInvoiceId) : null;
      return { ...this.result(change, orderId, "payment_pending", false), paymentUrl: inv?.hostedInvoiceUrl ?? null };
    }
    // Sin cambio pendiente en Stripe y sin las partidas esperadas: caducó (o se anuló) sin cobro
    const inv = change.stripeInvoiceId ? await this.d.gateway.invoice(change.stripeInvoiceId) : null;
    if (change.stripeInvoiceId && inv && inv.status !== "void" && inv.status !== "uncollectible") return this.result(change, orderId, "processing", false);
    if (!change.stripeInvoiceId && change.updatedAt === change.createdAt && this.now() - change.createdAt < HOUR) return this.result(change, orderId, "processing", false);
    if (await this.d.changes.resolve(change.id, "expired", "El cambio caducó en Stripe sin cobrarse", this.now())) {
      if (["requested", "quoted", "contracted"].includes(order.state)) await this.d.orchestrator.reject(orderId, { reason: "Pago de la compra no completado: el cambio caducó en Stripe", code: "payment_expired" }, "system:purchases").catch(() => undefined);
      opsLog("info", "Purchases", "change_expired", { orderId, changeId: change.id });
    }
    return this.result({ ...change, status: "expired" }, orderId, "expired", false);
  }

  // ── Bajas y reducciones (PR 6) ─────────────────────────────────────────────

  /**
   * Petición reducida (la vigente − módulos quitados − unidades de menos). Nunca por debajo del uso real (se
   * comprueba ANTES de crear nada), nunca el plan y nunca un aumento en la misma operación.
   */
  private async planReduction(current: CommercialOrder, sub: GwSubscription, input: ReductionInput) {
    const have = new Set(current.request.items.map((i) => i.key));
    // «Dar de baja Academy» quita el tramo de alumnos que se tenga
    const tierOf = (parent: string) => Array.from(have).find((k) => productTier(k)?.parent === parent);
    const remove = Array.from(new Set((input.remove ?? []).map((k) => String(k).trim()).filter(Boolean).map((k) => (!have.has(k) ? (tierOf(k) ?? k) : k))));
    for (const key of remove) {
      if (key === current.request.plan) throw new PurchaseError("invalid_input", "El plan no se quita: cambia de plan o cancela la suscripción");
      if (!have.has(key)) throw new PurchaseError("invalid_input", `«${key}» no está contratado`);
    }
    const r = current.request as CommercialOrder["request"] & { users?: number; sites?: number; storageGb?: number };
    const request: typeof r = { ...structuredClone(r), items: r.items.filter((i) => !remove.includes(i.key)) };
    for (const f of Object.keys(METRICS) as Array<keyof typeof METRICS>) {
      const v = input[f];
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 0 || v > 100_000) throw new PurchaseError("invalid_input", `Cantidad no válida (${METRICS[f]})`);
      request[f] = v;
    }
    const q = await this.d.quote(request);
    if (!q.ok) throw new PurchaseError("invalid_input", `Configuración no válida: ${q.errors.join("; ")}`);
    const before = await this.d.quote(r);
    const qtyBefore = new Map(before.ok ? before.lines.filter((l) => l.family === "addon").map((l) => [l.key, l.quantity]) : []);
    const qtyAfter = new Map(q.lines.filter((l) => l.family === "addon").map((l) => [l.key, l.quantity]));
    for (const [key, n] of Array.from(qtyAfter.entries())) if (n > (qtyBefore.get(key) ?? 0)) throw new PurchaseError("invalid_input", "Para ampliar usa la compra (se cobra el prorrateo)");
    const offer = await this.d.catalog.offer();
    // Periodicidad de cada partida contratada (un módulo mensual en un plan anual se busca con su precio mensual)
    const intervalOf = new Map(before.ok ? before.lines.map((l) => [l.key, l.interval]) : []);
    const linkOf = async (key: string) => {
      const kind = (intervalOf.get(key) ?? request.interval) === "year" ? "yearly" : "monthly";
      const price = offer.find((p) => p.key === key)?.prices.find((p) => p.kind === kind && p.status === "approved" && p.currency.toUpperCase() === "EUR");
      const link = price ? await this.d.stripeStore.priceForWebPrice(price.id) : null;
      return link ? { link, price: price! } : null;
    };
    const curItems = new Map((sub.items ?? []).map((i) => [i.priceId, i.quantity]));
    const desired = new Map(curItems);
    const lines: PurchaseLine[] = [];
    let recurringDeltaCents = 0;
    const reduce = async (key: string, name: string, kindOf: PurchaseLine["kind"], from: number, to: number) => {
      const l = await linkOf(key);
      if (!l || (curItems.get(l.link.stripePriceId) ?? 0) !== from) throw new PurchaseError("conflict", `«${name}» en Stripe no coincide con lo contratado: lo revisa el equipo`);
      // Nunca por debajo del uso real: se comprueba antes de crear el pedido
      if (kindOf === "quantity" && current.subscriptionId && this.d.subscriptions) {
        try {
          await this.d.subscriptions.checkReduction(current.subscriptionId, { productKey: key, quantity: to });
        } catch (e) {
          throw new PurchaseError("invalid_state", e instanceof Error ? e.message : "No se puede reducir por debajo del uso real");
        }
      }
      if (to === 0) desired.delete(l.link.stripePriceId);
      else desired.set(l.link.stripePriceId, to);
      lines.push({ productKey: key, name, kind: kindOf, stripePriceId: l.link.stripePriceId, fromQuantity: from, toQuantity: to, interval: intervalOf.get(key) ?? request.interval, unitAmountCents: l.price.amountCents });
      recurringDeltaCents -= l.price.amountCents * (from - to);
    };
    for (const key of remove) await reduce(key, offer.find((p) => p.key === key)?.name ?? key, "module", 1, 0);
    for (const [key, from] of Array.from(qtyBefore.entries())) {
      const to = qtyAfter.get(key) ?? 0;
      if (to < from) await reduce(key, offer.find((p) => p.key === key)?.name ?? key, "quantity", from, to);
    }
    if (!lines.length) throw new PurchaseError("invalid_input", "No hay nada que reducir");
    // Las partidas a 0 que aún quedaran de una sustitución por paquete también se retiran aquí (sin prorrateo: no tienen importe)
    const expected: ExpectedItem[] = Array.from(desired.entries()).filter(([, quantity]) => quantity > 0).map(([priceId, quantity]) => ({ priceId, quantity }));
    const items = itemChanges(sub.items ?? [], expected);
    const owned = new Set([current.request.plan, ...current.request.items.map((i) => i.key)]);
    const onRequest = q.lines.filter((l) => l.commercialStatus === "on_request");
    if (onRequest.some((l) => !owned.has(l.key))) throw new PurchaseError("invalid_state", "La reducción dejaría productos sin aprobar: lo revisa el equipo");
    const approvalReason = onRequest.length ? `Ya aprobado en el pedido vigente ${current.reference ?? current.id}; la reducción solo quita partidas` : undefined;
    return { request, lines, expected, items, recurringDeltaCents, approvalReason };
  }

  /** Qué cambiaría una reducción (sin cambiar nada). Sin abonos: lo pagado se disfruta hasta el fin del periodo. */
  async previewReduction(tenantId: string, input: ReductionInput) {
    this.assertEnabled();
    if (await this.viaCourtesy(tenantId)) return this.d.courtesyModules!.previewReduction(tenantId, input);
    const { current, sub } = await this.context(tenantId);
    const p = await this.planReduction(current, sub, input);
    return { orderId: current.id, subscriptionId: sub.id, lines: p.lines, recurringDeltaCents: p.recurringDeltaCents, effectiveAt: sub.currentPeriodEnd === null || sub.currentPeriodEnd === undefined ? null : sub.currentPeriodEnd * 1000, interval: current.request.interval };
  }

  /**
   * Baja de módulos o reducción de ampliaciones a FIN DE PERIODO, sin abonos (lo pagado se disfruta hasta el
   * final). Internamente: pedido de cambio sin importe (confirmación heredada) que programa las bajas al fin de
   * periodo (derechos y límites siguen hasta entonces). En Stripe: las partidas se ajustan YA sin prorrateo, de
   * modo que la próxima renovación ya no las cobra. Nunca por debajo del uso real; nunca borra datos ni
   * desactiva usuarios. Idempotente por clave.
   */
  async reduce(tenantId: string, input: ReductionInput, opts: { idempotencyKey: string; actor: string }): Promise<PurchaseResult> {
    this.assertEnabled();
    if (!KEY_RE.test(opts.idempotencyKey ?? "")) throw new PurchaseError("invalid_input", "Clave de idempotencia no válida");
    if (await this.viaCourtesy(tenantId)) return this.d.courtesyModules!.reduce(tenantId, input, opts);
    const orderKey = `reduce-${tenantId}-${opts.idempotencyKey}`.slice(0, 80);
    const replay = await this.replay(tenantId, orderKey);
    if (replay) return replay;
    const { company, current, sub } = await this.context(tenantId);
    const p = await this.planReduction(current, sub, input);
    let order: CommercialOrder;
    try {
      const created = await this.d.orchestrator.create({ idempotencyKey: orderKey, changeOf: current.id, request: p.request }, opts.actor);
      order = created.order;
      if (order.state === "requested" || order.state === "quoted") order = (await this.d.orchestrator.accept(order.id, { signatureRef: `platform-reduction:${opts.actor}`.slice(0, 120), ...(p.approvalReason ? { approvalReason: p.approvalReason } : {}) }, opts.actor)).order;
    } catch (e) {
      if (e instanceof OrderError) throw new PurchaseError(e.code === "conflict" ? "conflict" : e.code === "invalid_input" ? "invalid_input" : "invalid_state", e.message);
      throw e;
    }
    // Sin importe y sin capacidades nuevas: la confirmación es la heredada y el pedido queda activo ya
    if (order.state !== "active") {
      opsLog("error", "Purchases", "reduction_not_applied", { orderId: order.id, state: order.state });
      recordFailure("purchases.reduction_stuck");
      throw new PurchaseError("invalid_state", `La reducción quedó en «${order.state}»${order.lastError ? `: ${order.lastError}` : ""}`);
    }
    const change = (
      await this.d.changes.insert({
        orderId: order.id,
        companyId: company.id,
        stripeSubscriptionId: sub.id,
        idempotencyKey: `es-${this.d.namespace}-order-${order.id}-items-v1`,
        items: p.items,
        expectedItems: p.expected,
        createdBy: opts.actor,
        createdAt: this.now(),
      })
    ).change;
    return { ...(await this.sendReduction(change, order.id)), created: true };
  }

  /**
   * Reenvío de una sustitución por paquete ya vigente (confirmación heredada) que Stripe aún no tiene: CON prorrateo
   * (el abono de los componentes es del cliente) y la misma clave. Sin recursión: solo lee el resultado.
   */
  private async resendSwap(change: SubscriptionChange, orderId: number): Promise<PurchaseResult> {
    try {
      const r = await this.d.gateway.updateSubscriptionItems(
        { subscriptionId: change.stripeSubscriptionId, items: change.items, prorationBehavior: "always_invoice", paymentBehavior: "pending_if_incomplete", metadata: { es_change_order_id: String(orderId) } },
        change.idempotencyKey,
      );
      if (sameItems(r.subscription.items ?? [], change.expectedItems)) return this.applied(change, orderId, r.subscription);
    } catch (e) {
      opsLog("error", "Purchases", "swap_stripe_pending", { orderId, changeId: change.id, retryable: (e as { retryable?: boolean }).retryable === true });
      recordFailure("purchases.swap_stripe_pending");
    }
    return this.result(change, orderId, "processing", false);
  }

  /**
   * Cambio confirmado en Stripe con el pedido vigente: retira la partida a 0 de una sustitución por paquete (sin
   * prorrateo) y lo da por aplicado. Si esa limpieza falla, la compra ya está aplicada (derechos concedidos) pero el
   * cambio sigue pendiente, con alerta, y la conciliación (`syncPending`) la reintenta.
   */
  private async applied(change: SubscriptionChange, orderId: number, sub: GwSubscription): Promise<PurchaseResult> {
    if (await cleanupSwapZeros(this.d.gateway, change, sub)) await this.d.changes.resolve(change.id, "applied", null, this.now());
    return this.result({ ...change, status: "applied" }, orderId, "applied", false);
  }

  /** Ajusta las partidas en Stripe sin prorrateo (ni cobro ni abono). Reenviable: misma clave, mismo resultado. */
  private async sendReduction(change: SubscriptionChange, orderId: number): Promise<PurchaseResult> {
    try {
      const r = await this.d.gateway.updateSubscriptionItems(
        { subscriptionId: change.stripeSubscriptionId, items: change.items, prorationBehavior: "none", paymentBehavior: "error_if_incomplete", metadata: { es_change_order_id: String(orderId) } },
        change.idempotencyKey,
      );
      await this.d.changes.setInvoice(change.id, { stripeInvoiceId: r.invoice?.id ?? null, amountDueCents: 0, expiresAt: null }, this.now());
      if (sameItems(r.subscription.items ?? [], change.expectedItems)) {
        await this.d.changes.resolve(change.id, "applied", null, this.now());
        return this.result({ ...change, status: "applied" }, orderId, "applied", false);
      }
      return this.result(change, orderId, "processing", false);
    } catch (e) {
      // La reducción interna YA está programada: Stripe debe seguirla. Queda pendiente (la conciliación reenvía)
      // y con alerta; nunca se deshace lo interno en silencio
      opsLog("error", "Purchases", "reduction_stripe_pending", { orderId, changeId: change.id, retryable: (e as { retryable?: boolean }).retryable === true });
      recordFailure("purchases.reduction_stripe_pending");
      return this.result(change, orderId, "processing", false);
    }
  }

  /** Estado de una compra de ESA empresa (un pedido de otra empresa no existe para ella). */
  async statusOf(tenantId: string, orderId: number): Promise<PurchaseResult> {
    if (isCourtesyPurchaseId(orderId) && this.d.courtesyModules) return this.d.courtesyModules.status(tenantId, orderId);
    const o = await this.d.orchestrator.must(orderId).catch(() => null);
    const change = o && o.tenantId === tenantId ? await this.d.changes.byOrder(orderId) : null;
    if (!change) throw new PurchaseError("not_found", "Compra no encontrada");
    return this.sync(change.id, orderId);
  }

  /** Compra ya enviada con esa clave (repetición del cliente). */
  private async replay(tenantId: string, orderKey: string): Promise<PurchaseResult | null> {
    const o = await this.d.orders.byKey(orderKey);
    if (!o || o.tenantId !== tenantId) return null;
    const change = await this.d.changes.byOrder(o.id);
    if (!change) return null;
    return { ...(await this.sync(change.id, o.id)), created: false };
  }

  /** Pendientes de la conciliación (cambios de los que no se sabe el desenlace). */
  async syncPending(limit = 25) {
    const out = { applied: 0, expired: 0, pending: 0 };
    for (const c of await this.d.changes.pending(limit)) {
      const r = await this.sync(c.id, c.orderId).catch(() => null);
      if (r?.status === "applied") out.applied++;
      else if (r?.status === "expired") out.expired++;
      else out.pending++;
    }
    if (this.d.courtesyModules) await this.d.courtesyModules.syncPending(limit).catch(() => 0);
    return out;
  }

  private result(c: SubscriptionChange, orderId: number, status: PurchaseStatus, created: boolean): PurchaseResult {
    return { status, orderId, changeId: c.id, paymentUrl: null, expiresAt: c.expiresAt, amountDueCents: c.amountDueCents, created };
  }
}

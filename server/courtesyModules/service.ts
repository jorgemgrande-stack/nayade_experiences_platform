/**
 * Compra por autoservicio de módulos de Elephant Connect de una empresa con un plan CONCEDIDO por cortesía comercial.
 *
 * La cortesía (server/courtesy) no crea pedido, suscripción ni cliente de Stripe: el plan base es un derecho, no un
 * contrato. Por eso la compra de módulos de siempre (`ModulePurchaseService`, que cambia las partidas de la suscripción
 * base) no aplica. Aquí se separan las dos cosas:
 *
 *   plan base   → concesión sin cargo; no se toca nunca (ni al comprar, ni al cancelar un módulo, ni al terminar el pago).
 *   módulos     → una suscripción de Stripe PROPIA, solo de módulos (Checkout, sin plan base), con sus importes y fechas.
 *
 * Reglas:
 *  - Misma elegibilidad que el catálogo del panel: plan concedido vigente y en `MODULE_PURCHASE_PLANS`, empresa no
 *    suspendida, sin condiciones personalizadas, módulo disponible y con precio mensual aprobado enlazado en Stripe.
 *  - La licencia (origen `module-purchase:<suscripción>`) la concede el procesador de eventos tras pagar y releer
 *    Stripe, nunca la vuelta del navegador. Ningún derecho se concede antes del pago.
 *  - Una suscripción de módulos viva por empresa: el segundo módulo se añade a ella (partida nueva con prorrateo) y no
 *    abre otro cobro. Un módulo que ya tiene licencia vigente por cualquier origen no se vende dos veces.
 *  - Quitar un módulo es a fin de periodo y sin abonos: la licencia sigue hasta `currentPeriodEnd`. Quitar el último
 *    programa el fin de la suscripción. El plan base y las demás licencias no se tocan.
 *  - En modo live no se abre ningún pago sin TODOS los controles (`liveMissing`): interruptor (`liveEnabled`), política
 *    fiscal con Stripe Tax, migración 0061 y condiciones publicadas. Nunca se cobra de verdad por accidente.
 *  - La primera compra exige el perfil fiscal de una empresa o profesional y sus consentimientos (./fiscal.ts). Los
 *    particulares no compran por esta vía (no hay desistimiento que gestionar).
 *  - Condiciones personalizadas (orden de Dirección, 14/12/2026): TODAS contratan cualquier módulo disponible a precio
 *    de catálogo, sin autorización por empresa. El acuerdo, su
 *    suscripción y el bloqueo de las demás empresas no cambian.
 *  - Si la concesión del plan termina con módulos pagados: los módulos siguen mientras se paguen (su origen es la
 *    suscripción, no la concesión) y no se pueden añadir más; ver docs/elephant-source/COMPRA_MODULOS_CORTESIA.md.
 */
import { adjustCommsCapabilities } from "../licensing/commsGrants";
import crypto from "node:crypto";
import { COMPANY_WIDE } from "../_core/capabilities/model";
import type { CapabilityChange, CapabilityStore } from "../_core/capabilities/store";
import { courtesyState } from "../_core/courtesy/model";
import type { CourtesyReader } from "../_core/courtesy/store";
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";
import type { QuoteCatalog, QuoteCatalogProduct } from "../catalog/quote";
import type { CrmStore } from "../crm/store";
import { alreadyHeld, heldMessage } from "../licensing/heldCapabilities";
import { capabilitiesOf } from "../licensing/service";
import type { CatalogPort } from "../subscriptions/ports";
import type { BillingMoveService, PlanMove } from "../stripe/billingMove";
import { MODULE_PURCHASE_PLANS, PURCHASABLE_FAMILIES } from "../stripe/catalog";
import { offerKeyOf } from "../../shared/academyTiers";
import { isTierKey, productTier, twoOfOneFamily } from "../../shared/productTiers";
import type { StripeMode } from "../stripe/config";
import type { GwInvoice, GwSubscription, StripeGateway } from "../stripe/gateway";
import type { PurchaseInput, PurchasePreview, PurchaseResult, ReductionInput } from "../stripe/purchases";
import { PurchaseError } from "../stripe/purchases";
import type { StripeStore } from "../stripe/store";
import { CourtesyPurchaseError, type CourtesyModulePurchase, type CourtesyModuleStore } from "./store";
import type { BuyerCheckout, ModuleFiscalControls } from "./fiscal";

export const MODULE_SOURCE_PREFIX = "module-purchase:";
export const isModulePurchaseSource = (s: string) => s.startsWith(MODULE_SOURCE_PREFIX);
export const MODULE_MARK = "es_courtesy_module";

const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SESSION_TTL_MS = 2 * 3600_000;
/** Un alta sin sesión de Checkout más joven que esto se considera «abriéndose»; pasado el plazo, Stripe falló y se descarta. */
const CREATING_GRACE_MS = 90_000;
/** Estados de empresa en los que se puede comprar (la prueba la arbitra el Core: nunca llega aquí). */
const BUYER_STATUSES = new Set(["active", "trial"]);

export interface CourtesyModuleDeps {
  mode: StripeMode;
  namespace: string;
  /** Pago real en live (CP_COURTESY_MODULES_LIVE=1). Sin él, en live no se abre ningún pago. */
  liveEnabled?: boolean;
  store: CourtesyModuleStore;
  courtesy: CourtesyReader;
  /** Estado de la empresa en el registro (`active`, `suspended`…); null si no existe. */
  tenantStatus: (tenantId: string) => Promise<string | null>;
  crmStore: Pick<CrmStore, "list">;
  catalog: CatalogPort;
  quoteCatalog: () => Promise<QuoteCatalog>;
  gateway: StripeGateway;
  stripeStore: Pick<StripeStore, "priceForWebPrice" | "customerByCompany" | "linkCustomer">;
  /** Licencias contratadas (escribe). Nunca las concesiones. */
  capabilities: CapabilityStore;
  /** Vuelta de Checkout al panel de la empresa. null: no hay dónde volver (no se abre el pago). */
  returnUrls: (tenantId: string) => { success: string; cancel: string } | null;
  /** ¿Tiene la empresa condiciones personalizadas vigentes? Esos contratos no admiten partidas sueltas. */
  customTerms?: (tenantId: string) => Promise<boolean>;
  /** Empresas con un plan estándar pagado fuera de Stripe (../stripe/billingMove.ts). */
  billingMove?: Pick<BillingMoveService, "externalPayer" | "planFor" | "activate">;
  internalTenants?: ReadonlySet<string>;
  /** Controles fiscales del comprador. Sin él, en live no se abre ningún pago. */
  fiscal?: ModuleFiscalControls;
  now?: () => number;
}

export type BaseState = { state: "ok"; plan: string; endsAt: number | null } | { state: "expired" | "revoked"; plan: string } | { state: "none" };


/** Aviso en la página de pago: qué pasa con el plan que hasta ahora se pagaba fuera de Stripe. */
const planMoveNotice = (m: PlanMove) =>
  `Al pagar, tu plan ${m.planName} (${(m.amountCents / 100).toLocaleString("es-ES", { minimumFractionDigits: 2 })} € ${m.interval === "year" ? "al año" : "al mes"}, sin IVA) se cobrará con esta misma tarjeta a partir del ${new Date(m.startsAt).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" })}. Desde entonces no tienes que pagarlo por otra vía.`;

const addMonth = (t: number) => {
  const d = new Date(t);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 0)).getUTCDate();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, Math.min(d.getUTCDate(), last), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
};

type Line = {
  productKey: string;
  name: string;
  stripePriceId: string;
  unitAmountCents: number;
  taxRateBp: number;
  /** Ampliación de cupo: la partida inferior que este tramo sustituye (se cobra la diferencia). */
  replaces?: { itemId: string; productKey: string; name: string; stripePriceId: string; unitAmountCents: number };
};

export class CourtesyModuleService {
  private now: () => number;
  constructor(private d: CourtesyModuleDeps) {
    this.now = d.now ?? Date.now;
  }

  /** Plan base concedido por cortesía: vigente, vencido o retirado. `none`: nunca tuvo plan concedido. */
  async baseOf(tenantId: string): Promise<BaseState> {
    const now = this.now();
    const plans = (await this.d.courtesy.list(tenantId)).filter((g) => g.family === "core_plan" && g.status !== "superseded");
    const live = plans.find((g) => courtesyState(g, now) === "active" && (MODULE_PURCHASE_PLANS as readonly string[]).includes(g.productKey));
    if (live) return { state: "ok", plan: live.productKey, endsAt: live.endsAt };
    const last = [...plans].sort((a, b) => b.updatedAt - a.updatedAt)[0];
    if (!last) return { state: "none" };
    return { state: courtesyState(last, now) === "revoked" ? "revoked" : "expired", plan: last.productKey };
  }

  /**
   * Empresa con condiciones personalizadas: compra siempre por aquí, con su propia suscripción de módulos y a precio de
   * catálogo. No depende de que tenga o no un pedido.
   */
  async appliesCustom(tenantId: string): Promise<boolean> {
    return !!(await this.d.customTerms?.(tenantId));
  }

  /** Qué falta para cobrar de verdad (vacío: nada). En pruebas no falta nada. */
  liveMissing(): string[] {
    if (this.d.mode !== "live") return [];
    return [...(this.d.liveEnabled ? [] : ["CP_COURTESY_MODULES_LIVE"]), ...(this.d.fiscal ? this.d.fiscal.liveMissing() : ["fiscal_controls"])];
  }

  /**
   * Lo que el catálogo del panel debe ofrecer a esta empresa. `closed`: el servidor no abriría el pago ·
   * `anyPlan`: condiciones personalizadas, contrata en línea sea cual sea su plan.
   */
  async offer(tenantId: string): Promise<{ closed: boolean; anyPlan: boolean }> {
    // Si su plan no se puede pasar a Stripe tal cual, no se ofrece contratar
    const unmovable = await this.planMove(tenantId).then(() => false, () => true);
    return { closed: this.liveMissing().length > 0 || unmovable, anyPlan: !!(await this.d.customTerms?.(tenantId)) };
  }

  /** ¿Su plan se paga (o se pagaba) fuera de Stripe? Entonces sus módulos van por aquí. */
  async externalPayer(tenantId: string): Promise<boolean> {
    return !!(await this.d.billingMove?.externalPayer(tenantId));
  }

  /** Plan que pasará a cobrarse por Stripe al pagar el primer módulo, o null. */
  private async planMove(tenantId: string): Promise<(PlanMove & { priceIds: unknown }) | null> {
    if (!this.d.billingMove || (await this.d.customTerms?.(tenantId))) return null;
    try {
      return await this.d.billingMove.planFor(tenantId);
    } catch (e) {
      opsLog("warn", "CourtesyModules", "plan_not_movable", { tenantId, error: e instanceof Error ? e.message : "error" });
      throw new PurchaseError("unavailable", "Tu plan no se puede pasar al cobro con tarjeta tal como está: contacta con tu gestor para añadir módulos");
    }
  }

  /** ¿Es esta la vía de la empresa? (tiene o tuvo un plan concedido, o ya compra módulos por aquí). El llamador comprueba antes que no haya pedido activo. */
  async applies(tenantId: string): Promise<boolean> {
    if ((await this.baseOf(tenantId)).state !== "none") return true;
    return !!(await this.d.store.liveOf(tenantId));
  }

  /** Vuelve a mirar permisos, vigencia y estado de la empresa. Lanza el mensaje que corresponde. */
  private async guard(tenantId: string, opts: { forPurchase: boolean }) {
    if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(tenantId)) throw new PurchaseError("invalid_input", "Empresa no válida");
    const custom = !!(await this.d.customTerms?.(tenantId));
    const company = (await this.d.crmStore.list("companies", { tenantId }, { limit: 2 }))[0] as { id: number; name?: string } | undefined;
    if (!company) throw new PurchaseError("not_found", "Empresa no encontrada");
    const status = await this.d.tenantStatus(tenantId);
    if (!status || !BUYER_STATUSES.has(status)) {
      throw new PurchaseError("invalid_state", status === "suspended" ? "La empresa está suspendida: regulariza su situación con tu gestor antes de contratar o gestionar módulos" : "La empresa no puede contratar módulos en este momento");
    }
    const base = await this.baseOf(tenantId);
    // Con condiciones personalizadas la base es su acuerdo: no hace falta un plan concedido
    if (opts.forPurchase && !custom && !(await this.externalPayer(tenantId))) {
      if (base.state === "expired") throw new PurchaseError("invalid_state", "El plan concedido a tu empresa ha vencido: contacta con tu gestor para renovarlo o contratar un plan antes de añadir módulos");
      if (base.state === "revoked") throw new PurchaseError("invalid_state", "El plan concedido a tu empresa se ha retirado: contacta con tu gestor antes de añadir módulos");
      if (base.state === "none") throw new PurchaseError("invalid_state", "La empresa no tiene una suscripción activa");
    }
    if (this.liveMissing().length) throw new PurchaseError("unavailable", "La contratación en línea de este módulo todavía no está disponible: contacta con tu gestor");
    return { company, base };
  }

  /** Precio mensual aprobado de un producto, enlazado en Stripe, con todas las comprobaciones de venta. */
  private async line(tenantId: string, key: string, byKey: Map<string, QuoteCatalogProduct>): Promise<Line> {
    const product = await this.d.catalog.product(key);
    const q = byKey.get(key);
    if (!product || !q || product.commercialStatus !== "available" || !PURCHASABLE_FAMILIES.has(product.family) || product.addonFor || (product.internalOnly && !this.d.internalTenants?.has(tenantId))) {
      throw new PurchaseError("unavailable", `«${key}» no está disponible para compra en línea`);
    }
    if (product.legacy) throw new PurchaseError("unavailable", `«${product.name}» está retirado de la venta`);
    if (q.quotas.some((x) => x.included !== null)) throw new PurchaseError("unavailable", `«${product.name}» incluye cupos propios: de momento lo contrata tu gestor`);
    const offer = (await this.d.catalog.offer()).find((p) => p.key === key);
    const price = offer?.prices.find((p) => p.kind === "monthly" && p.status === "approved" && p.currency.toUpperCase() === "EUR");
    if (!price) throw new PurchaseError("unavailable", `«${product.name}» no tiene precio mensual aprobado`);
    const link = await this.d.stripeStore.priceForWebPrice(price.id);
    if (!link || link.status !== "active") throw new PurchaseError("unavailable", `«${product.name}» no tiene precio enlazado en Stripe`);
    return { productKey: key, name: product.name, stripePriceId: link.stripePriceId, unitAmountCents: price.amountCents, taxRateBp: price.taxIncluded ? 0 : (price.taxRateBp ?? 0) };
  }

  private async lines(tenantId: string, input: PurchaseInput, sub: GwSubscription | null): Promise<Line[]> {
    if (input.users !== undefined || input.sites !== undefined || input.storageGb !== undefined) throw new PurchaseError("invalid_input", "Las ampliaciones de usuarios, sedes o almacenamiento las gestiona tu gestor");
    const add = Array.from(new Set((input.add ?? []).map((k) => String(k).trim()).filter(Boolean)));
    if (!add.length) throw new PurchaseError("invalid_input", "No hay nada nuevo que comprar");
    if (add.length > 20) throw new PurchaseError("invalid_input", "Demasiados productos en una compra");
    const catalog = await this.d.quoteCatalog();
    const byKey = new Map(catalog.products.map((p) => [p.key, p]));
    const out: Line[] = [];
    for (const key of add) out.push(await this.line(tenantId, key, byKey));
    const have = new Set((sub?.items ?? []).map((i) => i.priceId));
    if (twoOfOneFamily(add)) throw new PurchaseError("invalid_input", "Elige un solo tramo de cada producto");
    // Ampliación de cupo: el tramo inferior contratado aquí se sustituye; nunca se baja de tramo por esta vía
    if (sub) {
      const mine = await this.productsOf(sub);
      for (const l of out.filter((x) => isTierKey(x.productKey))) {
        const wanted = productTier(l.productKey)!;
        for (const i of sub.items ?? []) {
          const heldKey = mine.get(i.priceId);
          const tier = heldKey ? productTier(heldKey) : undefined;
          if (!tier || tier.parent !== wanted.parent || i.quantity <= 0) continue;
          if (tier.size > wanted.size) throw new PurchaseError("invalid_input", `Ya tienes contratado «${tier.name}», con un cupo mayor`);
          const current = await this.priceOf(tier.key);
          l.replaces = { itemId: i.id, productKey: tier.key, name: tier.name, stripePriceId: i.priceId, unitAmountCents: current };
        }
      }
    }
    // Doble cobro: lo que la empresa ya tiene vigente, contratado o concedido sin cargo, no se vende otra vez.
    // En una ampliación de cupo, la licencia de esta misma suscripción es la que se amplía
    const upgrading = out.some((l) => l.replaces);
    const held = await alreadyHeld({ capabilities: this.d.capabilities, courtesy: this.d.courtesy, catalog: this.d.catalog }, tenantId, add, { now: this.now(), ignoreSource: upgrading ? (s) => s === `${MODULE_SOURCE_PREFIX}${sub!.id}` : undefined });
    if (held.length) throw new PurchaseError("conflict", heldMessage(held[0]));
    for (const l of out) if (have.has(l.stripePriceId)) throw new PurchaseError("invalid_input", `«${l.name}» ya está contratado`);
    return out;
  }

  /** Precio mensual aprobado de un producto (para la diferencia al ampliar). */
  private async priceOf(key: string): Promise<number> {
    const o = (await this.d.catalog.offer()).find((p) => p.key === key);
    return o?.prices.find((p) => p.kind === "monthly" && p.status === "approved" && p.currency.toUpperCase() === "EUR")?.amountCents ?? 0;
  }

  /** Partidas de la suscripción de módulos tras la compra: las nuevas se añaden; una ampliación cambia la partida. */
  private nextItems(sub: GwSubscription, lines: Line[]) {
    const swapped = new Map(lines.filter((l) => l.replaces).map((l) => [l.replaces!.itemId, l.stripePriceId]));
    return [
      ...(sub.items ?? []).map((i) => ({ id: i.id, priceId: swapped.get(i.id) ?? i.priceId, quantity: swapped.has(i.id) ? 1 : i.quantity })),
      ...lines.filter((l) => !l.replaces).map((l) => ({ priceId: l.stripePriceId, quantity: 1 })),
    ];
  }

  private async liveSubscription(tenantId: string): Promise<{ purchase: CourtesyModulePurchase; sub: GwSubscription } | null> {
    const p = await this.d.store.liveOf(tenantId);
    if (!p) return null;
    if (p.status === "pending") {
      // Un pago sin completar: si ya caducó o se pagó, se resuelve ahora; si sigue abierto, se espera
      const r = await this.status(tenantId, p.id);
      if (r.status === "payment_pending") throw new PurchaseError("conflict", "Hay un pago de módulos sin completar: termínalo o espera a que caduque");
      return this.liveSubscription(tenantId);
    }
    const sub = p.subscriptionId ? await this.d.gateway.subscription(p.subscriptionId) : null;
    if (!sub || sub.customerId !== p.stripeCustomerId) throw new PurchaseError("unavailable", "La suscripción de módulos no se puede leer en Stripe: lo revisa el equipo");
    if (sub.status !== "active") throw new PurchaseError("invalid_state", `La suscripción de módulos está en «${sub.status}»: regulariza el cobro antes de comprar`);
    if (sub.pendingUpdate) throw new PurchaseError("conflict", "Hay un cambio pendiente de pago: complétalo o espera a que caduque");
    if (sub.cancelAtPeriodEnd || sub.cancelAt) throw new PurchaseError("invalid_state", "Tus módulos tienen la baja programada: podrás volver a contratar cuando termine el periodo pagado");
    return { purchase: p, sub };
  }

  /** Importe y fechas del propio módulo (sin base contra la que prorratear) o prorrateo de Stripe (módulo adicional). */
  async preview(tenantId: string, input: PurchaseInput): Promise<PurchasePreview> {
    await this.guard(tenantId, { forPurchase: true });
    const live = await this.liveSubscription(tenantId);
    const lines = await this.lines(tenantId, input, live?.sub ?? null);
    const recurring = lines.reduce((a, l) => a + l.unitAmountCents - (l.replaces?.unitAmountCents ?? 0), 0);
    const mapped = lines.flatMap((l) => [
      { productKey: l.productKey, name: l.name, kind: "module" as const, stripePriceId: l.stripePriceId, fromQuantity: 0, toQuantity: 1, interval: "month" as const, unitAmountCents: l.unitAmountCents },
      ...(l.replaces ? [{ productKey: l.replaces.productKey, name: l.replaces.name, kind: "module" as const, stripePriceId: l.replaces.stripePriceId, fromQuantity: 1, toQuantity: 0, interval: "month" as const, unitAmountCents: l.replaces.unitAmountCents }] : []),
    ]);
    // IVA de referencia con el tipo del precio aprobado; el definitivo lo calcula el cobro con los datos de facturación
    const taxOn = (cents: number) => Math.round((cents * lines[0].taxRateBp) / 10_000);
    // Lo que costará la suscripción de módulos en cada renovación
    const renewal = (net: number) => ({ netCents: net, taxCents: taxOn(net), totalCents: net + taxOn(net), taxRateBp: lines[0].taxRateBp });
    if (!live) {
      const now = this.now();
      const move = await this.planMove(tenantId);
      return {
        ...(move ? { planMove: { orderId: move.orderId, planName: move.planName, amountCents: move.amountCents, interval: move.interval, startsAt: move.startsAt } } : {}),
        orderId: 0,
        subscriptionId: "",
        currency: "eur",
        amountDueCents: recurring,
        subtotalCents: recurring,
        taxCents: null,
        lines: mapped,
        recurringDeltaCents: recurring,
        recurringDelta: { monthlyCents: recurring, yearlyCents: 0 },
        interval: "month",
        renewal: renewal(recurring),
        standalone: { periodStart: now, periodEnd: addMonth(now), firstChargeCents: recurring, ...(this.d.fiscal ? { buyer: this.d.fiscal.requirements() } : {}) },
      };
    }
    const items = this.nextItems(live.sub, lines);
    const inv = await this.d.gateway.previewSubscriptionChange({ subscriptionId: live.sub.id, items, prorationBehavior: "always_invoice" });
    const byPrice = await this.productsOf(live.sub);
    let current = 0;
    for (const i of live.sub.items ?? []) if (i.quantity > 0 && byPrice.has(i.priceId)) current += await this.priceOf(byPrice.get(i.priceId)!);
    return {
      orderId: live.purchase.id,
      subscriptionId: live.sub.id,
      currency: inv.currency,
      amountDueCents: inv.amountDue,
      subtotalCents: inv.subtotal,
      taxCents: inv.taxCents,
      lines: mapped,
      recurringDeltaCents: recurring,
      recurringDelta: { monthlyCents: recurring, yearlyCents: 0 },
      interval: "month",
      renewal: renewal(current + recurring),
      standalone: {
        periodStart: live.sub.currentPeriodStart ? live.sub.currentPeriodStart * 1000 : this.now(),
        periodEnd: live.sub.currentPeriodEnd ? live.sub.currentPeriodEnd * 1000 : addMonth(this.now()),
        firstChargeCents: inv.amountDue,
      },
    };
  }

  private async customerOf(companyId: number, name: string, tenantId: string, buyer: BuyerCheckout | null): Promise<{ id: string; created: boolean }> {
    const cur = await this.d.stripeStore.customerByCompany(companyId);
    if (cur) {
      const c = await this.d.gateway.customer(cur.stripeCustomerId);
      if (!c || c.deleted) throw new PurchaseError("conflict", "El cliente de Stripe de esta empresa ya no existe: requiere revisión");
      return { id: cur.stripeCustomerId, created: false };
    }
    const contacts = (await this.d.crmStore.list("contacts", { companyId })) as Array<{ email?: string | null; status?: string; isPrimary?: boolean }>;
    const active = contacts.filter((c) => c.status !== "inactive" && c.email);
    const email = buyer?.email ?? (active.find((c) => c.isPrimary) ?? active[0])?.email ?? null;
    const idem = `es-${this.d.namespace}-customer-${companyId}-${crypto.createHash("sha256").update(`${this.d.namespace}:${companyId}`).digest("hex").slice(0, 8)}`;
    const created = await this.d.gateway.createCustomer({ name: buyer?.name ?? name, email, metadata: { es_company_id: String(companyId), es_env: this.d.namespace, es_tenant_id: tenantId }, ...(buyer ? buyer.customer : {}) }, idem);
    const { link } = await this.d.stripeStore.linkCustomer({ companyId, tenantId, stripeCustomerId: created.id, now: this.now() });
    return { id: link.stripeCustomerId, created: link.stripeCustomerId === created.id };
  }

  /**
   * Compra. Sin suscripción de módulos: abre Stripe Checkout (suscripción solo de módulos) y devuelve su URL como
   * pago pendiente. Con ella: añade la partida con prorrateo (cobro condicionado, nada se concede antes de pagar).
   */
  async purchase(tenantId: string, input: PurchaseInput, opts: { idempotencyKey: string; actor: string }): Promise<PurchaseResult> {
    if (!KEY_RE.test(opts.idempotencyKey ?? "")) throw new PurchaseError("invalid_input", "Clave de idempotencia no válida");
    const key = `cmp-${tenantId}-${opts.idempotencyKey}`.slice(0, 100);
    const prev = await this.d.store.byKey(key);
    if (prev) return this.status(tenantId, prev.id);
    const { company } = await this.guard(tenantId, { forPurchase: true });
    const live = await this.liveSubscription(tenantId);
    const lines = await this.lines(tenantId, input, live?.sub ?? null);
    if (live) return this.addToSubscription(live, lines, key);
    const urls = this.d.returnUrls(tenantId);
    if (!urls) throw new PurchaseError("unavailable", "No hay dirección de vuelta del pago para esta empresa: lo revisa el equipo");
    const now = this.now();
    const move = await this.planMove(tenantId);
    // Perfil fiscal y consentimientos completos (y, en live, elegibilidad) ANTES de crear nada en Stripe
    const buyer = this.d.fiscal ? await this.d.fiscal.check(input) : null;
    const customer = await this.customerOf(company.id, company.name ?? tenantId, tenantId, buyer);
    const customerId = customer.id;
    let purchase: CourtesyModulePurchase;
    try {
      const r = await this.d.store.insert({ tenantId, companyId: company.id, stripeCustomerId: customerId, idempotencyKey: key, productKeys: lines.map((l) => l.productKey), createdBy: opts.actor, createdAt: now });
      if (!r.created) return this.status(tenantId, r.purchase.id);
      purchase = r.purchase;
    } catch (e) {
      if (e instanceof CourtesyPurchaseError) throw new PurchaseError("conflict", "Ya hay un pago de módulos en curso para tu empresa");
      throw e;
    }
    const metadata: Record<string, string> = { ...(buyer ? buyer.metadata : {}), [MODULE_MARK]: "1", es_courtesy_module_id: String(purchase.id), es_company_id: String(company.id), es_tenant_id: tenantId, es_env: this.d.namespace, ...(move ? { es_move_order: String(move.orderId), es_move_from: String(move.startsAt) } : {}) };
    let session: Awaited<ReturnType<StripeGateway["createCheckoutSession"]>> | null = null;
    try {
      // El perfil va con el id del alta: es el que usará su factura
      if (buyer) await this.d.fiscal!.save(purchase.id, buyer, opts.actor);
      session = await this.d.gateway.createCheckoutSession(
      {
        customerId,
        priceId: lines[0].stripePriceId,
        lineItems: lines.map((l) => ({ priceId: l.stripePriceId, quantity: 1 })),
        clientReferenceId: `es-cmodule-${purchase.id}`,
        metadata,
        successUrl: `${urls.success}${urls.success.includes("?") ? "&" : "?"}compra=ok&session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${urls.cancel}${urls.cancel.includes("?") ? "&" : "?"}compra=cancelada`,
        expiresAt: Math.floor((now + SESSION_TTL_MS) / 1000),
        integrationIdentifier: "elephant-source-courtesy-modules",
        ...(buyer ? buyer.session(customer.created) : {}),
        ...(this.d.mode === "test" || move ? { notice: [move ? planMoveNotice(move) : "", this.d.mode === "test" ? "Entorno de pruebas de Elephant Source: el importe se cobra sin IVA y no se emite factura fiscal." : ""].filter(Boolean).join(" ") } : {}),
      },
      `es-${this.d.namespace}-cmodule-${purchase.id}-1`,
      );
      await this.d.store.setSession(purchase.id, session.id, now);
    } catch (e) {
      // Stripe falló entre el alta y la sesión: el alta no puede quedar «pendiente» sin pago a la vista, o bloquearía los reintentos
      await this.d.store.setStatus(purchase.id, "expired", this.now()).catch(() => undefined);
      if (session) await this.d.gateway.expireCheckoutSession?.(session.id).catch(() => undefined);
      opsLog("error", "CourtesyModules", "checkout_failed", { purchaseId: purchase.id, tenantId, error: e instanceof Error ? e.name : "error" });
      throw new PurchaseError("unavailable", "No se pudo abrir el pago: inténtalo de nuevo en unos minutos");
    }
    opsLog("info", "CourtesyModules", "checkout_created", { purchaseId: purchase.id, tenantId });
    const recurring = lines.reduce((a, l) => a + l.unitAmountCents, 0);
    return { status: "payment_pending", orderId: purchase.id, changeId: purchase.id, paymentUrl: session.url, expiresAt: session.expiresAt * 1000, amountDueCents: recurring, created: true };
  }

  private async addToSubscription(live: { purchase: CourtesyModulePurchase; sub: GwSubscription }, lines: Line[], key: string): Promise<PurchaseResult> {
    const items = this.nextItems(live.sub, lines);
    const r = await this.d.gateway.updateSubscriptionItems(
      { subscriptionId: live.sub.id, items, prorationBehavior: "always_invoice", paymentBehavior: "pending_if_incomplete", metadata: { es_courtesy_module_change: key.slice(0, 80) } },
      `es-${this.d.namespace}-${key}`.slice(0, 120),
    );
    const inv = r.invoice;
    if (r.subscription.pendingUpdate) {
      return { status: "payment_pending", orderId: live.purchase.id, changeId: live.purchase.id, paymentUrl: inv?.hostedInvoiceUrl ?? null, expiresAt: r.subscription.pendingUpdate.expiresAt * 1000, amountDueCents: inv?.total ?? null, created: true };
    }
    await this.syncLicences(live.purchase, r.subscription);
    return { status: "applied", orderId: live.purchase.id, changeId: live.purchase.id, paymentUrl: null, expiresAt: null, amountDueCents: inv ? (inv.total ?? inv.subtotal ?? null) : 0, created: true };
  }

  /** Estado releído en Stripe de un alta (sesión de Checkout) o de la suscripción de módulos. */
  async status(tenantId: string, id: number): Promise<PurchaseResult> {
    const p = await this.d.store.byId(id);
    if (!p || p.tenantId !== tenantId) throw new PurchaseError("not_found", "Compra no encontrada");
    const base = { orderId: p.id, changeId: p.id, paymentUrl: null as string | null, expiresAt: null as number | null, amountDueCents: null as number | null, created: false };
    if (p.status === "pending" && !p.sessionId) {
      // Alta sin sesión: o se está creando ahora mismo, o Stripe falló / el proceso murió entre los dos pasos
      const found = (await this.d.gateway.sessionsOfCustomer(p.stripeCustomerId)).find((x) => x.clientReferenceId === `es-cmodule-${p.id}`);
      if (found) {
        await this.d.store.setSession(p.id, found.id, this.now());
        return this.status(tenantId, id);
      }
      if (this.now() - p.createdAt < CREATING_GRACE_MS) return { ...base, status: "payment_pending" };
      await this.d.store.setStatus(p.id, "expired", this.now());
      return { ...base, status: "expired" };
    }
    if (p.status === "pending" && p.sessionId) {
      const s = await this.d.gateway.checkoutSession(p.sessionId);
      if (s?.status === "complete" && s.subscriptionId && s.paymentStatus !== "unpaid") {
        await this.activate(p, s.subscriptionId);
        return { ...base, status: "applied" };
      }
      if (!s || s.status === "expired") {
        await this.d.store.setStatus(p.id, "expired", this.now());
        return { ...base, status: "expired" };
      }
      return { ...base, status: "payment_pending", paymentUrl: s.url, expiresAt: s.expiresAt * 1000 };
    }
    if (p.status === "expired") return { ...base, status: "expired" };
    // Alta ya activa: un módulo adicional con el cobro sin confirmar (cambio pendiente de Stripe) sigue pendiente
    if (p.status === "active" && p.subscriptionId) {
      const sub = await this.d.gateway.subscription(p.subscriptionId);
      if (sub?.pendingUpdate) {
        const inv = sub.latestInvoiceId ? await this.d.gateway.invoice(sub.latestInvoiceId) : null;
        return { ...base, status: "payment_pending", paymentUrl: inv?.hostedInvoiceUrl ?? null, expiresAt: sub.pendingUpdate.expiresAt * 1000, amountDueCents: inv?.total ?? null };
      }
    }
    return { ...base, status: "applied" };
  }

  /** Procesa una alta pagada: la suscripción releída decide qué licencias hay. Idempotente. */
  private async activate(p: CourtesyModulePurchase, subscriptionId: string): Promise<string> {
    const sub = await this.d.gateway.subscription(subscriptionId);
    if (!sub || sub.customerId !== p.stripeCustomerId || sub.metadata.es_courtesy_module_id !== String(p.id) || sub.metadata.es_env !== this.d.namespace) {
      opsLog("error", "CourtesyModules", "subscription_mismatch", { purchaseId: p.id, subscriptionId });
      recordFailure("courtesy_modules.subscription_mismatch");
      return "La suscripción no corresponde al alta";
    }
    if (sub.status === "active" || sub.status === "trialing") await this.d.store.activate(p.id, subscriptionId, this.now());
    await this.syncLicences({ tenantId: p.tenantId, subscriptionId }, sub);
    // Si falla, lo reintenta el evento de la suscripción de módulos: la licencia ya pagada no depende de ello
    await this.movePlan(p.tenantId, sub).catch((e) => opsLog("error", "CourtesyModules", "plan_move_failed", { purchaseId: p.id, error: e instanceof Error ? e.name : "error" }));
    return `Suscripción de módulos ${sub.status}`;
  }

  private async movePlan(tenantId: string, sub: GwSubscription) {
    if (sub.status === "active" && sub.metadata.es_move_order) await this.d.billingMove?.activate(tenantId, sub);
  }

  /** Producto de cada precio de Stripe de la suscripción (por el catálogo enlazado). */
  private async productsOf(sub: GwSubscription): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const prices = new Set((sub.items ?? []).filter((i) => i.quantity > 0).map((i) => i.priceId));
    if (!prices.size) return out;
    for (const o of await this.d.catalog.offer()) {
      for (const pr of o.prices) {
        if (pr.kind !== "monthly" || pr.status !== "approved") continue;
        const link = await this.d.stripeStore.priceForWebPrice(pr.id);
        if (link && prices.has(link.stripePriceId)) out.set(link.stripePriceId, o.key);
      }
    }
    return out;
  }

  /**
   * Deja las licencias del origen `module-purchase:<suscripción>` como dice Stripe:
   *  - módulo presente y suscripción al día → activa, sin fin;
   *  - módulo ausente (quitado) o baja programada → sigue hasta el fin del periodo pagado y después caduca;
   *  - suscripción terminada o impagada → cancelada.
   * Idempotente. Nunca toca licencias de otro origen ni la concesión del plan.
   */
  async syncLicences(p: { tenantId: string; subscriptionId: string | null }, sub: GwSubscription): Promise<number> {
    if (!p.subscriptionId) return 0;
    const source = `${MODULE_SOURCE_PREFIX}${p.subscriptionId}`;
    const now = this.now();
    const periodEnd = sub.currentPeriodEnd ? sub.currentPeriodEnd * 1000 : null;
    const catalog = await this.d.quoteCatalog();
    const byKey = new Map(catalog.products.map((x) => [x.key, x]));
    const ended = sub.status === "canceled" || sub.status === "incomplete_expired" || sub.status === "unpaid";
    const closing = sub.cancelAtPeriodEnd || !!sub.cancelAt;
    const current = await this.d.capabilities.list(p.tenantId);
    const desired = new Set<string>();
    // Voice: una concesión `voice-ai` que ya existe con este origen se conserva (derecho histórico); lo nuevo recibe `phone` (commsGrants.ts)
    const holdsVoiceAi = current.some((g) => g.capabilityId === "voice-ai" && g.source === source && g.status !== "cancelled");
    if (!ended) for (const key of Array.from((await this.productsOf(sub)).values())) for (const cap of Array.from(adjustCommsCapabilities(capabilitiesOf(byKey.get(key), byKey), { productKey: key, effectiveFrom: now, historicSubscription: false, holdsVoiceAi }))) desired.add(cap);
    const changes: CapabilityChange[] = [];
    for (const cap of Array.from(desired).sort()) {
      const cur = current.find((g) => g.capabilityId === cap && g.siteId === COMPANY_WIDE);
      // Otro origen ya la concede sin fin o por más tiempo: no se pisa
      if (cur && cur.source !== source && cur.status === "active" && (cur.validUntil === null || cur.validUntil > now)) continue;
      const until = closing ? periodEnd : null;
      if (!cur || cur.source !== source || cur.status !== "active" || cur.validUntil !== until) changes.push({ capabilityId: cap, siteId: COMPANY_WIDE, status: "active", validUntil: until, source });
    }
    for (const g of current.filter((x) => x.source === source)) {
      if (desired.has(g.capabilityId) || g.status === "cancelled") continue;
      // Quitada: conserva lo pagado hasta el fin del periodo; terminada o sin fin conocido, se cancela
      if (!ended && periodEnd !== null && periodEnd > now) {
        const until = g.validUntil !== null && g.validUntil < periodEnd ? g.validUntil : periodEnd;
        if (g.validUntil !== until || g.status !== "active") changes.push({ capabilityId: g.capabilityId, siteId: g.siteId, status: "active", validUntil: until, source });
      } else if (ended || g.validUntil === null || g.validUntil <= now) {
        changes.push({ capabilityId: g.capabilityId, siteId: g.siteId, status: "cancelled", validUntil: g.validUntil, source });
      }
    }
    if (!changes.length) return 0;
    await this.d.capabilities.apply(p.tenantId, changes, { actor: "system:courtesy-modules", reason: `Módulos contratados (${p.subscriptionId})`, now });
    opsLog("info", "CourtesyModules", "licences_synced", { tenantId: p.tenantId, subscriptionId: p.subscriptionId, changes: changes.length });
    return changes.length;
  }

  /** Sesión de Checkout de una alta (evento `checkout.session.*`). null: no es de este circuito. */
  async handleSession(sessionId: string): Promise<string | null> {
    const p = await this.d.store.bySession(sessionId);
    if (!p) return null;
    const s = await this.d.gateway.checkoutSession(sessionId);
    if (!s) return "La sesión no existe en Stripe";
    if (s.metadata[MODULE_MARK] !== "1" || s.metadata.es_courtesy_module_id !== String(p.id) || s.clientReferenceId !== `es-cmodule-${p.id}`) throw new Error("La sesión no corresponde a su alta de módulos");
    if (s.status === "complete" && s.subscriptionId && s.paymentStatus !== "unpaid") return this.activate(p, s.subscriptionId);
    if (s.status === "expired") {
      await this.d.store.setStatus(p.id, "expired", this.now());
      return "Sesión caducada: no se concede nada";
    }
    return `Sesión ${s.status}`;
  }

  /** ¿Es la suscripción de un alta de módulos de cortesía? (marca; nunca de un pedido). */
  static isModuleSubscription = (sub: Pick<GwSubscription, "metadata">) => sub.metadata[MODULE_MARK] === "1" && !sub.metadata.es_order_id && !sub.metadata.es_external_id;

  /** Estado de cobro de la suscripción de módulos (eventos de suscripción y factura). */
  async handleSubscription(sub: GwSubscription, hint?: GwInvoice): Promise<string> {
    void hint;
    const p = (await this.d.store.bySubscription(sub.id)) ?? (sub.metadata.es_courtesy_module_id ? await this.d.store.byId(Number(sub.metadata.es_courtesy_module_id)) : null);
    if (!p || p.tenantId !== sub.metadata.es_tenant_id || p.stripeCustomerId !== sub.customerId) throw new Error("La suscripción de módulos no corresponde a ninguna alta de la empresa");
    if (p.status === "pending") {
      if (sub.status === "active" || sub.status === "trialing") await this.d.store.activate(p.id, sub.id, this.now());
      else return `Suscripción ${sub.status}: sin licencias`;
    }
    const n = await this.syncLicences({ tenantId: p.tenantId, subscriptionId: sub.id }, sub);
    if (sub.status === "canceled" || sub.status === "incomplete_expired") await this.d.store.setStatus(p.id, "canceled", this.now());
    await this.movePlan(p.tenantId, sub);
    return `Suscripción de módulos ${sub.status}; licencias ajustadas: ${n}`;
  }

  /** Conciliación: altas con el pago sin confirmar. */
  async syncPending(limit = 25): Promise<number> {
    let n = 0;
    for (const p of await this.d.store.pending(limit)) {
      try {
        await this.status(p.tenantId, p.id);
        n++;
      } catch (e) {
        opsLog("warn", "CourtesyModules", "sync_failed", { purchaseId: p.id, error: e instanceof Error ? e.name : "error" });
      }
    }
    return n;
  }

  /** Módulos a quitar a fin de periodo (lo pagado se disfruta hasta el final). Nunca toca el plan concedido ni otras licencias. */
  private async planReduction(tenantId: string, input: ReductionInput) {
    if (input.users !== undefined || input.sites !== undefined || input.storageGb !== undefined) throw new PurchaseError("invalid_input", "Las reducciones de usuarios, sedes o almacenamiento las gestiona tu gestor");
    const remove = Array.from(new Set((input.remove ?? []).map((k) => String(k).trim()).filter(Boolean)));
    if (!remove.length) throw new PurchaseError("invalid_input", "No hay nada que quitar");
    const p = await this.d.store.liveOf(tenantId);
    if (!p || p.status !== "active" || !p.subscriptionId) throw new PurchaseError("invalid_state", "No hay módulos contratados por esta vía");
    const sub = await this.d.gateway.subscription(p.subscriptionId);
    if (!sub || sub.customerId !== p.stripeCustomerId) throw new PurchaseError("unavailable", "La suscripción de módulos no se puede leer en Stripe: lo revisa el equipo");
    if (sub.status !== "active") throw new PurchaseError("invalid_state", `La suscripción de módulos está en «${sub.status}»`);
    if (sub.pendingUpdate) throw new PurchaseError("conflict", "Hay un cambio pendiente de pago: complétalo o espera a que caduque");
    if (sub.cancelAtPeriodEnd || sub.cancelAt) throw new PurchaseError("invalid_state", "Tus módulos ya tienen la baja programada");
    const byPrice = await this.productsOf(sub);
    const offer = await this.d.catalog.offer();
    const toDrop: Array<{ key: string; name: string; priceId: string; itemId: string; cents: number }> = [];
    for (const key of remove) {
      // «Dar de baja Academy» quita el tramo de alumnos que se tenga
      const entry = Array.from(byPrice.entries()).find(([, k]) => k === key) ?? Array.from(byPrice.entries()).find(([, k]) => offerKeyOf(k) === key);
      const item = entry ? (sub.items ?? []).find((i) => i.priceId === entry[0]) : undefined;
      if (!entry || !item) throw new PurchaseError("invalid_input", `«${key}» no está contratado por esta vía`);
      const held = entry[1];
      const o = offer.find((x) => x.key === held);
      toDrop.push({ key: held, name: o?.name ?? held, priceId: entry[0], itemId: item.id, cents: o?.prices.find((x) => x.kind === "monthly" && x.status === "approved")?.amountCents ?? 0 });
    }
    const remaining = (sub.items ?? []).filter((i) => i.quantity > 0 && !toDrop.some((d) => d.itemId === i.id));
    return { purchase: p, sub, toDrop, closesAll: remaining.length === 0 };
  }

  async previewReduction(tenantId: string, input: ReductionInput) {
    await this.guard(tenantId, { forPurchase: false });
    const r = await this.planReduction(tenantId, input);
    return {
      orderId: r.purchase.id,
      subscriptionId: r.sub.id,
      lines: r.toDrop.map((d) => ({ productKey: d.key, name: d.name, kind: "module" as const, stripePriceId: d.priceId, fromQuantity: 1, toQuantity: 0, interval: "month" as const, unitAmountCents: d.cents })),
      recurringDeltaCents: -r.toDrop.reduce((a, d) => a + d.cents, 0),
      effectiveAt: r.sub.currentPeriodEnd ? r.sub.currentPeriodEnd * 1000 : null,
      interval: "month" as const,
    };
  }

  async reduce(tenantId: string, input: ReductionInput, opts: { idempotencyKey: string; actor: string }): Promise<PurchaseResult> {
    if (!KEY_RE.test(opts.idempotencyKey ?? "")) throw new PurchaseError("invalid_input", "Clave de idempotencia no válida");
    await this.guard(tenantId, { forPurchase: false });
    const r = await this.planReduction(tenantId, input);
    const idem = `es-${this.d.namespace}-cmodule-red-${r.purchase.id}-${opts.idempotencyKey}`.slice(0, 120);
    let sub: GwSubscription;
    if (r.closesAll) {
      if (!this.d.gateway.setCancelAtPeriodEnd) throw new PurchaseError("unavailable", "Stripe no permite programar la baja: lo revisa el equipo");
      sub = await this.d.gateway.setCancelAtPeriodEnd(r.sub.id, true, idem, { noProration: true });
    } else {
      sub = (await this.d.gateway.updateSubscriptionItems({ subscriptionId: r.sub.id, items: r.toDrop.map((d) => ({ id: d.itemId, deleted: true as const })), prorationBehavior: "none", paymentBehavior: "error_if_incomplete" }, idem)).subscription;
    }
    // Los módulos quitados siguen hasta el fin del periodo pagado: se anota ahora (la suscripción ya no los lleva)
    await this.syncLicences({ tenantId, subscriptionId: r.sub.id }, sub);
    return { status: "applied", orderId: r.purchase.id, changeId: r.purchase.id, paymentUrl: null, expiresAt: null, amountDueCents: 0, created: true };
  }
}

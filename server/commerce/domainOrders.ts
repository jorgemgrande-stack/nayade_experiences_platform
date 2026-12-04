/**
 * Pedidos de dominio: buscar → precio → titular → pagar → registrar → estado.
 *
 * Reglas que no se pueden relajar:
 *  - El alta se envía UNA vez por pedido: antes de llamar se guarda el intento; si el proceso muere o la respuesta es
 *    dudosa, solo se consulta (el proveedor no documenta clave contra duplicados).
 *  - El cobro se resuelve según el resultado CONFIRMADO: registrado → se queda; no registrado → devolución pendiente;
 *    sin saber → revisión, sin tocar el cobro.
 *  - Un pedido vivo por dominio y una sola creación por clave de pedido.
 */
import { parseSearchTerm, type SearchTld } from "../../shared/domainSearch";
import {
  holderName,
  registrantProblems,
  withVat,
  type DomainOrdersState,
  type DomainOrderStatus,
  type DomainOrderView,
  type DomainPurchaseMode,
  type DomainQuote,
  type LegalForm,
  type Registrant,
} from "../../shared/domainOrders";
import type { DomainState, RegistrationOutcome } from "../controlPlane/dinahostingOutcome";

export class DomainOrderError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: string[],
  ) {
    super(message);
  }
}

export interface DomainOrder {
  id: number;
  tenantId: string;
  orderKey: string;
  domain: string;
  tld: SearchTld;
  status: DomainOrderStatus;
  simulated: boolean;
  registrant: Registrant;
  netCents: number;
  renewalNetCents: number;
  /** Tarifa del proveedor al crear el pedido (interno). */
  providerCostCents: number;
  paymentRef: string | null;
  paymentUrl: string | null;
  attemptedAt: number | null;
  /** Motivo interno del estado (código, nunca datos personales). */
  detail: string | null;
  resolutionRef: string | null;
  requestedBy: string;
  createdAt: number;
  updatedAt: number;
  registeredAt: number | null;
  /** Caducidad del dominio registrado; estimada (un año) hasta que el operador la confirma. */
  expiresAt: number | null;
  expiryConfirmedAt: number | null;
  autorenewOffAt: number | null;
  autorenewOffBy: string | null;
  version: number;
}

export type NewDomainOrder = Omit<DomainOrder, "id" | "status" | "paymentRef" | "paymentUrl" | "attemptedAt" | "detail" | "resolutionRef" | "updatedAt" | "registeredAt" | "expiresAt" | "expiryConfirmedAt" | "autorenewOffAt" | "autorenewOffBy" | "version">;
export type DomainOrderPatch = Partial<Pick<DomainOrder, "status" | "paymentRef" | "paymentUrl" | "attemptedAt" | "detail" | "resolutionRef" | "registeredAt" | "expiresAt" | "expiryConfirmedAt" | "autorenewOffAt" | "autorenewOffBy">>;

/** Estados en los que el dominio queda reservado: nadie más puede abrir un pedido por él. */
export const HOLDS_DOMAIN: ReadonlySet<DomainOrderStatus> = new Set<DomainOrderStatus>(["awaiting_payment", "registering", "review", "registered"]);

export interface DomainOrderStore {
  /** Crea el pedido o devuelve el de la misma clave de la empresa. `domain_taken` si otro pedido retiene el dominio. */
  insert(o: NewDomainOrder): Promise<{ order: DomainOrder; created: boolean }>;
  get(id: number): Promise<DomainOrder | null>;
  list(f?: { tenantId?: string; statuses?: DomainOrderStatus[]; updatedSince?: number }): Promise<DomainOrder[]>;
  /** Cambio optimista: null si otro proceso lo cambió antes. */
  update(id: number, expectedVersion: number, patch: DomainOrderPatch, now: number): Promise<DomainOrder | null>;
}

export class MemoryDomainOrderStore implements DomainOrderStore {
  rows: DomainOrder[] = [];
  private seq = 0;
  async insert(o: NewDomainOrder) {
    const cur = this.rows.find((r) => r.tenantId === o.tenantId && r.orderKey === o.orderKey);
    if (cur) return { order: structuredClone(cur), created: false };
    if (this.rows.some((r) => r.domain === o.domain && HOLDS_DOMAIN.has(r.status))) throw new DomainOrderError(409, "domain_taken", "Ese dominio ya tiene un pedido en curso.");
    const row: DomainOrder = { ...structuredClone(o), id: ++this.seq, status: "awaiting_payment", paymentRef: null, paymentUrl: null, attemptedAt: null, detail: null, resolutionRef: null, updatedAt: o.createdAt, registeredAt: null, expiresAt: null, expiryConfirmedAt: null, autorenewOffAt: null, autorenewOffBy: null, version: 1 };
    this.rows.push(row);
    return { order: structuredClone(row), created: true };
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }
  async list(f: { tenantId?: string; statuses?: DomainOrderStatus[]; updatedSince?: number } = {}) {
    return this.rows
      .filter((r) => (!f.tenantId || r.tenantId === f.tenantId) && (!f.statuses || f.statuses.includes(r.status)) && (f.updatedSince === undefined || r.updatedAt >= f.updatedSince))
      .sort((a, b) => b.id - a.id)
      .map((r) => structuredClone(r));
  }
  async update(id: number, expectedVersion: number, patch: DomainOrderPatch, now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.version !== expectedVersion) return null;
    Object.assign(r, patch, { updatedAt: now, version: r.version + 1 });
    return structuredClone(r);
  }
}

/** Registrador visto por los pedidos. Las tarifas son las del proveedor, sin IVA. */
export interface OrderRegistrar {
  isAvailable(domain: string): Promise<boolean>;
  price(tld: SearchTld, action: "create" | "renew"): Promise<number>;
  balanceCents(): Promise<number>;
  legalForms(): Promise<LegalForm[]>;
  /** Envía el alta. Nunca lanza: todo fallo no reconocido es `uncertain`. */
  register(o: { domain: string; registrant: Registrant }): Promise<RegistrationOutcome>;
  resolve(domain: string): Promise<DomainState>;
}

export type PaymentState = "pending" | "paid" | "expired";

/** Lo que se cobra: un registro o una renovación. `key` identifica el cargo: repetirla no crea otro. */
export interface PaymentRequest {
  id: number;
  tenantId: string;
  key: string;
  concept: string;
  netCents: number;
  billingRef: string;
  notice: string;
  requestedBy: string;
}

export interface OrderPayments {
  /** Comprobaciones previas de la empresa (p. ej. datos fiscales). Lanza DomainOrderError. */
  precheck(tenantId: string): Promise<void>;
  /** Abre el pago. Repetirlo devuelve el mismo cargo. */
  start(p: PaymentRequest, returnUrl: string | null): Promise<{ ref: string; url: string | null }>;
  state(p: { paymentRef: string | null }): Promise<PaymentState>;
}

export const registrationPayment = (o: DomainOrder): PaymentRequest => ({
  id: o.id,
  tenantId: o.tenantId,
  key: o.orderKey,
  concept: `Registro del dominio ${o.domain} (1 año)`,
  netCents: o.netCents,
  billingRef: `domain:${o.id}`,
  notice: `Registro de ${o.domain} durante 1 año. Importe con IVA incluido. La renovación se tramita tras su pago; sin pago a tiempo, el dominio caduca.`,
  requestedBy: o.requestedBy,
});

/** Lo que el registrador descuenta del saldo: su tarifa más IVA. */
export const providerDebit = (netCents: number) => withVat(netCents).totalCents;

/** Un año de calendario después. */
export function oneYearAfter(ms: number): number {
  const date = new Date(ms);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  return date.getTime();
}

/** Precio de venta por extensión (sin IVA). Sin precio, la extensión no se vende. */
export type SalePrices = Partial<Record<SearchTld, { firstCents: number; renewCents: number }>>;

/** `CP_DOMAIN_SALE_PRICES`: {"es":{"first":1900,"renew":1900},…} en céntimos sin IVA. Una entrada dudosa se descarta. */
export function parseSalePrices(raw: string | undefined): SalePrices {
  let json: unknown;
  try {
    json = JSON.parse(raw || "{}");
  } catch {
    return {};
  }
  const out: SalePrices = {};
  const ok = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 1_000_000;
  for (const tld of ["es", "com", "net", "org"] as const) {
    const e = (json as Record<string, { first?: unknown; renew?: unknown }> | null)?.[tld];
    if (e && ok(e.first) && ok(e.renew)) out[tld] = { firstCents: e.first, renewCents: e.renew };
  }
  return out;
}

export interface DomainOrderDeps {
  mode: DomainPurchaseMode;
  /** Empresas autorizadas a comprar ("*" = todas). Vacío = ninguna. */
  tenants: ReadonlySet<string>;
  store: DomainOrderStore | null;
  registrar: OrderRegistrar | null;
  payments: OrderPayments | null;
  prices: SalePrices;
  tenantExists: (tenantId: string) => Promise<boolean>;
  alert?: (o: DomainOrder) => Promise<void>;
  /** Alta real confirmada: el operador debe comprobar la autorrenovación y la caducidad. */
  onRegistered?: (o: DomainOrder) => Promise<void>;
  /** Vista de la renovación vigente de cada pedido. */
  renewalsOf?: (orders: DomainOrder[], tenantId: string) => Promise<Map<number, DomainOrderView["due"]>>;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

/** Un alta sin respuesta pasado este plazo se trata como incierta (nunca se reenvía). */
export const ATTEMPT_TIMEOUT_MS = 2 * 60_000;
/** «No registrado y libre» solo se da por bueno pasado este plazo desde el intento. */
export const UNREGISTERED_GRACE_MS = 30 * 60_000;
/** Vida del pedido sin pagar. */
export const PAYMENT_TTL_MS = 24 * 60 * 60_000;

export interface CreateOrderInput {
  orderKey: string;
  domain: string;
  expectedTotalCents: number;
  registrant: Registrant;
  requestedBy: string;
  returnUrl: string | null;
}

export function createDomainOrders(d: DomainOrderDeps) {
  const now = d.now ?? Date.now;
  const simulated = d.mode === "simulated";
  const configured = () => d.mode !== "off" && !!d.store && !!d.registrar && !!d.payments && Object.keys(d.prices).length > 0;
  const enabledFor = (tenantId: string) => configured() && (d.tenants.has("*") || d.tenants.has(tenantId));

  async function ready(tenantId: string) {
    if (!enabledFor(tenantId)) throw new DomainOrderError(503, "not_enabled", "La compra de dominios todavía no está disponible.");
    if (!(await d.tenantExists(tenantId))) throw new DomainOrderError(404, "not_found", "Empresa no encontrada");
    return { store: d.store!, registrar: d.registrar!, payments: d.payments! };
  }

  const view = (o: DomainOrder): DomainOrderView => ({
    id: o.id,
    domain: o.domain,
    status: o.status,
    simulated: o.simulated,
    holder: holderName(o.registrant),
    holderEmail: o.registrant.email,
    amount: withVat(o.netCents),
    renewal: withVat(o.renewalNetCents),
    paymentUrl: o.status === "awaiting_payment" && o.detail !== "insufficient_balance" ? o.paymentUrl : null,
    paymentReceived: o.status === "awaiting_payment" ? o.detail === "insufficient_balance" : o.status !== "cancelled",
    createdAt: o.createdAt,
    registeredAt: o.registeredAt,
    expiresAt: o.expiresAt,
    due: null,
  });

  /** Disponibilidad y precio vigentes. El margen se mide contra la tarifa sin promoción (la mayor de alta y renovación). */
  async function priced(registrar: OrderRegistrar, input: string) {
    const wanted = parseSearchTerm(input);
    if ("error" in wanted || wanted.length !== 1) throw new DomainOrderError(400, "invalid_domain", "Indica un dominio completo, por ejemplo miempresa.es.");
    const { domain, tld } = wanted[0]!;
    const sale = d.prices[tld];
    if (!sale) throw new DomainOrderError(409, "tld_not_for_sale", `Todavía no se venden dominios .${tld}.`);
    const unavailable = () => new DomainOrderError(503, "provider_unavailable", "El registrador de dominios no responde. Inténtalo de nuevo en unos minutos.");
    const [free, create, renew] = await Promise.all([registrar.isAvailable(domain), registrar.price(tld, "create"), registrar.price(tld, "renew")]).catch(() => {
      throw unavailable();
    });
    if (!free) throw new DomainOrderError(409, "domain_unavailable", "Ese dominio ya no está libre.");
    const reference = Math.max(create, renew);
    if (sale.firstCents < reference || sale.renewCents < reference) {
      d.log?.("domain_price_below_cost", { tld });
      throw new DomainOrderError(409, "tld_not_for_sale", `Todavía no se venden dominios .${tld}.`);
    }
    return { domain, tld, sale, providerCostCents: create };
  }

  async function quote(tenantId: string, input: string): Promise<DomainQuote> {
    const { registrar } = await ready(tenantId);
    const p = await priced(registrar, input);
    const legalForms = await registrar.legalForms().catch(() => [] as LegalForm[]);
    return { domain: p.domain, tld: p.tld, currency: "EUR", firstYear: withVat(p.sale.firstCents), renewal: withVat(p.sale.renewCents), legalForms, simulated };
  }

  async function create(tenantId: string, i: CreateOrderInput): Promise<DomainOrderView> {
    const { store, registrar, payments } = await ready(tenantId);
    const prior = (await store.list({ tenantId })).find((o) => o.orderKey === i.orderKey);
    let order = prior;
    if (!order) {
      const p = await priced(registrar, i.domain);
      const bad = registrantProblems(i.registrant, p.tld);
      if (bad.length) throw new DomainOrderError(400, "invalid_registrant", "Revisa los datos del titular.", bad);
      if (withVat(p.sale.firstCents).totalCents !== i.expectedTotalCents) throw new DomainOrderError(409, "price_changed", "El precio ha cambiado. Vuelve a consultarlo antes de confirmar.");
      await payments.precheck(tenantId);
      // No se cobra un alta que hoy no se podría pagar al registrador
      if ((await registrar.balanceCents().catch(() => 0)) < providerDebit(p.providerCostCents)) {
        d.log?.("domain_registrar_balance_low", { tld: p.tld });
        throw new DomainOrderError(503, "registrar_unavailable", "Ahora mismo no se puede registrar este dominio. Hemos avisado al equipo.");
      }
      order = (
        await store.insert({ tenantId, orderKey: i.orderKey, domain: p.domain, tld: p.tld, simulated, registrant: i.registrant, netCents: p.sale.firstCents, renewalNetCents: p.sale.renewCents, providerCostCents: p.providerCostCents, requestedBy: i.requestedBy, createdAt: now() })
      ).order;
    }
    if (order.status === "awaiting_payment" && !order.paymentRef) {
      const pay = await payments.start(registrationPayment(order), i.returnUrl);
      order = (await store.update(order.id, order.version, { paymentRef: pay.ref, paymentUrl: pay.url }, now())) ?? (await store.get(order.id))!;
    }
    return view(order);
  }

  async function settle(o: DomainOrder, patch: DomainOrderPatch): Promise<DomainOrder> {
    const next = await d.store!.update(o.id, o.version, patch, now());
    if (!next) return (await d.store!.get(o.id))!;
    if (next.status !== o.status && (next.status === "refund_required" || next.status === "review")) {
      await d.alert?.(next).catch(() => d.log?.("domain_alert_failed", { order: next.id }));
    }
    return next;
  }

  async function registered(o: DomainOrder): Promise<DomainOrder> {
    const next = await settle(o, { status: "registered", detail: null, registeredAt: now(), expiresAt: oneYearAfter(now()) });
    if (next.status === "registered") await d.onRegistered?.(next).catch(() => d.log?.("domain_alert_failed", { order: next.id }));
    return next;
  }

  async function register(o: DomainOrder): Promise<DomainOrder> {
    const registrar = d.registrar!;
    // Revalidación después de cobrar: si ya no está libre, no se envía nada
    let free: boolean;
    try {
      free = await registrar.isAvailable(o.domain);
    } catch {
      return o; // sigue pendiente; se reintenta la comprobación, no hay nada enviado
    }
    if (!free) return settle(o, { status: "refund_required", detail: "unavailable_after_payment" });
    // Pagado pero sin saldo: no se envía ni se devuelve. Se tramitará al recargar, sin volver a cobrar
    if ((await registrar.balanceCents().catch(() => 0)) < providerDebit(o.providerCostCents)) return o.detail === "insufficient_balance" ? o : settle(o, { detail: "insufficient_balance" });
    // El cambio de estado es el cerrojo: solo quien lo consigue envía el alta
    const locked = await d.store!.update(o.id, o.version, { status: "registering", attemptedAt: now() }, now());
    if (!locked) return (await d.store!.get(o.id))!;
    const outcome = await registrar.register({ domain: locked.domain, registrant: locked.registrant }).catch((): RegistrationOutcome => "uncertain");
    d.log?.("domain_register_outcome", { order: locked.id, outcome });
    if (outcome === "success") return registered(locked);
    if (outcome === "rejected") return settle(locked, { status: "refund_required", detail: "registrar_rejected" });
    return settle(locked, { status: "review", detail: outcome === "pending" ? "registrar_pending" : "registrar_uncertain" });
  }

  /** Avanza un pedido según lo que digan el pago y el registrador. Idempotente. */
  async function advance(o: DomainOrder): Promise<DomainOrder> {
    if (!configured() || o.simulated !== simulated) return o;
    if (o.status === "awaiting_payment" || (o.status === "cancelled" && o.paymentRef)) {
      const state = await d.payments!.state(o);
      if (state === "paid") {
        // Pago que llega después de cancelar: no se registra nada
        return o.status === "cancelled" ? settle(o, { status: "refund_required", detail: "paid_after_cancel" }) : register(o);
      }
      if (o.status === "awaiting_payment" && (state === "expired" || now() - o.createdAt > PAYMENT_TTL_MS)) return settle(o, { status: "cancelled", detail: "payment_expired" });
      return o;
    }
    if (o.status === "registering" && now() - (o.attemptedAt ?? o.updatedAt) > ATTEMPT_TIMEOUT_MS) return settle(o, { status: "review", detail: "registrar_no_answer" });
    if (o.status === "review") {
      const state = await d.registrar!.resolve(o.domain).catch((): DomainState => "unknown");
      if (state === "in_account") return registered(o);
      if (state === "not_registered" && o.detail !== "registrar_pending" && now() - (o.attemptedAt ?? o.updatedAt) > UNREGISTERED_GRACE_MS) return settle(o, { status: "refund_required", detail: "not_registered" });
    }
    return o;
  }

  async function mine(tenantId: string, id: number) {
    const { store } = await ready(tenantId);
    const o = await store.get(id);
    if (!o || o.tenantId !== tenantId) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
    return o;
  }

  return {
    mode: () => d.mode,
    enabledFor,
    quote,
    create,
    async state(tenantId: string): Promise<DomainOrdersState> {
      // `enabled` gobierna las altas nuevas. Los pedidos ya hechos se ven siempre, con su renovación
      if (!d.store) return { enabled: false, simulated, orders: [] };
      const rows = await d.store.list({ tenantId });
      const renewals = await d.renewalsOf?.(rows, tenantId);
      const enabled = enabledFor(tenantId);
      // Las mismas tarifas que usa la compra (quote y create)
      const prices = enabled ? (["es", "com", "net", "org"] as const).flatMap((tld) => { const p = d.prices[tld]; return p ? [{ tld, first: withVat(p.firstCents), renewal: withVat(p.renewCents) }] : []; }) : undefined;
      return { enabled, simulated, ...(prices ? { prices } : {}), orders: rows.map((o) => ({ ...view(o), due: renewals?.get(o.id) ?? null })) };
    },
    async refresh(tenantId: string, id: number) {
      return view(await advance(await mine(tenantId, id)));
    },
    async cancel(tenantId: string, id: number) {
      let o = await advance(await mine(tenantId, id));
      // Un pedido ya pagado no se cancela aunque el alta todavía no haya podido empezar
      if (o.status !== "awaiting_payment" || (await d.payments!.state(o)) === "paid") throw new DomainOrderError(409, "invalid_state", "Este pedido ya no se puede cancelar.");
      o = await settle(o, { status: "cancelled", detail: "cancelled_by_company" });
      return view(o);
    },
    /** Solo en modo simulado: confirma el pago sin cobrar nada. */
    async simulatePayment(tenantId: string, id: number) {
      let o = await mine(tenantId, id);
      if (!simulated || !o.simulated) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
      if (o.status !== "awaiting_payment") return view(o);
      o = (await d.store!.update(o.id, o.version, { paymentRef: `sim:paid:${o.id}` }, now())) ?? (await mine(tenantId, id));
      return view(await advance(o));
    },
    /** Pasada periódica: pagos confirmados, altas sin respuesta y revisiones. */
    async sweep(): Promise<number> {
      if (!configured()) return 0;
      const open = await d.store!.list({ statuses: ["awaiting_payment", "registering", "review"] });
      const late = await d.store!.list({ statuses: ["cancelled"], updatedSince: now() - 2 * PAYMENT_TTL_MS });
      let moved = 0;
      for (const o of [...open, ...late]) {
        try {
          if ((await advance(o)).version !== o.version) moved++;
        } catch (e) {
          d.log?.("domain_order_advance_failed", { order: o.id, error: e instanceof Error ? e.name : "error" });
        }
      }
      return moved;
    },
    /** Equipo operador: todos los pedidos, con motivo y coste. */
    async operatorList() {
      return d.store ? d.store.list() : [];
    },
    /** El operador devolvió el dinero (en Stripe) y lo anota con su referencia. Aquí no se mueve dinero. */
    async markRefunded(id: number, reference: string) {
      const o = d.store ? await d.store.get(id) : null;
      if (!o) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
      if (o.status !== "refund_required") throw new DomainOrderError(409, "invalid_state", "El pedido no está pendiente de devolución");
      return settle(o, { status: "refunded", resolutionRef: reference.slice(0, 120) });
    },
  };
}

export type DomainOrders = ReturnType<typeof createDomainOrders>;

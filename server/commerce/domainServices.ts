/**
 * «Correo profesional» y «Traer mi dominio»: precio → (titular) → pago → orden al proveedor → seguimiento.
 *
 * Reglas que no se pueden relajar (las mismas que en el alta de dominios):
 *  - La orden que gasta dinero se envía UNA vez por pedido: antes de llamar se guarda el intento; con respuesta dudosa
 *    o proceso interrumpido solo se consulta.
 *  - Pagado y no prestado → devolución pendiente (la hace un operador). Sin saber → revisión.
 *  - Un pedido vivo por dominio y tipo; repetir el envío no crea otro pedido ni otro cargo.
 *  - El código de autorización y las contraseñas de buzón se reenvían al proveedor y NO se guardan ni se registran.
 *  - Los DNS solo se cambian con confirmación expresa y solo los registros MX.
 *  - Cada tipo está APAGADO mientras no tenga modo y precio de venta.
 */
import { withVat, holderName, registrantProblems, type DomainPurchaseMode, type LegalForm, type Registrant } from "../../shared/domainOrders";
import { parseSearchTerm, type SearchTld } from "../../shared/domainSearch";
import { createMailAdmin, type MailAuditStore, type MailCall } from "./mailAdmin";
import {
  AUTHCODE,
  MAIL_PLAN,
  MAILBOX_ACCOUNT,
  mailboxPasswordProblem,
  TRANSFER_NEEDS_CODE,
  type DomainAcceptance,
  type DomainServiceKind,
  type TermsLocale,
  type DomainServicesState,
  type DomainServiceStatus,
  type DomainServiceView,
  type Mailbox,
  type MailDnsPlan,
  type MailQuote,
  type MxRecord,
  type TransferQuote,
  type TransferState,
} from "../../shared/domainServices";
import { domainTerms } from "./domainTerms";
import type { RegistrationOutcome } from "../controlPlane/dinahostingOutcome";
import { ATTEMPT_TIMEOUT_MS, DomainOrderError, PAYMENT_TTL_MS, oneYearAfter, providerDebit, type DomainOrderStore, type OrderPayments, type SalePrices } from "./domainOrders";

export interface DomainService {
  id: number;
  tenantId: string;
  orderKey: string;
  kind: DomainServiceKind;
  domain: string;
  tld: string;
  status: DomainServiceStatus;
  simulated: boolean;
  /** Titular del traslado (el correo no lo necesita). */
  registrant: Registrant | null;
  netCents: number;
  renewalNetCents: number;
  providerCostCents: number;
  paymentRef: string | null;
  paymentUrl: string | null;
  attemptedAt: number | null;
  detail: string | null;
  transferState: TransferState | null;
  nameservers: string[];
  dns: MailDnsPlan | null;
  expiresAt: number | null;
  autorenewOffAt: number | null;
  requestedBy: string;
  /** Condiciones aceptadas antes de pagar. `null` solo en pedidos anteriores a registrarlas. */
  acceptance: DomainAcceptance | null;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export type NewDomainService = Pick<DomainService, "tenantId" | "orderKey" | "kind" | "domain" | "tld" | "simulated" | "registrant" | "netCents" | "renewalNetCents" | "providerCostCents" | "nameservers" | "requestedBy" | "acceptance" | "createdAt">;
export type DomainServicePatch = Partial<Pick<DomainService, "status" | "paymentRef" | "paymentUrl" | "attemptedAt" | "detail" | "transferState" | "dns" | "expiresAt" | "autorenewOffAt">>;

export const HOLDS_SERVICE: ReadonlySet<DomainServiceStatus> = new Set<DomainServiceStatus>(["awaiting_payment", "submitting", "in_progress", "review", "active"]);

export interface DomainServiceStore {
  /** Crea el pedido o devuelve el de la misma clave. `domain_taken` si otro pedido vivo del mismo tipo retiene el dominio. */
  insert(s: NewDomainService): Promise<{ service: DomainService; created: boolean }>;
  get(id: number): Promise<DomainService | null>;
  list(f?: { tenantId?: string; statuses?: DomainServiceStatus[] }): Promise<DomainService[]>;
  update(id: number, expectedVersion: number, patch: DomainServicePatch, now: number): Promise<DomainService | null>;
}

export class MemoryDomainServiceStore implements DomainServiceStore {
  rows: DomainService[] = [];
  async insert(s: NewDomainService) {
    const cur = this.rows.find((r) => r.tenantId === s.tenantId && r.orderKey === s.orderKey);
    if (cur) return { service: structuredClone(cur), created: false };
    if (this.rows.some((r) => r.kind === s.kind && r.domain === s.domain && r.simulated === s.simulated && HOLDS_SERVICE.has(r.status))) throw new DomainOrderError(409, "domain_taken", "Ya hay un pedido en curso para ese dominio.");
    const row: DomainService = { ...structuredClone(s), id: this.rows.length + 1, status: "awaiting_payment", paymentRef: null, paymentUrl: null, attemptedAt: null, detail: null, transferState: null, dns: null, expiresAt: null, autorenewOffAt: null, updatedAt: s.createdAt, version: 1 };
    this.rows.push(row);
    return { service: structuredClone(row), created: true };
  }
  async get(id: number) {
    const r = this.rows.find((x) => x.id === id);
    return r ? structuredClone(r) : null;
  }
  async list(f: { tenantId?: string; statuses?: DomainServiceStatus[] } = {}) {
    return this.rows.filter((r) => (!f.tenantId || r.tenantId === f.tenantId) && (!f.statuses || f.statuses.includes(r.status))).sort((a, b) => b.id - a.id).map((r) => structuredClone(r));
  }
  async update(id: number, expectedVersion: number, patch: DomainServicePatch, now: number) {
    const r = this.rows.find((x) => x.id === id);
    if (!r || r.version !== expectedVersion) return null;
    Object.assign(r, structuredClone(patch), { updatedAt: now, version: r.version + 1 });
    return structuredClone(r);
  }
}

/** El proveedor visto por estos pedidos. Las órdenes que gastan dinero nunca lanzan: lo no reconocido es `uncertain`. */
export interface ServicesProvider {
  legalForms(): Promise<LegalForm[]>;
  mailPriceCents(action: "create" | "renew"): Promise<number>;
  transferPriceCents(tld: SearchTld, action: "transfer" | "renew"): Promise<number>;
  balanceCents(): Promise<number>;
  isRegistered(domain: string): Promise<boolean>;
  /** ¿Está ya en nuestra cuenta del registrador? Lanza si no se puede saber. */
  inAccount(domain: string): Promise<boolean>;
  buyMail(domain: string): Promise<RegistrationOutcome>;
  /** Renueva 12 meses. GASTA DINERO: una sola vez. */
  renewMail(domain: string): Promise<RegistrationOutcome>;
  /** ¿Figura el alojamiento de correo en la cuenta? `null`: no se puede saber. */
  mailExists(domain: string): Promise<boolean | null>;
  mailboxes(domain: string): Promise<Mailbox[]>;
  createMailbox(domain: string, account: string, password: string): Promise<void>;
  /** Gestión del correo contratado (server/commerce/mailAdmin.ts). Lanza solo si no hay respuesta válida. */
  mailCall: MailCall;
  /** Servidores de correo asignados; `null` si no se pueden leer. */
  mailServers(domain: string): Promise<MxRecord[] | null>;
  /** MX de la zona cuando la gestiona Dinahosting; `null` si no la gestiona o no se entiende. */
  zoneMx(domain: string): Promise<MxRecord[] | null>;
  /** Sustituye SOLO los MX. */
  replaceMx(domain: string, current: MxRecord[], next: MxRecord[]): Promise<void>;
  startTransfer(domain: string, registrant: Registrant, nameservers: string[]): Promise<RegistrationOutcome>;
  /** `null`: no consta como traslado entrante en la cuenta. */
  transferState(domain: string): Promise<TransferState | null>;
  sendAuthcode(domain: string, code: string): Promise<void>;
  expiryOf(domain: string): Promise<number | null>;
  autorenewOff(domain: string): Promise<boolean>;
}

/** DNS público (lectura): no depende del proveedor. */
export interface PublicDns {
  nameservers(domain: string): Promise<string[]>;
  mx(domain: string): Promise<MxRecord[]>;
}

export interface DomainServicesDeps {
  modes: { mail: DomainPurchaseMode; transfer: DomainPurchaseMode };
  tenants: ReadonlySet<string>;
  mailPrice: { firstCents: number; renewCents: number } | null;
  transferPrices: SalePrices;
  store: DomainServiceStore | null;
  /** Un proveedor por tipo: el simulado y el real no se mezclan. */
  providers: { mail: ServicesProvider | null; transfer: ServicesProvider | null };
  payments: (simulated: boolean) => OrderPayments;
  dns: PublicDns;
  /** Pedidos de dominio: para saber qué dominios son suyos y para que un traslado terminado entre en renovaciones. */
  orders: DomainOrderStore | null;
  /** Dominios propios conectados con la titularidad verificada. */
  verifiedDomains: (tenantId: string) => Promise<string[]>;
  tenantExists: (tenantId: string) => Promise<boolean>;
  /** Historial de la gestión del correo. Sin él no se hacen cambios. */
  mailAudit?: MailAuditStore;
  /** Vista de la renovación vigente de cada servicio. */
  renewalsOf?: (services: DomainService[], tenantId: string) => Promise<Map<number, DomainServiceView["due"]>>;
  /** Tarea para el equipo operador. */
  alert?: (s: DomainService, reason: string) => Promise<void>;
  log?: (event: string, data: Record<string, unknown>) => void;
  now?: () => number;
}

const TLDS = ["es", "com", "net", "org"] as const;
/** `www.empresa.es` o `empresa.es` → `empresa.es`. Otros subdominios no sirven para el correo del dominio. */
export function apexOf(domain: string): string | null {
  const parts = domain.toLowerCase().replace(/\.$/, "").split(".");
  if (parts[0] === "www") parts.shift();
  if (parts.length === 2) return parts.join(".");
  return parts.length === 3 && ["com", "org", "nom"].includes(parts[1]!) && parts[2] === "es" ? parts.join(".") : null;
}

const mxKey = (r: MxRecord) => `${r.host}|${r.value.toLowerCase().replace(/\.$/, "")}|${r.priority}`;
export const sameMx = (a: MxRecord[], b: MxRecord[]) => a.map(mxKey).sort().join() === b.map(mxKey).sort().join();

export function createDomainServices(d: DomainServicesDeps) {
  const now = d.now ?? Date.now;
  const log = d.log ?? (() => undefined);
  const priced = (kind: DomainServiceKind) => (kind === "mail" ? !!d.mailPrice : Object.keys(d.transferPrices).length > 0);
  const configured = (kind: DomainServiceKind) => d.modes[kind] !== "off" && !!d.store && !!d.providers[kind] && priced(kind);
  const enabledFor = (kind: DomainServiceKind, tenantId: string) => configured(kind) && (d.tenants.has("*") || d.tenants.has(tenantId));
  const isSimulated = (kind: DomainServiceKind) => d.modes[kind] === "simulated";

  async function ready(kind: DomainServiceKind, tenantId: string) {
    if (!enabledFor(kind, tenantId)) throw new DomainOrderError(503, "not_enabled", kind === "mail" ? "El correo profesional todavía no está disponible." : "El traslado de dominios todavía no está disponible.");
    if (!(await d.tenantExists(tenantId))) throw new DomainOrderError(404, "not_found", "Empresa no encontrada");
    return { store: d.store!, provider: d.providers[kind]! };
  }
  const unavailable = () => new DomainOrderError(503, "provider_unavailable", "El proveedor no responde. Inténtalo de nuevo en unos minutos.");

  const view = (s: DomainService): DomainServiceView => ({
    id: s.id,
    kind: s.kind,
    domain: s.domain,
    status: s.status,
    simulated: s.simulated,
    amount: withVat(s.netCents),
    renewal: withVat(s.renewalNetCents),
    paymentUrl: s.status === "awaiting_payment" ? s.paymentUrl : null,
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    transferState: s.transferState,
    dns: s.dns,
    acceptance: s.acceptance,
  });

  /** Dominios de la empresa sobre los que se puede contratar correo: comprados aquí o conectados y verificados. */
  async function mailDomains(tenantId: string): Promise<string[]> {
    const bought = d.orders ? (await d.orders.list({ tenantId, statuses: ["registered"] })).filter((o) => o.simulated === isSimulated("mail")).map((o) => o.domain) : [];
    const connected = (await d.verifiedDomains(tenantId)).map(apexOf).filter((x): x is string => !!x);
    return Array.from(new Set([...bought, ...connected])).sort();
  }

  /** La versión que se envía tiene que ser la que se genera ahora: así se guarda exactamente lo que se vio. */
  function accepted(kind: DomainServiceKind, q: { first: MailQuote["first"]; renewal: MailQuote["renewal"] }, i: { termsVersion: string; locale: TermsLocale }): DomainAcceptance {
    const terms = domainTerms(kind, i.locale, q.first, q.renewal);
    if (terms.version !== i.termsVersion) throw new DomainOrderError(409, "terms_changed", "Las condiciones han cambiado. Vuelve a consultarlas antes de confirmar.");
    return { ...terms, acceptedAt: now() };
  }

  async function mailQuote(tenantId: string, domain: string, locale: TermsLocale = "es"): Promise<MailQuote> {
    const { provider } = await ready("mail", tenantId);
    if (!(await mailDomains(tenantId)).includes(domain)) throw new DomainOrderError(403, "domain_not_verified", "Solo se puede contratar correo para un dominio comprado aquí o conectado y verificado.");
    const [create, renew] = await Promise.all([provider.mailPriceCents("create"), provider.mailPriceCents("renew")]).catch(() => {
      throw unavailable();
    });
    const sale = d.mailPrice!;
    if (sale.firstCents < create || sale.renewCents < renew) {
      log("mail_price_below_cost", {});
      throw new DomainOrderError(409, "not_for_sale", "El correo profesional todavía no está a la venta.");
    }
    const currentMx = await d.dns.mx(domain).catch(() => {
      throw new DomainOrderError(503, "dns_unreadable", "No se han podido leer los DNS actuales del dominio.");
    });
    const first = withVat(sale.firstCents);
    const renewal = withVat(sale.renewCents);
    return { domain, first, renewal, terms: domainTerms("mail", locale, first, renewal), mailboxes: MAIL_PLAN.mailboxes, spaceGb: MAIL_PLAN.spaceGb, currentMx, simulated: isSimulated("mail") };
  }

  async function transferQuote(tenantId: string, input: string, locale: TermsLocale = "es"): Promise<TransferQuote> {
    const { provider } = await ready("transfer", tenantId);
    const wanted = parseSearchTerm(input);
    if ("error" in wanted || wanted.length !== 1) throw new DomainOrderError(400, "invalid_domain", "Indica un dominio completo, por ejemplo miempresa.es.");
    const { domain, tld } = wanted[0]!;
    const sale = d.transferPrices[tld];
    if (!sale) throw new DomainOrderError(409, "tld_not_for_sale", `Todavía no se trasladan dominios .${tld}.`);
    // Sin saber si ya está en la cuenta no se ofrece el traslado: se acabaría cobrando algo que no se puede hacer
    const [registered, transfer, renew, ours] = await Promise.all([provider.isRegistered(domain), provider.transferPriceCents(tld, "transfer"), provider.transferPriceCents(tld, "renew"), provider.inAccount(domain)]).catch(() => {
      throw unavailable();
    });
    if (!registered) throw new DomainOrderError(409, "not_registered", "Ese dominio no está registrado: puedes registrarlo desde el buscador.");
    if (sale.firstCents < transfer || sale.renewCents < renew) {
      log("transfer_price_below_cost", { tld });
      throw new DomainOrderError(409, "tld_not_for_sale", `Todavía no se trasladan dominios .${tld}.`);
    }
    if (ours || (d.orders && (await d.orders.list({ statuses: ["registered"] })).some((o) => o.domain === domain && o.simulated === isSimulated("transfer")))) throw new DomainOrderError(409, "already_ours", "Ese dominio ya se gestiona en Big Elephant.");
    const nameservers = await d.dns.nameservers(domain).catch(() => [] as string[]);
    // Sin los servidores actuales no se puede garantizar que se conserven
    if (nameservers.length < 2) throw new DomainOrderError(503, "dns_unreadable", "No se han podido leer los servidores DNS actuales del dominio.");
    const legalForms = await provider.legalForms().catch(() => [] as LegalForm[]);
    const first = withVat(sale.firstCents);
    const renewal = withVat(sale.renewCents);
    return { domain, tld, first, renewal, terms: domainTerms("transfer", locale, first, renewal), nameservers, approval: tld === "es" ? "redes" : "email", legalForms, simulated: isSimulated("transfer") };
  }

  const payment = (s: DomainService) => ({
    id: s.id,
    tenantId: s.tenantId,
    key: `${s.kind}:${s.orderKey}`,
    concept: s.kind === "mail" ? `Correo profesional para ${s.domain} (12 meses)` : `Traslado del dominio ${s.domain}`,
    netCents: s.netCents,
    billingRef: `domain:${s.kind}:${s.id}`,
    notice: s.kind === "mail" ? `Correo profesional de ${s.domain} durante 12 meses. Importe con IVA incluido.` : `Traslado de ${s.domain} a Big Elephant. Importe con IVA incluido. Después del pago te pediremos el código de autorización.`,
    requestedBy: s.requestedBy,
  });

  async function checkout(kind: DomainServiceKind, s: DomainService, returnUrl: string | null): Promise<DomainServiceView> {
    if (s.status !== "awaiting_payment" || s.paymentRef) return view(s);
    const pay = await d.payments(s.simulated).start(payment(s), returnUrl);
    return view((await d.store!.update(s.id, s.version, { paymentRef: pay.ref, paymentUrl: pay.url }, now())) ?? (await d.store!.get(s.id))!);
  }

  async function createMail(tenantId: string, i: { orderKey: string; domain: string; expectedTotalCents: number; termsVersion: string; locale: TermsLocale; requestedBy: string; returnUrl: string | null }) {
    const { store, provider } = await ready("mail", tenantId);
    const prior = (await store.list({ tenantId })).find((x) => x.orderKey === i.orderKey);
    if (prior) return checkout("mail", prior, i.returnUrl);
    const q = await mailQuote(tenantId, i.domain);
    if (q.first.totalCents !== i.expectedTotalCents) throw new DomainOrderError(409, "price_changed", "El precio ha cambiado. Vuelve a consultarlo antes de confirmar.");
    const acceptance = accepted("mail", q, i);
    await d.payments(q.simulated).precheck(tenantId);
    const cost = await provider.mailPriceCents("create");
    if ((await provider.balanceCents().catch(() => 0)) < providerDebit(cost)) throw new DomainOrderError(503, "provider_unavailable", "Ahora mismo no se puede contratar. Hemos avisado al equipo.");
    const { service } = await store.insert({ tenantId, orderKey: i.orderKey, kind: "mail", domain: i.domain, tld: i.domain.split(".").slice(1).join("."), simulated: q.simulated, registrant: null, netCents: q.first.netCents, renewalNetCents: q.renewal.netCents, providerCostCents: cost, nameservers: [], requestedBy: i.requestedBy, acceptance, createdAt: now() });
    return checkout("mail", service, i.returnUrl);
  }

  async function createTransfer(tenantId: string, i: { orderKey: string; domain: string; expectedTotalCents: number; termsVersion: string; locale: TermsLocale; registrant: Registrant; requestedBy: string; returnUrl: string | null }) {
    const { store, provider } = await ready("transfer", tenantId);
    const prior = (await store.list({ tenantId })).find((x) => x.orderKey === i.orderKey);
    if (prior) return checkout("transfer", prior, i.returnUrl);
    const q = await transferQuote(tenantId, i.domain);
    const bad = registrantProblems(i.registrant, q.tld as SearchTld);
    if (bad.length) throw new DomainOrderError(400, "invalid_registrant", "Revisa los datos del titular.", bad);
    if (q.first.totalCents !== i.expectedTotalCents) throw new DomainOrderError(409, "price_changed", "El precio ha cambiado. Vuelve a consultarlo antes de confirmar.");
    const acceptance = accepted("transfer", q, i);
    await d.payments(q.simulated).precheck(tenantId);
    const cost = await provider.transferPriceCents(q.tld as SearchTld, "transfer");
    if ((await provider.balanceCents().catch(() => 0)) < providerDebit(cost)) throw new DomainOrderError(503, "provider_unavailable", "Ahora mismo no se puede trasladar. Hemos avisado al equipo.");
    const { service } = await store.insert({ tenantId, orderKey: i.orderKey, kind: "transfer", domain: q.domain, tld: q.tld, simulated: q.simulated, registrant: i.registrant, netCents: q.first.netCents, renewalNetCents: q.renewal.netCents, providerCostCents: cost, nameservers: q.nameservers, requestedBy: i.requestedBy, acceptance, createdAt: now() });
    return checkout("transfer", service, i.returnUrl);
  }

  async function settle(s: DomainService, patch: DomainServicePatch): Promise<DomainService> {
    const next = await d.store!.update(s.id, s.version, patch, now());
    if (!next) return (await d.store!.get(s.id))!;
    if (next.status !== s.status && (next.status === "refund_required" || next.status === "review")) await d.alert?.(next, next.status).catch(() => log("domain_alert_failed", { service: next.id }));
    return next;
  }

  /** Correo creado: autorrenovación apagada y propuesta de MX (sin aplicar nada). */
  async function mailActive(s: DomainService): Promise<DomainService> {
    const provider = d.providers.mail!;
    const off = await provider.autorenewOff(s.domain).catch(() => false);
    const next = await settle(s, { status: "active", detail: null, expiresAt: oneYearAfter(now()), autorenewOffAt: off ? now() : null, dns: await proposeDns(s.domain) });
    await d.alert?.(next, off ? "mail_active" : "mail_autorenew_unverified").catch(() => log("domain_alert_failed", { service: next.id }));
    return next;
  }

  async function proposeDns(domain: string): Promise<MailDnsPlan> {
    const provider = d.providers.mail!;
    const next = await provider.mailServers(domain).catch(() => null);
    const zone = await provider.zoneMx(domain).catch(() => null);
    const current = zone ?? (await d.dns.mx(domain).catch(() => [] as MxRecord[]));
    if (!next || !next.length) return { state: "none", current, next: [] };
    if (sameMx(current, next)) return { state: "applied", current, next };
    return { state: zone ? "pending_confirmation" : "manual", current, next };
  }

  /** Traslado terminado: caducidad real, autorrenovación apagada y alta en «tus dominios», que ya avisa y cobra la renovación. */
  async function transferActive(s: DomainService): Promise<DomainService> {
    const provider = d.providers.transfer!;
    const expiresAt = await provider.expiryOf(s.domain).catch(() => null);
    // Sin caducidad confirmada no se puede gestionar la renovación: se reintenta
    if (expiresAt === null || !d.orders || !s.registrant) return settle(s, { transferState: "ACTIVE", detail: "expiry_unknown" });
    const off = await provider.autorenewOff(s.domain).catch(() => false);
    const { order } = await d.orders.insert({ tenantId: s.tenantId, orderKey: `transfer-${s.id}`, domain: s.domain, tld: s.tld as SearchTld, simulated: s.simulated, registrant: s.registrant, netCents: s.netCents, renewalNetCents: s.renewalNetCents, providerCostCents: s.providerCostCents, requestedBy: s.requestedBy, createdAt: now() });
    if (order.status !== "registered") await d.orders.update(order.id, order.version, { status: "registered", registeredAt: now(), expiresAt, expiryConfirmedAt: now(), paymentRef: s.paymentRef, ...(off ? { autorenewOffAt: now(), autorenewOffBy: "Big Elephant (API de Dinahosting)" } : {}) }, now());
    const next = await settle(s, { status: "active", transferState: "ACTIVE", detail: null, expiresAt, autorenewOffAt: off ? now() : null });
    await d.alert?.(next, off ? "transfer_active" : "transfer_autorenew_unverified").catch(() => log("domain_alert_failed", { service: next.id }));
    return next;
  }

  async function followTransfer(s: DomainService): Promise<DomainService> {
    const state = await d.providers.transfer!.transferState(s.domain).catch(() => undefined);
    if (state === undefined || state === null) return s;
    if (state === "ACTIVE") return transferActive(s);
    if (state === "FAILED" || state === "REJECTED" || state === "CANCELED" || state === "DELETED") return settle(s, { status: "refund_required", transferState: state, detail: "transfer_failed" });
    if (state === "BLOCKED" || state === "UNKNOWN") return settle(s, { status: "review", transferState: state, detail: "transfer_blocked" });
    return state === s.transferState && s.status === "in_progress" ? s : settle(s, { status: "in_progress", transferState: state, detail: null });
  }

  async function submit(s: DomainService): Promise<DomainService> {
    const provider = d.providers[s.kind]!;
    let nameservers = s.nameservers;
    if (s.kind === "transfer") {
      // Se vuelven a leer tras el pago: se conservan los que haya AHORA. Si no se leen, no se envía nada todavía
      nameservers = await d.dns.nameservers(s.domain).catch(() => [] as string[]);
      if (nameservers.length < 2) return s;
    }
    // Pagado pero sin saldo: se conserva el pedido y se tramita al recargar, sin volver a cobrar
    if ((await provider.balanceCents().catch(() => 0)) < providerDebit(s.providerCostCents)) return s.detail === "insufficient_balance" ? s : settle(s, { detail: "insufficient_balance" });
    // El cambio de estado es el cerrojo: solo quien lo consigue envía la orden
    const locked = await d.store!.update(s.id, s.version, { status: "submitting", attemptedAt: now() }, now());
    if (!locked) return (await d.store!.get(s.id))!;
    const send = locked.kind === "mail" ? provider.buyMail(locked.domain) : provider.startTransfer(locked.domain, locked.registrant!, nameservers);
    const outcome = await send.catch((): RegistrationOutcome => "uncertain");
    log("domain_service_outcome", { service: locked.id, kind: locked.kind, outcome });
    if (outcome === "rejected") return settle(locked, { status: "refund_required", detail: "provider_rejected" });
    if (outcome === "uncertain") return settle(locked, { status: "review", detail: "provider_uncertain" });
    if (locked.kind === "transfer") return followTransfer(await settle(locked, { status: "in_progress", transferState: "WAIT_INIT" }));
    return outcome === "success" ? mailActive(locked) : settle(locked, { status: "review", detail: "provider_pending" });
  }

  async function advance(s: DomainService): Promise<DomainService> {
    if (!configured(s.kind) || s.simulated !== isSimulated(s.kind)) return s;
    if (s.status === "awaiting_payment" || (s.status === "cancelled" && s.paymentRef)) {
      const state = await d.payments(s.simulated).state(s);
      if (state === "paid") return s.status === "cancelled" ? settle(s, { status: "refund_required", detail: "paid_after_cancel" }) : submit(s);
      if (s.status === "awaiting_payment" && (state === "expired" || now() - s.createdAt > PAYMENT_TTL_MS)) return settle(s, { status: "cancelled", detail: "payment_expired" });
      return s;
    }
    if (s.status === "submitting" && now() - (s.attemptedAt ?? s.updatedAt) > ATTEMPT_TIMEOUT_MS) return settle(s, { status: "review", detail: "provider_no_answer" });
    if (s.kind === "transfer" && (s.status === "in_progress" || s.status === "review")) return followTransfer(s);
    if (s.kind === "mail" && s.status === "review") return (await d.providers.mail!.mailExists(s.domain).catch(() => null)) === true ? mailActive(s) : s;
    return s;
  }

  async function mine(tenantId: string, id: number): Promise<DomainService> {
    const s = d.store ? await d.store.get(id) : null;
    if (!s || s.tenantId !== tenantId) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
    return s;
  }
  async function activeMail(tenantId: string, id: number) {
    const s = await mine(tenantId, id);
    const { provider } = await ready("mail", tenantId);
    if (s.kind !== "mail" || s.status !== "active") throw new DomainOrderError(409, "invalid_state", "El correo de este dominio todavía no está activo.");
    return { s, provider };
  }

  const mailAdmin = createMailAdmin({
    resolve: async (tenantId, id) => {
      const { s, provider } = await activeMail(tenantId, id);
      return { domain: s.domain, call: (command, params) => provider.mailCall(command, params), dnsManaged: async () => (await provider.zoneMx(s.domain)) !== null };
    },
    audit: d.mailAudit ?? { start: async () => { throw new DomainOrderError(503, "not_enabled", "La gestión del correo aún no está disponible."); }, finish: async () => undefined, list: async () => [] },
    log,
    now,
  });

  return {
    mailView: mailAdmin.view,
    mailAction: mailAdmin.act,
    mailQuote,
    transferQuote,
    createMail,
    createTransfer,
    async state(tenantId: string): Promise<DomainServicesState> {
      const mail = enabledFor("mail", tenantId);
      const transfer = enabledFor("transfer", tenantId);
      const rows = d.store ? await d.store.list({ tenantId }) : [];
      const due = await d.renewalsOf?.(rows, tenantId);
      const orders = rows.map((s) => ({ ...view(s), due: due?.get(s.id) ?? null }));
      return {
        mail: { enabled: mail, simulated: isSimulated("mail"), price: mail ? { first: withVat(d.mailPrice!.firstCents), renewal: withVat(d.mailPrice!.renewCents) } : null, domains: mail ? await mailDomains(tenantId) : [] },
        transfer: { enabled: transfer, simulated: isSimulated("transfer"), prices: transfer ? TLDS.flatMap((tld) => { const p = d.transferPrices[tld]; return p ? [{ tld, first: withVat(p.firstCents), renewal: withVat(p.renewCents) }] : []; }) : [] },
        orders,
      };
    },
    async refresh(tenantId: string, id: number) {
      return view(await advance(await mine(tenantId, id)));
    },
    async cancel(tenantId: string, id: number) {
      let s = await advance(await mine(tenantId, id));
      if (s.status !== "awaiting_payment" || (await d.payments(s.simulated).state(s)) === "paid") throw new DomainOrderError(409, "invalid_state", "Este pedido ya no se puede cancelar.");
      s = await settle(s, { status: "cancelled", detail: "cancelled_by_company" });
      return view(s);
    },
    async simulatePayment(tenantId: string, id: number) {
      let s = await mine(tenantId, id);
      if (!s.simulated || !isSimulated(s.kind)) throw new DomainOrderError(404, "not_found", "Pedido no encontrado");
      if (s.status !== "awaiting_payment") return view(s);
      s = (await d.store!.update(s.id, s.version, { paymentRef: `sim:paid:${s.id}` }, now())) ?? (await mine(tenantId, id));
      return view(await advance(s));
    },
    /** El código se entrega al proveedor y se olvida. */
    async sendAuthcode(tenantId: string, id: number, code: string) {
      const s = await mine(tenantId, id);
      const { provider } = await ready("transfer", tenantId);
      if (s.kind !== "transfer" || s.status !== "in_progress" || !s.transferState || !TRANSFER_NEEDS_CODE.has(s.transferState)) throw new DomainOrderError(409, "invalid_state", "Ahora mismo no hace falta el código de autorización.");
      if (!AUTHCODE.test(code)) throw new DomainOrderError(400, "invalid_authcode", "Revisa el código de autorización.");
      await provider.sendAuthcode(s.domain, code).catch(() => {
        throw new DomainOrderError(503, "provider_unavailable", "No se ha podido enviar el código. Inténtalo de nuevo en unos minutos.");
      });
      return view(await followTransfer(s));
    },
    /** Aplica los MX propuestos. Exige confirmar exactamente lo que se mostró y solo con la zona en Dinahosting. */
    async applyDns(tenantId: string, id: number, confirmed: MxRecord[]) {
      const { s, provider } = await activeMail(tenantId, id);
      const plan = await proposeDns(s.domain);
      if (plan.state === "applied") return view(await settle(s, { dns: plan }));
      if (plan.state !== "pending_confirmation") throw new DomainOrderError(409, "dns_manual", "Estos registros hay que ponerlos a mano en tu proveedor de DNS.");
      if (!sameMx(plan.next, confirmed)) throw new DomainOrderError(409, "dns_changed", "La propuesta ha cambiado. Revísala antes de confirmar.");
      await provider.replaceMx(s.domain, plan.current, plan.next).catch(() => {
        throw new DomainOrderError(503, "provider_unavailable", "No se han podido cambiar los DNS. Comprueba su estado antes de repetir.");
      });
      return view(await settle(s, { dns: { ...plan, state: "applied" } }));
    },
    async mailboxes(tenantId: string, id: number): Promise<{ mailboxes: Mailbox[]; limit: number }> {
      const { s, provider } = await activeMail(tenantId, id);
      const mailboxes = await provider.mailboxes(s.domain).catch(() => {
        throw unavailable();
      });
      return { mailboxes, limit: MAIL_PLAN.mailboxes };
    },
    async createMailbox(tenantId: string, id: number, account: string, password: string) {
      const { s, provider } = await activeMail(tenantId, id);
      const name = account.trim().toLowerCase();
      if (!MAILBOX_ACCOUNT.test(name)) throw new DomainOrderError(400, "invalid_account", "El nombre del buzón admite letras, números, punto, guion y guion bajo.");
      if (mailboxPasswordProblem(password, name)) throw new DomainOrderError(400, "invalid_password", "La contraseña no cumple los requisitos.");
      const current = await provider.mailboxes(s.domain).catch(() => {
        throw unavailable();
      });
      if (current.some((m) => m.account.toLowerCase() === name)) throw new DomainOrderError(409, "mailbox_exists", "Ese buzón ya existe.");
      if (current.length >= MAIL_PLAN.mailboxes) throw new DomainOrderError(409, "mailbox_limit", `El plan incluye ${MAIL_PLAN.mailboxes} buzones.`);
      await provider.createMailbox(s.domain, name, password).catch(() => {
        throw new DomainOrderError(503, "provider_unavailable", "No se ha podido crear el buzón. Comprueba la lista antes de repetir.");
      });
      return { account: name };
    },
    async sweep(): Promise<void> {
      if (!d.store) return;
      for (const s of await d.store.list({ statuses: ["awaiting_payment", "submitting", "in_progress", "review"] })) {
        try {
          await advance(s);
        } catch (e) {
          log("domain_service_advance_failed", { service: s.id, error: e instanceof Error ? e.name : "error" });
        }
      }
    },
    operatorList: async () => (d.store ? (await d.store.list()).map((s) => ({ ...view(s), tenantId: s.tenantId, holder: s.registrant ? holderName(s.registrant) : null, detail: s.detail, providerCostCents: s.providerCostCents })) : []),
  };
}

export type DomainServices = ReturnType<typeof createDomainServices>;

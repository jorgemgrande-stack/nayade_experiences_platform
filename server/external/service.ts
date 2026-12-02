/**
 * Contratación, aceptación y cobro recurrente de servicios de clientes externos (tecnología propia, fuera de Elephant
 * Core). Reutiliza el CRM (empresas, contratos y versiones) y Stripe Billing (Customer por empresa, Checkout, suscripción
 * y webhooks); nunca aprovisiona tenants, bases de datos, dominios ni licencias.
 *
 *   contrato (CRM) → aceptación digital con evidencias → autorización del método de pago SIN cargo (Checkout setup)
 *   → suscripción de Stripe sin cargo hasta el primer vencimiento (día 1, Europe/Madrid) → Stripe cobra cada mes
 *
 * Reglas:
 *  - Aceptar el contrato y autorizar el método de pago son pasos distintos (la autorización exige la aceptación).
 *  - Importe, IVA y calendario salen del contrato; nunca del navegador ni del cliente.
 *  - Un cargo ordinario por periodo: lo emite Stripe (una suscripción por contrato, clave de idempotencia por contrato).
 *    Elephant nunca crea cargos sueltos; los reintentos son los de Stripe.
 *  - Si el método de pago llega después del primer vencimiento, no se cobra con retroactividad: queda pendiente de
 *    decisión, y la decisión (nueva fecha) se registra en el contrato.
 *  - Impago: estado «pago pendiente» del día 1 al 5 y, cumplido el margen, alerta administrativa una sola vez por
 *    factura. Nunca se detiene la infraestructura del cliente.
 */
import crypto from "node:crypto";
import { opsLog } from "../_core/ops/log";
import { recordFailure } from "../_core/ops/failureAlerts";
import type { CrmService } from "../crm/service";
import type { CrmStore } from "../crm/store";
import type { StripeMode } from "../stripe/config";
import type { GwCharge, GwInvoice, GwSubscription, StripeGateway } from "../stripe/gateway";
import type { StripeStore } from "../stripe/store";
import { billingTerms, eur, renderContract, sha256, taxCents } from "./document";
import { contractView } from "./presentation";
import { chargeInstant, graceEnd, localDate, periodLabel } from "./schedule";
import { adjustmentCents, adjustmentProblem, cadence, cleanAdjustment, endOfTerm, isMonthly, recurrenceOf, type Adjustment, type IntervalChoice } from "./cadence";
import { NO_DUPLICATE_PLAN_EVENT, requireNoDuplicatePlan, type NoDuplicatePlanConfirmation } from "./duplicatePlan";
import type { ExternalStore } from "./store";
import { ExternalError, type ContractAcceptance, type ExternalStatus, type ExternalSubscription } from "./types";

export interface ExternalUrls {
  /** Página pública de aceptación (https); se le añade `?token=…`. */
  acceptance: string;
  /** Vuelta de Stripe tras autorizar el método de pago. */
  setupSuccess: string;
  setupCancel: string;
  /** Vuelta desde el portal de facturación. */
  portalReturn: string;
}

export interface ExternalDeps {
  store: ExternalStore;
  crm: Pick<CrmService, "createContract" | "updateContract" | "setContractStatus" | "log">;
  crmStore: Pick<CrmStore, "get" | "list">;
  stripeStore?: Pick<StripeStore, "customerByCompany" | "linkCustomer">;
  gateway?: StripeGateway;
  mode: StripeMode;
  namespace: string;
  urls: ExternalUrls;
  /** Sal para seudonimizar la IP del firmante (sin ella no se guarda la IP). */
  ipSalt?: string;
  /**
   * Cobros REALES de servicios externos (CP_EXTERNAL_LIVE_ENABLED=1, interruptor protegido). En modo live, sin él no se
   * abre la autorización del método de pago ni se crea ninguna suscripción: nunca se cobra de verdad por accidente.
   */
  liveEnabled?: boolean;
  /**
   * Correo de plataforma (server/mail): invitación al representante con su enlace y aviso interno de la aceptación. Sin
   * él, el enlace se entrega solo al operador. Lo que llega de verdad lo decide la política de correo del entorno.
   */
  mail?: ExternalMail;
  now?: () => number;
}

export interface ContractInvitation {
  companyName: string;
  serviceName: string;
  signerName: string;
  url: string;
  expiresAt: number;
  amountCents: number;
  taxRateBp: number;
  currency: string;
  firstChargeAt: number;
  /** Periodicidad si no es mensual («trimestral», «anual»). */
  period?: string;
}
/** Correo al firmante tras aceptar: enlace para autorizar el método de pago (sin cargo). */
export interface PaymentSetupMail {
  companyName: string;
  serviceName: string;
  signerName: string;
  contractReference: string;
  url: string;
  expiresAt: number;
  amountCents: number;
  taxRateBp: number;
  currency: string;
  firstChargeAt: number;
  period?: string;
}
export interface ExternalMail {
  /** Estado actual de un mensaje de la bandeja (entregado, rebotado…). */
  status?(outboxId: number): Promise<{ status: string; reason: string | null } | null>;
  /** Encola la invitación (idempotente por clave). `status`: el de la bandeja de salida (queued, suppressed…). */
  invite(to: string, idempotencyKey: string, i: ContractInvitation): Promise<{ status: string; reason: string | null; duplicate: boolean; id?: number | null }>;
  /** Aviso interno al equipo (sin enlaces con token). */
  opsNotice?(key: string, title: string, lines: string[]): Promise<void>;
  /** Enlace de autorización del método de pago al firmante (idempotente por clave). */
  paymentSetup?(to: string, idempotencyKey: string, i: PaymentSetupMail): Promise<{ status: string; reason: string | null; duplicate: boolean; id?: number | null }>;
  /** Servicio contratado: suscripción creada y programada tras la confirmación de Stripe (idempotente por clave). */
  scheduled?(to: string, idempotencyKey: string, i: ScheduledMail): Promise<{ status: string; reason: string | null; duplicate: boolean; id?: number | null }>;
  /** Modificación CONFIRMADA del servicio (plantilla external.changed) al firmante (idempotente por clave). */
  changed?(to: string, idempotencyKey: string, i: ChangedMail): Promise<{ status: string; reason: string | null; duplicate: boolean; id?: number | null }>;
}
/**
 * Modificaciones confirmadas de un servicio externo que se comunican (external.changed y admin.external_changed):
 *  - `first_charge`: decisión registrada sobre la primera mensualidad (nueva fecha de primer cargo; pasa de «pendiente de
 *    decisión» a «programado»);
 *  - `contract_version`: aceptación de una versión del contrato posterior a otra ya aceptada.
 * Nunca hay cambios de importe: el producto no los permite.
 */
export type ExternalChangeKind = "first_charge" | "contract_version";
export interface ChangedMail {
  signerName: string | null;
  companyName: string;
  serviceName: string;
  amountCents: number;
  taxRateBp: number;
  currency: string;
  /** Primer cargo vigente tras el cambio. */
  effectiveAt: number;
  change: ExternalChangeKind;
  contractVersion: number | null;
}
export interface ScheduledMail {
  signerName: string | null;
  companyName: string;
  serviceName: string;
  amountCents: number;
  taxRateBp: number;
  currency: string;
  firstChargeAt: number;
  acceptedAt: number | null;
  authorizedAt: number | null;
  period?: string;
}

export interface CreateExternalInput extends NoDuplicatePlanConfirmation {
  companyId: number;
  service: { key: string; name: string };
  amountCents: number;
  currency?: string;
  taxRateBp: number;
  /** Día de cobro (1–28) y primer vencimiento «AAAA-MM-DD» (debe caer en ese día). */
  billingDay?: number;
  firstChargeDate: string;
  billingHour?: number;
  timezone?: string;
  graceDays?: number;
  externalRef?: string | null;
  /** Condiciones del servicio (alcance, soporte, duración, baja…). */
  conditions: string;
  noticeDays?: number;
  /** SOLO PRUEBAS: reloj de prueba de Stripe para el Customer (validación en sandbox). */
  testClock?: { frozenTime: number };
  /** Guardar como borrador: no se envía nada al cliente hasta pedir la aceptación. */
  draft?: boolean;
  /** Periodicidad (mensual por defecto), duración fija en periodos (null: indefinida) y ajuste comercial autorizado. */
  interval?: IntervalChoice;
  durationPeriods?: number | null;
  adjustment?: Adjustment | null;
}

const KEY_RE = /^[a-z0-9][a-z0-9-]{1,48}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TOKEN_TTL_MS = 14 * 86_400_000;
const SETUP_TTL_MS = 23 * 3600_000;
/** Vigencia del enlace de continuación tras la aceptación (abre solo la autorización del método de pago). */
const CONTINUE_TTL_MS = 30 * 86_400_000;
const LIVE_STATES: ExternalStatus[] = ["draft", "awaiting_acceptance", "awaiting_payment_method", "scheduled", "active", "past_due", "needs_decision"];
const ymd = (at: number, tz: string) => {
  const d = localDate(at, tz);
  return `${d.day}/${d.month}/${d.year}`;
};
/** Estados con suscripción en Stripe (hay periodo pagado o programado que respetar en una baja). */
const CHARGING_STATES: ExternalStatus[] = ["scheduled", "active", "past_due", "needs_decision"];

export class ExternalService {
  private now: () => number;
  constructor(private d: ExternalDeps) {
    this.now = d.now ?? Date.now;
  }

  private async must(id: number) {
    const x = await this.d.store.get(id);
    if (!x) throw new ExternalError("not_found", "Contratación externa no encontrada");
    return x;
  }
  private async contractOf(x: ExternalSubscription) {
    const c = await this.d.crmStore.get("contracts", x.contractId);
    if (!c) throw new ExternalError("not_found", "Contrato no encontrado");
    return c;
  }
  private stripe() {
    if (this.d.mode === "live" && !this.d.liveEnabled) throw new ExternalError("unavailable", "Los cobros reales de servicios externos no están activados en este entorno (requiere autorización: CP_EXTERNAL_LIVE_ENABLED)");
    const g = this.d.gateway;
    if (!g || !this.d.stripeStore || !g.createSetupSession || !g.createServiceSubscription || !g.ensureServiceProduct || !g.ensureTaxRate || !g.setDefaultPaymentMethod || !g.setupSession)
      throw new ExternalError("unavailable", "Stripe no está configurado en este entorno");
    return { g: g as Required<StripeGateway>, store: this.d.stripeStore };
  }

  /** Documento del contrato en su versión actual (y su huella). */
  async document(x: ExternalSubscription) {
    const contract = await this.contractOf(x);
    const company = await this.d.crmStore.get("companies", x.companyId);
    if (!company) throw new ExternalError("not_found", "Empresa no encontrada");
    const text = renderContract({ contract, company, external: x });
    return { text, sha256: sha256(text), version: contract.version, contract, company };
  }

  // ── 1. Contratación ────────────────────────────────────────────────────────

  /** Valida y calcula las condiciones de una contratación (alta o edición del borrador). */
  private terms(input: Omit<CreateExternalInput, "companyId" | "testClock" | "draft">, actor: string, canAuthorize: boolean) {
    if (!KEY_RE.test(input.service.key ?? "")) throw new ExternalError("invalid_input", "Clave de servicio no válida (minúsculas, números y guiones)");
    const name = String(input.service.name ?? "").trim();
    if (name.length < 3 || name.length > 160) throw new ExternalError("invalid_input", "Nombre del servicio no válido");
    if (!Number.isInteger(input.amountCents) || input.amountCents < 100 || input.amountCents > 10_000_000) throw new ExternalError("invalid_input", "Importe no válido");
    if (!Number.isInteger(input.taxRateBp) || input.taxRateBp < 0 || input.taxRateBp > 3000) throw new ExternalError("invalid_input", "IVA no válido");
    if (input.interval !== undefined && !["month", "quarter", "year"].includes(input.interval)) throw new ExternalError("invalid_input", "Periodicidad no válida");
    const recurrence = recurrenceOf(input.interval);
    const billingDay = input.billingDay ?? 1;
    if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 28) throw new ExternalError("invalid_input", "El día de cobro debe estar entre el 1 y el 28");
    const billingHour = input.billingHour ?? 8;
    if (!Number.isInteger(billingHour) || billingHour < 1 || billingHour > 20) throw new ExternalError("invalid_input", "Hora de cobro no válida");
    const timezone = input.timezone ?? "Europe/Madrid";
    const graceDays = input.graceDays ?? 5;
    if (!Number.isInteger(graceDays) || graceDays < 1 || graceDays > 15) throw new ExternalError("invalid_input", "Margen de pago no válido");
    let firstChargeAt: number;
    try {
      firstChargeAt = chargeInstant(input.firstChargeDate, billingHour, timezone);
    } catch {
      throw new ExternalError("invalid_input", "Primer vencimiento no válido (AAAA-MM-DD)");
    }
    if (localDate(firstChargeAt, timezone).day !== billingDay) throw new ExternalError("invalid_input", `El primer vencimiento debe caer en el día de cobro (${billingDay})`);
    if (firstChargeAt <= this.now()) throw new ExternalError("invalid_input", "El primer vencimiento ya ha pasado");
    const conditions = String(input.conditions ?? "").trim();
    if (conditions.length < 20) throw new ExternalError("invalid_input", "Indica las condiciones del servicio");
    const durationPeriods = input.durationPeriods ?? null;
    if (durationPeriods !== null && (!Number.isInteger(durationPeriods) || durationPeriods < 1 || durationPeriods > 120)) throw new ExternalError("invalid_input", "La duración debe estar entre 1 y 120 periodos");
    // Descuento o recargo comercial: solo lo autoriza quien aprueba contrataciones, y queda en el contrato
    const adj = input.adjustment ?? null;
    if (adj && !canAuthorize) throw new ExternalError("forbidden", "Un descuento o recargo comercial requiere la autorización de un administrador (orders:approve)");
    const problem = adjustmentProblem(input.amountCents, adj);
    if (problem) throw new ExternalError("invalid_input", problem);
    const amountCents = input.amountCents + adjustmentCents(input.amountCents, adj);
    if (amountCents < 100 || amountCents > 10_000_000) throw new ExternalError("invalid_input", "La cuota resultante no es válida");
    return {
      serviceName: name,
      amountCents,
      baseAmountCents: adj ? input.amountCents : null,
      adjustment: adj ? cleanAdjustment(adj, actor) : null,
      currency: (input.currency ?? "EUR").toUpperCase(),
      taxRateBp: input.taxRateBp,
      ...recurrence,
      durationPeriods,
      endsAt: durationPeriods ? endOfTerm(firstChargeAt, durationPeriods, recurrence, billingHour, timezone) : null,
      billingDay,
      billingHour,
      timezone,
      graceDays,
      firstChargeAt,
      conditions,
    };
  }

  /** Datos del contrato del CRM para unas condiciones (las económicas también van en el texto y en su versión). */
  private contractInput(t: ReturnType<ExternalService["terms"]>, noticeDays?: number) {
    return {
      amountCents: t.amountCents,
      currency: t.currency,
      billingInterval: t.interval,
      startDate: t.firstChargeAt,
      autoRenew: t.durationPeriods === null,
      ...(noticeDays !== undefined ? { noticeDays } : {}),
      conditions: [...billingTerms(t), "", t.conditions].join("\n"),
    };
  }

  async create(input: CreateExternalInput, actor: string, opts: { canAuthorize?: boolean } = {}): Promise<ExternalSubscription> {
    const company = await this.d.crmStore.get("companies", input.companyId);
    if (!company) throw new ExternalError("not_found", "Empresa no encontrada");
    // Un cliente de la plataforma Elephant no se factura como externo (lo haría dos veces), salvo confirmación expresa
    // del operador de que el servicio no duplica el plan (decisión de Dirección 01/12; sin ella sigue siendo 409)
    const confirmed = requireNoDuplicatePlan(company, input);
    const terms = this.terms(input, actor, opts.canAuthorize === true);
    // Sin duplicados: una contratación viva por empresa y servicio
    const dup = (await this.d.store.list({ companyId: company.id })).find((x) => x.serviceKey === input.service.key && LIVE_STATES.includes(x.status));
    if (dup) throw new ExternalError("conflict", `La empresa ya tiene una contratación viva de «${dup.serviceName}» (#${dup.id})`);

    const contract = await this.d.crm.createContract({ companyId: company.id, ...this.contractInput(terms, input.noticeDays) }, actor);
    let testClockId: string | null = null;
    if (input.testClock) {
      if (this.d.mode !== "test" || !this.d.gateway?.createTestClock) throw new ExternalError("invalid_state", "Los relojes de prueba solo existen en el sandbox de Stripe");
      testClockId = (await this.d.gateway.createTestClock(Math.floor(input.testClock.frozenTime / 1000), `Elephant ${company.name} ${input.service.key}`)).id;
    }
    const now = this.now();
    const { conditions: _conditions, ...row } = terms;
    const x = await this.d.store.insert({
      contractId: contract.id,
      companyId: company.id,
      serviceKey: input.service.key,
      ...row,
      externalRef: input.externalRef?.trim() || null,
      status: input.draft ? "draft" : "awaiting_acceptance",
      stripeCustomerId: null,
      stripeSetupSessionId: null,
      stripePaymentMethodId: null,
      stripeSubscriptionId: null,
      stripeTestClockId: testClockId,
      lastInvoiceId: null,
      lastInvoiceStatus: null,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      graceUntil: null,
      decisionReason: null,
      createdBy: actor,
      createdAt: now,
    });
    await this.d.store.event({ externalId: x.id, kind: "created", ref: null, detail: { contractId: contract.id, amountCents: x.amountCents, taxRateBp: x.taxRateBp, firstChargeAt: x.firstChargeAt, ...this.extraDetail(x), ...(input.draft ? { draft: true } : {}), ...(confirmed ? { tenantId: confirmed.tenantId, noDuplicatePlanConfirmed: true } : {}) }, actor, at: now });
    if (confirmed) {
      await this.d.store.event({ externalId: x.id, kind: NO_DUPLICATE_PLAN_EVENT, ref: null, detail: { tenantId: confirmed.tenantId, reason: confirmed.reason }, actor, at: now });
      await this.d.crm.log("company", company.id, "note", `Servicio externo ${x.serviceName} (#${x.id}) contratado sobre una empresa con plataforma «${confirmed.tenantId}». El operador confirma que no duplica el plan ni los módulos contratados: ${confirmed.reason}`, actor);
    }
    if (x.adjustment) await this.d.store.event({ externalId: x.id, kind: "adjustment_authorized", ref: `v${contract.version}`, detail: { ...x.adjustment, baseAmountCents: x.baseAmountCents, amountCents: x.amountCents }, actor, at: now });
    const c = cadence(x);
    await this.d.crm.log("contract", contract.id, "note", `Servicio externo ${x.serviceName}: ${x.amountCents / 100} ${x.currency} + IVA ${x.taxRateBp / 100} %, cobro ${c.adj} el día ${x.billingDay}. Sin aprovisionamiento en Elephant Core`, actor);
    return x;
  }

  /** Periodicidad, duración y ajuste (solo si no son los de siempre), para el historial. */
  private extraDetail(x: ExternalSubscription) {
    return {
      ...(isMonthly(x) ? {} : { interval: x.interval, intervalCount: x.intervalCount }),
      ...(x.durationPeriods ? { durationPeriods: x.durationPeriods, endsAt: x.endsAt } : {}),
      ...(x.adjustment ? { baseAmountCents: x.baseAmountCents } : {}),
    };
  }

  /** Edición de un borrador: nuevas condiciones (y nueva versión del contrato, que sigue en borrador). */
  async updateDraft(id: number, input: Omit<CreateExternalInput, "companyId" | "testClock" | "draft">, actor: string, opts: { canAuthorize?: boolean } = {}): Promise<ExternalSubscription> {
    const x = await this.must(id);
    if (x.status !== "draft") throw new ExternalError("invalid_state", "Solo se edita una contratación en borrador");
    // Sin el campo, el ajuste vigente se conserva (quien no puede autorizar no lo borra sin querer); null lo quita
    if (input.adjustment === undefined) input = { ...input, adjustment: x.adjustment ? { type: x.adjustment.type, mode: x.adjustment.mode, value: x.adjustment.value, reason: x.adjustment.reason } : null };
    // Un ajuste ya autorizado se puede conservar tal cual sin volver a autorizarlo
    const same = !!input.adjustment && !!x.adjustment && JSON.stringify(cleanAdjustment(input.adjustment, "")) === JSON.stringify(cleanAdjustment(x.adjustment, "")) && input.amountCents === x.baseAmountCents;
    const terms = this.terms(input, same ? (x.adjustment!.authorizedBy ?? actor) : actor, opts.canAuthorize === true || same);
    if (input.service.key !== x.serviceKey) {
      const dup = (await this.d.store.list({ companyId: x.companyId })).find((o) => o.id !== x.id && o.serviceKey === input.service.key && LIVE_STATES.includes(o.status));
      if (dup) throw new ExternalError("conflict", `La empresa ya tiene una contratación viva de «${dup.serviceName}» (#${dup.id})`);
    }
    const contract = await this.d.crm.updateContract(x.contractId, { ...this.contractInput(terms, input.noticeDays), reason: "Edición del borrador del servicio externo" }, actor);
    const now = this.now();
    const { conditions: _conditions, ...row } = terms;
    const cur = await this.d.store.update(x.id, x.version, { ...row, serviceKey: input.service.key, externalRef: input.externalRef?.trim() || null }, now);
    await this.d.store.event({ externalId: x.id, kind: "draft_updated", ref: `v${contract.version}`, detail: { amountCents: cur.amountCents, taxRateBp: cur.taxRateBp, firstChargeAt: cur.firstChargeAt, ...this.extraDetail(cur) }, actor, at: now });
    if (cur.adjustment && !same) await this.d.store.event({ externalId: x.id, kind: "adjustment_authorized", ref: `v${contract.version}`, detail: { ...cur.adjustment, baseAmountCents: cur.baseAmountCents, amountCents: cur.amountCents }, actor, at: now });
    return cur;
  }

  /** Cancelación antes de Stripe (borrador, aceptación o autorización pendientes): sin cargos que deshacer. */
  async cancel(id: number, reason: string, actor: string): Promise<ExternalSubscription> {
    const x = await this.must(id);
    if (!["draft", "awaiting_acceptance", "awaiting_payment_method"].includes(x.status))
      throw new ExternalError("invalid_state", x.status === "canceled" ? "La contratación ya está cancelada" : "La suscripción ya está en Stripe: pide la baja asistida (al final del periodo pagado, sin reembolso) en lugar de cancelarla");
    const why = String(reason ?? "").trim();
    if (why.length < 5 || why.length > 300) throw new ExternalError("invalid_input", "Indica el motivo de la cancelación (5 a 300 caracteres)");
    for (const a of await this.d.store.acceptances(x.contractId)) if (a.status === "pending") await this.d.store.setAcceptanceStatus(a.id, "revoked");
    await this.d.crm.setContractStatus(x.contractId, "cancelled", actor).catch(() => opsLog("warn", "External", "contract_cancel_skipped", { externalId: x.id }));
    const now = this.now();
    const cur = await this.d.store.update(x.id, x.version, { status: "canceled", decisionReason: why }, now);
    await this.d.store.event({ externalId: x.id, kind: "canceled", ref: null, detail: { from: x.status, reason: why }, actor, at: now });
    await this.d.crm.log("contract", x.contractId, "note", `Servicio externo ${x.serviceName} cancelado antes de cobrar: ${why}`, actor);
    return cur;
  }

  /**
   * BAJA ASISTIDA de una contratación que ya cobra en Stripe (decisión de Dirección 01/12, P2): se programa al final
   * del periodo pagado (`cancel_at_period_end`, sin prorrateo), sin reembolso ni abono automáticos. La cancelación
   * efectiva la confirma el webhook (`customer.subscription.deleted` → `handleSubscription`). Idempotente: repetirla no
   * vuelve a registrar nada. No toca el contrato del CRM hasta que Stripe confirma el fin.
   */
  async requestCancellation(id: number, reason: string, actor: string): Promise<{ external: ExternalSubscription; effectiveAt: number | null; repeated: boolean }> {
    const x = await this.must(id);
    if (x.status === "canceled") throw new ExternalError("invalid_state", "La contratación ya está cancelada");
    if (!x.stripeSubscriptionId || !CHARGING_STATES.includes(x.status)) throw new ExternalError("invalid_state", "La contratación todavía no cobra en Stripe: cancélala directamente (no hay periodo pagado que respetar)");
    const why = String(reason ?? "").trim();
    if (why.length < 5 || why.length > 300) throw new ExternalError("invalid_input", "Indica el motivo de la baja (5 a 300 caracteres)");
    const g = this.d.gateway;
    if (!g?.setCancelAtPeriodEnd) throw new ExternalError("unavailable", "Stripe no está disponible en este entorno: la baja al final del periodo no se puede programar");
    const sub = await g.setCancelAtPeriodEnd(x.stripeSubscriptionId, true, `ext-cancel-${this.d.namespace}-${x.id}`, { noProration: true });
    const effectiveAt = sub.cancelAt ? sub.cancelAt * 1000 : sub.currentPeriodEnd ? sub.currentPeriodEnd * 1000 : null;
    const now = this.now();
    const { created } = await this.d.store.event({ externalId: x.id, kind: "cancellation_requested", ref: `cancel:${x.stripeSubscriptionId}`, detail: { reason: why, effectiveAt, refund: false, proration: false }, actor, at: now });
    if (created) {
      await this.d.crm.log("contract", x.contractId, "note", `Baja del servicio externo ${x.serviceName} solicitada: efectiva al final del periodo pagado${effectiveAt ? ` (${ymd(effectiveAt, x.timezone)})` : ""}, sin reembolso ni prorrateo. Motivo: ${why}`, actor);
      opsLog("info", "External", "cancellation_requested", { externalId: x.id, effectiveAt });
    }
    return { external: await this.must(id), effectiveAt, repeated: !created };
  }

  // ── 2. Aceptación digital ──────────────────────────────────────────────────

  /** Prepara (o renueva) el enlace de aceptación para el representante. Revoca los enlaces anteriores sin usar. */
  async requestAcceptance(id: number, signer: { name: string; email: string; role?: string | null; taxId?: string | null }, actor: string, opts: { send?: boolean } = {}) {
    const x = await this.must(id);
    if (x.status !== "awaiting_acceptance" && x.status !== "draft") throw new ExternalError("invalid_state", x.status === "canceled" ? "La contratación está cancelada" : "El contrato ya está aceptado");
    const name = String(signer.name ?? "").trim();
    const email = String(signer.email ?? "").trim().toLowerCase();
    if (name.length < 3 || name.length > 160 || !EMAIL_RE.test(email)) throw new ExternalError("invalid_input", "Indica el nombre y el correo del representante autorizado");
    let contract = await this.contractOf(x);
    if (contract.status === "draft") contract = await this.d.crm.setContractStatus(contract.id, "sent", actor);
    else if (contract.status !== "sent") throw new ExternalError("invalid_state", `El contrato está en «${contract.status}»`);
    for (const a of await this.d.store.acceptances(contract.id)) if (a.status === "pending") await this.d.store.setAcceptanceStatus(a.id, "revoked");
    const doc = await this.document(x);
    const token = crypto.randomBytes(32).toString("base64url");
    const now = this.now();
    const a = await this.d.store.insertAcceptance({
      contractId: contract.id,
      contractVersion: doc.version,
      documentSha256: doc.sha256,
      tokenSha256: sha256(token),
      status: "pending",
      signerName: name,
      signerEmail: email,
      signerRole: signer.role?.trim() || null,
      signerTaxId: signer.taxId?.trim() || null,
      acceptedName: null,
      acceptedTaxId: null,
      acceptedAt: null,
      acceptedIpHash: null,
      acceptedUserAgent: null,
      consentText: null,
      expiresAt: now + TOKEN_TTL_MS,
      createdBy: actor,
      createdAt: now,
    });
    // Enviar la solicitud saca la contratación del borrador
    if (x.status === "draft") await this.d.store.update(x.id, x.version, { status: "awaiting_acceptance" }, now);
    await this.d.store.event({ externalId: x.id, kind: "acceptance_requested", ref: String(a.id), detail: { signerEmail: email, version: doc.version, documentSha256: doc.sha256 }, actor, at: now });
    const url = `${this.d.urls.acceptance}?token=${token}`;
    // Envío por correo al representante: una invitación por enlace (reenviar = enlace nuevo, que revoca el anterior)
    let mail: { status: string; reason: string | null; outboxId?: number } | null = null;
    if (opts.send) {
      if (!this.d.mail) mail = { status: "unavailable", reason: "El correo de plataforma no está configurado en este entorno" };
      else {
        try {
          const r = await this.d.mail.invite(email, `contract-invite:${this.d.namespace}:${a.id}`, { companyName: doc.company.legalName ?? doc.company.name, serviceName: x.serviceName, signerName: name, url, expiresAt: a.expiresAt, amountCents: x.amountCents, taxRateBp: x.taxRateBp, currency: x.currency, firstChargeAt: x.firstChargeAt, ...periodOf(x) });
          mail = { status: r.status, reason: r.reason, ...(r.id ? { outboxId: r.id } : {}) };
        } catch (e) {
          mail = { status: "failed", reason: (e instanceof Error ? e.message : "error").slice(0, 200) };
        }
      }
      await this.d.store.event({ externalId: x.id, kind: "acceptance_email", ref: String(a.id), detail: { to: email, status: mail.status, reason: mail.reason, outboxId: mail.outboxId ?? null }, actor, at: this.now() });
      if (!["pending", "sending", "accepted", "delivered"].includes(mail.status)) opsLog("warn", "External", "acceptance_email_not_sent", { externalId: x.id, acceptanceId: a.id, status: mail.status });
    }
    return { acceptanceId: a.id, url, expiresAt: a.expiresAt, documentSha256: doc.sha256, version: doc.version, mail };
  }

  private async pendingByToken(token: string) {
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token ?? "")) throw new ExternalError("not_found", "Enlace no válido");
    const a = await this.d.store.acceptanceByToken(sha256(token));
    if (!a) throw new ExternalError("not_found", "Enlace no válido");
    if (a.status === "accepted") throw new ExternalError("invalid_state", "Este contrato ya está aceptado");
    if (a.status !== "pending") throw new ExternalError("invalid_state", "Este enlace ya no es válido: solicita uno nuevo");
    if (a.expiresAt <= this.now()) {
      await this.d.store.setAcceptanceStatus(a.id, "expired");
      throw new ExternalError("invalid_state", "Este enlace ha caducado: solicita uno nuevo");
    }
    const x = await this.d.store.byContract(a.contractId);
    if (!x) throw new ExternalError("not_found", "Contratación no encontrada");
    const doc = await this.document(x);
    // El contrato cambió después de enviar el enlace: lo aceptado no sería lo presentado
    if (doc.sha256 !== a.documentSha256 || doc.version !== a.contractVersion) throw new ExternalError("invalid_state", "El contrato ha cambiado desde que se envió este enlace: solicita uno nuevo");
    return { a, x, doc };
  }

  /** Lo que ve el firmante: el documento exacto, su huella y la declaración que debe confirmar. */
  async viewAcceptance(token: string) {
    const { a, x, doc } = await this.pendingByToken(token);
    const declaration = this.declaration(x, a);
    const view = contractView(doc.text, { sha256: doc.sha256, reference: doc.contract.reference ?? `#${doc.contract.id}`, version: doc.version, external: x, signer: { name: a.signerName, role: a.signerRole }, declaration });
    return { signerName: a.signerName, signerRole: a.signerRole, company: doc.company.legalName ?? doc.company.name, document: doc.text, documentSha256: doc.sha256, version: doc.version, declaration, expiresAt: a.expiresAt, view };
  }

  /**
   * Presentación corporativa del documento registrado para el operador (mismo texto, versión y huella), con el
   * firmante del último enlace y el estado de la aceptación.
   */
  async presentation(id: number) {
    const x = await this.must(id);
    const doc = await this.document(x);
    const acc = (await this.d.store.acceptances(doc.contract.id)).sort((p, q) => q.createdAt - p.createdAt);
    const accepted = acc.find((a) => a.status === "accepted" && a.documentSha256 === doc.sha256) ?? null;
    const last = accepted ?? acc.find((a) => a.status === "pending") ?? null;
    const view = contractView(doc.text, { sha256: doc.sha256, reference: doc.contract.reference ?? `#${doc.contract.id}`, version: doc.version, external: x, signer: last ? { name: last.signerName, role: last.signerRole } : null, declaration: last ? this.declaration(x, last) : null });
    return { view, text: doc.text, accepted };
  }

  private declaration(x: ExternalSubscription, a: Pick<ContractAcceptance, "signerName">) {
    return `Yo, ${a.signerName}, declaro que tengo poder suficiente para obligar al cliente y acepto el contrato anterior (versión y huella indicadas), incluido el cobro recurrente de ${eur(x.amountCents, x.currency)} más IVA ${cadence(x).per.replace(/^al /, "cada ")}.`;
  }

  /** Aceptación del firmante: evidencias (identidad declarada, fecha, versión, huella, IP seudonimizada y navegador). */
  async accept(token: string, input: { name: string; taxId?: string | null; accept: boolean }, ctx: { ip: string | null; userAgent: string | null }) {
    const { a, x, doc } = await this.pendingByToken(token);
    if (input.accept !== true) throw new ExternalError("invalid_input", "Debes marcar la aceptación del contrato");
    const name = String(input.name ?? "").trim();
    if (name.length < 3 || name.length > 160) throw new ExternalError("invalid_input", "Escribe tu nombre completo");
    const now = this.now();
    const ok = await this.d.store.markAccepted(a.id, {
      acceptedName: name,
      acceptedTaxId: input.taxId?.trim().slice(0, 32) || null,
      acceptedAt: now,
      acceptedIpHash: ctx.ip && this.d.ipSalt ? sha256(`${this.d.ipSalt}:${ctx.ip}`) : null,
      acceptedUserAgent: ctx.userAgent?.slice(0, 300) ?? null,
      consentText: this.declaration(x, a),
    });
    if (!ok) throw new ExternalError("invalid_state", "Este contrato ya está aceptado");
    await this.d.crm.setContractStatus(x.contractId, "signed", "public:acceptance", { signatureMethod: "electronic", signatureRef: `aceptacion:${a.id}:${doc.sha256.slice(0, 16)}` });
    const cur = await this.must(x.id);
    const updated = await this.d.store.update(cur.id, cur.version, { status: "awaiting_payment_method" }, now);
    await this.d.store.event({ externalId: x.id, kind: "accepted", ref: String(a.id), detail: { acceptedName: name, version: doc.version, documentSha256: doc.sha256 }, actor: "public:acceptance", at: now });
    // Nueva versión del contrato aceptada (había otra anterior ya aceptada): modificación confirmada del servicio
    const previous = (await this.d.store.acceptances(x.contractId)).filter((p) => p.id !== a.id && p.status === "accepted" && p.contractVersion < doc.version);
    if (previous.length) {
      const from = Math.max(...previous.map((p) => p.contractVersion));
      await this.notifyChanged(updated, "contract_version", { fields: ["contractVersion"], labels: ["Versión del contrato"], before: { contractVersion: from }, after: { contractVersion: doc.version }, contractVersion: doc.version }, "public:acceptance").catch(() =>
        opsLog("warn", "External", "changed_notice_failed", { externalId: x.id }),
      );
    }
    await this.d.crm.log("contract", x.contractId, "note", `Contrato aceptado electrónicamente por ${name} (versión ${doc.version}, huella ${doc.sha256.slice(0, 16)}…)`, "public:acceptance");
    // Aviso interno: el siguiente paso (enlace de autorización del método de pago) lo da el equipo
    if (this.d.mail?.opsNotice) {
      await this.d.mail
        .opsNotice(`external-accepted:${this.d.namespace}:${a.id}`, `Contrato aceptado: ${doc.company.legalName ?? doc.company.name} · ${x.serviceName}`, [
          `${name} ha aceptado el contrato de ${x.serviceName} para ${doc.company.legalName ?? doc.company.name} (versión ${doc.version}).`,
          "Siguiente paso: generar el enlace de autorización del método de pago desde la contratación.",
        ])
        .catch(() => opsLog("warn", "External", "accepted_notice_failed", { externalId: x.id }));
    }
    // Continuación en la MISMA página (sin correo intermedio): enlace propio, no el token de aceptación. El reenvío por
    // correo queda como acción manual del equipo (setupLink).
    const continueUrl = this.continuationUrl(x.id, a.id, now + CONTINUE_TTL_MS);
    return {
      accepted: true,
      version: doc.version,
      documentSha256: doc.sha256,
      acceptedAt: now,
      continueUrl,
      terms: { amountCents: x.amountCents, taxCents: taxCents(x), currency: x.currency, billingDay: x.billingDay, firstChargeAt: x.firstChargeAt, timezone: x.timezone, ...periodOf(x) },
    };
  }

  // ── 2b. Continuación tras la aceptación ───────────────────────────────────
  //
  // El enlace NO es el token de aceptación (de un solo uso) ni una autorización económica: es una referencia firmada
  // (HMAC con clave derivada de CP_PUBLIC_FORM_SECRET, separada por propósito) a ESTA contratación y ESTA aceptación,
  // con caducidad. Solo abre la sesión de Stripe en modo setup (sin cargo) mientras falte el método de pago; reutiliza
  // la sesión vigente o crea otra con la idempotencia de paymentSetup. Nunca cambia importes ni condiciones.

  private continueKey(): Buffer | null {
    return this.d.ipSalt ? crypto.createHmac("sha256", this.d.ipSalt).update("external-payment-setup-link:v1").digest() : null;
  }

  /** URL de continuación (null si el entorno no tiene clave para firmarla). */
  continuationUrl(externalId: number, acceptanceId: number, expiresAt: number): string | null {
    const key = this.continueKey();
    if (!key) return null;
    const payload = `${externalId}.${acceptanceId}.${expiresAt}`;
    const sig = crypto.createHmac("sha256", key).update(payload).digest("base64url");
    return `${this.d.urls.acceptance}/autorizar?t=${payload}.${sig}`;
  }

  private verifyContinuation(t: string): { externalId: number; acceptanceId: number } {
    const invalid = new ExternalError("not_found", "Enlace no válido");
    const m = /^(\d{1,12})\.(\d{1,12})\.(\d{10,15})\.([A-Za-z0-9_-]{43})$/.exec(String(t ?? ""));
    const key = this.continueKey();
    if (!m || !key) throw invalid;
    const want = crypto.createHmac("sha256", key).update(`${m[1]}.${m[2]}.${m[3]}`).digest();
    const got = Buffer.from(m[4], "base64url");
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw invalid;
    if (Number(m[3]) <= this.now()) throw new ExternalError("invalid_state", "Este enlace ha caducado: pide uno nuevo a tu contacto de Big Elephant");
    return { externalId: Number(m[1]), acceptanceId: Number(m[2]) };
  }

  /** Aceptación vigente (aceptada) de la contratación; con `acceptanceId`, debe ser esa. */
  private async acceptedAcceptance(x: ExternalSubscription, acceptanceId?: number) {
    const all = (await this.d.store.acceptances(x.contractId)).filter((a) => a.status === "accepted");
    const a = acceptanceId === undefined ? all.sort((p, q) => (q.acceptedAt ?? 0) - (p.acceptedAt ?? 0))[0] : all.find((p) => p.id === acceptanceId);
    if (!a) throw acceptanceId === undefined ? new ExternalError("invalid_state", "El contrato todavía no está aceptado") : new ExternalError("not_found", "Enlace no válido");
    return a;
  }

  /**
   * Abre la autorización del método de pago desde el enlace de continuación. `done`: ya no falta (autorizado o en
   * confirmación); la página lo explica en lugar de abrir otra sesión.
   */
  async continuePaymentSetup(t: string): Promise<{ kind: "redirect"; url: string } | { kind: "done"; status: ExternalStatus | "confirming" }> {
    const v = this.verifyContinuation(t);
    const x = await this.d.store.get(v.externalId);
    if (!x) throw new ExternalError("not_found", "Enlace no válido");
    await this.acceptedAcceptance(x, v.acceptanceId);
    if (x.status !== "awaiting_payment_method") return { kind: "done", status: x.status };
    try {
      const s = await this.paymentSetup(x.id, "public:continuation", { retryToken: t });
      if (!s.url) throw new ExternalError("unavailable", "La autorización no está disponible ahora mismo. Inténtalo en unos minutos.");
      opsLog("info", "External", "setup_continuation_opened", { externalId: x.id, reused: s.reused });
      return { kind: "redirect", url: s.url };
    } catch (e) {
      // Sesión completada a la espera del webhook firmado: no se abre otra
      if (e instanceof ExternalError && e.code === "invalid_state" && /falta su confirmación/.test(e.message)) return { kind: "done", status: "confirming" };
      throw e;
    }
  }

  /**
   * Enlace de continuación para el operador (copiar) y, con `send`, reenvío del correo al firmante. Idempotente: el
   * reenvío lleva una clave por intento y no crea sesiones de Stripe (se crean al abrir el enlace).
   */
  async setupLink(id: number, actor: string, opts: { send?: boolean } = {}) {
    const x = await this.must(id);
    if (x.status !== "awaiting_payment_method") throw new ExternalError("invalid_state", x.status === "awaiting_acceptance" ? "Primero el cliente debe aceptar el contrato" : "El método de pago ya está autorizado");
    const a = await this.acceptedAcceptance(x);
    const now = this.now();
    const expiresAt = now + CONTINUE_TTL_MS;
    const url = this.continuationUrl(x.id, a.id, expiresAt);
    if (!url) throw new ExternalError("unavailable", "Falta la clave para firmar enlaces (CP_PUBLIC_FORM_SECRET) en este entorno");
    let mail: { status: string; reason: string | null; outboxId?: number } | null = null;
    if (opts.send) {
      const doc = await this.document(x);
      mail = await this.sendSetupLink(x, a, doc.company.legalName ?? doc.company.name, doc.contract.reference ?? `#${doc.contract.id}`, url, expiresAt, actor);
    } else {
      await this.d.store.event({ externalId: x.id, kind: "setup_link_issued", ref: null, detail: { expiresAt }, actor, at: now });
    }
    return { url, expiresAt, mail };
  }

  /**
   * Vuelta desde Stripe tras autorizar: estado REAL de la contratación de esa sesión. `confirmed` solo cuando el
   * webhook firmado ya lo aplicó; `pending` mientras llega. Sesión desconocida: `unknown` (sin datos de nadie).
   */
  async setupReturn(sessionId: string): Promise<{ state: "confirmed" | "pending" | "unknown"; firstChargeAt?: number; timezone?: string }> {
    if (!/^cs_[A-Za-z0-9_]{8,200}$/.test(String(sessionId ?? ""))) return { state: "unknown" };
    const x = await this.d.store.bySetupSession(sessionId);
    if (!x) return { state: "unknown" };
    if (x.status === "awaiting_payment_method" || x.status === "awaiting_acceptance") return { state: "pending" };
    return { state: "confirmed", firstChargeAt: x.firstChargeAt, timezone: x.timezone };
  }

  /** Correo al firmante con el enlace de continuación; deja el resultado de la bandeja en el historial. */
  private async sendSetupLink(x: ExternalSubscription, a: ContractAcceptance, companyName: string, reference: string, url: string, expiresAt: number, actor: string) {
    const now = this.now();
    const n = (await this.d.store.events(x.id)).filter((e) => e.kind === "setup_link_email").length + 1;
    let mail: { status: string; reason: string | null; outboxId?: number };
    if (!this.d.mail?.paymentSetup) mail = { status: "unavailable", reason: "El correo de plataforma no está configurado en este entorno" };
    else {
      try {
        const r = await this.d.mail.paymentSetup(a.signerEmail, `external-setup:${this.d.namespace}:${a.id}:${n}`, { companyName, serviceName: x.serviceName, signerName: a.acceptedName ?? a.signerName, contractReference: reference, url, expiresAt, amountCents: x.amountCents, taxRateBp: x.taxRateBp, currency: x.currency, firstChargeAt: x.firstChargeAt, ...periodOf(x) });
        mail = { status: r.status, reason: r.reason, ...(r.id ? { outboxId: r.id } : {}) };
      } catch (e) {
        mail = { status: "failed", reason: (e instanceof Error ? e.message : "error").slice(0, 200) };
      }
    }
    await this.d.store.event({ externalId: x.id, kind: "setup_link_email", ref: `${a.id}:${n}`, detail: { signerEmail: a.signerEmail, ...mail }, actor, at: now });
    if (!["queued", "accepted", "sent", "delivered"].includes(mail.status)) opsLog("warn", "External", "setup_link_email_not_sent", { externalId: x.id, status: mail.status, reason: mail.reason });
    return mail;
  }

  // ── 3. Autorización del método de pago (sin cargo) ────────────────────────

  async paymentSetup(id: number, actor: string, opts: { retryToken?: string } = {}): Promise<{ url: string | null; sessionId: string; expiresAt: number; reused: boolean }> {
    const x = await this.must(id);
    if (x.status !== "awaiting_payment_method") throw new ExternalError("invalid_state", x.status === "awaiting_acceptance" ? "Primero el cliente debe aceptar el contrato" : "El método de pago ya está autorizado");
    const { g } = this.stripe();
    const now = this.now();
    // Como mucho una sesión abierta: se reutiliza mientras le quede margen
    if (x.stripeSetupSessionId) {
      const s = await g.setupSession(x.stripeSetupSessionId);
      if (s && s.status === "open" && s.expiresAt * 1000 > now + 30 * 60_000) return { url: s.url, sessionId: s.id, expiresAt: s.expiresAt * 1000, reused: true };
      if (s && s.status === "complete") throw new ExternalError("invalid_state", "El cliente ya autorizó su método de pago; falta su confirmación (webhook)");
    }
    const customerId = await this.ensureCustomer(x);
    const n = (await this.d.store.events(x.id)).filter((e) => e.kind === "setup_session").length + 1;
    const tax = taxCents(x);
    const notice = [
      `Autorizas a ${"Big Elephant"} a cobrar en este método de pago las cuotas recurrentes de ${x.serviceName}: ${(x.amountCents / 100).toFixed(2)} € + IVA (${(tax / 100).toFixed(2)} €) = ${((x.amountCents + tax) / 100).toFixed(2)} € ${cadence(x).per},`,
      `el día ${x.billingDay} ${isMonthly(x) ? "de cada mes" : `del mes en que empieza cada periodo ${cadence(x).adj}`}${x.endsAt ? ` hasta el ${new Intl.DateTimeFormat("es-ES", { timeZone: x.timezone, dateStyle: "long" }).format(new Date(x.endsAt))}` : ""} desde el ${new Intl.DateTimeFormat("es-ES", { timeZone: x.timezone, dateStyle: "long" }).format(new Date(x.firstChargeAt))}. Hoy no se cobra nada.`,
      "Podrás consultar facturas, cambiar el método de pago o solicitar la baja conforme al contrato desde el portal de facturación.",
    ].join(" ");
    const s = await g.createSetupSession(
      {
        customerId,
        currency: x.currency,
        metadata: { es_external_id: String(x.id), es_contract_id: String(x.contractId), es_company_id: String(x.companyId), es_env: this.d.namespace },
        successUrl: `${this.d.urls.setupSuccess}?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: opts.retryToken ? `${this.d.urls.setupCancel}?t=${opts.retryToken}` : this.d.urls.setupCancel,
        expiresAt: Math.floor((now + SETUP_TTL_MS) / 1000),
        notice,
      },
      `es-${this.d.namespace}-ext-${x.id}-setup-${n}`,
    );
    await this.d.store.update(x.id, x.version, { stripeCustomerId: customerId, stripeSetupSessionId: s.id }, now);
    await this.d.store.event({ externalId: x.id, kind: "setup_session", ref: s.id, detail: { customerId }, actor, at: now });
    return { url: s.url, sessionId: s.id, expiresAt: s.expiresAt * 1000, reused: false };
  }

  private async ensureCustomer(x: ExternalSubscription): Promise<string> {
    const { g, store } = this.stripe();
    const link = await store.customerByCompany(x.companyId);
    if (link) return link.stripeCustomerId;
    const company = (await this.d.crmStore.get("companies", x.companyId))!;
    const contacts = (await this.d.crmStore.list("contacts", { companyId: x.companyId })) as Array<{ email?: string | null; status?: string; isPrimary?: boolean }>;
    const email = company.billingEmail ?? contacts.filter((c) => c.status !== "inactive" && c.email).sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary))[0]?.email ?? null;
    const created = await g.createCustomer(
      {
        name: company.legalName ?? company.name,
        email,
        metadata: { es_company_id: String(company.id), es_env: this.d.namespace, es_external: "1" },
        ...(company.country ? { address: { country: company.country, postalCode: company.postalCode, line1: company.address, city: company.city } } : {}),
        ...(x.stripeTestClockId ? { testClock: x.stripeTestClockId } : {}),
      },
      `es-${this.d.namespace}-customer-${company.id}-ext`,
    );
    const { link: linked } = await store.linkCustomer({ companyId: company.id, tenantId: null, stripeCustomerId: created.id, now: this.now() });
    return linked.stripeCustomerId;
  }

  /** Checkout setup completado (webhook o conciliación): fija el método de pago y programa la suscripción. */
  async handleSetupSession(sessionId: string): Promise<string> {
    const x = await this.d.store.bySetupSession(sessionId);
    if (!x) return "Sesión no es de un servicio externo";
    const { g } = this.stripe();
    const s = await g.setupSession(sessionId);
    if (!s || s.metadata.es_external_id !== String(x.id) || s.metadata.es_env !== this.d.namespace || s.customerId !== x.stripeCustomerId) throw new ExternalError("conflict", "La sesión de Stripe no corresponde a esta contratación");
    if (s.status !== "complete" || !s.paymentMethodId) return `Sesión ${s.status ?? "?"}`;
    if (x.status !== "awaiting_payment_method") return `Ya procesada (${x.status})`;
    await g.setDefaultPaymentMethod(x.stripeCustomerId!, s.paymentMethodId);
    const now = this.now();
    let cur = await this.d.store.update(x.id, x.version, { stripePaymentMethodId: s.paymentMethodId }, now);
    await this.d.store.event({ externalId: x.id, kind: "payment_method_authorized", ref: s.id, detail: { setupIntentId: s.setupIntentId }, actor: "system:stripe", at: now });
    cur = await this.schedule(cur, "system:stripe");
    return `Método autorizado; ${cur.status}`;
  }

  /** Programa la suscripción de Stripe (sin cargo hasta el primer vencimiento). Nunca cobra con retroactividad. */
  private async schedule(x: ExternalSubscription, actor: string): Promise<ExternalSubscription> {
    const now = this.now();
    if (x.firstChargeAt <= now) {
      const cur = await this.d.store.update(x.id, x.version, { status: "needs_decision", decisionReason: "El método de pago se autorizó después del primer vencimiento: decide la primera mensualidad" }, now);
      await this.d.store.event({ externalId: x.id, kind: "needs_decision", ref: String(x.firstChargeAt), detail: { firstChargeAt: x.firstChargeAt }, actor, at: now });
      opsLog("warn", "External", "needs_decision", { externalId: x.id });
      recordFailure("external.needs_decision");
      return cur;
    }
    const { g } = this.stripe();
    const productId = await g.ensureServiceProduct({ id: `es_ext_${x.serviceKey.replace(/-/g, "_")}`, name: x.serviceName, metadata: { es_external_service: x.serviceKey } });
    const taxRateId = await g.ensureTaxRate({ percentageBp: x.taxRateBp, displayName: "IVA", country: "ES", description: `IVA ${x.taxRateBp / 100} % (España)` });
    const sub = await g.createServiceSubscription(
      {
        customerId: x.stripeCustomerId!,
        productId,
        unitAmount: x.amountCents,
        currency: x.currency,
        interval: x.interval,
        ...(x.intervalCount !== 1 ? { intervalCount: x.intervalCount } : {}),
        ...(x.endsAt ? { cancelAt: Math.floor(x.endsAt / 1000) } : {}),
        taxRateId,
        trialEnd: Math.floor(x.firstChargeAt / 1000),
        defaultPaymentMethod: x.stripePaymentMethodId!,
        metadata: { es_external_id: String(x.id), es_contract_id: String(x.contractId), es_company_id: String(x.companyId), es_env: this.d.namespace },
        description: `${x.serviceName} — cuota ${cadence(x).adj} (contrato #${x.contractId})`,
      },
      // Una suscripción por contrato y fecha de primer cargo: repetir nunca crea otra
      `es-${this.d.namespace}-ext-${x.id}-sub-${x.firstChargeAt}`,
    );
    const cur = await this.d.store.update(x.id, x.version, { status: "scheduled", stripeSubscriptionId: sub.id, decisionReason: null }, now);
    await this.d.store.event({ externalId: x.id, kind: "scheduled", ref: sub.id, detail: { firstChargeAt: x.firstChargeAt, productId, taxRateId }, actor, at: now });
    await this.sendScheduled(cur, now);
    return cur;
  }

  /**
   * Confirmación al firmante con HECHOS confirmados (suscripción de Stripe creada y programada). Un fallo de correo
   * nunca deshace la programación: queda en el historial. Una vez por contratación y suscripción (idempotente).
   */
  private async sendScheduled(x: ExternalSubscription, now: number) {
    if (!this.d.mail?.scheduled) return;
    const a = (await this.d.store.acceptances(x.contractId)).find((p) => p.status === "accepted");
    if (!a) return;
    const events = await this.d.store.events(x.id);
    const authorized = events.find((e) => e.kind === "payment_method_authorized");
    let mail: { status: string; reason: string | null; outboxId?: number };
    try {
      const doc = await this.document(x);
      const r = await this.d.mail.scheduled(a.signerEmail, `external-scheduled:${this.d.namespace}:${x.id}:${x.stripeSubscriptionId ?? "sub"}`, {
        signerName: a.acceptedName ?? a.signerName,
        companyName: doc.company.legalName ?? doc.company.name,
        serviceName: x.serviceName,
        amountCents: x.amountCents,
        taxRateBp: x.taxRateBp,
        currency: x.currency,
        firstChargeAt: x.firstChargeAt,
        acceptedAt: a.acceptedAt,
        authorizedAt: authorized?.at ?? null,
        ...periodOf(x),
      });
      mail = { status: r.status, reason: r.reason, ...(r.id ? { outboxId: r.id } : {}) };
    } catch (e) {
      mail = { status: "failed", reason: (e instanceof Error ? e.message : "error").slice(0, 200) };
    }
    await this.d.store.event({ externalId: x.id, kind: "scheduled_email", ref: x.stripeSubscriptionId ?? String(x.id), detail: { signerEmail: a.signerEmail, ...mail }, actor: "system:mail", at: now });
  }

  /** Decisión sobre la primera mensualidad (método autorizado tarde): nueva fecha de primer cargo, registrada en el contrato. */
  async decideFirstCharge(id: number, input: { firstChargeDate: string; reason: string }, actor: string) {
    const x = await this.must(id);
    if (x.status !== "needs_decision") throw new ExternalError("invalid_state", "No hay ninguna decisión pendiente");
    const reason = String(input.reason ?? "").trim();
    if (reason.length < 10) throw new ExternalError("invalid_input", "Explica la decisión (al menos 10 caracteres)");
    let at: number;
    try {
      at = chargeInstant(input.firstChargeDate, x.billingHour, x.timezone);
    } catch {
      throw new ExternalError("invalid_input", "Fecha no válida (AAAA-MM-DD)");
    }
    if (at <= this.now()) throw new ExternalError("invalid_input", "La nueva fecha debe ser futura (no se cobra con retroactividad)");
    if (localDate(at, x.timezone).day !== x.billingDay) throw new ExternalError("invalid_input", `Debe caer en el día de cobro (${x.billingDay})`);
    const now = this.now();
    const cur = await this.d.store.update(x.id, x.version, { firstChargeAt: at }, now);
    await this.d.store.event({ externalId: x.id, kind: "first_charge_decided", ref: String(at), detail: { from: x.firstChargeAt, to: at, reason }, actor, at: now });
    await this.d.crm.log("contract", x.contractId, "note", `Cambio del calendario de cobro: primer cargo el ${input.firstChargeDate}. Motivo: ${reason}`, actor);
    const done = await this.schedule(cur, actor);
    // Cambio confirmado (fecha guardada y suscripción programada): aviso al firmante y alerta interna, una sola vez
    await this.notifyChanged(done, "first_charge", { fields: ["firstChargeAt", "status"], labels: ["Primer cargo", "Estado"], before: { firstChargeAt: x.firstChargeAt, status: x.status }, after: { firstChargeAt: done.firstChargeAt, status: done.status }, reason }, actor).catch(() =>
      opsLog("warn", "External", "changed_notice_failed", { externalId: x.id }),
    );
    return done;
  }

  // ── 3b. Modificaciones confirmadas: aviso al firmante y alerta interna ────
  //
  // Solo REACCIONA a operaciones ya guardadas (decisión del primer cargo, nueva versión del contrato aceptada). No cambia
  // importes ni toca Stripe. El hecho «changed» del historial (uno por servicio, versión y tipo de cambio) lanza la
  // alerta admin.external_changed; el correo lleva la misma identidad, así que repetir nunca duplica.

  private async notifyChanged(x: ExternalSubscription, change: ExternalChangeKind, detail: Record<string, unknown>, actor: string) {
    const ref = `${change}:v${x.version}`;
    const { created } = await this.d.store.event({ externalId: x.id, kind: "changed", ref, detail: { change, ...detail }, actor, at: this.now() });
    if (!created || !this.d.mail?.changed) return;
    // Destinatario: el firmante de la aceptación vigente (el mismo que recibe «contract.scheduled»)
    const a = (await this.d.store.acceptances(x.contractId)).filter((p) => p.status === "accepted").sort((p, q) => (q.acceptedAt ?? 0) - (p.acceptedAt ?? 0))[0];
    if (!a) return;
    let mail: { status: string; reason: string | null; outboxId?: number };
    try {
      const company = await this.d.crmStore.get("companies", x.companyId);
      const r = await this.d.mail.changed(a.signerEmail, `external-changed:${this.d.namespace}:${x.id}:v${x.version}:${change}`, {
        signerName: a.acceptedName ?? a.signerName,
        companyName: company?.legalName ?? company?.name ?? "",
        serviceName: x.serviceName,
        amountCents: x.amountCents,
        taxRateBp: x.taxRateBp,
        currency: x.currency,
        effectiveAt: x.firstChargeAt,
        change,
        contractVersion: typeof detail.contractVersion === "number" ? detail.contractVersion : null,
      });
      mail = { status: r.status, reason: r.reason, ...(r.id ? { outboxId: r.id } : {}) };
    } catch (e) {
      mail = { status: "failed", reason: (e instanceof Error ? e.message : "error").slice(0, 200) };
    }
    await this.d.store.event({ externalId: x.id, kind: "changed_email", ref, detail: { signerEmail: a.signerEmail, ...mail }, actor: "system:mail", at: this.now() });
  }

  // ── 4. Cobros, renovaciones e impagos (webhooks y conciliación) ───────────

  /** Estado de cobro releído de Stripe. Idempotente: cada factura se registra una sola vez por resultado. */
  async handleSubscription(sub: GwSubscription, invoice?: GwInvoice | null): Promise<string> {
    const x = (await this.d.store.byStripeSubscription(sub.id)) ?? null;
    if (!x) return "Suscripción no registrada";
    if (sub.metadata.es_external_id !== String(x.id) || sub.metadata.es_env !== this.d.namespace || sub.customerId !== x.stripeCustomerId) throw new ExternalError("conflict", "La suscripción de Stripe no corresponde a esta contratación");
    const g = this.d.gateway!;
    const inv = invoice && invoice.subscriptionId === sub.id ? invoice : sub.latestInvoiceId ? await g.invoice(sub.latestInvoiceId) : null;
    const now = this.now();
    const patch: Parameters<ExternalStore["update"]>[2] = {};
    let status: ExternalStatus = x.status;
    if (sub.status === "canceled" || sub.status === "incomplete_expired") status = "canceled";
    else if (inv && (inv.total ?? inv.subtotal ?? 0) > 0) {
      const periodStart = servicePeriod(inv).start;
      patch.lastInvoiceId = inv.id;
      patch.lastInvoiceStatus = inv.status;
      if (inv.status === "paid") {
        status = "active";
        patch.graceUntil = null;
        if (periodStart !== null) patch.currentPeriodStart = periodStart;
        if (sub.currentPeriodEnd) patch.currentPeriodEnd = sub.currentPeriodEnd * 1000;
        const { created } = await this.d.store.event({ externalId: x.id, kind: "invoice_paid", ref: inv.id, detail: { amountPaid: inv.amountPaid, subtotal: inv.subtotal, tax: inv.taxCents, period: periodStart ? periodLabel(periodStart, x.timezone) : null, number: inv.number, ...billingOf(x, inv) }, actor: "system:stripe", at: now });
        if (created) opsLog("info", "External", "invoice_paid", { externalId: x.id, invoiceId: inv.id });
      } else if (inv.status === "open") {
        status = "past_due";
        if (periodStart !== null) patch.graceUntil = graceEnd(periodStart, x.graceDays, x.timezone);
        const { created } = await this.d.store.event({ externalId: x.id, kind: "invoice_payment_failed", ref: inv.id, detail: { amountDue: inv.total ?? inv.subtotal, period: periodStart ? periodLabel(periodStart, x.timezone) : null, hostedInvoiceUrl: inv.hostedInvoiceUrl, ...billingOf(x, inv) }, actor: "system:stripe", at: now });
        if (created) {
          opsLog("warn", "External", "invoice_payment_failed", { externalId: x.id, invoiceId: inv.id });
          recordFailure("external.payment_failed");
        }
      }
    } else if (sub.status === "trialing" && x.status === "scheduled") status = "scheduled";
    if (status !== x.status) patch.status = status;
    if (!Object.keys(patch).length) return `Sin cambios (${x.status})`;
    await this.d.store.update(x.id, x.version, patch, now);
    if (status === "canceled" && x.status !== "canceled") {
      // Fin confirmado por Stripe (baja al final del periodo o cancelación desde Stripe): queda registrado y el contrato se cierra
      const requested = (await this.d.store.events(x.id)).some((e) => e.kind === "cancellation_requested");
      const { created } = await this.d.store.event({ externalId: x.id, kind: "canceled", ref: `stripe:${sub.id}`, detail: { from: x.status, by: "stripe", requested, periodEnd: sub.currentPeriodEnd ? sub.currentPeriodEnd * 1000 : null }, actor: "system:stripe", at: now });
      if (created) {
        await this.d.crm.setContractStatus(x.contractId, "cancelled", "system:stripe").catch(() => opsLog("warn", "External", "contract_cancel_skipped", { externalId: x.id }));
        await this.d.crm.log("contract", x.contractId, "note", requested ? `Baja del servicio externo ${x.serviceName} efectiva: Stripe ha cerrado la suscripción al final del periodo pagado` : `Servicio externo ${x.serviceName}: Stripe ha cerrado la suscripción`, "system:stripe").catch(() => undefined);
        opsLog("info", "External", "canceled_by_stripe", { externalId: x.id, requested });
      }
    }
    return `${x.status} → ${status}`;
  }

  /**
   * Reembolso o disputa de un cargo de la contratación (cargo, factura y suscripción releídos de Stripe). Cada hecho se
   * registra una vez: el reembolso por su total acumulado (un reembolso parcial nuevo es otro evento, con lo añadido) y
   * la disputa por su estado. Es lo que necesita la facturación para la rectificativa (CONTRATO_COBROS_FACTURACION.md).
   */
  async handleCharge(c: GwCharge, inv: GwInvoice, sub: GwSubscription): Promise<string> {
    const x = await this.d.store.byStripeSubscription(sub.id);
    if (!x) return "Suscripción no registrada";
    if (sub.metadata.es_external_id !== String(x.id) || sub.metadata.es_env !== this.d.namespace || sub.customerId !== x.stripeCustomerId || c.customerId !== x.stripeCustomerId || inv.subscriptionId !== sub.id) {
      throw new ExternalError("conflict", "El cargo de Stripe no corresponde a esta contratación");
    }
    const now = this.now();
    const done: string[] = [];
    const start = servicePeriod(inv).start;
    const period = start !== null ? periodLabel(start, x.timezone) : null;
    const base = { chargeId: c.id, amountCents: c.amount, period, number: inv.number ?? null, ...billingOf(x, inv) };
    if (c.amountRefunded > 0) {
      const before = (await this.d.store.events(x.id)).filter((e) => e.kind === "charge_refunded" && e.detail?.chargeId === c.id).reduce((m, e) => Math.max(m, Number(e.detail?.amountRefundedCents ?? 0)), 0);
      if (c.amountRefunded > before) {
        const { created } = await this.d.store.event({ externalId: x.id, kind: "charge_refunded", ref: `${c.id}:${c.amountRefunded}`, detail: { ...base, amountRefundedCents: c.amountRefunded, refundedDeltaCents: c.amountRefunded - before, fullyRefunded: c.refunded }, actor: "system:stripe", at: now });
        if (created) {
          opsLog("warn", "External", "charge_refunded", { externalId: x.id, chargeId: c.id, refunded: c.amountRefunded, amount: c.amount });
          await this.d.crm.log("contract", x.contractId, "note", `Reembolso en Stripe de ${((c.amountRefunded - before) / 100).toFixed(2)} ${base.currency} del cobro ${inv.number ?? inv.id}${period ? ` (${period})` : ""}: pendiente de rectificativa`, "system:stripe");
          done.push("reembolso registrado");
        }
      }
    }
    if (c.disputeStatus) {
      const { created } = await this.d.store.event({ externalId: x.id, kind: "charge_dispute", ref: `${c.id}:${c.disputeStatus}`, detail: { ...base, disputeStatus: c.disputeStatus }, actor: "system:stripe", at: now });
      if (created) {
        opsLog("warn", "External", "charge_dispute", { externalId: x.id, chargeId: c.id, status: c.disputeStatus });
        await this.d.crm.log("contract", x.contractId, "note", `Disputa del cobro ${inv.number ?? inv.id} en Stripe: ${c.disputeStatus}`, "system:stripe");
        done.push(`disputa ${c.disputeStatus}`);
      }
    }
    return done.length ? done.join("; ") : "Sin cambios";
  }

  /**
   * Evaluación del margen de cobro (día 5): facturas pendientes con el margen cumplido → alerta administrativa, una sola
   * vez por factura. Nunca crea cargos ni detiene la infraestructura del cliente.
   */
  async evaluateOverdue(): Promise<Array<{ externalId: number; invoiceId: string | null; graceUntil: number }>> {
    const now = this.now();
    const out: Array<{ externalId: number; invoiceId: string | null; graceUntil: number }> = [];
    for (const x of await this.d.store.list({ status: "past_due" })) {
      if (x.graceUntil === null || x.graceUntil > now) continue;
      const { created } = await this.d.store.event({ externalId: x.id, kind: "overdue_after_grace", ref: x.lastInvoiceId ?? String(x.graceUntil), detail: { graceUntil: x.graceUntil, invoiceId: x.lastInvoiceId }, actor: "system:overdue", at: now });
      if (!created) continue;
      out.push({ externalId: x.id, invoiceId: x.lastInvoiceId, graceUntil: x.graceUntil });
      opsLog("error", "External", "overdue_after_grace", { externalId: x.id, invoiceId: x.lastInvoiceId });
      recordFailure("external.overdue_after_grace");
      await this.d.crm.log("contract", x.contractId, "note", `Factura ${x.lastInvoiceId ?? ""} sin cobrar al cumplirse el margen (día ${x.billingDay + x.graceDays - 1}): revisar con el cliente. El servicio no se detiene automáticamente`, "system:overdue");
    }
    return out;
  }

  /** Enlace al portal de facturación de Stripe (facturas y método de pago) para enviarlo al cliente. */
  async portalLink(id: number): Promise<string> {
    const x = await this.must(id);
    if (!x.stripeCustomerId) throw new ExternalError("invalid_state", "El cliente aún no tiene cuenta de cobro en Stripe");
    const g = this.d.gateway;
    if (!g) throw new ExternalError("unavailable", "Stripe no está configurado en este entorno");
    return (await g.createPortalSession({ customerId: x.stripeCustomerId, returnUrl: this.d.urls.portalReturn })).url;
  }

  async detail(id: number) {
    const x = await this.must(id);
    const doc = await this.document(x).catch(() => null);
    return {
      external: x,
      monthly: { net: x.amountCents, tax: taxCents(x), total: x.amountCents + taxCents(x) },
      contract: doc ? { id: doc.contract.id, reference: doc.contract.reference, status: doc.contract.status, version: doc.version, signatureMethod: doc.contract.signatureMethod, signedAt: doc.contract.signedAt } : null,
      documentSha256: doc?.sha256 ?? null,
      acceptances: await this.acceptancesWithMail(x),
      events: await this.d.store.events(x.id),
      pendingCancellation: await this.pendingCancellation(x),
    };
  }

  /** Baja programada y aún no confirmada por Stripe (para la ficha): fecha efectiva, motivo y quién la pidió. */
  private async pendingCancellation(x: ExternalSubscription): Promise<{ requestedAt: number; effectiveAt: number | null; reason: string; actor: string } | null> {
    if (x.status === "canceled") return null;
    const e = (await this.d.store.events(x.id)).filter((e) => e.kind === "cancellation_requested").sort((a, b) => b.at - a.at)[0];
    if (!e) return null;
    const d = (e.detail ?? {}) as { reason?: string; effectiveAt?: number | null };
    return { requestedAt: e.at, effectiveAt: d.effectiveAt ?? null, reason: d.reason ?? "", actor: e.actor };
  }

  /**
   * Enlaces de aceptación con el estado de su correo: sin envío (solo enlace), el que dio la bandeja al encolarlo o el
   * actual del mensaje (aceptado por el proveedor, entregado, rebotado…), que actualizan los eventos del proveedor.
   */
  private async acceptancesWithMail(x: ExternalSubscription) {
    const sends = (await this.d.store.events(x.id)).filter((e) => e.kind === "acceptance_email");
    const out = [];
    for (const { acceptedIpHash: _ip, ...a } of await this.d.store.acceptances(x.contractId)) {
      const e = sends.filter((s) => s.ref === String(a.id)).pop();
      let mail: { status: string; reason: string | null; to: string | null } | null = null;
      if (e) {
        const outboxId = Number(e.detail?.outboxId ?? 0);
        const live = outboxId && this.d.mail?.status ? await this.d.mail.status(outboxId).catch(() => null) : null;
        mail = { status: live?.status ?? String(e.detail?.status ?? "unknown"), reason: live ? live.reason : ((e.detail?.reason as string | null) ?? null), to: (e.detail?.to as string | null) ?? null };
      }
      out.push({ ...a, mail });
    }
    return out;
  }

  list(f: { companyId?: number; status?: string } = {}) {
    return this.d.store.list(f);
  }
}

/**
 * Periodo del SERVICIO de una factura de la contratación, en ms. Sale de sus líneas de suscripción: el `period_start` de
 * una factura de Stripe es otra cosa (desde cuándo admite partidas: en la de una suscripción mira un periodo atrás), y
 * con él la factura del 01/11 se llamaría «octubre» y el margen del día 5 contaría desde el periodo anterior.
 */
/** Periodicidad para los correos: solo si no es mensual (sin ella, los textos de siempre). */
const periodOf = (x: ExternalSubscription) => (isMonthly(x) ? {} : { period: cadence(x).adj });

function servicePeriod(inv: GwInvoice): { start: number | null; end: number | null } {
  const lines = (inv.lines ?? []).filter((l) => !l.proration && l.periodStart !== null && l.periodEnd !== null);
  if (!lines.length) return { start: inv.periodStart !== null ? inv.periodStart * 1000 : null, end: null };
  return { start: Math.min(...lines.map((l) => l.periodStart!)) * 1000, end: Math.max(...lines.map((l) => l.periodEnd!)) * 1000 };
}

/**
 * Datos de facturación del evento de cobro (I-6 de docs/elephant-source/CONTRATO_COBROS_FACTURACION.md). Se AÑADEN al
 * detalle sin cambiar los campos anteriores (`amountPaid`, `subtotal`, `tax`, `period`, `number`). La base es el total
 * menos los impuestos (neta de descuentos); si Stripe no informa los impuestos, el subtotal.
 */
function billingOf(x: ExternalSubscription, inv: GwInvoice) {
  const total = inv.total ?? inv.amountPaid;
  const tax = inv.taxCents ?? null;
  const p = servicePeriod(inv);
  return {
    companyId: x.companyId,
    billingRef: `external:${x.id}`,
    paymentRef: `stripe:in:${inv.id}`,
    currency: inv.currency.toUpperCase(),
    baseCents: tax !== null ? total - tax : (inv.subtotal ?? total),
    taxCents: tax,
    totalCents: total,
    periodStart: p.start,
    periodEnd: p.end,
  };
}

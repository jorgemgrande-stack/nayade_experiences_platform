/**
 * Asistente de telefonía y panel de la empresa. Todo lo que se muestra se deduce en el servidor de hechos (cuenta, números,
 * asignaciones, licencias, conexiones) y se enseña en tres bloques que no se mezclan: VINCULACIÓN técnica, situación
 * COMERCIAL (licencias de Big Elephant) y estado de cada SERVICIO. Solo se guarda lo necesario para retomar el asistente.
 *
 * El proveedor solo se consulta cuando la persona pulsa (actualizar, comprobar): las consultas de pantalla leen la base de la
 * empresa y la última copia guardada.
 */
import {
  MODULE_LABELS, ZADARMA_MODULES, eligibleFor,
  type AccountState, type ZadarmaModule, type ZadarmaNumber,
} from "../../shared/zadarma";
import { DEFERRED_MODALITIES, LINK_MODALITIES, MAIN_MODALITIES, MODALITY_LABELS, MODALITY_STATUS_NOTE, type LinkModality } from "../../shared/zadarmaPolicy";
import { currentStep, journey, type JourneyFacts } from "../../shared/zadarmaJourney";
import { PartnerLinkUnavailable } from "./partnerLink";
import {
  PROCESS_STATE_LABELS, SERVICE_STATE_LABELS, numberConflicts, processState,
  type ProcessState, type ServiceState,
} from "../../shared/zadarmaProcess";
import type { ModuleStepState } from "../../shared/connectModuleState";
import { ZadarmaError, type CallStat, type CallStats, type TariffInfo } from "./client";
import { ZadarmaServiceError, type ZadarmaDeps } from "./deps";
import { NumbersService } from "./numbers";
import { PbxService } from "./pbx";
import { SipCredentialsService } from "./sipCredentials";
import { readyForWebhook } from "./webhookReadiness";
import { diagnoseTelephony, rollup, type DiagService, type TelephonyFacts } from "../../shared/telephonyDiagnosis";

export const TELEPHONY_SERVICES = ["pbx", "crm", "whatsapp", "voice", "sms"] as const;
export type TelephonyService = (typeof TELEPHONY_SERVICES)[number];

export const SERVICE_LABELS: Record<TelephonyService, string> = {
  pbx: "Centralita virtual",
  crm: "Telefonía del CRM",
  whatsapp: "WhatsApp AI",
  voice: "Voice AI",
  sms: "SMS",
};

/** Módulo (licencia y asignación de número) en el que se apoya cada servicio. La telefonía del CRM usa la centralita. */
export const SERVICE_MODULE: Record<TelephonyService, ZadarmaModule> = { pbx: "pbx", crm: "pbx", whatsapp: "whatsapp", voice: "voice", sms: "sms" };

const MODALITY_COPY: Record<LinkModality, { label: string; note: string; disabledNote: string }> = {
  existing_account: { label: MODALITY_LABELS.existing_account, note: MODALITY_STATUS_NOTE.existing_account, disabledNote: "La conexión de cuentas está deshabilitada en este momento." },
  partner_link: { label: MODALITY_LABELS.partner_link, note: MODALITY_STATUS_NOTE.partner_link, disabledNote: "El registro con enlace de socio aún no está abierto." },
  reseller_api: { label: MODALITY_LABELS.reseller_api, note: MODALITY_STATUS_NOTE.reseller_api, disabledNote: "Aplazada y desactivada: no forma parte del recorrido." },
};

export interface OnboardingData {
  accountPath: "existing" | "create" | null;
  numberPath: "have" | "new" | "compatible" | null;
  /** Número propio (no de Zadarma) para WhatsApp AI. */
  compatibleNumber: string | null;
  waitingForNumber: boolean;
  invitationSent: boolean;
  /** Ha explorado (o saltado) el catálogo de numeración y tarifas. */
  catalogViewed: boolean;
  /** Cuándo se le entregó el enlace de registro del programa de socios. No es una atribución de comisión. */
  registrationLinkAt: string | null;
  /** Dice que ya se registró y contrató directamente en el proveedor. */
  contractedOnProvider: boolean;
  services: TelephonyService[];
  checkedAt: string | null;
}
export const EMPTY_ONBOARDING: OnboardingData = { accountPath: null, numberPath: null, compatibleNumber: null, waitingForNumber: false, invitationSent: false, catalogViewed: false, registrationLinkAt: null, contractedOnProvider: false, services: [], checkedAt: null };

export type Access = Record<ZadarmaModule, { allowed: boolean; reason: string | null }>;

/** Conexiones ajenas a Zadarma. Leen datos propios; no llaman a Meta ni al motor de voz. */
export interface Externals {
  whatsappConnected: () => Promise<boolean>;
  voiceEngineReady: () => Promise<boolean>;
  /** ¿Hay un asistente de voz configurado? Sin este dato (o si falla) el diagnóstico lo muestra «sin comprobar». */
  voiceAssistantReady?: () => Promise<boolean>;
  receptionReady?: () => Promise<boolean>;
  /** Resultado de la última lectura o sincronización real con el proveedor (null = nunca comprobada). */
  providerHealth?: () => Promise<boolean | null>;
  /** Antigüedad (ms) de la última comprobación o sincronización con el proveedor; null = se desconoce. */
  providerAgeMs?: () => Promise<number | null>;
  /** ¿Tiene la empresa la licencia de Reception AI? (producto distinto de Voice: no se deduce de `voice-ai`). */
  receptionLicensed?: () => Promise<boolean>;
  /** Reception AI contratada y pendiente de configurar (no es «no contratada»). */
  receptionPendingSetup?: () => Promise<boolean>;
}

export interface ServiceView {
  service: TelephonyService;
  label: string;
  module: ZadarmaModule;
  licensed: boolean;
  /** Se puede elegir: licencia, cuenta y algún número apto. */
  available: boolean;
  selected: boolean;
  state: ServiceState;
  stateLabel: string;
  /** Qué funciona. */
  works: string[];
  /** Qué necesita intervención. */
  pending: string[];
  number: { id: number; e164: string } | null;
  /** Elephant Voice sin número propio: atiende desde una extensión de la centralita, que conserva su número. */
  viaExtension: boolean;
  candidates: Array<{ id: number; e164: string; conflicts: Array<{ severity: "blocking" | "warning"; message: string }> }>;
}

export type DataStatus = "ok" | "no_permission" | "unavailable" | "never";
interface Piece<T> { status: DataStatus; value: T | null }
export interface Usage { from: string; to: string; inbound: number; outbound: number; missed: number; seconds: number; cost: Array<{ currency: string; amount: number }>; unpriced?: number; recent: CallStat[] }
export interface Snapshot { syncedAt: string | null; balance: DataStatus; numbers: DataStatus; tariff: Piece<TariffInfo>; usage: Piece<Usage> }
const EMPTY_SNAPSHOT: Snapshot = { syncedAt: null, balance: "never", numbers: "never", tariff: { status: "never", value: null }, usage: { status: "never", value: null } };

export interface Incident { severity: "danger" | "warning"; message: string }

const PENDING_NUMBER = ["requested", "docs_pending", "reserved", "pending_activation"];
const E164 = /^\+\d{8,15}$/;

export function summarizeUsage(calls: CallStats, from: Date, to: Date): Usage {
  const cost = new Map<string, number>();
  // Una llamada sin moneda es una llamada sin importe informado: no suma, y se cuenta aparte.
  for (const c of calls) if (c.currency) cost.set(c.currency, (cost.get(c.currency) ?? 0) + c.cost);
  return {
    from: from.toISOString(), to: to.toISOString(),
    inbound: calls.filter((c) => c.direction === "in").length,
    outbound: calls.filter((c) => c.direction === "out").length,
    missed: calls.filter((c) => c.direction === "in" && c.disposition !== "answered").length,
    seconds: calls.reduce((a, c) => a + c.seconds, 0),
    cost: calls.billed ?? Array.from(cost.entries()).map(([currency, amount]) => ({ currency, amount: Math.round(amount * 10000) / 10000 })),
    unpriced: calls.unpriced ?? calls.filter((c) => !c.currency).length,
    recent: [...calls].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 20),
  };
}

/** Sin permiso (o el proveedor no entrega el dato) no es lo mismo que «no responde ahora». */
const failureStatus = (e: unknown): DataStatus => (e instanceof ZadarmaError && ["timeout", "unavailable", "rate_limit"].includes(e.kind) ? "unavailable" : "no_permission");

export class OnboardingService {
  constructor(private readonly d: ZadarmaDeps, private readonly ext: Externals) {}

  async data(): Promise<OnboardingData> {
    return { ...EMPTY_ONBOARDING, ...((await this.d.store.getSetting<Partial<OnboardingData>>("onboarding")) ?? {}) };
  }

  /** Guarda por dónde va la persona. Los servicios elegidos exigen su licencia (se comprueba aquí, no en la pantalla). */
  async save(patch: Partial<Omit<OnboardingData, "checkedAt" | "registrationLinkAt">>, access: Access): Promise<OnboardingData> {
    const next: OnboardingData = { ...(await this.data()), ...patch };
    if (patch.services) {
      const denied = patch.services.find((s) => !access[SERVICE_MODULE[s]].allowed);
      if (denied) throw new ZadarmaServiceError("forbidden", access[SERVICE_MODULE[denied]].reason ?? "No está incluido en tu plan.");
      next.services = TELEPHONY_SERVICES.filter((s) => patch.services!.includes(s));
    }
    if (patch.compatibleNumber) {
      if (!access.whatsapp.allowed) throw new ZadarmaServiceError("forbidden", access.whatsapp.reason ?? "No está incluido en tu plan.");
      const n = patch.compatibleNumber.replace(/[\s().-]/g, "");
      if (!E164.test(n)) throw new ZadarmaServiceError("invalid_input", "Escribe el número con prefijo internacional (por ejemplo, +34600111222).");
      next.compatibleNumber = n;
    }
    await this.d.store.setSetting("onboarding", next);
    return next;
  }

  /**
   * Entrega el enlace de socio para que la empresa se registre ELLA MISMA en el proveedor. No crea ninguna cuenta, no contrata y no
   * atribuye comisión (la atribución la confirma una persona). Una empresa que ya tiene cuenta no lo necesita: se conecta.
   */
  async registrationLink(): Promise<{ url: string }> {
    const policy = await this.d.policy();
    if (!policy.modalities.includes("partner_link")) throw new ZadarmaServiceError("precondition", "El registro con enlace de socio aún no está abierto. Si ya tienes cuenta en el proveedor, conéctala.");
    if ((await this.d.store.account()).state !== "none") throw new ZadarmaServiceError("precondition", "Esta empresa ya tiene una cuenta de telefonía: no hace falta registrarse otra vez.");
    const data = await this.data();
    if (data.accountPath === "existing") throw new ZadarmaServiceError("precondition", "Has indicado que ya tienes cuenta: conéctala con sus claves. El enlace de socio es solo para cuentas nuevas.");
    let url: string;
    try {
      ({ url } = await this.d.partnerLink.issue(this.d.tenantId()));
    } catch (e) {
      if (e instanceof PartnerLinkUnavailable) throw new ZadarmaServiceError("unavailable", e.message);
      throw e;
    }
    await this.d.store.setSetting("onboarding", { ...data, accountPath: "create", invitationSent: true, registrationLinkAt: this.d.now().toISOString() });
    return { url };
  }

  /** Solo del recorrido de prueba: el cliente «contrata» el número en Zadarma y después se sincroniza. */
  async simulateExternalContract(sim: { contractExternally: (e164?: string) => string }, e164?: string): Promise<{ e164: string }> {
    if (this.d.mode() !== "simulated") throw new ZadarmaServiceError("forbidden", "Solo disponible en el recorrido de prueba.");
    if ((await this.d.store.account()).state !== "active") throw new ZadarmaServiceError("precondition", "Primero conecta la cuenta de telefonía.");
    const number = sim.contractExternally(e164);
    await new NumbersService(this.d).syncNumbers();
    return { e164: number };
  }

  private async services(o: { access: Access; setup?: Access; data: OnboardingData; account: AccountState; numbers: ZadarmaNumber[] }): Promise<ServiceView[]> {
    const { access, data, account, numbers } = o;
    const sim = this.d.mode() === "simulated";
    const ok: ServiceState = sim ? "simulated_ok" : "operational";
    const pbx = access.pbx.allowed || access.voice.allowed ? await new PbxService(this.d).get() : null;
    const calls = access.pbx.allowed ? await this.d.store.calls({ limit: 1 }) : [];
    const meta = access.whatsapp.allowed ? await this.ext.whatsappConnected().catch(() => false) : false;
    const engine = access.voice.allowed ? await this.ext.voiceEngineReady().catch(() => false) : false;
    const sipSaved = access.voice.allowed ? await this.sipSaved() : false;
    const centralNumber = numbers.find((n) => n.assignments.some((a) => a.module === "pbx")) ?? null;

    return TELEPHONY_SERVICES.map((service): ServiceView => {
      const module = SERVICE_MODULE[service];
      const licensed = access[module].allowed;
      const assigned = numbers.find((n) => n.assignments.some((a) => a.module === module)) ?? null;
      const candidates = licensed && account === "active"
        ? numbers.filter((n) => eligibleFor(module, n).ok).map((n) => ({ id: n.id, e164: n.e164, conflicts: numberConflicts(Array.from(new Set([...n.assignments.map((a) => a.module), module]))) }))
        : [];
      const viaExtension = service === "voice" && licensed && account === "active" && !assigned && (sipSaved || !!centralNumber);
      const works: string[] = [];
      const pending: string[] = [];
      const view = (state: ServiceState, available: boolean): ServiceView => ({
        service, label: SERVICE_LABELS[service], module, licensed, available, selected: data.services.includes(service),
        state, stateLabel: SERVICE_STATE_LABELS[state], works, pending, candidates,
        number: assigned ? { id: assigned.id, e164: assigned.e164 } : null, viaExtension,
      });

      if (!licensed && o.setup?.[module].allowed) {
        pending.push("Ya lo tienes contratado: complétalo en Mi Big Elephant («Completar configuración»). No hay que comprar nada.");
        return view("pending_setup", false);
      }
      if (!licensed) {
        pending.push(access[module].reason ?? "No está incluido en tu plan.");
        // SMS sin producto abierto no es «no contratado»: todavía no se vende.
        return view(service === "sms" && /pendiente de decisión/.test(access[module].reason ?? "") ? "unavailable" : "not_licensed", false);
      }
      // WhatsApp puede usar un número propio: no necesita ni cuenta de telefonía ni número de Zadarma.
      if (service === "whatsapp" && (data.compatibleNumber || meta)) {
        if (data.compatibleNumber) works.push(`Número propio indicado: ${data.compatibleNumber}.`);
        if (meta) { works.push("Meta ha verificado la conexión de WhatsApp."); return view("operational", true); }
        pending.push("Pendiente de verificación en Meta: es un paso aparte y lo aprueba Meta, no Elephant ni Zadarma.");
        return view("needs_action", true);
      }
      if (account !== "active") {
        pending.push("Primero conecta la cuenta de telefonía.");
        return view("unavailable", service === "whatsapp");
      }
      works.push("Cuenta de telefonía conectada.");
      if (viaExtension) {
        works.push(centralNumber
          ? `Elephant Voice no necesita número propio: ${centralNumber.e164} sigue en la centralita y el agente atiende desde una extensión.`
          : "El agente atiende desde una extensión de tu centralita, sin número propio.");
        if (sipSaved) works.push("Extensión SIP del agente guardada.");
        else pending.push("Guarda en «Llamadas IA» la extensión SIP del agente (la extensión de tu centralita que contestará).");
        if (!engine) pending.push("Falta conectar el motor de voz en «Llamadas IA» › Puesta en marcha.");
        else works.push("Motor de voz conectado.");
        if (!pbx?.config.voiceTransfer.destination) pending.push("Falta elegir a quién pasar la conversación.");
        else works.push("Destino de transferencia definido.");
        if (!sim) pending.push("En tu centralita, haz que las llamadas sin contestar pasen a esa extensión: Elephant no puede comprobarlo. Las llamadas reales siguen bloqueadas hasta completar la prueba con audio real.");
        return view(pending.length ? "needs_action" : ok, true);
      }
      if (!assigned) {
        if (candidates.length) { pending.push("Elige el número que usará este servicio."); return view("not_configured", true); }
        pending.push(service === "sms" ? "Falta un número que pueda enviar SMS." : "Falta un número activo que sirva para este servicio.");
        return view(service === "whatsapp" ? "not_configured" : "unavailable", service === "whatsapp");
      }
      const fit = eligibleFor(module, assigned);
      if (!fit.ok) { pending.push(fit.reason); return view("needs_action", true); }
      works.push(`Número asignado: ${assigned.e164}.`);
      if (module === "voice" || module === "pbx") pending.push(...numberConflicts(assigned.assignments.map((a) => a.module)).filter((c) => c.severity === "blocking").map((c) => c.message));

      switch (service) {
        case "pbx":
        case "crm": {
          if (!pbx?.appliedAt) pending.push("Falta configurar y aplicar la centralita (extensiones y a dónde va la llamada).");
          else works.push("Centralita configurada y aplicada.");
          if (service === "crm") {
            if (!pbx?.config.extensions.length) pending.push("Falta al menos una extensión para llamar desde el CRM.");
            if (!this.d.webhookUrl()) pending.push("Tu empresa no tiene una dirección pública para recibir los avisos de llamadas.");
            else if (!sim && !calls.length) pending.push("Aún no ha llegado ningún aviso de llamada: añade la dirección de avisos en tu cuenta de Zadarma y haz una llamada.");
          }
          return view(pending.length ? "needs_action" : ok, true);
        }
        case "whatsapp":
          pending.push("Pendiente de verificación en Meta: tener un número no significa que WhatsApp esté conectado.");
          return view("needs_action", true);
        case "voice": {
          if (!engine) pending.push("Falta conectar el motor de voz en «Llamadas IA» › Puesta en marcha.");
          else works.push("Motor de voz conectado.");
          if (!pbx?.config.voiceTransfer.destination) pending.push("Falta elegir a quién pasar la conversación.");
          else works.push("Destino de transferencia definido.");
          if (!sim) pending.push("Las llamadas reales siguen bloqueadas hasta completar la prueba con audio real.");
          return view(pending.length ? "needs_action" : ok, true);
        }
        default:
          return view(ok, true);
      }
    });
  }

  /** `setup`: acceso de configuración (licencia contratada y pendiente de configurar): cuenta como «activado» para el recorrido, pero no abre el servicio. */
  async view(access: Access, setup?: Access) {
    const policy = await this.d.policy();
    const account = await this.d.store.account();
    const numbers = await this.d.store.numbers();
    const data = await this.data();
    const services = await this.services({ access, setup, data, account: account.state, numbers });
    const selected = services.filter((s) => s.selected);
    const isReady = (s: ServiceView) => s.state === "operational" || s.state === "simulated_ok";
    const wanted = Array.from(new Set(selected.map((s) => s.module)));
    const ready = wanted.filter((m) => selected.filter((s) => s.module === m).every(isReady));
    const activeNumbers = numbers.filter((n) => n.status === "active").length;
    const blockingIssues = numbers.filter((n) => n.assignments.length && (n.status === "suspended" || n.documents.state === "rejected")).length
      + numbers.filter((n) => numberConflicts(n.assignments.map((a) => a.module)).some((c) => c.severity === "blocking")).length;
    const state: ProcessState = processState({
      account: account.state, invitationSent: data.invitationSent, waitingForNumber: data.waitingForNumber, activeNumbers,
      pendingNumbers: numbers.filter((n) => PENDING_NUMBER.includes(n.status)).length,
      assignments: numbers.reduce((a, n) => a + n.assignments.length, 0), blockingIssues, wanted, ready,
    });

    const connected = account.state === "active";
    const ownNumberEnough = !!data.compatibleNumber && data.services.every((s) => s === "whatsapp");
    const steps: Record<"account" | "number" | "services" | "check", ModuleStepState> = {
      account: connected ? "done" : account.state === "rejected" || account.state === "disconnected" ? "error" : "todo",
      number: activeNumbers > 0 || ownNumberEnough ? "done" : connected ? "todo" : "later",
      services: selected.length ? "done" : connected || data.compatibleNumber ? "todo" : "later",
      check: selected.length && selected.every(isReady) ? "done" : selected.length ? "todo" : "later",
    };

    const configurable = setup ?? access;
    const licensedAny = ZADARMA_MODULES.some((m) => configurable[m].allowed);
    const anyReason = ZADARMA_MODULES.map((m) => access[m].reason).find(Boolean) ?? null;
    const facts: JourneyFacts = {
      activated: licensedAny && policy.mode !== "off", activationReason: licensedAny ? null : anyReason ?? "La telefonía no está incluida en tu plan.",
      accountPath: connected && !data.accountPath ? "existing" : data.accountPath, catalogViewed: data.catalogViewed,
      registrationLinkIssued: !!data.registrationLinkAt, contractedOnProvider: data.contractedOnProvider, linked: connected,
      numbersReady: activeNumbers > 0 || ownNumberEnough, numbersChecked: data.checkedAt !== null || activeNumbers > 0,
      servicesSelected: selected.length, servicesAssigned: selected.filter((s) => s.number || s.viaExtension || (s.service === "whatsapp" && !!data.compatibleNumber)).length,
      servicesReady: selected.filter(isReady).length, blockingIssues,
    };
    const steps10 = journey(facts);
    return {
      mode: this.d.mode(),
      process: { state, label: PROCESS_STATE_LABELS[state] },
      commercial: ZADARMA_MODULES.map((m) => ({ module: m, label: MODULE_LABELS[m], licensed: access[m].allowed, pendingSetup: !access[m].allowed && configurable[m].allowed, reason: access[m].reason })),
      services,
      steps,
      data,
      account: {
        state: account.state, confirmation: account.confirmation, balance: account.balance, currency: account.currency,
        holderEmail: account.holder?.email ?? null, realActionsOpen: this.d.mode() === "simulated" || this.d.realActionsOpen(),
      },
      numbers,
      modalities: LINK_MODALITIES.map((id) => {
        const enabled = policy.modalities.includes(id);
        return { id, label: MODALITY_COPY[id].label, primary: (MAIN_MODALITIES as readonly string[]).includes(id), deferred: (DEFERRED_MODALITIES as readonly string[]).includes(id), enabled, note: enabled ? MODALITY_COPY[id].note : MODALITY_COPY[id].disabledNote };
      }),
      journey: steps10,
      currentStep: currentStep(steps10)?.id ?? null,
      registration: { open: policy.modalities.includes("partner_link"), issuedAt: data.registrationLinkAt },
      partnerPublicUrl: policy.modalities.includes("partner_link") ? policy.partnerPublicUrl : null,
      orderingCountries: policy.orderingCountries,
      webhookUrl: this.d.webhookUrl(),
      webhookReadiness: await readyForWebhook(this.d),
    };
  }

  /** «Comprobar»: trae los números del proveedor (si hay cuenta) y vuelve a evaluar cada servicio. */
  async check(access: Access, setup?: Access) {
    if ((await this.d.store.account()).state === "active") await new NumbersService(this.d).syncNumbers();
    await this.d.store.setSetting("onboarding", { ...(await this.data()), checkedAt: this.d.now().toISOString() });
    return this.view(access, setup);
  }

  /**
   * Diagnóstico de comunicaciones: ocho estados independientes (cuenta, numeración, centralita, extensiones, Voice AI,
   * Reception AI, WhatsApp AI y SMS) y el estado general de Elephant Voice con su detalle. Solo lee; no llama a nadie.
   */
  async diagnosis(access: Access, setup?: Access) {
    const account = await this.d.store.account();
    const numbers = await this.d.store.numbers();
    const pbx = await new PbxService(this.d).get();
    const threshold = (await this.d.store.getSetting<{ lowBalance: number | null }>("alerts"))?.lowBalance ?? null;
    const opt = async (fn?: () => Promise<boolean>): Promise<boolean | null> => (fn ? fn().catch(() => null) : null);
    const providerOk = this.ext.providerHealth ? await this.ext.providerHealth().catch(() => null) : null;
    const providerAgeMs = this.ext.providerAgeMs ? await this.ext.providerAgeMs().catch(() => null) : null;
    const receptionLicensed = this.ext.receptionLicensed ? await this.ext.receptionLicensed().catch(() => false) : false;
    const to = pbx.config.voiceTransfer.destination;
    const facts: TelephonyFacts = {
      account: account.state,
      providerOk,
      providerAgeMs,
      lowBalance: threshold != null && account.balance != null && account.balance < threshold,
      numbers: numbers.map((n) => ({ status: n.status, capabilities: n.capabilities, modules: n.assignments.map((a) => a.module) })),
      pbx: { applied: pbx.appliedAt !== null, extensions: pbx.config.extensions.length, extensionsWithPerson: pbx.config.extensions.filter((e) => e.name.trim()).length, sipSlots: pbx.config.extensions.length },
      voiceEngine: access.voice.allowed ? await opt(this.ext.voiceEngineReady) : null,
      voiceAssistant: access.voice.allowed ? await opt(this.ext.voiceAssistantReady) : null,
      voiceTransfer: !!to && (E164.test(to) || pbx.config.extensions.some((e) => e.number === to)),
      voiceViaExtension: access.voice.allowed ? await this.sipSaved() : false,
      receptionConfigured: await opt(this.ext.receptionReady),
      whatsappMeta: access.whatsapp.allowed ? await opt(this.ext.whatsappConnected) : null,
      smsSender: numbers.some((n) => n.assignments.some((a) => a.module === "sms")),
      licensed: { telephony: access.pbx.allowed || access.voice.allowed || access.whatsapp.allowed, phone: access.pbx.allowed, pbx: access.pbx.allowed, voice: access.voice.allowed, reception: receptionLicensed, whatsapp: access.whatsapp.allowed, sms: access.sms.allowed },
    };
    const receptionPending = !receptionLicensed && this.ext.receptionPendingSetup ? await this.ext.receptionPendingSetup().catch(() => false) : false;
    const contracted = (m: ZadarmaModule) => !access[m].allowed && !!setup?.[m].allowed;
    const waiting: Partial<Record<DiagService, boolean>> = {
      pbx: contracted("pbx"), sip: contracted("pbx"), voice_ai: contracted("voice"), reception_ai: receptionPending, whatsapp_ai: contracted("whatsapp"), sms: contracted("sms"),
    };
    // Contratado y sin marcar como operativo: se dice así; «no incluido» haría pensar en volver a comprarlo.
    const items = diagnoseTelephony(facts).map((i) => (i.state === "not_licensed" && waiting[i.service]
      ? { ...i, state: "pending" as const, stateLabel: "Contratado, pendiente de configuración" }
      : i));
    // Elephant Phone (telefonía convencional, sin IA) y Elephant Voice (la incluye, más el agente) se resumen por separado
    return { items, phone: access.pbx.allowed ? rollup(items, ["account", "numbers", "pbx", "sip", "sms"]) : null, voice: rollup(items, ["account", "numbers", "pbx", "sip", "voice_ai"]) };
  }

  /** Comprobación previa de Voice AI (conexión y transferencia). No llama a nadie. */
  async voiceChecks(access: Access) {
    const account = await this.d.store.account();
    const numbers = await this.d.store.numbers();
    const num = numbers.find((n) => n.assignments.some((a) => a.module === "voice")) ?? null;
    const pbx = await new PbxService(this.d).get();
    const to = pbx.config.voiceTransfer.destination;
    const engine = access.voice.allowed ? await this.ext.voiceEngineReady().catch(() => false) : false;
    const conflict = num ? numberConflicts(num.assignments.map((a) => a.module)).find((c) => c.severity === "blocking") : undefined;
    const sipSaved = access.voice.allowed ? await this.sipSaved() : false;
    const central = numbers.find((n) => n.assignments.some((a) => a.module === "pbx")) ?? null;
    const viaExtension = !num && (sipSaved || !!central);
    const route = viaExtension
      ? [
          { label: "Extensión SIP del agente guardada", ok: sipSaved, detail: sipSaved ? null : "Solo hace falta si el agente usa una extensión propia (guárdala en «Llamadas IA»). Si tu extensión desvía directamente a la dirección SIP del agente, no se guarda nada aquí y esta pantalla no puede comprobarlo." },
          { label: "El número sigue en la centralita", ok: true, detail: central ? `${central.e164}: el agente atiende como extensión, sin quitarle el número.` : null },
        ]
      : [
          { label: "Número activo asignado al agente", ok: !!num && eligibleFor("voice", num).ok, detail: num ? null : "Elige un número que reciba llamadas." },
          { label: "El número solo atiende con Voice AI", ok: !!num && !conflict, detail: conflict?.message ?? null },
        ];
    const validTransfer = !!to && (E164.test(to) || pbx.config.extensions.some((e) => e.number === to));
    return {
      checks: [
        { label: "Cuenta de telefonía conectada", ok: account.state === "active", detail: account.state === "active" ? null : "Conéctala en el asistente de telefonía." },
        ...route,
        { label: "Motor de voz conectado", ok: engine, detail: engine ? null : "Complétalo en «Llamadas IA» › Puesta en marcha." },
        { label: "Transferencia a una persona", ok: validTransfer, detail: validTransfer ? null : "Indica una extensión de tu centralita o un teléfono con prefijo." },
      ],
      realCalls: { blocked: true, reason: "Esta comprobación no llama a nadie: el enlace con audio real entre la telefonía y el motor de voz solo lo confirma una llamada." },
    };
  }

  private async sipSaved(): Promise<boolean> {
    return new SipCredentialsService(this.d).status().then((s) => s.configured, () => false);
  }

  // ── Panel ────────────────────────────────────────────────────────────────────────

  async panel(access: Access, setup?: Access) {
    const account = await this.d.store.account();
    const numbers = await this.d.store.numbers();
    const snapshot = (await this.d.store.getSetting<Snapshot>("snapshot")) ?? EMPTY_SNAPSHOT;
    const threshold = (await this.d.store.getSetting<{ lowBalance: number | null }>("alerts"))?.lowBalance ?? null;
    const month = this.monthStart().toISOString();
    const sms = access.sms.allowed ? (await this.d.store.smsList({ limit: 1000, direction: "out" })).filter((m) => m.createdAt >= month) : null;
    const pbx = access.pbx.allowed ? await new PbxService(this.d).get() : null;
    const orders = await this.d.store.orders();
    const low = threshold != null && account.balance != null && account.balance < threshold;

    const incidents: Incident[] = [];
    const add = (severity: Incident["severity"], message: string) => incidents.push({ severity, message });
    if (account.state === "disconnected") add("danger", "La cuenta está desconectada: la telefonía está parada.");
    else if (account.state !== "active") add("warning", "La cuenta de telefonía aún no está conectada.");
    if (low) add("warning", "El saldo de Zadarma está por debajo del aviso que has fijado: recárgalo en Zadarma.");
    if (snapshot.numbers === "unavailable" || snapshot.balance === "unavailable") add("warning", "Zadarma no respondió en la última actualización: se muestran los datos anteriores.");
    if (snapshot.numbers === "no_permission" || snapshot.balance === "no_permission") add("danger", "Zadarma ha rechazado la consulta: revisa las claves de la cuenta.");
    const soon = new Date(this.d.now().getTime() + 7 * 864e5).toISOString();
    for (const n of numbers) {
      if (n.status === "suspended") add("danger", `${n.e164} está suspendido.`);
      if (n.documents.state === "missing" || n.documents.state === "rejected") add("warning", `${n.e164}: Zadarma pide documentación del titular. Resuélvelo en tu cuenta de Zadarma.`);
      if (n.status === "active" && n.paidUntil && n.paidUntil < soon && !n.autoRenew) add("warning", `${n.e164} caduca pronto y no se renueva solo.`);
      for (const c of numberConflicts(n.assignments.map((a) => a.module))) add(c.severity === "blocking" ? "danger" : "warning", `${n.e164}: ${c.message}`);
    }
    if (orders.some((o) => o.state === "uncertain" || o.state === "submitting")) add("warning", "Hay una solicitud de número por comprobar en «Mis números».");

    return {
      mode: this.d.mode(),
      connection: { state: account.state, connected: account.state === "active" },
      balance: {
        amount: account.balance, currency: account.currency, threshold, low,
        status: (snapshot.balance === "never" && account.balance != null ? "ok" : snapshot.balance) as DataStatus,
      },
      syncedAt: snapshot.syncedAt,
      tariff: snapshot.tariff,
      usage: snapshot.usage,
      sms: sms ? { sent: sms.filter((m) => m.status === "sent" || m.status === "delivered").length, failed: sms.filter((m) => m.status === "failed").length } : null,
      numbers: numbers.map((n) => ({ id: n.id, e164: n.e164, destination: n.destination, status: n.status, monthlyFee: n.monthlyFee, currency: n.currency, paidUntil: n.paidUntil, services: n.assignments.map((a) => MODULE_LABELS[a.module]) })),
      pbx: pbx ? { configured: !!pbx.config.extensions.length, appliedAt: pbx.appliedAt ?? null, extensions: pbx.config.extensions.length, groups: pbx.config.groups.length } : null,
      incidents,
      licences: ZADARMA_MODULES.map((m) => ({ module: m, label: MODULE_LABELS[m], licensed: access[m].allowed, pendingSetup: !access[m].allowed && !!setup?.[m].allowed })),
    };
  }

  private monthStart(): Date {
    const n = this.d.now();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), 1));
  }

  /** Única consulta al proveedor del panel: números, saldo, tarifa y consumo del mes. Cada dato falla por separado. */
  async refreshPanel(): Promise<{ syncedAt: string }> {
    if ((await this.d.store.account()).state !== "active") throw new ZadarmaServiceError("precondition", "Primero conecta la cuenta de telefonía.");
    const prev = (await this.d.store.getSetting<Snapshot>("snapshot")) ?? EMPTY_SNAPSHOT;
    const syncedAt = this.d.now().toISOString();
    // Zadarma limita las estadísticas a pocas peticiones por minuto: si todo se leyó hace un momento, no se repite.
    const recent = prev.syncedAt != null && this.d.now().getTime() - Date.parse(prev.syncedAt) < 60_000;
    if (recent && [prev.numbers, prev.balance, prev.tariff.status, prev.usage.status].every((x) => x === "ok")) return { syncedAt: prev.syncedAt! };
    const numbers = new NumbersService(this.d);
    const attempt = async (fn: () => Promise<unknown>): Promise<DataStatus> => {
      try { await fn(); return "ok"; } catch (e) {
        if (e instanceof ZadarmaServiceError) return e.code === "unavailable" ? "unavailable" : "no_permission";
        return failureStatus(e);
      }
    };
    const piece = async <T>(old: Piece<T>, fn: () => Promise<T | null>): Promise<Piece<T>> => {
      try {
        const value = await fn();
        return value == null ? { status: "no_permission", value: null } : { status: "ok", value };
      } catch (e) {
        const status = failureStatus(e);
        return { status, value: status === "unavailable" ? old.value : null };
      }
    };
    const from = this.monthStart();
    const to = this.d.now();
    const next: Snapshot = {
      syncedAt,
      numbers: await attempt(() => numbers.syncNumbers()),
      balance: await attempt(() => numbers.refreshBalance()),
      tariff: await piece<TariffInfo>(prev.tariff, async () => (await this.d.api()).tariff()),
      usage: await piece<Usage>(prev.usage, async () => summarizeUsage(await (await this.d.api()).statistics(from, to), from, to)),
    };
    await this.d.store.setSetting("snapshot", next);
    return { syncedAt };
  }

  async setLowBalanceThreshold(value: number | null): Promise<void> {
    if (value != null && !(value >= 0 && value <= 100000)) throw new ZadarmaServiceError("invalid_input", "Indica un importe válido.");
    await this.d.store.setSetting("alerts", { lowBalance: value });
  }
}

/**
 * Registro central de solicitudes de Elephant Connect por empresa (plano de control, registro 0026). Funciones puras.
 *
 * Una solicitud = una empresa que pide un servicio de Connect (hoy, la telefonía con Zadarma). Mientras esté abierta no puede
 * haber otra de la misma empresa y servicio (lo impone la base con una clave única, no solo este código).
 *
 * Los hechos del recorrido de España llegan de dos fuentes y nunca se mezclan sin decir de cuál vienen:
 *  - `api`: lo que Elephant leyó del proveedor (lo empuja el Core de la empresa operadora). Manda sobre lo anotado a mano.
 *  - `manual`: lo que una persona ha confirmado (operador o cliente), con quién y cuándo.
 * Lo que ninguna fuente sabe es «No disponible» (null): no se supone ni se rellena.
 */
import { SPAIN_STEP_IDS, SPAIN_STEP_VERIFICATION, MANUAL_STEP_IDS, spainJourney, type ManualStepId, type SpainFacts, type SpainStep, type SpainStepId, type StepVerification } from "./zadarmaSocios";

export const CONNECT_SERVICES = ["telephony"] as const;
export type ConnectService = (typeof CONNECT_SERVICES)[number];
export const CONNECT_SERVICE_LABELS: Record<ConnectService, string> = { telephony: "Elephant Connect · Telefonía (Zadarma)" };

export const CONNECT_STATUSES = ["requested", "in_progress", "waiting_client", "completed", "cancelled"] as const;
export type ConnectStatus = (typeof CONNECT_STATUSES)[number];
export const CONNECT_OPEN_STATUSES: readonly ConnectStatus[] = ["requested", "in_progress", "waiting_client"];
export const CONNECT_STATUS_LABELS: Record<ConnectStatus, string> = {
  requested: "Solicitada",
  in_progress: "En gestión",
  waiting_client: "Esperando al cliente",
  completed: "Completada",
  cancelled: "Cancelada",
};
export const isOpenStatus = (s: ConnectStatus) => CONNECT_OPEN_STATUSES.includes(s);

/** Una solicitud cerrada no se reabre (se crea otra); entre las abiertas se puede pasar a cualquiera distinta. */
export function canTransition(from: ConnectStatus, to: ConnectStatus): boolean {
  return from !== to && isOpenStatus(from);
}

export const ITEM_KINDS = ["incident", "action"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
export const ITEM_KIND_LABELS: Record<ItemKind, string> = { incident: "Incidencia", action: "Acción pendiente" };
export const ITEM_TEXT_MAX = 500;

export const CONNECT_LOCALES = ["es", "de"] as const;
export type ConnectLocale = (typeof CONNECT_LOCALES)[number];

/** Hechos que lee la API del proveedor. Cada uno es true/false o null («no se pudo comprobar»). */
export interface ApiFacts {
  registrationFiled?: boolean | null;
  confirmed?: boolean | null;
  funded?: boolean | null;
  numberOrdered?: boolean | null;
  numberActive?: boolean | null;
}
export const API_FACT_KEYS = ["registrationFiled", "confirmed", "funded", "numberOrdered", "numberActive"] as const;

/** Pasos confirmados a mano: quién (rol) y cuándo. */
export type ManualConfirmations = Partial<Record<ManualStepId, { by: "operator" | "client"; at: number; actor: string }>>;

export type StepEvidence = "api" | "operator" | "client" | null;
export interface CentralStep extends SpainStep {
  /** De dónde sale que el paso está hecho (null = nadie lo ha acreditado). */
  evidence: StepEvidence;
  /** ¿Puede una persona darlo por hecho desde el CRM? Los de API solo los fija la lectura del proveedor. */
  manualAllowed: boolean;
}

export const isManualStep = (id: string): id is ManualStepId => (MANUAL_STEP_IDS as readonly string[]).includes(id);

/** Recorrido de una solicitud: hechos de API primero, luego las confirmaciones manuales; null donde nadie lo sabe. */
export function centralJourney(api: ApiFacts | null, manual: ManualConfirmations | null): CentralStep[] {
  const a = api ?? {};
  const m = manual ?? {};
  const yes = (id: ManualStepId) => (m[id] ? true : null);
  const facts: SpainFacts = {
    requested: true,
    registrationFiled: a.registrationFiled ?? yes("registration"),
    confirmed: a.confirmed ?? null,
    funded: a.funded ?? null,
    numberOrdered: a.numberOrdered ?? yes("number_order"),
    numberActive: a.numberActive ?? null,
    numberRegistered: a.numberActive === true ? true : yes("number_registered"),
    servicesConfigured: yes("services"),
  };
  const evidenceOf = (id: SpainStepId): StepEvidence => {
    switch (id) {
      case "request": return "client";
      case "registration": return a.registrationFiled != null ? "api" : m.registration ? m.registration.by : null;
      case "confirmation": return a.confirmed != null ? "api" : null;
      case "recharge": return a.funded != null ? "api" : null;
      case "number_order": return a.numberOrdered != null ? "api" : m.number_order ? m.number_order.by : null;
      case "number_registered": return a.numberActive === true ? "api" : m.number_registered ? m.number_registered.by : null;
      case "activation": return a.numberActive != null ? "api" : null;
      case "services": return m.services ? m.services.by : null;
    }
  };
  return spainJourney(facts).map((s) => ({ ...s, evidence: s.state === "done" ? evidenceOf(s.id) : null, manualAllowed: isManualStep(s.id) }));
}

/** Etiquetas de verificación para la vista del operador. */
export const STEP_VERIFICATION_LABEL: Record<StepVerification, string> = { api: "Verificable por API", client: "Confirma el cliente", operator: "Confirma el operador" };
export { SPAIN_STEP_IDS, SPAIN_STEP_VERIFICATION };

/** Limpia una nota de incidencia o acción: sin saltos raros ni espacios de más. */
export function cleanItemText(raw: string): string | null {
  const t = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/\s+/g, " ").trim();
  return t.length > 0 && t.length <= ITEM_TEXT_MAX ? t : null;
}

export const CONNECT_TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

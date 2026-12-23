/**
 * Programa de socios de Zadarma (reseller) y recorrido de contratación en España. Funciones puras, sin red ni base de datos.
 *
 * Condiciones comunicadas por el proveedor para España: el cliente se registra como cliente asociado de Big Elephant, confirma su
 * cuenta con el enlace que le envía Zadarma, recarga, y SOLO EL USUARIO FINAL puede pedir y pagar su numeración, que queda a su
 * nombre. Big Elephant comercializa su software y sus servicios tecnológicos; no contrata ni paga numeración española por el cliente.
 *
 * Regla de datos: lo que el proveedor no informa es `null` («No disponible»); nunca se rellena con un valor inventado.
 */

export const SPAIN_STEP_IDS = ["request", "registration", "confirmation", "recharge", "number_order", "number_registered", "activation", "services"] as const;
export type SpainStepId = (typeof SPAIN_STEP_IDS)[number];

/** Quién hace el paso. `client_on_zadarma`: lo completa el cliente directamente en Zadarma; Elephant solo lo observa. */
export type StepOwner = "client" | "big_elephant" | "client_on_zadarma" | "elephant_auto";

export const SPAIN_STEP_OWNER: Record<SpainStepId, StepOwner> = {
  request: "client",
  registration: "big_elephant",
  confirmation: "client_on_zadarma",
  recharge: "client_on_zadarma",
  number_order: "client_on_zadarma",
  number_registered: "client_on_zadarma",
  activation: "elephant_auto",
  services: "client",
};

export const SPAIN_STEP_LABELS: Record<SpainStepId, string> = {
  request: "El cliente solicita Elephant Connect",
  registration: "Big Elephant tramita su registro como cliente asociado",
  confirmation: "El cliente confirma su cuenta con el enlace que le envía Zadarma",
  recharge: "El cliente recarga saldo en Zadarma",
  number_order: "El cliente solicita y paga su número directamente en Zadarma",
  number_registered: "La numeración queda registrada a nombre del cliente",
  activation: "Elephant detecta la activación",
  services: "El cliente configura los servicios disponibles",
};

/**
 * Cómo se comprueba cada paso. `api`: Elephant lo verifica solo con la API del proveedor (nada que confirmar a mano).
 * `client`: solo lo sabe el cliente: lo confirma él o lo anota el operador con su palabra. `operator`: lo confirma el operador
 * de Big Elephant (la API no lo expone). Lo que la API no expone NO se infiere: queda pendiente de confirmación.
 */
export type StepVerification = "api" | "client" | "operator";
export const SPAIN_STEP_VERIFICATION: Record<SpainStepId, StepVerification> = {
  request: "client",
  registration: "api",
  confirmation: "api",
  recharge: "api",
  number_order: "client",
  number_registered: "operator",
  activation: "api",
  services: "client",
};
export const VERIFICATION_LABELS: Record<StepVerification, string> = {
  api: "Se verifica por API",
  client: "Lo confirma el cliente",
  operator: "Lo confirma el operador",
};
/** Pasos que una persona puede dar por hechos en el registro central (los de API solo los fija la lectura del proveedor). */
export const MANUAL_STEP_IDS = ["registration", "number_order", "number_registered", "services"] as const;
export type ManualStepId = (typeof MANUAL_STEP_IDS)[number];
/** Área oficial de socios del proveedor: ahí se consultan recargas, comisiones y liquidaciones (la API oficial no las ofrece). */
export const PARTNER_AREA_URL = "https://my.zadarma.com/resellers/";

export const OWNER_LABELS: Record<StepOwner, string> = {
  client: "Lo haces tú en Elephant",
  big_elephant: "Lo hace Big Elephant",
  client_on_zadarma: "Lo haces tú directamente en Zadarma",
  elephant_auto: "Elephant lo detecta solo",
};

/** Hechos observables de un cliente. `null` = el proveedor (o Elephant) no lo informa: se muestra «No disponible», nunca un valor supuesto. */
export interface SpainFacts {
  requested: boolean | null;
  registrationFiled: boolean | null;
  confirmed: boolean | null;
  funded: boolean | null;
  numberOrdered: boolean | null;
  numberActive: boolean | null;
  /** Numeración registrada a nombre del cliente (documentación aceptada). Si no se informa, se toma `numberActive`. */
  numberRegistered?: boolean | null;
  servicesConfigured: boolean | null;
}

export type SpainStepState = "done" | "current" | "todo";
export interface SpainStep {
  id: SpainStepId;
  n: number;
  label: string;
  owner: StepOwner;
  verification: StepVerification;
  state: SpainStepState;
  /** El hecho de este paso no se conoce: el estado es una deducción de los pasos siguientes o «pendiente de comprobar». */
  known: boolean;
}

const FACT_OF: Record<SpainStepId, keyof SpainFacts> = {
  request: "requested", registration: "registrationFiled", confirmation: "confirmed", recharge: "funded", number_order: "numberOrdered",
  number_registered: "numberRegistered", activation: "numberActive", services: "servicesConfigured",
};

/**
 * Pasos del recorrido. Si un paso posterior consta como hecho, los anteriores también lo están (no se puede activar un número sin
 * cuenta confirmada). El primer paso que no consta como hecho es el actual; el resto, pendientes.
 */
export function spainJourney(f: SpainFacts): SpainStep[] {
  const raw = SPAIN_STEP_IDS.map((id) => (id === "number_registered" ? (f.numberRegistered ?? f.numberActive) : f[FACT_OF[id]]));
  let lastDone = -1;
  raw.forEach((v, i) => { if (v === true) lastDone = i; });
  let currentTaken = false;
  return SPAIN_STEP_IDS.map((id, i): SpainStep => {
    const implied = i < lastDone && raw[i] !== true;
    const done = raw[i] === true || implied;
    const base = { id, n: i + 1, label: SPAIN_STEP_LABELS[id], owner: SPAIN_STEP_OWNER[id], verification: SPAIN_STEP_VERIFICATION[id], known: raw[i] !== null || implied };
    if (done) return { ...base, state: "done" };
    if (!currentTaken) { currentTaken = true; return { ...base, state: "current" }; }
    return { ...base, state: "todo" };
  });
}

export const currentSpainStep = (steps: readonly SpainStep[]): SpainStep | null => steps.find((s) => s.state === "current") ?? null;

/** Etapa resumida de un cliente asociado, para listados y filtros. */
export const PARTNER_STAGES = ["requested", "registering", "awaiting_confirmation", "confirmed", "funded", "number_pending", "active", "unavailable"] as const;
export type PartnerStage = (typeof PARTNER_STAGES)[number];
export const PARTNER_STAGE_LABELS: Record<PartnerStage, string> = {
  requested: "Solicitud recibida: falta tramitar el registro",
  registering: "Registro enviado a Zadarma: se está comprobando",
  awaiting_confirmation: "Esperando que el cliente confirme su cuenta en Zadarma",
  confirmed: "Cuenta confirmada: falta la recarga del cliente",
  funded: "Con saldo: falta que el cliente pida su número",
  number_pending: "Número solicitado: pendiente de documentación o activación",
  active: "Activo: ya se pueden configurar los servicios",
  unavailable: "Estado no disponible",
};

/** Hechos que aporta la lista del socio para un cliente (saldo y estado de cuenta; el proveedor no lista la numeración del cliente). */
export function factsFromProviderClient(u: { active: boolean; balance: number | null } | null, o: { registrationFiled?: boolean; numbersActive?: boolean | null } = {}): SpainFacts {
  return {
    requested: true,
    registrationFiled: o.registrationFiled ?? (u ? true : null),
    confirmed: u ? u.active : null,
    funded: u && u.active ? (u.balance == null ? null : u.balance > 0) : null,
    numberOrdered: o.numbersActive ? true : null,
    numberActive: o.numbersActive ?? null,
    servicesConfigured: null,
  };
}

/** Etapa resumida: `known` solo si se pudo observar. Sin cuenta en el proveedor y sin registro propio, la solicitud sigue sin tramitar. */
export function stageOf(f: SpainFacts, o: { uncertain?: boolean; awaitingConfirmation?: boolean } = {}): PartnerStage {
  if (f.numberActive === true) return "active";
  if (f.numberOrdered === true) return "number_pending";
  if (f.funded === true) return "funded";
  if (f.confirmed === true) return "confirmed";
  if (o.uncertain) return "registering";
  if (f.registrationFiled === true || o.awaitingConfirmation) return "awaiting_confirmation";
  if (f.requested === true) return "requested";
  return "unavailable";
}

/** Lo que Zadarma NO expone en su API oficial (revisado en docs/zadarma/REFERENCIA_API.md): se muestra «No disponible», no una cifra. */
export const PARTNER_UNAVAILABLE = {
  topups: "La API oficial de Zadarma no ofrece el historial de recargas de los clientes asociados.",
  commissions: "La API oficial de Zadarma no ofrece las comisiones devengadas. Solo informa de los porcentajes del acuerdo.",
  settlements: "La API oficial de Zadarma no ofrece las liquidaciones del socio: se consultan en el área de socios de Zadarma.",
  numbers: "La API del socio no lista la numeración de cada cliente: se ve cuando el cliente vincula su cuenta en Elephant.",
} as const;

export const TENANT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;

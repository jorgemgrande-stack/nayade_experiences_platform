/**
 * Inicio — bloque «Qué tienes contratado y próximos pasos» (instrucción #5, Overnight 3.3).
 * Lógica pura (sin React ni base de datos). Solo usa datos que el servidor YA entrega al Inicio:
 *  - `subscription.overview`: plan, estado, fin de la prueba o de la consulta, capacidades y cuota de usuarios;
 *  - `setupWizard.status.facts`: hechos reales de la empresa (datos fiscales, productos, web, clientes), solo administración.
 * No calcula ni muestra importes, ni inventa fechas de renovación (la renovación no viaja en el resumen: no se enseña).
 */

export type ContractedState = "trial" | "trial_expired" | "active" | "read_only" | "suspended" | "cancelled" | "pending" | "none";

/** Parte de `subscription.overview` que usa el bloque. */
export interface ContractedOverview {
  /** Solo la empresa corporativa interna: licencia corporativa, sin plan comercial ni ofertas de mejora. */
  licenseClass?: "corporate_internal";
  licensing: "legacy" | "capabilities";
  plan: { key: string; name: string } | null;
  state: ContractedState;
  trial: { endsAt: number; daysLeft: number } | null;
  capabilities: Array<{ id: string; group: string; status: string }>;
  limits: Array<{ metric: string; included: number | null; used: number | null }>;
  consultation?: { available: boolean; until: number | null; endedAt: number | null } | null;
}

/** Parte de `setupWizard.status.facts` que usa el bloque. */
export interface ContractedFacts {
  fiscal: boolean;
  products: number;
  clients: number;
  webEdited: boolean;
}

export type ContractedStepId = "contract" | "users" | "fiscal" | "product" | "web" | "client";

export interface ContractedStep {
  id: ContractedStepId;
  href: string;
  /** Valores reales para el texto (días que quedan, usuarios usados…). */
  values?: Record<string, number>;
}

export interface ContractedSummary {
  /** Empresa corporativa interna: se muestra «Licencia corporativa», nunca un plan. */
  corporate: boolean;
  planName: string | null;
  state: ContractedState;
  /** Fecha real que acompaña al estado: fin de la prueba (activa o vencida) o fin de la consulta; null si no consta. */
  date: { kind: "trial_ends" | "trial_ended" | "consult_until"; at: number } | null;
  /** Capacidades en vigor (activas o de solo lectura) agrupadas, de mayor a menor. */
  modules: { total: number; readOnly: number; groups: Array<{ group: string; count: number }> };
  users: { used: number; included: number } | null;
}

export interface ContractedCan {
  invoices: boolean;
  catalog: boolean;
  web: boolean;
  clients: boolean;
}

export const MAX_CONTRACTED_STEPS = 3;

/** ¿Se enseña el bloque? Solo administración y solo con licencias por capacidad (en el menú de siempre no hay «contratado»). */
export function showContractedBlock(o: { isAdmin: boolean; overview: Pick<ContractedOverview, "licensing"> | null | undefined }): boolean {
  return o.isAdmin && o.overview?.licensing === "capabilities";
}

export function summarizeContracted(o: ContractedOverview): ContractedSummary {
  const live = o.capabilities.filter((c) => c.status === "active" || c.status === "read_only" || c.status === "expired");
  const byGroup = new Map<string, number>();
  for (const c of live) byGroup.set(c.group, (byGroup.get(c.group) ?? 0) + 1);
  const groups = Array.from(byGroup, ([group, count]) => ({ group, count })).sort((a, b) => b.count - a.count || a.group.localeCompare(b.group));
  let date: ContractedSummary["date"] = null;
  if (o.trial && o.state === "trial") date = { kind: "trial_ends", at: o.trial.endsAt };
  else if (o.trial && o.state === "trial_expired") date = { kind: "trial_ended", at: o.trial.endsAt };
  else if (o.consultation?.until) date = { kind: "consult_until", at: o.consultation.until };
  const u = o.limits.find((l) => l.metric === "users");
  const users = u && u.included !== null && u.used !== null ? { used: u.used, included: u.included } : null;
  const corporate = o.licenseClass === "corporate_internal";
  return {
    corporate,
    planName: corporate ? null : (o.plan?.name ?? null),
    state: o.state,
    date,
    modules: { total: live.length, readOnly: live.filter((c) => c.status !== "active").length, groups },
    users,
  };
}

/**
 * Próximos pasos reales, por orden de prioridad y como mucho tres. Cada paso sale de un dato existente:
 *  - contratar: prueba en curso (con el destino que ya usa el aviso del Inicio);
 *  - usuarios: usados >= incluidos en el plan;
 *  - datos fiscales / primer producto / web sin editar / primer cliente: solo si la capacidad está contratada y permite
 *    escribir (`can`) y el dato real lo confirma. Sin `facts` (aún no cargados) solo salen los de la suscripción.
 */
export function contractedNextSteps(o: { overview: ContractedOverview; facts: ContractedFacts | null; can: ContractedCan; contractHref: string; setupHref: string }): ContractedStep[] {
  const s = summarizeContracted(o.overview);
  const steps: ContractedStep[] = [];
  // Una empresa corporativa no contrata ni tiene tope de usuarios: nunca se le propone contratar ni ampliar
  if (!s.corporate && s.state === "trial" && o.overview.trial) steps.push({ id: "contract", href: o.contractHref, values: { days: o.overview.trial.daysLeft } });
  if (!s.corporate && s.users && s.users.included > 0 && s.users.used >= s.users.included) steps.push({ id: "users", href: "/admin/suscripcion", values: { used: s.users.used, included: s.users.included } });
  const f = o.facts;
  if (f) {
    if (!f.fiscal && o.can.invoices) steps.push({ id: "fiscal", href: o.setupHref });
    if (f.products === 0 && o.can.catalog) steps.push({ id: "product", href: "/admin/productos/experiencias?nuevo=1" });
    if (!f.webEdited && o.can.web) steps.push({ id: "web", href: "/admin/studio" });
    if (f.clients === 0 && o.can.clients) steps.push({ id: "client", href: "/admin/crm/clientes?nuevo=1" });
  }
  return steps.slice(0, MAX_CONTRACTED_STEPS);
}

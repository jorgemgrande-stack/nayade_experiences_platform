/**
 * ¿Puede el sistema VERIFICAR que un contrato personalizado permite programar la baja sin revisión manual?
 *
 * Decisión de Dirección (30/11/2026): la baja automática solo se habilita cuando se puede VERIFICAR con DATOS ESTRUCTURADOS del
 * contrato del CRM (`crm/types.ts` Contract). Nunca se interpreta el texto libre de las condiciones («no se establece permanencia
 * mínima» no cuenta: no hay campo estructurado de permanencia). Todo lo que no se pueda comprobar → revisión manual
 * («Solicitar baja», «Solicitud recibida»; la fecha efectiva la confirma el gestor).
 *
 * Qué significa «sin verificar»: un dato ausente NO es «sin restricción». `noticeDays = null` es «no informado» (puede haber
 * preaviso que nadie ha registrado), no «0 días»; solo `0` expreso es «sin preaviso».
 *
 * Permanencia: campo ESTRUCTURADO `minimumTerm` (CRM, migración 0053): `none` / `until_date` / no informada (null, el valor de los
 * contratos existentes hasta que una persona lo valide). La baja automática exige que consten permanencia Y preaviso, para que el
 * servidor pueda calcular la fecha efectiva (cierre del periodo pagado).
 *
 * La baja programada es una NO RENOVACIÓN: Stripe termina al cierre del periodo ya pagado (`effectiveAt`). Reglas, en este orden:
 *   1. exactamente UN contrato activo de la empresa y de esa plataforma (ninguno o varios → revisión);
 *   2. permanencia informada y sin vigor (ver abajo) y `autoRenew` verdadero (si no renueva solo, el fin lo decide el contrato, no esta orden);
 *   3. `endDate` nulo (sin fecha de fin) o ≤ fin del periodo pagado (si el contrato dura más, sería una baja anticipada);
 *   4. `noticeDays` informado: 0, o el fin del periodo cumple el preaviso contado desde hoy.
 */
export type CancellationReview = "none" | "no_contract" | "several_contracts" | "no_auto_renew" | "end_after_period" | "notice_unknown" | "notice_not_met" | "period_unknown" | "term_unknown" | "minimum_term";

export interface ContractTerms {
  status: string;
  tenantId: string | null;
  endDate: number | null;
  noticeDays: number | null;
  autoRenew: boolean;
  minimumTerm?: "none" | "until_date" | null;
  minimumTermUntil?: number | null;
}

const DAY = 86_400_000;

export function cancellationReview(contracts: ContractTerms[], tenantId: string, o: { now: number; periodEnd: number | null }): CancellationReview {
  const active = contracts.filter((c) => c.status === "active" && c.tenantId === tenantId);
  if (active.length === 0) return "no_contract";
  if (active.length > 1) return "several_contracts";
  const c = active[0];
  if (!c.autoRenew) return "no_auto_renew";
  if (o.periodEnd === null) return "period_unknown";
  // Permanencia no informada ≠ sin permanencia: hasta que una persona la valide, revisión manual
  if (c.minimumTerm === undefined || c.minimumTerm === null) return "term_unknown";
  if (c.minimumTerm === "until_date" && (c.minimumTermUntil === null || c.minimumTermUntil === undefined || c.minimumTermUntil > o.periodEnd)) return "minimum_term";
  if (c.endDate !== null && c.endDate > o.periodEnd) return "end_after_period";
  if (c.noticeDays === null) return "notice_unknown";
  if (c.noticeDays > 0 && o.periodEnd - o.now < c.noticeDays * DAY) return "notice_not_met";
  return "none";
}

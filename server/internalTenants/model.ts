/**
 * Clase de licencia de una empresa: «corporativa interna» (registro 0021).
 *
 * Una empresa interna usa el producto como cualquier otra, pero NO es un cliente: sin cuota, prueba, permanencia,
 * renovación ni Stripe, y fuera de los indicadores comerciales. La marca la fija solo el plano de control; no depende
 * de nombres, identificadores fijos, correos ni dominios.
 */
export const LICENSE_CLASSES = ["corporate_internal"] as const;
export type LicenseClass = (typeof LICENSE_CLASSES)[number];

export interface InternalDesignation {
  tenantId: string;
  licenseClass: LicenseClass;
  /** Ficha de la propia empresa en el CRM (necesaria para activar productos). */
  companyId: number | null;
  reason: string;
  designatedBy: string;
  designatedAt: number;
  revokedAt: number | null;
  revokedBy: string | null;
  revokedReason: string | null;
}

export interface InternalDesignationEvent {
  tenantId: string;
  licenseClass: LicenseClass;
  action: "designated" | "revoked";
  actor: string;
  reason: string;
  at: number;
}

export const isActiveDesignation = (d: InternalDesignation | null | undefined): d is InternalDesignation => !!d && d.revokedAt === null;

/** Lector mínimo para quien solo necesita saber qué empresas son internas (métricas, recursos, CRM). */
export interface InternalTenantReader {
  /** Identificadores de las empresas internas vigentes. */
  ids(): Promise<ReadonlySet<string>>;
}

/** Lo que una empresa interna NO genera ni consume en el circuito comercial. Fuente única para documentación y pruebas. */
export const INTERNAL_COMMERCIAL_EXCLUSIONS = [
  "mrr", "arr", "paying_customers", "new_signups", "conversions", "churn", "free_trials", "renewals",
  "past_due", "orders", "fictitious_billing", "own_commissions", "revenue_forecast",
] as const;

/**
 * Centro de dominios del CRM (Big Elephant): vista de los pedidos y servicios ORIGINALES (dominios, traslados, correo,
 * conexiones), la cola «Requiere atención», el saldo reseller y la economía por operación. Nada se copia: cada vista se
 * calcula al consultarla. Contrato entre el plano de control y el CRM. Importes en céntimos.
 */
export type CenterKind = "registration" | "transfer" | "mail" | "connection";
/** Estado del cobro, separado del estado del alta. */
export type CenterPayment = "pending" | "paid" | "refund_pending" | "refunded" | "cancelled" | "simulated" | "none";
export type CenterConnection = "connected" | "connecting" | "pending" | "not_applicable";

export interface CenterEconomy {
  /** Venta registrada al hacer la operación. */
  saleNetCents: number;
  vatCents: number;
  chargedCents: number;
  /** Coste del proveedor registrado al hacer la operación, sin IVA. */
  resellerCostCents: number;
  /** Margen antes de comisiones: venta sin IVA − coste sin IVA. */
  marginCents: number;
}

export interface CenterItem {
  /** Identidad estable: «order:12», «service:3», «connection:www.empresa.es». */
  key: string;
  kind: CenterKind;
  domain: string;
  /** Dominio raíz: con él se cuentan dominios únicos. */
  rootDomain: string;
  tenantId: string | null;
  companyId: number | null;
  company: string | null;
  orderId: number | null;
  serviceId: number | null;
  /** Estado del alta, traslado o servicio (el del pedido original). */
  status: string;
  simulated: boolean;
  payment: CenterPayment;
  chargeId: number | null;
  invoiceId: number | null;
  connection: CenterConnection;
  createdAt: number;
  paidAt: number | null;
  completedAt: number | null;
  /** Caducidad; `expiryVerifiedAt` dice cuándo se comprobó en el registrador (null = estimada). */
  expiresAt: number | null;
  expiryVerifiedAt: number | null;
  /** Último momento para que el cliente pague la renovación. */
  paymentDeadline: number | null;
  renewalStatus: string | null;
  autorenewVerified: boolean | null;
  economy: CenterEconomy | null;
  /** Claves de las incidencias abiertas de este elemento. */
  incidents: string[];
}

export type IncidentReason =
  | "paid_not_registered"
  | "provider_rejected"
  | "provider_uncertain"
  | "renewal_paid_pending"
  | "renewal_review"
  | "autorenew_unverified"
  | "insufficient_balance"
  | "low_balance"
  | "amount_mismatch"
  | "expiry_mismatch"
  | "missing_in_provider"
  | "provider_without_company"
  | "refund_pending";

export interface CenterIncident {
  /** Estable por operación y motivo: no se duplica. */
  key: string;
  reason: IncidentReason;
  /** Frases ya listas para mostrar, en español. */
  title: string;
  action: string;
  responsible: string;
  severity: "critical" | "important";
  dueAt: number | null;
  since: number;
  domain: string | null;
  tenantId: string | null;
  companyId: number | null;
  company: string | null;
  itemKey: string | null;
  amountCents: number | null;
  resolvedAt: number | null;
  resolvedBy: string | null;
  note: string | null;
}

export interface CenterHistoryEntry {
  at: number;
  /** «commercial»: Historial comercial. «activity»: Actividad. */
  stream: "commercial" | "activity";
  text: string;
  itemKey: string;
  amountCents: number | null;
}

export interface CenterSummary {
  registrationsThisMonth: number;
  expiringIn30Days: number;
  incidentsOpen: number;
}

export interface CenterBalance {
  totalCents: number | null;
  creditCents: number | null;
  /** Bonos, si la API los distingue. */
  vouchersCents: number | null;
  checkedAt: number | null;
  /** Último intento fallido: se conserva el dato anterior. */
  failedAt: number | null;
  thresholdCents: number;
  low: boolean;
}

export interface CenterCompany {
  companyId: number;
  /** Dominios raíz únicos (la conexión www cuenta con su raíz). */
  domainCount: number;
  items: CenterItem[];
  history: CenterHistoryEntry[];
}

export interface CenterFilters {
  search?: string;
  kind?: CenterKind;
  status?: string;
  companyId?: number;
  /** Vence en este número de días o menos. */
  expiringDays?: number;
  withIncidents?: boolean;
  /** Registrados este mes. */
  thisMonth?: boolean;
}

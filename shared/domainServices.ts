/**
 * «Correo profesional» y «Traer mi dominio»: tipos y reglas que comparten el plano de control, el Core y el panel.
 * Importes en céntimos; el precio es el de venta de Big Elephant, nunca la tarifa del proveedor.
 */
import type { DomainAmount, DomainPurchaseMode, LegalForm } from "./domainOrders";

export type DomainServiceKind = "mail" | "transfer";

export const DOMAIN_SERVICE_STATUSES = [
  "awaiting_payment", // creado, sin pago confirmado
  "submitting", // pago confirmado; orden enviada UNA vez al proveedor
  "in_progress", // aceptada; el proveedor todavía no la ha terminado (traslados)
  "review", // sin resultado definitivo: se consulta, no se repite
  "active", // correo creado o dominio ya trasladado
  "refund_required", // pagado y no prestado: hay que devolver el importe
  "cancelled",
] as const;
export type DomainServiceStatus = (typeof DOMAIN_SERVICE_STATUSES)[number];

/**
 * Plan «Hosting Correo» de Dinahosting (hostingType 10). Cuentas y espacio salen de su web pública (04/12/2026): la
 * API no los confirma sin un plan contratado, así que no se anuncian hasta marcar `…Confirmed`.
 */
export const MAIL_PLAN = { hostingType: 10, months: 12, mailboxes: 10, spaceGb: 50, mailboxesConfirmed: false as boolean, spaceConfirmed: false as boolean } as const;

/** Estado del traslado según `Domain_Transfer_GetStatus`. */
export const TRANSFER_STATES = ["WAIT_INIT", "WAIT_APROB", "WAIT_AUTH", "WAIT_TRANSFER", "KO_AUTH", "FAILED", "BLOCKED", "REJECTED", "CANCELED", "DELETED", "UNKNOWN", "ACTIVE"] as const;
export type TransferState = (typeof TRANSFER_STATES)[number];
export const TRANSFER_NEEDS_CODE: ReadonlySet<string> = new Set(["WAIT_AUTH", "KO_AUTH"]);

export interface MxRecord {
  host: string;
  value: string;
  priority: number;
}

export type MailDnsState =
  | "none" // todavía no se conocen los servidores de correo
  | "pending_confirmation" // propuesta lista: no se toca nada sin confirmación
  | "applied"
  | "manual"; // la zona no está en Dinahosting (o no se puede leer): se muestran los registros para ponerlos a mano

export interface MailDnsPlan {
  state: MailDnsState;
  /** MX que hay ahora (de otro proveedor, si los hay). */
  current: MxRecord[];
  /** MX que habría que dejar. Los registros de la web no se tocan. */
  next: MxRecord[];
}

export type MailRenewalStatus = "upcoming" | "awaiting_payment" | "paid" | "renewing" | "review" | "renewed" | "lapsed" | "refund_required";

export interface MailRenewalView {
  id: number;
  status: MailRenewalStatus;
  expiresAt: number;
  /** Último momento para pagar desde el panel. */
  deadline: number;
  amount: DomainAmount;
  paymentUrl: string | null;
  canPay: boolean;
  contactSupport: boolean;
}

export type TermsLocale = "es" | "de";

/** Condiciones tal como se muestran junto a la casilla. La versión identifica exactamente este contenido. */
export interface DomainTerms {
  version: string;
  locale: TermsLocale;
  title: string;
  lines: string[];
  general: string;
  links: Array<{ label: string; url: string }>;
  /** Texto de la casilla de aceptación. */
  accept: string;
}

/** Lo que se aceptó, guardado con el pedido: no cambia aunque después se editen los textos. */
export interface DomainAcceptance extends DomainTerms {
  acceptedAt: number;
}

export interface DomainServiceView {
  acceptance?: DomainAcceptance | null;
  /** Renovación del vencimiento vigente (solo correo). */
  due?: MailRenewalView | null;
  id: number;
  kind: DomainServiceKind;
  domain: string;
  status: DomainServiceStatus;
  simulated: boolean;
  amount: DomainAmount;
  renewal: DomainAmount;
  paymentUrl: string | null;
  createdAt: number;
  expiresAt: number | null;
  transferState: TransferState | null;
  dns: MailDnsPlan | null;
}

export interface DomainServicesState {
  mail: { enabled: boolean; simulated: boolean; price: { first: DomainAmount; renewal: DomainAmount } | null; domains: string[] };
  transfer: { enabled: boolean; simulated: boolean; prices: Array<{ tld: string; first: DomainAmount; renewal: DomainAmount }> };
  orders: DomainServiceView[];
}

export interface MailQuote {
  terms: DomainTerms;
  domain: string;
  first: DomainAmount;
  renewal: DomainAmount;
  mailboxes: number;
  spaceGb: number;
  /** MX que tiene hoy el dominio: si hay otro proveedor, habrá que confirmar el cambio. */
  currentMx: MxRecord[];
  simulated: boolean;
}

export interface TransferQuote {
  terms: DomainTerms;
  domain: string;
  tld: string;
  first: DomainAmount;
  renewal: DomainAmount;
  /** Servidores DNS actuales: se conservan. */
  nameservers: string[];
  /** Los .es se aprueban en Red.es; el resto, por el correo que recibe el titular. */
  approval: "redes" | "email";
  legalForms: LegalForm[];
  simulated: boolean;
}

export interface Mailbox {
  account: string;
}

export interface DomainServicesMode {
  mail: DomainPurchaseMode;
  transfer: DomainPurchaseMode;
}

export const MAILBOX_ACCOUNT = /^[a-z0-9][a-z0-9_.-]{0,39}$/;

/** Reglas de contraseña que documenta el proveedor para `Hosting_Email_Account_Create`. */
export function mailboxPasswordProblem(password: string, account: string): "length" | "characters" | "contains_account" | "repeated" | "digits" | null {
  if (password.length < 8 || password.length > 35) return "length";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(password)) return "characters";
  if (account && password.toLowerCase().includes(account.toLowerCase())) return "contains_account";
  if (/(.)\1\1/.test(password)) return "repeated";
  if (/\d{3}/.test(password)) return "digits";
  return null;
}

export const AUTHCODE = /^[\x21-\x7e]{4,64}$/;

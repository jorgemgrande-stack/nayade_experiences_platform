/**
 * Compra y registro de un dominio desde «Mi dominio»: tipos y reglas que comparten el plano de control, el Core y el
 * panel. Los importes son céntimos; el precio de venta es el de Big Elephant, nunca la tarifa del proveedor.
 */
import { z } from "zod";
import type { SearchTld } from "./domainSearch";

export const DOMAIN_VAT_BP = 2100;

export const DOMAIN_ORDER_STATUSES = [
  "awaiting_payment", // creado, sin pago confirmado
  "registering", // pago confirmado; alta enviada una vez al registrador
  "review", // el registrador no ha dado un resultado definitivo: se consulta, no se repite
  "registered", // el dominio está registrado
  "refund_required", // pagado y NO registrado: hay que devolver el importe
  "refunded",
  "cancelled", // sin pago: cancelado o caducado
] as const;
export type DomainOrderStatus = (typeof DOMAIN_ORDER_STATUSES)[number];

export type DomainPurchaseMode = "off" | "simulated" | "real";

const text = (max: number) => z.string().trim().min(1).max(max);
/** Teléfono en el formato del registrador: «+34.600000000». Admite espacios al escribirlo. */
export function normalizePhone(input: string): string | null {
  const raw = input.trim().replace(/[()-]/g, "");
  const m = /^\+34[. ]?(\d[\d ]{8,})$/.exec(raw) ?? null;
  if (m) {
    const n = m[1].replace(/ /g, "");
    return n.length === 9 ? `+34.${n}` : null;
  }
  const other = /^\+(\d{1,3})[. ](\d[\d ]{4,14})$/.exec(raw);
  return other && other[1] !== "34" ? `+${other[1]}.${other[2].replace(/ /g, "")}` : null;
}

/**
 * Titular del dominio y persona de contacto. La persona (`firstName`, `lastName`, `contactIdNumber`) es además el
 * contacto administrativo, técnico y de facturación: en .es deben ser personas físicas.
 */
export const registrantSchema = z
  .object({
    holderType: z.enum(["person", "company"]),
    firstName: text(60),
    lastName: text(80),
    organizationName: z.string().trim().max(120).optional(),
    /** Forma jurídica según la lista del registrador. */
    legalForm: z.number().int().positive().optional(),
    /** NIF/NIE del titular persona, o NIF de la sociedad titular. */
    idNumber: z.string().trim().max(20).optional(),
    /** NIF/NIE de la persona de contacto cuando el titular es una sociedad. */
    contactIdNumber: z.string().trim().max(20).optional(),
    email: z.string().trim().email().max(120),
    phone: text(24),
    address: text(160),
    city: text(80),
    province: text(80),
    postalCode: text(12),
    country: z.string().trim().length(2).transform((c) => c.toUpperCase()),
    /** .es: el titular declara su vínculo con España cuando su dirección es de otro país. */
    spainLink: z.boolean().optional(),
  })
  .strict();
export type Registrant = z.infer<typeof registrantSchema>;

export type RegistrantField = keyof Registrant;
const ID = /^[A-Z0-9][A-Z0-9-]{4,18}[A-Z0-9]$/;

/** Reglas por extensión que no caben en el esquema. Devuelve los campos que faltan o no valen. */
export function registrantProblems(r: Registrant, tld: SearchTld): RegistrantField[] {
  const bad: RegistrantField[] = [];
  const id = (v: string | undefined) => !!v && ID.test(v.toUpperCase().replace(/ /g, ""));
  if (!normalizePhone(r.phone)) bad.push("phone");
  if (r.holderType === "company") {
    if (!r.organizationName) bad.push("organizationName");
    if (!r.legalForm) bad.push("legalForm");
    if (!id(r.idNumber)) bad.push("idNumber");
    if (tld === "es" && !id(r.contactIdNumber)) bad.push("contactIdNumber");
  } else if (tld === "es" && !id(r.idNumber)) bad.push("idNumber");
  if (tld === "es" && r.country !== "ES" && r.spainLink !== true) bad.push("spainLink");
  return bad;
}

export const holderName = (r: Pick<Registrant, "holderType" | "organizationName" | "firstName" | "lastName">) =>
  r.holderType === "company" && r.organizationName ? r.organizationName : `${r.firstName} ${r.lastName}`;

export interface DomainAmount {
  netCents: number;
  vatCents: number;
  totalCents: number;
}
export const withVat = (netCents: number): DomainAmount => {
  const vatCents = Math.round((netCents * DOMAIN_VAT_BP) / 10_000);
  return { netCents, vatCents, totalCents: netCents + vatCents };
};

export interface LegalForm {
  id: number;
  name: string;
}

export interface DomainQuote {
  domain: string;
  tld: SearchTld;
  currency: "EUR";
  firstYear: DomainAmount;
  renewal: DomainAmount;
  legalForms: LegalForm[];
  simulated: boolean;
}

/**
 * `upcoming`: avisada o por avisar · `awaiting_payment`: pago abierto · `paid`: pendiente de renovación manual ·
 * `renewed`: renovada · `lapsed`: venció sin pago.
 */
export type DomainRenewalStatus = "upcoming" | "awaiting_payment" | "paid" | "renewed" | "lapsed";

export interface DomainRenewalView {
  id: number;
  status: DomainRenewalStatus;
  expiresAt: number;
  /** Último momento para pagar. */
  deadline: number;
  amount: DomainAmount;
  paymentUrl: string | null;
  canPay: boolean;
  /** Plazo cerrado y dominio aún vigente: se ofrece contactar con soporte, sin prometer la renovación. */
  contactSupport: boolean;
  /** Pagada después del plazo: hay que comprobar si todavía se puede tramitar. */
  late: boolean;
}

/** Fecha y hora exactas en la península, como se le dicen al cliente. */
export function madridDateTime(ms: number, locale: "es" | "de" = "es"): string {
  return new Intl.DateTimeFormat(locale === "de" ? "de-DE" : "es-ES", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" }).format(new Date(ms));
}

/** Lo que ve la empresa de un pedido. Sin documento de identidad, tarifas del proveedor ni saldo. */
export interface DomainOrderView {
  id: number;
  domain: string;
  status: DomainOrderStatus;
  simulated: boolean;
  holder: string;
  holderEmail: string;
  amount: DomainAmount;
  renewal: DomainAmount;
  /** Enlace de pago abierto (solo mientras está pendiente). */
  paymentUrl: string | null;
  /** Cobro confirmado (el alta puede seguir pendiente). */
  paymentReceived?: boolean;
  createdAt: number;
  registeredAt: number | null;
  expiresAt: number | null;
  /** La renovación del vencimiento vigente, desde 30 días antes. */
  due: DomainRenewalView | null;
}

/** Tarifa de venta de una extensión, con IVA desglosado. */
export interface DomainTldPrice {
  tld: string;
  first: DomainAmount;
  renewal: DomainAmount;
}

export interface DomainOrdersState {
  /** Tarifas vigentes (las que se cobran); solo con la compra abierta para la empresa. */
  prices?: DomainTldPrice[];
  enabled: boolean;
  simulated: boolean;
  orders: DomainOrderView[];
  /** Correo de soporte para las renovaciones fuera de plazo (lo añade el Core). */
  supportEmail?: string | null;
}

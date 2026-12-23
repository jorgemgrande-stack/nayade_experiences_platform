/**
 * Vínculo de la bandeja de WhatsApp con los contactos de la empresa (leads y clientes de SU base de datos).
 *
 *  - Coincidencia por teléfono: se comparan los últimos 9 dígitos (ignora prefijo y formato), igual que el CRM del Core.
 *  - «Crear contacto»: una persona del equipo da el correo (WhatsApp no lo facilita) y se crea un lead con origen
 *    «whatsapp». Nunca crea duplicados por teléfono ni por correo. No toca otras empresas (la BD es la de la empresa
 *    en curso) y no sincroniza con servicios externos.
 *  - No envía ningún mensaje ni cambia el estado de la conversación.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";

export interface CrmContactMatch {
  kind: "lead" | "client";
  id: number;
  name: string;
  email: string;
  phone: string | null;
  /** Estado del lead; los clientes no lo llevan. */
  status: string | null;
}

export interface CrmPort {
  /** Contactos (leads y clientes) cuyo teléfono acaba en esos dígitos. */
  findByPhoneTail(tail: string): Promise<CrmContactMatch[]>;
  findByEmail(email: string): Promise<CrmContactMatch[]>;
  insertLead(l: { name: string; email: string; phone: string; message: string; source: string }): Promise<number>;
}

export class CrmLinkError extends Error {
  constructor(
    readonly code: "invalid_input" | "conflict",
    message: string,
  ) {
    super(message);
    this.name = "CrmLinkError";
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Últimos 9 dígitos del número de WhatsApp (vacío si no hay al menos 6 dígitos). */
export function phoneTail(raw: string | null | undefined): string {
  const d = (raw ?? "").replace(/\D/g, "");
  return d.length >= 6 ? d.slice(-9) : "";
}

export async function matchContacts(port: CrmPort, waId: string): Promise<CrmContactMatch[]> {
  const tail = phoneTail(waId);
  if (!tail) return [];
  return port.findByPhoneTail(tail);
}

export async function createLeadFromWhatsapp(
  port: CrmPort,
  input: { waId: string; customerName: string | null; email: string; name?: string | null },
): Promise<{ created: true; id: number } | { created: false; existing: CrmContactMatch[] }> {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 255) throw new CrmLinkError("invalid_input", "Escribe un correo válido para crear el contacto.");
  const name = (input.name ?? input.customerName ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Contacto de WhatsApp";
  const existing = await matchContacts(port, input.waId);
  if (existing.length > 0) return { created: false, existing };
  const sameEmail = await port.findByEmail(email);
  if (sameEmail.length > 0) throw new CrmLinkError("conflict", "Ya hay un contacto con ese correo. Revísalo en el CRM antes de crear otro.");
  const id = await port.insertLead({ name, email, phone: `+${input.waId.replace(/\D/g, "")}`.slice(0, 32), message: "Contacto creado desde la bandeja de WhatsApp.", source: "whatsapp" });
  return { created: true, id };
}

// ── Puerto SQL: BD de la empresa en curso (tablas `leads` y `clients` del Core) ──────────────────────────────────────

type Row = Record<string, unknown>;
const rowsOf = (res: unknown): Row[] => (res as unknown as [Row[]])[0];

async function db() {
  const d = await getTenantDatabase();
  if (!d) throw new Error("Base de datos no disponible");
  return d;
}
const toMatch = (kind: "lead" | "client", r: Row): CrmContactMatch => ({
  kind,
  id: Number(r.id),
  name: String(r.name ?? ""),
  email: String(r.email ?? ""),
  phone: r.phone ? String(r.phone) : null,
  status: r.status ? String(r.status) : null,
});

export const tenantCrmPort: CrmPort = {
  async findByPhoneTail(tail) {
    const d = await db();
    const leads = rowsOf(await d.execute(sql`SELECT id, name, email, phone, status FROM leads WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 9) = ${tail} ORDER BY id DESC LIMIT 5`));
    const clients = rowsOf(await d.execute(sql`SELECT id, name, email, phone, NULL AS status FROM clients WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 9) = ${tail} ORDER BY id DESC LIMIT 5`));
    return [...clients.map((r) => toMatch("client", r)), ...leads.map((r) => toMatch("lead", r))];
  },
  async findByEmail(email) {
    const d = await db();
    const leads = rowsOf(await d.execute(sql`SELECT id, name, email, phone, status FROM leads WHERE LOWER(email) = ${email} LIMIT 5`));
    const clients = rowsOf(await d.execute(sql`SELECT id, name, email, phone, NULL AS status FROM clients WHERE LOWER(email) = ${email} LIMIT 5`));
    return [...clients.map((r) => toMatch("client", r)), ...leads.map((r) => toMatch("lead", r))];
  },
  async insertLead(l) {
    const d = await db();
    const res = await d.execute(sql`INSERT INTO leads (name, email, phone, message, source, status) VALUES (${l.name}, ${l.email}, ${l.phone}, ${l.message}, ${l.source}, 'nuevo')`);
    return Number((res as unknown as [{ insertId: number }])[0].insertId ?? 0);
  },
};


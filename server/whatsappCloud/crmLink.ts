/**
 * Vínculo de la bandeja de WhatsApp con los contactos de la empresa (leads y clientes de SU base de datos).
 *
 *  - Coincidencia por teléfono en E.164 (con prefijo de país): solo se vincula si el número completo coincide. Si el
 *    teléfono del contacto no lleva prefijo o es ambiguo, se propone como «coincidencia posible» y la persona la
 *    elige a mano. Nunca se vinculan números de países distintos aunque compartan los últimos dígitos.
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
  /** País (ISO-2) guardado en la ficha (clientes); solo sirve para proponer coincidencias posibles. */
  country?: string | null;
}

/** «exact»: E.164 idéntico (vinculado). «possible»: no se vincula solo; la persona elige a mano. */
export type CrmMatchConfidence = "exact" | "possible";
export interface CrmContactCandidate extends CrmContactMatch {
  confidence: CrmMatchConfidence;
}

export interface CrmPort {
  /** Candidatos (leads y clientes) cuyo teléfono acaba en esos dígitos (prefiltro; la decisión se toma en código). */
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

/** Prefijos de país (llamada) de los países en los que opera Big Elephant y vecinos; solo para proponer coincidencias posibles. */
export const CALLING_CODES: Record<string, string> = {
  ES: "34", DE: "49", AT: "43", CH: "41", FR: "33", IT: "39", PT: "351", GB: "44", IE: "353", NL: "31", BE: "32", LU: "352",
  US: "1", CA: "1", MX: "52", AR: "54", CO: "57", CL: "56", PE: "51", BR: "55", PL: "48", CZ: "420", DK: "45", SE: "46", NO: "47",
};

const digitsOf = (s: string) => s.replace(/\D/g, "");

/**
 * E.164 sin ambigüedad: solo si el número trae prefijo internacional explícito («+» o «00») o es un identificador de
 * WhatsApp (siempre con prefijo, solo dígitos y no empieza por 0). Devuelve `+<dígitos>` o null.
 */
export function toE164(raw: string | null | undefined, opts: { whatsappId?: boolean } = {}): string | null {
  const s = (raw ?? "").trim().replace(/\(0\)/g, "");
  let digits: string;
  if (s.startsWith("+")) digits = digitsOf(s);
  else if (s.startsWith("00")) digits = digitsOf(s).slice(2);
  else if (opts.whatsappId && /^\d+$/.test(s)) digits = s;
  else return null;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) return null;
  return `+${digits}`;
}

/** Compatibilidad: últimos 9 dígitos (solo como prefiltro de la consulta; ya no decide vínculos). */
export function phoneTail(raw: string | null | undefined): string {
  const d = digitsOf(raw ?? "");
  return d.length >= 6 ? d.slice(-9) : "";
}

/**
 * Clasifica el teléfono de un contacto frente al E.164 de la conversación.
 *  - «exact»: E.164 idéntico.
 *  - «possible»: sin prefijo (formato nacional) cuyo número nacional coincide y cuyo país por defecto es compatible, o
 *    con prefijo y un «0» nacional intercalado (+490151…). Nunca vincula solo.
 *  - null: otro país, otro número o sin datos suficientes.
 */
export function classifyPhone(waE164: string, contactPhone: string | null | undefined, defaultCountry?: string | null): CrmMatchConfidence | null {
  const raw = (contactPhone ?? "").trim();
  if (!raw) return null;
  const wa = waE164.slice(1);
  const explicit = toE164(raw);
  if (explicit) {
    if (explicit === waE164) return "exact";
    // «+49 0151…»: cero nacional escrito tras el prefijo; ambiguo, lo decide una persona.
    const d = explicit.slice(1);
    for (let k = 1; k <= 3; k++) if (d.length === wa.length + 1 && d.slice(k, k + 1) === "0" && d.slice(0, k) + d.slice(k + 1) === wa && wa.startsWith(d.slice(0, k))) return "possible";
    return null;
  }
  const nat = digitsOf(raw.replace(/\(0\)/g, ""));
  if (nat.length < 6 || raw.startsWith("+") || raw.startsWith("00")) return null;
  const cc = defaultCountry ? CALLING_CODES[defaultCountry.trim().toUpperCase()] : undefined;
  for (const n of new Set([nat, nat.replace(/^0+/, "")])) {
    if (n.length < 6 || !wa.endsWith(n)) continue;
    const prefix = wa.slice(0, wa.length - n.length);
    if (prefix.length < 1 || prefix.length > 3) continue;
    // Con país por defecto conocido, el prefijo de la conversación debe ser el suyo; si no, cualquier prefijo es solo «posible».
    if (cc && prefix !== cc) continue;
    return "possible";
  }
  return null;
}

/**
 * Contactos de la empresa para un número de WhatsApp. Coincidencia automática («exact») solo con E.164 idéntico;
 * el resto son «possible» y se eligen a mano. Número de conversación no normalizable: sin coincidencias.
 */
export async function matchContacts(port: CrmPort, waId: string, defaultCountry?: string | null): Promise<CrmContactCandidate[]> {
  const wa = toE164(waId, { whatsappId: true });
  if (!wa) return [];
  const rows = await port.findByPhoneTail(wa.slice(-7));
  const out: CrmContactCandidate[] = [];
  for (const r of rows) {
    const confidence = classifyPhone(wa, r.phone, r.country ?? defaultCountry);
    if (confidence) out.push({ ...r, confidence });
  }
  return out.sort((x, y) => (x.confidence === y.confidence ? 0 : x.confidence === "exact" ? -1 : 1));
}

export async function createLeadFromWhatsapp(
  port: CrmPort,
  input: { waId: string; customerName: string | null; email: string; name?: string | null; defaultCountry?: string | null },
): Promise<{ created: true; id: number } | { created: false; existing: CrmContactMatch[] }> {
  const email = (input.email ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 255) throw new CrmLinkError("invalid_input", "Escribe un correo válido para crear el contacto.");
  const name = (input.name ?? input.customerName ?? "").replace(/\s+/g, " ").trim().slice(0, 200) || "Contacto de WhatsApp";
  // Solo una coincidencia exacta impide crear; las posibles se muestran y la persona decide.
  const existing = (await matchContacts(port, input.waId, input.defaultCountry)).filter((m) => m.confidence === "exact");
  if (existing.length > 0) return { created: false, existing };
  const sameEmail = await port.findByEmail(email);
  if (sameEmail.length > 0) throw new CrmLinkError("conflict", "Ya hay un contacto con ese correo. Revísalo en el CRM antes de crear otro.");
  const id = await port.insertLead({ name, email, phone: toE164(input.waId, { whatsappId: true }) ?? `+${input.waId.replace(/\D/g, "")}`.slice(0, 32), message: "Contacto creado desde la bandeja de WhatsApp.", source: "whatsapp" });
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
    const leads = rowsOf(await d.execute(sql`SELECT id, name, email, phone, status FROM leads WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), ${tail.length}) = ${tail} ORDER BY id DESC LIMIT 25`));
    const clients = rowsOf(await d.execute(sql`SELECT id, name, email, phone, NULL AS status, country FROM clients WHERE RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), ${tail.length}) = ${tail} ORDER BY id DESC LIMIT 25`));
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


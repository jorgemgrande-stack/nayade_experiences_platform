/** Asocia el teléfono de una llamada a la ficha de cliente de la empresa (misma base de la empresa en curso). */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { normalizePhone } from "../clientImport";

/**
 * Entre los candidatos que comparten las últimas 9 cifras: coincidencia exacta con prefijo de país (la misma cifra completa) y, si no
 * la hay, solo se asocia si el candidato es ÚNICO. Con varios candidatos sin coincidencia exacta es ambiguo: no se asocia a ninguno
 * (mejor «sin identificar» que una ficha equivocada en el aviso de llamada).
 */
export function pickContact(dialed: string, rows: Array<{ id: number; name: string; phone: string }>): { ref: string; name: string } | null {
  const full = (p: string) => { const x = p.replace(/\D/g, "").replace(/^00/, ""); return x.length === 9 ? `34${x}` : x; };
  const want = full(dialed);
  const exact = rows.filter((r) => full(r.phone) === want);
  const pick = exact.length ? exact[0] : rows.length === 1 ? rows[0] : null;
  return pick ? { ref: `client:${pick.id}`, name: pick.name } : null;
}

export async function contactByPhone(phone: string): Promise<{ ref: string; name: string } | null> {
  const d = phone.replace(/\D/g, "");
  if (d.length < 7) return null;
  const db = await getTenantDatabase();
  if (!db) return null;
  try {
    const res = await db.execute(sql`SELECT id, name, phone FROM clients WHERE phone <> '' AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 9) = ${d.slice(-9)} ORDER BY id LIMIT 5`);
    const rows = (res as unknown as [Array<{ id: number; name: string; phone: string }>])[0];
    return pickContact(d, rows);
  } catch {
    return null;
  }
}

export interface ContactHit { id: number; ref: string; name: string; company: string; phone: string; normalized: string; path: string }

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Búsqueda de contactos EXISTENTES del CRM de la empresa (la misma tabla `clients`): por nombre, empresa o teléfono. No es una
 * agenda aparte. El teléfono se compara por las cifras (sin signos ni espacios); el nombre y la empresa, por texto.
 */
export async function searchContacts(q: string, limit = 10): Promise<ContactHit[]> {
  const text = q.trim().slice(0, 80);
  if (text.length < 2) return [];
  const db = await getTenantDatabase();
  if (!db) return [];
  const digits = text.replace(/\D/g, "");
  const like = `%${likeEscape(text)}%`;
  try {
    const byPhone = digits.length >= 4 ? sql`OR REGEXP_REPLACE(phone, '[^0-9]', '') LIKE ${`%${digits}%`}` : sql``;
    const res = await db.execute(sql`SELECT id, name, company, phone FROM clients WHERE name LIKE ${like} OR company LIKE ${like} ${byPhone} ORDER BY name LIMIT ${Math.min(Math.max(limit, 1), 25)}`);
    const rows = (res as unknown as [Array<{ id: number; name: string; company: string | null; phone: string | null }>])[0];
    return rows.map((r) => ({ id: r.id, ref: `client:${r.id}`, name: r.name, company: r.company ?? "", phone: r.phone ?? "", normalized: normalizePhone(r.phone), path: `/admin/crm/clientes/${r.id}` }));
  } catch {
    return [];
  }
}

/** Fichas que ya existen con ese teléfono (misma normalización que la importación del CRM): evita crear duplicados. */
export async function contactsWithPhone(phone: string): Promise<ContactHit[]> {
  const want = normalizePhone(phone);
  if (!want) return [];
  const last9 = want.replace(/\D/g, "").slice(-9);
  const db = await getTenantDatabase();
  if (!db) return [];
  try {
    const res = await db.execute(sql`SELECT id, name, company, phone FROM clients WHERE phone <> '' AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 9) = ${last9} ORDER BY id LIMIT 10`);
    const rows = (res as unknown as [Array<{ id: number; name: string; company: string | null; phone: string | null }>])[0];
    return rows.map((r) => ({ id: r.id, ref: `client:${r.id}`, name: r.name, company: r.company ?? "", phone: r.phone ?? "", normalized: normalizePhone(r.phone), path: `/admin/crm/clientes/${r.id}` }));
  } catch {
    return [];
  }
}

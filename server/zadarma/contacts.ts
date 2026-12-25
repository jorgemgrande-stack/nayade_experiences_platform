/** Asocia el teléfono de una llamada a la ficha de cliente de la empresa (misma base de la empresa en curso). */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";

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

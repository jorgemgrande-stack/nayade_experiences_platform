/** Asocia el teléfono de una llamada a la ficha de cliente de la empresa (misma base de la empresa en curso). */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";

export async function contactByPhone(phone: string): Promise<{ ref: string; name: string } | null> {
  const d = phone.replace(/\D/g, "");
  if (d.length < 7) return null;
  const db = await getTenantDatabase();
  if (!db) return null;
  try {
    const res = await db.execute(sql`SELECT id, name FROM clients WHERE phone <> '' AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', ''), 9) = ${d.slice(-9)} ORDER BY id LIMIT 1`);
    const r = (res as unknown as [Array<{ id: number; name: string }>])[0][0];
    return r ? { ref: `client:${r.id}`, name: r.name } : null;
  } catch {
    return null;
  }
}

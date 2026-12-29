/**
 * Contenido anterior de Reception AI que la empresa decide NO usar en WhatsApp. Es un filtro de canal: no borra, no archiva
 * ni reclasifica nada, y Reception AI sigue usando sus entradas. Por defecto la lista está vacía (comportamiento de siempre).
 * Se guarda en los ajustes de la empresa (`site_settings`), sin tabla ni migración.
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { ReceptionNotInstalled, TenantDbReceptionStore } from "../receptionAi/store";

export const WHATSAPP_EXCLUDED_KEY = "whatsapp_excluded_reception_ids";

type Db = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };
const rowsOf = (res: unknown): Array<Record<string, unknown>> => {
  const r = Array.isArray(res) ? res[0] : res;
  return Array.isArray(r) ? (r as Array<Record<string, unknown>>) : [];
};
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isSafeInteger(n) && n > 0) : []);

/** Si la lectura falla, lanza: es preferible no responder a usar en WhatsApp algo que la empresa excluyó. */
export async function readWhatsappExcluded(db?: Db | null): Promise<number[]> {
  const d = db ?? ((await getTenantDatabase()) as unknown as Db | null);
  if (!d) return [];
  const raw = rowsOf(await d.execute(sql`SELECT value FROM site_settings WHERE \`key\` = ${WHATSAPP_EXCLUDED_KEY} LIMIT 1`))[0]?.value;
  if (raw == null) return [];
  return ids(JSON.parse(String(raw)));
}

export async function setWhatsappExcluded(id: number, excluded: boolean, db?: Db | null): Promise<number[]> {
  const d = db ?? ((await getTenantDatabase()) as unknown as Db | null);
  if (!d) throw new Error("Base de datos no disponible");
  const current = new Set(await readWhatsappExcluded(d));
  if (excluded) current.add(id);
  else current.delete(id);
  const next = Array.from(current).sort((a, b) => a - b);
  await d.execute(sql`
    INSERT INTO site_settings (\`key\`, value, type) VALUES (${WHATSAPP_EXCLUDED_KEY}, ${JSON.stringify(next)}, 'json')
    ON DUPLICATE KEY UPDATE value = VALUES(value)
  `);
  return next;
}

/** Entradas de Reception AI que hoy llegan a WhatsApp, con su estado; se ven aunque la empresa no tenga Reception AI. */
export async function listInheritedForWhatsapp(): Promise<Array<{ id: number; question: string; answer: string; excluded: boolean }>> {
  try {
    const excluded = new Set(await readWhatsappExcluded());
    const items = await new TenantDbReceptionStore().knowledge(false);
    return items.map((i) => ({ id: i.id, question: i.question, answer: i.answer, excluded: excluded.has(i.id) }));
  } catch (e) {
    if (e instanceof ReceptionNotInstalled) return [];
    throw e;
  }
}

/**
 * Favoritos del menú por persona, guardados en los ajustes de SU empresa (`site_settings`, clave por usuario): sin tabla ni
 * migración nuevas y sin salir de la base de datos de la empresa.
 */
import { sql } from "drizzle-orm";
import { normalizeFavorites } from "../shared/adminFavorites";

type Db = { execute: (q: ReturnType<typeof sql>) => Promise<unknown> };

const rowsOf = (res: unknown): Array<Record<string, unknown>> => {
  const r = Array.isArray(res) ? res[0] : res;
  return Array.isArray(r) ? (r as Array<Record<string, unknown>>) : [];
};

export const favoritesKey = (userId: number) => `admin_favorites:${userId}`;

export async function readFavorites(db: Db, userId: number): Promise<string[]> {
  try {
    const res = await db.execute(sql`SELECT value FROM site_settings WHERE \`key\` = ${favoritesKey(userId)} LIMIT 1`);
    return normalizeFavorites(JSON.parse(String(rowsOf(res)[0]?.value ?? "[]")));
  } catch {
    return [];
  }
}

export async function writeFavorites(db: Db, userId: number, hrefs: readonly string[]): Promise<boolean> {
  try {
    const value = JSON.stringify(normalizeFavorites(hrefs));
    await db.execute(sql`
      INSERT INTO site_settings (\`key\`, value, type) VALUES (${favoritesKey(userId)}, ${value}, 'json')
      ON DUPLICATE KEY UPDATE value = VALUES(value)
    `);
    return true;
  } catch {
    return false;
  }
}

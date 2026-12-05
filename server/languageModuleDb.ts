/** Lectura y activación del módulo de idiomas en la base de datos de la empresa en curso. */
import { eq } from "drizzle-orm";
import { getDb } from "./db";
import { systemSettings } from "../drizzle/schema";
import { languageAllowance } from "./languagePlan";
import { sqlI18nRepo } from "./i18nSqlRepo";
import { LANGUAGE_MODULE_SETTING, languageModuleState, type LanguageModuleState } from "./languageModule";

async function flag(): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select({ value: systemSettings.value }).from(systemSettings).where(eq(systemSettings.key, LANGUAGE_MODULE_SETTING)).limit(1);
  return row?.value ?? null;
}

export async function getLanguageModule(): Promise<LanguageModuleState> {
  return languageModuleState(sqlI18nRepo(), await languageAllowance(), await flag());
}

export async function activateLanguageModule(): Promise<LanguageModuleState> {
  const db = await getDb();
  if (!db) throw new Error("No se puede acceder a los ajustes ahora mismo.");
  await db.insert(systemSettings).values({ key: LANGUAGE_MODULE_SETTING, value: "1", label: "Módulo «Idiomas de la web» activado" } as typeof systemSettings.$inferInsert).onDuplicateKeyUpdate({ set: { value: "1" } });
  return getLanguageModule();
}

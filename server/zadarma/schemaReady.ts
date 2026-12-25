/**
 * ¿Está el esquema de la empresa en curso preparado para la centralita? Solo lectura (information_schema), sin tocar datos.
 * Si la base de datos no está disponible o la consulta falla, NO se afirma nada raro: se devuelve «no se pudo comprobar».
 */
import { sql } from "drizzle-orm";
import { getTenantDatabase } from "../_core/dbRegistry";
import { PHONE_SCHEMA_REQUIREMENTS, evaluatePhoneSchema, type PhoneSchemaStatus } from "../../shared/phoneSchema";

export type PhoneSchemaCheck = PhoneSchemaStatus & { checked: boolean };

export async function checkPhoneSchema(): Promise<PhoneSchemaCheck> {
  try {
    const db = await getTenantDatabase();
    if (!db) return { ready: false, missing: [], checked: false };
    const wantTables = Array.from(new Set(PHONE_SCHEMA_REQUIREMENTS.flatMap((r) => [...r.tables, ...(r.columns ?? []).map((c) => c.table)])));
    const t = (await db.execute(sql`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'zadarma%'`)) as unknown as [Array<{ t?: string; T?: string; TABLE_NAME?: string }>];
    const have = new Set(t[0].map((r) => String(r.t ?? r.T ?? r.TABLE_NAME)));
    const c = (await db.execute(sql`SELECT table_name AS t, column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'zadarma_calls'`)) as unknown as [Array<{ t?: string; c?: string; T?: string; C?: string }>];
    const cols = new Set(c[0].map((r) => `${r.t ?? r.T}.${r.c ?? r.C}`));
    void wantTables;
    return { ...evaluatePhoneSchema(have, cols), checked: true };
  } catch {
    return { ready: false, missing: [], checked: false };
  }
}

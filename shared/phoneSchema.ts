/**
 * Estructuras de base de datos que necesita la centralita (Elephant Voice) en cada empresa, y la migración que las crea.
 * Solo datos: lo usan la comprobación del servidor, el aviso al administrador y las pruebas.
 * Importante: desplegar Core NO aplica migraciones. Una empresa puede tener el código nuevo con el esquema antiguo.
 */
export type PhoneSchemaRequirement = { migration: string; tables: string[]; columns?: Array<{ table: string; column: string }> };

export const PHONE_SCHEMA_REQUIREMENTS: PhoneSchemaRequirement[] = [
  { migration: "0102_zadarma_numeracion", tables: ["zadarma_account", "zadarma_numbers", "zadarma_calls", "zadarma_events", "zadarma_pbx_config", "zadarma_settings"] },
  { migration: "0103_zadarma_call_usage", tables: ["zadarma_call_usage", "zadarma_call_usage_log"] },
  {
    migration: "0110_zadarma_phone_llamadas",
    tables: ["zadarma_call_attempts", "zadarma_call_followups", "zadarma_call_notes"],
    columns: [{ table: "zadarma_calls", column: "provider" }, { table: "zadarma_calls", column: "answered_by" }],
  },
];

export type PhoneSchemaStatus = { ready: boolean; missing: Array<{ migration: string; what: string[] }> };

/** Compara lo que existe (tablas y «tabla.columna») con lo exigido. Pura. */
export function evaluatePhoneSchema(tables: ReadonlySet<string>, columns: ReadonlySet<string>): PhoneSchemaStatus {
  const missing: PhoneSchemaStatus["missing"] = [];
  for (const r of PHONE_SCHEMA_REQUIREMENTS) {
    const what = [
      ...r.tables.filter((t) => !tables.has(t)),
      ...(r.columns ?? []).filter((c) => !columns.has(`${c.table}.${c.column}`)).map((c) => `${c.table}.${c.column}`),
    ];
    if (what.length) missing.push({ migration: r.migration, what });
  }
  return { ready: missing.length === 0, missing };
}

/** Migración que crea una tabla zadarma_*, para que el mensaje de error nombre la correcta (no siempre la 0102). */
export function migrationForZadarmaTable(table: string): string {
  return PHONE_SCHEMA_REQUIREMENTS.find((r) => r.tables.includes(table))?.migration ?? (table === "zadarma_partner_clients" ? "0107_zadarma_socios" : "0102_zadarma_numeracion");
}

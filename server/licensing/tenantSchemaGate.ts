/** Comprobación real de esquema por capacidad, sobre la base de datos de la empresa (solo lectura). Ver schemaGate.ts. */
import { withTenantDb } from "../_core/dbRegistry";
import { checkPhoneSchema } from "../zadarma/schemaReady";
import type { SchemaGate, SchemaGateResult } from "./schemaGate";

/** Migración que añade a `vapi_calls` las columnas que exige Elephant Reception AI. */
export const RECEPTION_SCHEMA_MIGRATION = "0109_vapi_calls_correlation";

/** Reception AI: `vapi_calls` con las columnas de la 0109 (comprobación de solo lectura de voiceReceptionStates). */
export async function checkReceptionSchema(): Promise<SchemaGateResult> {
  const { vapiCallsSchema } = await import("../voiceReceptionStates");
  const r = await vapiCallsSchema();
  return { ready: r.ok, checked: r.checked, missing: r.missing.length ? [{ migration: RECEPTION_SCHEMA_MIGRATION, what: r.missing.map((c) => `vapi_calls.${c}`) }] : [] };
}

/** Capacidad → comprobación de solo lectura de su esquema. Las que no están aquí no tienen requisitos conocidos. */
const CHECKS: Record<string, () => Promise<SchemaGateResult>> = {
  phone: checkPhoneSchema,
  "reception-ai": checkReceptionSchema,
};

export const tenantSchemaGate: SchemaGate = async (tenantId, capabilityId) => {
  const check = CHECKS[capabilityId];
  if (!check) return null;
  return withTenantDb(tenantId, () => check());
};

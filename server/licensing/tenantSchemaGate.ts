/** Comprobación real de esquema por capacidad, sobre la base de datos de la empresa (solo lectura). Ver schemaGate.ts. */
import { withTenantDb } from "../_core/dbRegistry";
import { checkPhoneSchema } from "../zadarma/schemaReady";
import type { SchemaGate } from "./schemaGate";

/** Capacidad → comprobación de solo lectura de su esquema. Las que no están aquí no tienen requisitos conocidos. */
const CHECKS: Record<string, () => ReturnType<typeof checkPhoneSchema>> = {
  phone: checkPhoneSchema,
  // `reception-ai` (vapi_calls con las columnas de 0109) se añade aquí cuando su comprobación de solo lectura esté fusionada
};

export const tenantSchemaGate: SchemaGate = async (tenantId, capabilityId) => {
  const check = CHECKS[capabilityId];
  if (!check) return null;
  return withTenantDb(tenantId, () => check());
};

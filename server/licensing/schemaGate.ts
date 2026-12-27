/**
 * Comprobación de esquema ANTES de declarar operativo un módulo (orden de Dirección del 25/12/2026).
 *
 * Desplegar el Core no aplica migraciones, y contratar un módulo tampoco: la licencia solo abre capacidades. Una empresa puede
 * tener el código nuevo con el esquema antiguo, y un módulo «operativo» fallaría al primer uso. Por eso, al terminar la implantación
 * (`LicensingService.activatePendingSetup`), una capacidad con requisitos de esquema solo pasa de `pending_setup` a `active` si la
 * base de datos de ESA empresa los cumple; si no, se queda en `pending_setup` («pendiente de preparación técnica») y se informa de
 * qué migración falta. Reintentar es repetir el cierre de la implantación una vez aplicada la migración con el procedimiento oficial
 * (migraciones-simulacion / migraciones-aplicar con only=empresa). Este módulo NUNCA aplica migraciones.
 *
 * Sin comprobación posible (no se alcanza la base de datos de la empresa) NO se activa: no se afirma nada que no se sabe.
 */
export interface SchemaGateResult {
  ready: boolean;
  /** `false`: no se pudo comprobar (base de datos no disponible). */
  checked: boolean;
  missing: Array<{ migration: string; what: string[] }>;
}

/** Comprobación de una capacidad en la empresa dada; `null`: la capacidad no tiene requisitos de esquema. */
export type SchemaGate = (tenantId: string, capabilityId: string) => Promise<SchemaGateResult | null>;

export interface SchemaBlock {
  capabilityId: string;
  reason: "schema_missing" | "schema_unchecked";
  missing: SchemaGateResult["missing"];
}

/** Resumen legible para el operador. */
export function describeSchemaBlock(b: SchemaBlock): string {
  if (b.reason === "schema_unchecked") return `${b.capabilityId}: pendiente de preparación técnica (no se pudo comprobar el esquema de la empresa)`;
  return `${b.capabilityId}: pendiente de preparación técnica; falta aplicar ${b.missing.map((m) => m.migration).join(", ")}`;
}

/** Decide una capacidad: `null` si puede activarse; si no, el motivo. */
export async function gateCapability(gate: SchemaGate | undefined, tenantId: string, capabilityId: string): Promise<SchemaBlock | null> {
  if (!gate) return null;
  let r: SchemaGateResult | null;
  try {
    r = await gate(tenantId, capabilityId);
  } catch {
    return { capabilityId, reason: "schema_unchecked", missing: [] };
  }
  if (!r) return null;
  if (!r.checked) return { capabilityId, reason: "schema_unchecked", missing: [] };
  return r.ready ? null : { capabilityId, reason: "schema_missing", missing: r.missing };
}

/** Comprobación de esquema de Reception AI y de Voice por capacidad (la consulta a la base de datos se simula). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ vapi: { ok: true, missing: [] as string[], checked: true }, phone: { ready: true, checked: true, missing: [] as unknown[] }, tenants: [] as string[] }));
vi.mock("../voiceReceptionStates", () => ({ vapiCallsSchema: async () => state.vapi }));
vi.mock("../zadarma/schemaReady", () => ({ checkPhoneSchema: async () => state.phone }));
vi.mock("../_core/dbRegistry", () => ({ withTenantDb: async (t: string, fn: () => unknown) => (state.tenants.push(t), fn()) }));

import { checkReceptionSchema, tenantSchemaGate } from "./tenantSchemaGate";
import { gateCapability } from "./schemaGate";

beforeEach(() => {
  state.vapi = { ok: true, missing: [], checked: true };
  state.phone = { ready: true, checked: true, missing: [] };
  state.tenants = [];
});

describe("comprobación de esquema por capacidad", () => {
  it("reception-ai: preparado, con columnas de la 0109 que faltan y no comprobable", async () => {
    expect(await tenantSchemaGate("t1", "reception-ai")).toEqual({ ready: true, checked: true, missing: [] });
    state.vapi = { ok: false, missing: ["callOrigin", "linkedAt"], checked: true };
    expect(await tenantSchemaGate("t1", "reception-ai")).toEqual({ ready: false, checked: true, missing: [{ migration: "0109_vapi_calls_correlation", what: ["vapi_calls.callOrigin", "vapi_calls.linkedAt"] }] });
    state.vapi = { ok: false, missing: [], checked: false };
    expect(await checkReceptionSchema()).toEqual({ ready: false, checked: false, missing: [] });
  });
  it("la comprobación se hace sobre la empresa indicada, y phone usa la de Voice", async () => {
    await tenantSchemaGate("empresa-a", "reception-ai");
    await tenantSchemaGate("empresa-b", "phone");
    expect(state.tenants).toEqual(["empresa-a", "empresa-b"]);
    state.phone = { ready: false, checked: true, missing: [{ migration: "0110_zadarma_phone_llamadas", what: ["zadarma_call_attempts"] }] };
    expect(await tenantSchemaGate("empresa-b", "phone")).toMatchObject({ ready: false });
  });
  it("las capacidades sin requisitos de esquema no se comprueban", async () => {
    expect(await tenantSchemaGate("t1", "whatsapp-ai")).toBeNull();
    expect(state.tenants).toEqual([]);
  });
  it("con la puerta, Reception sin esquema queda bloqueada y sin poder comprobar tampoco se activa", async () => {
    state.vapi = { ok: false, missing: ["pbxCallId"], checked: true };
    expect(await gateCapability(tenantSchemaGate, "t1", "reception-ai")).toMatchObject({ capabilityId: "reception-ai", reason: "schema_missing" });
    state.vapi = { ok: false, missing: [], checked: false };
    expect(await gateCapability(tenantSchemaGate, "t1", "reception-ai")).toMatchObject({ reason: "schema_unchecked" });
    state.vapi = { ok: true, missing: [], checked: true };
    expect(await gateCapability(tenantSchemaGate, "t1", "reception-ai")).toBeNull();
  });
});

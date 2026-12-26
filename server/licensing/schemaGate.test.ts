/** Un módulo no se declara operativo sin comprobar el esquema de la empresa (schemaGate.ts). */
import { describe, expect, it } from "vitest";
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { LicensingService } from "./service";
import { describeSchemaBlock, gateCapability, type SchemaGate } from "./schemaGate";

const T = "t-schema-1";
const A = "test";
const prod = (key: string, capabilities: string[], bundleOf: string[] = []) => ({ key, capabilities, bundleOf, inherits: null }) as never;

async function setup(gate?: SchemaGate, productKey = "connect-voice", caps = ["phone"]) {
  const store = new MemoryCapabilityStore();
  for (const c of caps) await store.apply(T, [{ capabilityId: c, siteId: "*", status: "pending_setup", validUntil: null, source: "subscription:7" } as never], { actor: A, reason: "alta", now: 1 });
  const svc = new LicensingService({
    capabilities: store,
    subscriptions: { get: async () => ({ id: 7, tenantId: T, status: "active", contractId: null }) as never, items: async () => [] },
    crm: { contract: async () => null } as never,
    catalog: async () => ({ products: [prod("connect-voice", ["phone"]), prod("connect-pack-communications", [], ["connect-voice", "connect-reception-ai", "connect-whatsapp-ai"]), prod("connect-reception-ai", ["reception-ai"]), prod("connect-whatsapp-ai", ["whatsapp-ai"])] }) as never,
    now: () => 10,
    schemaGate: gate,
  });
  const status = async (c: string) => (await store.list(T)).find((g) => g.capabilityId === c)?.status;
  return { svc, status, productKey };
}
const ok = { ready: true, checked: true, missing: [] };
const missing = { ready: false, checked: true, missing: [{ migration: "0110_zadarma_phone_llamadas", what: ["zadarma_call_attempts"] }] };

describe("activación con comprobación de esquema", () => {
  it("esquema preparado: se activa como siempre", async () => {
    const { svc, status } = await setup(async () => ok);
    expect(await svc.activatePendingSetup(7, "connect-voice", { actor: A })).toMatchObject({ activated: ["phone"], blocked: [] });
    expect(await status("phone")).toBe("active");
  });
  it("falta una migración: se queda en pending_setup y se dice cuál", async () => {
    const { svc, status } = await setup(async () => missing);
    const r = await svc.activatePendingSetup(7, "connect-voice", { actor: A });
    expect(r.activated).toEqual([]);
    expect(r.blocked).toEqual([{ capabilityId: "phone", reason: "schema_missing", missing: missing.missing }]);
    expect(describeSchemaBlock(r.blocked[0])).toMatch(/pendiente de preparación técnica; falta aplicar 0110_zadarma_phone_llamadas/);
    expect(await status("phone")).toBe("pending_setup");
  });
  it("tras aplicar la migración, repetir el cierre lo activa (idempotente y reintentable)", async () => {
    let state = missing;
    const { svc, status } = await setup(async () => state);
    await svc.activatePendingSetup(7, "connect-voice", { actor: A });
    expect(await status("phone")).toBe("pending_setup");
    state = ok as never;
    expect(await svc.activatePendingSetup(7, "connect-voice", { actor: A })).toMatchObject({ activated: ["phone"] });
    expect(await status("phone")).toBe("active");
    expect(await svc.activatePendingSetup(7, "connect-voice", { actor: A })).toMatchObject({ activated: [], blocked: [] });
  });
  it("sin poder comprobar (base de datos no alcanzable o error) no se activa", async () => {
    for (const gate of [async () => ({ ready: false, checked: false, missing: [] }), async () => { throw new Error("sin conexión"); }] as SchemaGate[]) {
      const { svc, status } = await setup(gate);
      expect((await svc.activatePendingSetup(7, "connect-voice", { actor: A })).blocked[0]).toMatchObject({ capabilityId: "phone", reason: "schema_unchecked" });
      expect(await status("phone")).toBe("pending_setup");
    }
  });
  it("capacidades sin requisitos de esquema no se ven afectadas, y un módulo pendiente no frena a los otros del pack", async () => {
    const gate: SchemaGate = async (_t, cap) => (cap === "phone" ? missing : null);
    const { svc, status } = await setup(gate, "connect-pack-communications", ["phone", "reception-ai", "whatsapp-ai"]);
    const r = await svc.activatePendingSetup(7, "connect-pack-communications", { actor: A });
    expect(r.activated).toEqual(["reception-ai", "whatsapp-ai"]);
    expect(r.blocked.map((b) => b.capabilityId)).toEqual(["phone"]);
    expect([await status("phone"), await status("reception-ai"), await status("whatsapp-ai")]).toEqual(["pending_setup", "active", "active"]);
  });
  it("sin comprobación configurada (otros entornos) activa como siempre", async () => {
    const { svc } = await setup(undefined);
    expect(await svc.activatePendingSetup(7, "connect-voice", { actor: A })).toMatchObject({ activated: ["phone"] });
    expect(await gateCapability(undefined, T, "phone")).toBeNull();
  });
});

describe("altas que no pasan por el cierre de la implantación (inicio sin pago previo)", () => {
  it("licensing.apply con activate deja pending_setup lo que el esquema no permite y activa lo demás; lo ya activo no se rebaja", async () => {
    const store = new MemoryCapabilityStore();
    const gate: SchemaGate = async (_t, cap) => (cap === "phone" ? missing : cap === "reception-ai" ? { ready: false, checked: false, missing: [] } : null);
    const svc = new LicensingService({
      capabilities: store,
      subscriptions: { get: async () => ({ id: 9, tenantId: T, status: "active", contractId: null }) as never, items: async () => [{ id: 1, productKey: "connect-pack-communications", effectiveFrom: 0, effectiveTo: null }] as never },
      crm: { contract: async () => null } as never,
      catalog: async () => ({ products: [prod("connect-voice", ["phone"]), prod("connect-pack-communications", [], ["connect-voice", "connect-reception-ai", "connect-whatsapp-ai"]), prod("connect-reception-ai", ["reception-ai"]), prod("connect-whatsapp-ai", ["whatsapp-ai"])] }) as never,
      now: () => 10,
      schemaGate: gate,
    });
    await svc.apply(9, { activate: true, actor: A });
    const st = async () => Object.fromEntries((await store.list(T)).map((g) => [g.capabilityId, g.status]));
    expect(await st()).toEqual({ phone: "pending_setup", "reception-ai": "pending_setup", "whatsapp-ai": "active" });
    // Repetir no cambia nada
    expect((await svc.apply(9, { activate: true, actor: A })).applied).toEqual([]);
    // Una capacidad que ya estaba activa (empresa en marcha) no se rebaja aunque el esquema no se pueda comprobar
    await store.apply(T, [{ capabilityId: "phone", siteId: "*", status: "active", validUntil: null, source: "subscription:9" } as never], { actor: A, reason: "ya operativa", now: 5 });
    await svc.apply(9, { activate: true, actor: A });
    expect((await st()).phone).toBe("active");
  });
});

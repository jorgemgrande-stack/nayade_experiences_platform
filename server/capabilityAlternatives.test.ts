/**
 * Bloque C — Reception AI abre la IA de voz (capacidad voice-ai) sin exigir Elephant Voice. Solo suma: quien tiene voice-ai
 * conserva todo y la inversa (reception-ai con voice-ai) no existe. Datos sintéticos.
 */
import { describe, expect, it } from "vitest";
import type { CapabilityGrant } from "./_core/capabilities/model";
import { CAPABILITY_ALTERNATIVES, CapabilityAccess } from "./_core/capabilities/access";

const NOW = Date.UTC(2026, 11, 25, 12);
const grant = (capabilityId: string, status: CapabilityGrant["status"] = "active"): CapabilityGrant => ({ tenantId: "t1", capabilityId, siteId: "", status, validUntil: null, source: "operator", updatedAt: NOW, updatedBy: "test" });

describe("autorización en servidor: Reception AI abre la IA de voz sin exigir Elephant Voice", () => {
  const check = async (grants: CapabilityGrant[], cap: string, o: { write?: boolean; setup?: boolean } = {}) => {
    const reader = { list: async () => grants } as never;
    return new CapabilityAccess(reader, { enforce: true, now: () => NOW }).check(cap, { write: !!o.write, setup: o.setup, tenantId: "t1" });
  };
  it("solo suma: voice-ai se abre con reception-ai y la inversa no existe", async () => {
    expect(CAPABILITY_ALTERNATIVES["voice-ai"]).toEqual(["reception-ai"]);
    expect(CAPABILITY_ALTERNATIVES["reception-ai"]).toBeUndefined();
    expect((await check([grant("reception-ai")], "voice-ai")).allowed).toBe(true);
    expect((await check([grant("voice-ai")], "voice-ai")).allowed).toBe(true);
    expect((await check([grant("voice-ai")], "reception-ai")).allowed).toBe(false);
  });
  it("sin ninguna licencia, o solo con otro producto, sigue cerrado", async () => {
    expect((await check([], "voice-ai")).allowed).toBe(false);
    expect((await check([grant("whatsapp-ai"), grant("phone")], "voice-ai")).allowed).toBe(false);
  });
  it("no abre lo que la licencia no permite: suspendida y cancelada siguen cerradas, solo lectura no escribe", async () => {
    expect((await check([grant("reception-ai", "suspended")], "voice-ai")).allowed).toBe(false);
    expect((await check([grant("reception-ai", "cancelled")], "voice-ai")).allowed).toBe(false);
    expect((await check([grant("reception-ai", "read_only")], "voice-ai", { write: true })).allowed).toBe(false);
    expect((await check([grant("reception-ai", "read_only")], "voice-ai")).allowed).toBe(true);
  });
  it("pendiente de configurar: solo se abre la configuración (setup)", async () => {
    expect((await check([grant("reception-ai", "pending_setup")], "voice-ai")).allowed).toBe(false);
    expect((await check([grant("reception-ai", "pending_setup")], "voice-ai", { setup: true })).allowed).toBe(true);
  });
  it("regresión: con `exact` (como hace la telefonía convencional) reception-ai NO abre voice-ai ni, por tanto, centralita ni SMS", async () => {
    const acc = new CapabilityAccess({ list: async () => [grant("reception-ai")] } as never, { enforce: true, now: () => NOW });
    expect((await acc.check("voice-ai", { write: false, tenantId: "t1", exact: true })).allowed).toBe(false);
    expect((await acc.check("phone", { write: false, tenantId: "t1", exact: true })).allowed).toBe(false);
    // sin exact (la IA de voz) sí se abre: es el producto contratado
    expect((await acc.check("voice-ai", { write: false, tenantId: "t1" })).allowed).toBe(true);
  });
});

/**
 * Licencia contratada y pendiente de configurar (`pending_setup`): se abre solo lo que sirve para CONFIGURAR la telefonía
 * (conectar la cuenta, consultar el catálogo); operar con ella (asignar números, centralita, SMS) exige la licencia activa.
 * Antes, «Activar» en Mi Big Elephant dejaba la telefonía en «Pendiente de configuración» y el asistente respondía
 * «Tu plan o tu usuario no tienen acceso a esta sección».
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import { moduleAccess } from "./runtime";
import { zadarmaRouter } from "./router";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
const grant = (caps: Record<string, "active" | "pending_setup">) => {
  const store = new MemoryCapabilityStore();
  return store.apply("t-setup", Object.entries(caps).map(([capabilityId, status]) => ({ capabilityId, siteId: "", status, validUntil: null, source: "courtesy:1" })), { actor, now: 1 } as never).then(() => store);
};

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "simulated";
});
afterEach(() => {
  _resetCapabilityAccessForTests();
  process.env = { ...env };
});

describe("telefonía con la licencia pendiente de configurar", () => {
  it("el acceso de configuración abre Voice y Centralita; el de operación sigue cerrado", async () => {
    configureCapabilityAccess(await grant({ "voice-ai": "pending_setup" }), { enforce: true, ttlMs: 0 });
    await runWithTenant("t-setup", async () => {
      const strict = await moduleAccess(false);
      expect(strict.voice.allowed).toBe(false);
      expect(strict.voice.reason).toMatch(/pendiente de configuración/);
      const setup = await moduleAccess(false, { setup: true });
      expect(setup.voice.allowed).toBe(true);
      expect(setup.pbx.allowed).toBe(true);
      // WhatsApp AI no está contratado: la configuración tampoco lo abre
      expect(setup.whatsapp.allowed).toBe(false);
    });
  });
  it("las escrituras de configuración también se abren, pero nunca con una licencia suspendida", async () => {
    const store = new MemoryCapabilityStore();
    await store.apply("t-setup", [{ capabilityId: "voice-ai", siteId: "", status: "suspended" as never, validUntil: null, source: "courtesy:1" }], { actor, now: 1 } as never);
    configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
    await runWithTenant("t-setup", async () => {
      expect((await moduleAccess(true, { setup: true })).voice.allowed).toBe(false);
    });
  });
  it("con la licencia activa todo se abre por los dos caminos", async () => {
    configureCapabilityAccess(await grant({ "voice-ai": "active" }), { enforce: true, ttlMs: 0 });
    await runWithTenant("t-setup", async () => {
      expect((await moduleAccess(true)).voice.allowed).toBe(true);
      expect((await moduleAccess(true, { setup: true })).pbx.allowed).toBe(true);
    });
  });
  it("solo los procedimientos de configuración usan el acceso de configuración", () => {
    const procs = (zadarmaRouter as unknown as { _def: { procedures: Record<string, unknown> } })._def.procedures;
    for (const p of ["onboarding", "connectExistingAccount", "catalogCountries", "catalogDestinations", "catalogTariffs", "partnerRegistrationLink", "syncNumbers", "panel"]) expect(procs[p], p).toBeTruthy();
    // los que operan (asignar, pedir numeración, centralita, SMS, llamadas) siguen sin él
    const src = require("node:fs").readFileSync(require("node:path").resolve(__dirname, "router.ts"), "utf8") as string;
    for (const p of ["assign", "unassign", "orderNumber", "savePbx", "applyPbx", "sendSms", "placeCall", "voicePlan"]) expect(src, p).not.toMatch(new RegExp(`\\n  ${p}: (admin|staff)Setup`));
    for (const p of ["onboarding", "connectExistingAccount", "catalogCountries", "syncNumbers", "partnerRegistrationLink"]) expect(src, p).toMatch(new RegExp(`\\n  ${p}: adminSetup`));
  });
});

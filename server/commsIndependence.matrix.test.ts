/**
 * Elephant Connect · Comunicaciones: matriz de independencia de licencias (Dirección, 25/12/2026).
 *
 * Las 8 combinaciones de Voice (centralita, capacidad `phone` en una contratación nueva), Reception AI (`reception-ai`) y
 * WhatsApp AI (`whatsapp-ai`), comprobadas contra la autorización REAL del servidor: guardián de rutas tRPC, módulos de
 * Zadarma, panel de credenciales y rutas del panel por URL. Datos sintéticos; sin compras, cobros ni licencias reales.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { configureCapabilityAccess, getCapabilityAccess, _resetCapabilityAccessForTests } from "./_core/capabilities/access";
import { TRPC_ROUTER_CAPABILITIES } from "./_core/capabilities/routeGuard";
import { PROVIDERS } from "./_core/credentials/catalog";
import { integrationVisible } from "./_core/credentials/presentation";
import { runWithTenant } from "./_core/tenant";
import { moduleAccess } from "./zadarma/runtime";
import { routeAccess } from "../shared/adminNav";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
const GRANT = { voice: "phone", reception: "reception-ai", whatsapp: "whatsapp-ai" } as const;
type Combo = { voice: boolean; reception: boolean; whatsapp: boolean };
const COMBOS: Combo[] = [];
for (const voice of [false, true]) for (const reception of [false, true]) for (const whatsapp of [false, true]) COMBOS.push({ voice, reception, whatsapp });
const name = (c: Combo) => [c.voice && "Voice", c.reception && "Reception", c.whatsapp && "WhatsApp"].filter(Boolean).join("+") || "ninguno";

let store: MemoryCapabilityStore;
beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "simulated";
  process.env.ZADARMA_SMS_ENABLED = "1";
  store = new MemoryCapabilityStore();
  configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
});
afterEach(() => {
  _resetCapabilityAccessForTests();
  process.env = { ...env };
});

async function grant(tenant: string, c: Combo) {
  for (const k of Object.keys(GRANT) as Array<keyof typeof GRANT>) {
    if (c[k]) await store.apply(tenant, [{ capabilityId: GRANT[k], siteId: "", status: "active", validUntil: null, source: `subscription:${k}` }], { actor, now: 1 } as never);
  }
}

describe("matriz de 8 combinaciones: cada producto abre solo lo suyo", () => {
  for (const c of COMBOS) {
    it(name(c), async () => {
      const tenant = `t-combo-${COMBOS.indexOf(c)}`;
      await grant(tenant, c);
      await runWithTenant(tenant, async () => {
        const can = async (cap: string) => (await getCapabilityAccess().check(cap, { write: false })).allowed;
        const routeAllowed = async (proc: string) => can(TRPC_ROUTER_CAPABILITIES[proc]);
        // Autorización de servidor por procedimiento
        expect(await routeAllowed("vapiCalls"), "llamadas IA").toBe(c.reception);
        expect(await routeAllowed("voiceSetup"), "puesta en marcha de la voz IA").toBe(c.reception);
        expect(await routeAllowed("receptionAi"), "recepcionista").toBe(c.reception);
        expect(await routeAllowed("whatsappCloud"), "WhatsApp").toBe(c.whatsapp);
        // Módulos de la telefonía común
        const m = await moduleAccess(false);
        expect({ voice: m.voice.allowed, pbx: m.pbx.allowed, sms: m.sms.allowed, whatsapp: m.whatsapp.allowed }, "módulos de telefonía").toEqual({ voice: c.reception, pbx: c.voice, sms: c.voice, whatsapp: c.whatsapp });
        // Credenciales: la cuenta de telefonía es de la centralita; la extensión SIP, de la voz IA
        const held = async (id: string) => (await getCapabilityAccess().check(id, { write: false, exact: true })).allowed; // el panel de credenciales lee las licencias tal cual (integrations.ts), sin alternativas
        const vis = async (id: string) => {
          const p = PROVIDERS.find((x) => x.id === id)!;
          const state = new Map<string, boolean>();
          for (const r of p.panel.requires ?? []) state.set(r, await held(r));
          return integrationVisible(p, false, { licensed: true, can: (r) => state.get(r) === true });
        };
        expect(await vis("zadarma"), "credenciales de la cuenta de telefonía").toBe(c.voice);
        expect(await vis("zadarma_sip"), "credenciales SIP del agente").toBe(c.reception);
        // Acceso directo por URL
        const st = async (cap: string) => ((await held(cap)) ? ("active" as const) : null);
        const caps = new Map<string, "active" | null>(); // las rutas por URL: las capacidades de cada entrada ya listan sus alternativas
        for (const id of ["phone", "voice-ai", "reception-ai", "whatsapp-ai"]) caps.set(id, await st(id));
        const url = (p: string) => routeAccess(p, (id) => caps.get(id) ?? null);
        expect(url("/admin/atencion-comercial/centralita") === "allowed", "URL centralita").toBe(c.voice);
        expect(url("/admin/atencion-comercial/recepcionista") === "allowed", "URL recepcionista").toBe(c.reception);
        expect(url("/admin/atencion-comercial/agente-ia") === "allowed", "URL llamadas IA").toBe(c.reception);
        expect(url("/admin/atencion-comercial/whatsapp-business") === "allowed", "URL WhatsApp").toBe(c.whatsapp);
      });
    });
  }
});

describe("licencias históricas y aislamiento", () => {
  it("Voice histórica (voice-ai) conserva centralita, SMS y voz IA", async () => {
    await store.apply("t-hist", [{ capabilityId: "voice-ai", siteId: "", status: "active", validUntil: null, source: "subscription:hist" }], { actor, now: 1 } as never);
    await runWithTenant("t-hist", async () => {
      const m = await moduleAccess(false);
      expect({ voice: m.voice.allowed, pbx: m.pbx.allowed, sms: m.sms.allowed, whatsapp: m.whatsapp.allowed }).toEqual({ voice: true, pbx: true, sms: true, whatsapp: false });
    });
  });
  it("suspendida o cancelada no abre nada; la licencia de otra empresa tampoco", async () => {
    await store.apply("t-a", [{ capabilityId: "reception-ai", siteId: "", status: "suspended", validUntil: null, source: "s" }], { actor, now: 1 } as never);
    await store.apply("t-b", [{ capabilityId: "reception-ai", siteId: "", status: "active", validUntil: null, source: "s" }], { actor, now: 1 } as never);
    await runWithTenant("t-a", async () => {
      expect((await getCapabilityAccess().check("voice-ai", { write: false })).allowed).toBe(false);
      expect((await moduleAccess(false)).voice.allowed).toBe(false);
    });
    await runWithTenant("t-c", async () => {
      expect((await getCapabilityAccess().check("voice-ai", { write: false })).allowed).toBe(false);
    });
  });
});

/**
 * Reanudar una plataforma en prueba suspendida (`suspended → trial`): solo si la suspensión la hizo una persona sobre una
 * prueba y la prueba sigue en plazo. El resto de la tabla de transiciones no cambia.
 */
import { describe, it, expect, afterEach } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createControlPlaneApp, type ControlPlaneDeps } from "./controlPlane/api";
import { hashToken } from "./controlPlane/auth";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService, type Actor } from "./_core/tenantRegistry/service";
import { canTransition } from "./_core/tenantRegistry/lifecycle";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import type { Entitlement } from "./_core/modules/entitlements";

const TOKEN = "t".repeat(40);
const DAY = 86_400_000;
const OPERATOR: Actor = { type: "operator", id: "laura" };
const SYSTEM: Actor = { type: "system", id: "billing" };
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (closers.length) await closers.pop()!();
});

/** `endsIn`: días hasta el fin de la prueba (módulo con caducidad); `null`: no consta ninguna fecha. */
async function setup(endsIn: number | null = 10) {
  const reg = new MemoryTenantRegistryStore();
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const registry = new TenantRegistryService(reg, () => ring);
  const modules: Entitlement[] =
    endsIn === null ? [] : [{ tenantId: "demo", moduleId: "hotel", status: "active", validUntil: new Date(Date.now() + endsIn * DAY), source: "operator" }];
  const app = createControlPlaneApp({
    tokens: [{ id: "ana", sha256: hashToken(TOKEN), scopes: ["tenants:read", "tenants:write"] }],
    registry,
    reader: reg,
    entitlements: { listEntitlements: async () => modules, grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined } as ControlPlaneDeps["entitlements"],
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "edge.example.com",
    allowedOrigins: [],
  });
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cp/v1/tenants/demo/status`;
  const post = async (status: string, reason?: string) => {
    const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ status, reason }) });
    return { status: r.status, json: (await r.json()) as { tenant?: { status: string }; message?: string } };
  };
  await registry.createTenant({ id: "demo", displayName: "Demo" }, OPERATOR);
  await registry.setStatus("demo", "trial", OPERATOR);
  const status = async () => (await reg.getTenant("demo"))!.status;
  return { registry, post, status };
}

describe("reanudar una prueba suspendida", () => {
  it("suspendida en prueba por una persona y en plazo: vuelve a «trial»", async () => {
    const s = await setup();
    expect((await s.post("suspended", "pausa pedida por el cliente")).status).toBe(200);
    const r = await s.post("trial");
    expect(r.status).toBe(200);
    expect(r.json.tenant?.status).toBe("trial");
  });

  it.each([
    ["la prueba ya venció", -1],
    ["no consta el fin de la prueba", null],
  ])("no vuelve si %s", async (_n, endsIn) => {
    const s = await setup(endsIn);
    await s.post("suspended", "pausa pedida por el cliente");
    expect((await s.post("trial")).status).toBe(409);
    expect(await s.status()).toBe("suspended");
  });

  it.each([
    ["por impago (sistema)", "billing"],
    ["por baja negociada (sistema)", "commercial:negotiated_end"],
  ])("suspendida %s desde la prueba: no vuelve por esta vía", async (_n, reason) => {
    const s = await setup();
    await s.registry.setStatus("demo", "suspended", SYSTEM, { reason });
    expect((await s.post("trial")).status).toBe(409);
    expect(await s.status()).toBe("suspended");
  });

  it.each(["active", "grace"] as const)("suspendida estando en «%s»: no puede pasar a «trial», aunque antes estuviera en prueba", async (from) => {
    const s = await setup();
    await s.registry.setStatus("demo", from, OPERATOR);
    await s.post("suspended", "impago comprobado");
    expect((await s.post("trial")).status).toBe(409);
    expect(await s.status()).toBe("suspended");
  });

  it("tras archivar y volver a suspendida tampoco vuelve", async () => {
    const s = await setup();
    await s.post("suspended", "pausa pedida por el cliente");
    await s.post("archived", "archivo de la empresa");
    await s.post("suspended", "recuperada del archivo");
    expect((await s.post("trial")).status).toBe(409);
  });

  it("un proceso del sistema no la reanuda, ni nadie sin comprobar el plazo; la tabla sigue cerrada", async () => {
    const s = await setup();
    await s.post("suspended", "pausa pedida por el cliente");
    await expect(s.registry.setStatus("demo", "trial", SYSTEM, { trialStillValid: true })).rejects.toThrow(/suspended → trial/);
    await expect(s.registry.setStatus("demo", "trial", OPERATOR)).rejects.toThrow(/suspended → trial/);
    expect(canTransition("suspended", "trial")).toBe(false);
  });
});

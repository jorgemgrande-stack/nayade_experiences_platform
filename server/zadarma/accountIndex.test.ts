/**
 * Índice global de cuentas de telefonía: canal firmado Core → plano de control (endpoint real de la API del plano de control,
 * cliente real del Core) y reglas de reserva. La concurrencia sobre MySQL real está en providerAccountIndex.mysql.test.ts.
 */
import { describe, it, expect, afterEach } from "vitest";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { SignJWT } from "jose";
import { createControlPlaneApp } from "../controlPlane/api";
import { MemoryTenantRegistryStore } from "../_core/tenantRegistry/memoryStore";
import { TenantRegistryService } from "../_core/tenantRegistry/service";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { signPaymentClaim } from "../paymentsConnect/accountIndex";
import { signSupportAudit } from "../_core/support/audit";
import { MemoryProviderAccountIndex, PROVIDER_CLAIM_PATH, ProviderIndexUnavailable, emailRef, httpProviderIndexClient, signProviderClaim, verifyProviderClaim } from "./accountIndex";

const SECRET = "s".repeat(40);
let server: http.Server | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function start(o: { withIndex?: boolean } = {}) {
  const reg = new MemoryTenantRegistryStore();
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const registry = new TenantRegistryService(reg, () => ring);
  for (const id of ["quantum", "otra"]) await registry.createTenant({ id, displayName: id }, { type: "operator", id: "test" });
  const index = new MemoryProviderAccountIndex();
  const app = createControlPlaneApp({ tokens: [], registry, reader: reg, platformTarget: "edge.example.com", supportSecret: SECRET, ...(o.withIndex === false ? {} : { providerAccounts: index }) } as never);
  server = http.createServer(app);
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}${PROVIDER_CLAIM_PATH}`;
  const client = httpProviderIndexClient({ url, secret: SECRET });
  const rawPost = (token: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
  return { index, client, rawPost };
}

describe("reserva de la cuenta de telefonía por el plano de control", () => {
  it("la primera empresa reserva el usuario; otra no puede; la misma empresa es idempotente; un usuario por empresa", async () => {
    const s = await start();
    expect(await s.client.claim("quantum", "zadarma", "user", "12345")).toEqual({ ok: true, alreadyOwned: false });
    expect(await s.client.claim("quantum", "zadarma", "user", "12345")).toEqual({ ok: true, alreadyOwned: true });
    expect(await s.client.claim("otra", "zadarma", "user", "12345")).toEqual({ ok: false, reason: "taken" });
    expect(await s.client.claim("quantum", "zadarma", "user", "99999")).toEqual({ ok: false, reason: "tenant_has_other" });
  });

  it("los correos del titular se reservan por huella: uno por empresa a la vez, pero una empresa puede corregir el suyo", async () => {
    const s = await start();
    const e1 = emailRef("a@uno.example");
    expect((await s.client.claim("quantum", "zadarma", "email", e1)).ok).toBe(true);
    expect(await s.client.claim("otra", "zadarma", "email", e1)).toEqual({ ok: false, reason: "taken" });
    expect((await s.client.claim("quantum", "zadarma", "email", emailRef("b@uno.example"))).ok).toBe(true);
  });

  it("dos altas simultáneas del mismo usuario: solo una gana", async () => {
    const s = await start();
    const r = await Promise.all([s.client.claim("quantum", "zadarma", "user", "777"), s.client.claim("otra", "zadarma", "user", "777")]);
    expect(r.filter((x) => x.ok)).toHaveLength(1);
    expect(r.filter((x) => !x.ok)).toEqual([{ ok: false, reason: "taken" }]);
  });

  it("rechaza tokens ajenos: sin firma, otro secreto, de otro tipo (cobro o soporte), caducados o repetidos", async () => {
    const s = await start();
    const c = { tid: "quantum", provider: "zadarma", kind: "user" as const, ref: "1" };
    expect((await s.rawPost("no-es-un-token")).status).toBe(401);
    expect((await s.rawPost(await signProviderClaim("x".repeat(40), c))).status).toBe(401);
    // Un token de reserva de cuenta de COBRO (mismo secreto) NO vale como reserva de telefonía, ni uno de soporte
    expect((await s.rawPost(await signPaymentClaim(SECRET, { tid: "quantum", mode: "test", acct: "acct_1CuentaUnica00001" }))).status).toBe(401);
    expect((await s.rawPost(await signSupportAudit(SECRET, { gid: "a".repeat(32), tid: "quantum", ev: "entered", d: {} }))).status).toBe(401);
    const expired = await new SignJWT({ typ: "es_provider_account_claim", tid: "quantum", prov: "zadarma", kind: "user", ref: "1" })
      .setProtectedHeader({ alg: "HS256" }).setJti("j".repeat(8)).setExpirationTime(Math.floor(Date.now() / 1000) - 120).sign(new TextEncoder().encode(SECRET));
    expect((await s.rawPost(expired)).status).toBe(401);
    const ok = await signProviderClaim(SECRET, c);
    expect((await s.rawPost(ok)).status).toBe(201);
    expect((await s.rawPost(ok)).status).toBe(409); // repetición del mismo token
  });

  it("empresa inexistente: 404; sin índice configurado: 501; el cliente falla cerrado (error, no «ok»)", async () => {
    const s = await start();
    expect((await s.rawPost(await signProviderClaim(SECRET, { tid: "fantasma", provider: "zadarma", kind: "user", ref: "1" }))).status).toBe(404);
    const n = await start({ withIndex: false });
    expect((await n.rawPost(await signProviderClaim(SECRET, { tid: "quantum", provider: "zadarma", kind: "user", ref: "1" }))).status).toBe(501);
    await expect(n.client.claim("quantum", "zadarma", "user", "1")).rejects.toBeInstanceOf(ProviderIndexUnavailable);
    await expect(httpProviderIndexClient({ url: "http://127.0.0.1:1/x", secret: SECRET }).claim("quantum", "zadarma", "user", "1")).rejects.toBeInstanceOf(ProviderIndexUnavailable);
    await expect(httpProviderIndexClient({ secret: "corto" }).claim("quantum", "zadarma", "user", "1")).rejects.toBeInstanceOf(ProviderIndexUnavailable);
  });

  it("el token solo admite referencias y empresas bien formadas", async () => {
    expect(await verifyProviderClaim(await signProviderClaim(SECRET, { tid: "../x", provider: "zadarma", kind: "user", ref: "1" }), SECRET)).toBeNull();
    expect(await verifyProviderClaim(await signProviderClaim(SECRET, { tid: "quantum", provider: "zadarma", kind: "user", ref: "a b;c" }), SECRET)).toBeNull();
    expect(await verifyProviderClaim(await signProviderClaim(SECRET, { tid: "quantum", provider: "zadarma", kind: "otro" as never, ref: "1" }), SECRET)).toBeNull();
    expect((await verifyProviderClaim(await signProviderClaim(SECRET, { tid: "quantum", provider: "zadarma", kind: "user", ref: "1" }), SECRET))?.ref).toBe("1");
  });
});

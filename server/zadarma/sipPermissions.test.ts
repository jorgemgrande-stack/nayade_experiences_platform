/**
 * Permisos por rol de las rutas SIP (`sipStatus`, `saveSipCredentials`, `clearSipCredentials`) con los routers reales,
 * licencia y bóveda SIMULADAS: administrador (puede), operador sin permiso de administración (no puede), persona sin sesión
 * (no puede) y otra empresa (no ve ni toca las de la primera). Sin red, sin proveedor, claves ficticias.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Sin base de datos: el RBAC cae a la regla de siempre (rol de administración)
vi.mock("../db", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getDb: async () => null }));
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import type { TrpcContext } from "../_core/context";
import { zadarmaRouter } from "./router";
import { zadarmaDeps } from "./runtime";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
const SIP = { pbxId: "100200", extension: "101", password: "Sip-Ficticia-Roles-01" };
const KEYS = { userKey: "ci-only-placeholder-not-a-secret-key", userSecret: "ci-only-placeholder-not-a-secret-1" };

const ctx = (user: { id: number; role: string } | null): TrpcContext =>
  ({ user, req: { protocol: "https", headers: {}, socket: {} }, res: { clearCookie: () => {}, cookie: () => {} } }) as unknown as TrpcContext;
const caller = (user: { id: number; role: string } | null) => zadarmaRouter.createCaller(ctx(user));
const admin = { id: 1, role: "admin" };
const operador = { id: 2, role: "user" };
const ventas = { id: 3, role: "sales" };

async function licence(tenants: string[]) {
  const store = new MemoryCapabilityStore();
  for (const t of tenants) await store.apply(t, [{ capabilityId: "voice-ai", siteId: "", status: "active", validUntil: null, source: "courtesy:1" }], { actor, now: 1 } as never);
  configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
}
const linkAccount = (tenant: string) => runWithTenant(tenant, () => zadarmaDeps().saveCredentials(KEYS, "test"));
const forbidden = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x) => x); expect(e?.code, String(e?.message)).toMatch(/FORBIDDEN|UNAUTHORIZED/); return e; };

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "simulated";
});
afterEach(() => {
  _resetCapabilityAccessForTests();
  process.env = { ...env };
});

describe("rutas SIP: permisos por rol, sesión y empresa", () => {
  it("la administración con licencia guarda, ve el estado (sin contraseña) y revoca", async () => {
    await licence(["emp-a"]);
    await linkAccount("emp-a");
    await runWithTenant("emp-a", async () => {
      const st = await caller(admin).saveSipCredentials(SIP);
      expect(st).toEqual({ configured: true, login: "100200-101", extension: "101" });
      const view = await caller(admin).sipStatus();
      expect(JSON.stringify(view)).not.toContain(SIP.password);
      expect((await caller(admin).clearSipCredentials()).configured).toBe(false);
    });
  });

  it("un operador sin permiso de administración no puede ver, guardar ni revocar", async () => {
    await licence(["emp-a"]);
    await linkAccount("emp-a");
    await runWithTenant("emp-a", async () => {
      await caller(admin).saveSipCredentials(SIP);
      for (const who of [operador, ventas]) {
        await forbidden(caller(who).sipStatus());
        await forbidden(caller(who).saveSipCredentials({ ...SIP, extension: "999" }));
        await forbidden(caller(who).clearSipCredentials());
      }
      // Nada cambió por los intentos denegados
      expect((await caller(admin).sipStatus()).login).toBe("100200-101");
    });
  });

  it("sin sesión no hay acceso", async () => {
    await licence(["emp-a"]);
    await runWithTenant("emp-a", async () => {
      await forbidden(caller(null).sipStatus());
      await forbidden(caller(null).saveSipCredentials(SIP));
      await forbidden(caller(null).clearSipCredentials());
    });
  });

  it("sin la licencia de Voice, ni la administración puede", async () => {
    await licence([]);
    await runWithTenant("emp-a", async () => {
      await forbidden(caller(admin).saveSipCredentials(SIP));
      await forbidden(caller(admin).sipStatus());
    });
  });

  it("otra empresa: su administración no ve ni borra las credenciales de la primera, y cada una guarda las suyas", async () => {
    await licence(["emp-a", "emp-b"]);
    await linkAccount("emp-a");
    await linkAccount("emp-b");
    await runWithTenant("emp-a", () => caller(admin).saveSipCredentials(SIP));
    await runWithTenant("emp-b", async () => {
      expect((await caller(admin).sipStatus()).configured).toBe(false);
      await caller(admin).clearSipCredentials(); // no toca a la otra
      await caller(admin).saveSipCredentials({ pbxId: "300400", extension: "102", password: "Sip-Ficticia-Roles-02" });
      expect((await caller(admin).sipStatus()).login).toBe("300400-102");
    });
    await runWithTenant("emp-a", async () => expect((await caller(admin).sipStatus()).login).toBe("100200-101"));
  });

  it("autorización del titular (G6): operador, ventas y sin sesión quedan fuera de las tres rutas; sin licencia, ni la administración", async () => {
    await licence(["emp-a"]);
    await linkAccount("emp-a");
    await runWithTenant("emp-a", async () => {
      for (const who of [operador, ventas]) {
        await forbidden(caller(who).pbxAuthorization());
        await forbidden(caller(who).authorizePbx({ holderName: "Titular Ficticio", confirmed: true }));
        await forbidden(caller(who).revokePbxAuthorization());
      }
      await forbidden(caller(null).pbxAuthorization());
      await forbidden(caller(null).authorizePbx({ holderName: "Titular Ficticio", confirmed: true }));
    });
    // Sin licencia (empresa no incluida en la tienda de licencias) tampoco la administración
    await runWithTenant("emp-sin-licencia", async () => {
      await forbidden(caller(admin).pbxAuthorization());
      await forbidden(caller(admin).authorizePbx({ holderName: "Titular Ficticio", confirmed: true }));
    });
  });
});

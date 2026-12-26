/** Teléfono web (widget oficial de Zadarma): apagado por defecto, clave solo desde el servidor, aislamiento por empresa y permisos. Sin red ni proveedor real. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../db", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getDb: async () => null }));
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import type { TrpcContext } from "../_core/context";
import { zadarmaRouter } from "./router";
import { zadarmaDeps } from "./runtime";
import { PbxService, EMPTY_PBX } from "./pbx";
import { WebPhoneService, WEB_PHONE_SCRIPTS } from "./webPhone";
import { makeKit } from "./testkit";

const PBX = { ...EMPTY_PBX, extensions: [{ number: "101", name: "Ana" }, { number: "102", name: "Luis" }] };
async function kit(o: Parameters<typeof makeKit>[0] = {}) {
  const k = makeKit(o);
  await k.deps.saveCredentials({ userKey: "ci-only-placeholder-not-a-secret-key", userSecret: "ci-only-placeholder-not-a-secret-1" }, "t");
  await new PbxService(k.deps).save(PBX, 1);
  return { ...k, wp: new WebPhoneService(k.deps) };
}

describe("servicio: apagado por defecto y sesión", () => {
  it("por defecto está apagado: no hay clave ni direcciones de scripts", async () => {
    const { wp } = await kit({ mode: "live", realActionsOpen: true });
    expect(await wp.session()).toMatchObject({ available: false, reason: "off" });
    expect((await wp.settings()).enabled).toBe(false);
  });
  it("no se puede encender sin extensión válida de la centralita", async () => {
    const { wp } = await kit();
    await expect(wp.configure({ enabled: true, extension: null }, 1)).rejects.toThrow();
    await expect(wp.configure({ enabled: true, extension: "555" }, 1)).rejects.toThrow(/centralita/);
  });
  it("simulado: no entrega scripts aunque esté encendido", async () => {
    const { wp } = await kit();
    await wp.configure({ enabled: true, extension: "101" }, 1);
    expect(await wp.session()).toMatchObject({ available: false, reason: "simulated" });
  });
  it("real con barrera cerrada: no hay clave", async () => {
    const { wp } = await kit({ mode: "live", realActionsOpen: false });
    await wp.configure({ enabled: true, extension: "101" }, 1);
    expect(await wp.session()).toMatchObject({ available: false, reason: "closed" });
  });
  it("real y autorizado: clave de la extensión fijada, sin contraseñas, con los scripts oficiales", async () => {
    const { wp, sim } = await kit({ mode: "live", realActionsOpen: true });
    await wp.configure({ enabled: true, extension: "102", sipAccount: "000000" }, 1);
    const s = await wp.session();
    expect(s).toMatchObject({ available: true, login: "000000-102", validForHours: 72 });
    expect(s.available && s.scripts).toEqual(WEB_PHONE_SCRIPTS);
    expect(JSON.stringify(s)).not.toMatch(/password|secret/i);
    expect(sim).toBeDefined();
  });
  it("apagar lo deja sin sesión y guardar la centralita conserva el ajuste", async () => {
    const { wp, deps } = await kit({ mode: "live", realActionsOpen: true });
    await wp.configure({ enabled: true, extension: "101" }, 1);
    await new PbxService(deps).save({ ...PBX, greeting: { text: "Hola" } }, 1);
    expect((await wp.settings()).enabled).toBe(true);
    expect((await new PbxService(deps).get()).config).not.toHaveProperty("webPhone");
    await wp.configure({ enabled: false, extension: "101" }, 1);
    expect(await wp.session()).toMatchObject({ available: false, reason: "off" });
  });
});

describe("identificación del llamante", () => {
  it("solo contra los contactos de la empresa, con enlace a la ficha; número desconocido no se asocia", async () => {
    const { wp, contacts } = await kit();
    contacts.set("34600111222", { ref: "client:42", name: "Cliente Ficticio" });
    expect(await wp.identify("+34 600 111 222")).toEqual({ found: true, name: "Cliente Ficticio", contactRef: "client:42", path: "/admin/crm/clientes/42" });
    expect(await wp.identify("+34 699 000 000")).toMatchObject({ found: false, contactRef: null });
    await expect(wp.identify("abc")).rejects.toThrow();
  });
  it("cada empresa ve sus contactos y no los de otra", async () => {
    const a = await kit({ tenant: "a" });
    const b = await kit({ tenant: "b" });
    a.contacts.set("34600111222", { ref: "client:1", name: "De A" });
    expect((await b.wp.identify("+34600111222")).found).toBe(false);
  });
});

const env = { ...process.env };
const ctx = (user: { id: number; role: string } | null): TrpcContext => ({ user, req: { protocol: "https", headers: {}, socket: {} }, res: { clearCookie: () => {}, cookie: () => {} } }) as unknown as TrpcContext;
const caller = (u: { id: number; role: string } | null) => zadarmaRouter.createCaller(ctx(u));
const admin = { id: 1, role: "admin" };
const operador = { id: 2, role: "user" };
const forbidden = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x) => x); expect(e?.code, String(e?.message)).toMatch(/FORBIDDEN|UNAUTHORIZED/); };

describe("rutas: permisos y empresa", () => {
  beforeEach(() => { process.env.TENANT_MODE = "multi"; process.env.ZADARMA_MODE = "simulated"; });
  afterEach(() => { _resetCapabilityAccessForTests(); process.env = { ...env }; });
  async function licence(ts: string[]) {
    const store = new MemoryCapabilityStore();
    for (const t of ts) await store.apply(t, [{ capabilityId: "voice-ai", siteId: "", status: "active", validUntil: null, source: "courtesy:1" }], { actor: { type: "operator", id: "t" }, now: 1 } as never);
    configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
  }
  it("solo administración enciende; sin sesión o sin licencia nadie usa la sesión", async () => {
    await licence(["emp-a"]);
    await runWithTenant("emp-a", () => zadarmaDeps().saveCredentials({ userKey: "ci-only-placeholder-not-a-secret-key", userSecret: "ci-only-placeholder-not-a-secret-1" }, "t"));
    await runWithTenant("emp-a", async () => {
      await forbidden(caller(operador).configureWebPhone({ enabled: true, extension: "101" }));
      await forbidden(caller(operador).webPhoneSettings());
      await forbidden(caller(null).webPhoneSession());
      await forbidden(caller(null).webPhoneIdentify({ number: "+34600111222" }));
      // La administración con licencia pasa las puertas (el fallo posterior es solo que esta prueba no tiene base de datos)
      const e = await caller(admin).webPhoneSession().then(() => null, (x) => x);
      expect(e?.code).not.toMatch(/FORBIDDEN|UNAUTHORIZED/);
    });
    await runWithTenant("emp-sin-licencia", async () => {
      await forbidden(caller(admin).webPhoneSession());
      await forbidden(caller(admin).configureWebPhone({ enabled: false, extension: null }));
    });
  });
});

describe("cuenta SIP del teléfono web", () => {
  it("sin cuenta ni login listado no emite clave y lo explica", async () => {
    const { wp } = await kit({ mode: "live", realActionsOpen: true });
    await wp.configure({ enabled: true, extension: "102" }, 1);
    expect(await wp.session()).toMatchObject({ available: false, reason: "provider", message: expect.stringMatching(/cuenta SIP/) });
  });
  it("rechaza una cuenta con letras", async () => {
    const { wp } = await kit({ mode: "live", realActionsOpen: true });
    await expect(wp.configure({ enabled: true, extension: "102", sipAccount: "61a724" }, 1)).rejects.toThrow(/cifras/);
  });
});

describe("teléfono web por persona", () => {
  it("cada usuario recibe SU extensión; sin asignación, la general; sin duplicar", async () => {
    const { wp } = await kit({ mode: "live", realActionsOpen: true });
    await wp.configure({ enabled: true, extension: "101", sipAccount: "000000", userExtensions: { "7": "102" } }, 1);
    expect(await wp.session(7)).toMatchObject({ available: true, login: "000000-102" });
    expect(await wp.session(9)).toMatchObject({ available: true, login: "000000-101" });
    await expect(wp.configure({ enabled: true, extension: "102", userExtensions: { "7": "101", "8": "101" } }, 1)).rejects.toThrow(/ya está asignada/);
    await expect(wp.configure({ enabled: true, extension: "102", userExtensions: { "7": "555" } }, 1)).rejects.toThrow(/centralita/);
  });
  it("conserva las asignaciones al guardar sin enviarlas", async () => {
    const { wp } = await kit({ mode: "live", realActionsOpen: true });
    await wp.configure({ enabled: true, extension: "102", sipAccount: "000000", userExtensions: { "7": "101" } }, 1);
    await wp.configure({ enabled: true, extension: "102", sipAccount: "000000" }, 1);
    expect(await wp.session(7)).toMatchObject({ login: "000000-101" });
  });
});

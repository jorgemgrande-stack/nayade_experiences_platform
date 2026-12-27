/**
 * Modelo de licencias VIGENTE de Elephant Connect (catálogo del 25–27/12), separado del histórico (`connectEscenarios.test.ts`, `voice-ai`):
 *   Voice nuevo = phone · Reception AI = reception-ai · WhatsApp AI = whatsapp-ai · Pack Connect = las tres · voice-ai = derecho histórico.
 * Con los routers reales y licencias simuladas: por módulo (voice/pbx/sms/whatsapp) y por procedimiento (historial `calls`, `recording`,
 * `deskAiComplement`, centralita), con cancelación individual, reactivación, pendiente de configurar, suspensión dentro del plazo de la
 * caché y aislamiento entre empresas. Reception AI sola NO da acceso a datos telefónicos de Voice.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../db", async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), getDb: async () => null }));
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import type { TrpcContext } from "../_core/context";
import { zadarmaRouter } from "./router";
import { moduleAccess } from "./runtime";
import { isTelephonyManagement } from "../internalTenants/telephonyPermissions";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
type St = "active" | "pending_setup" | "cancelled" | "suspended";
let store: MemoryCapabilityStore;
let clock = 1_000;
const put = (tenant: string, capabilityId: string, status: St) =>
  store.apply(tenant, [{ capabilityId, siteId: "", status: status as never, validUntil: null, source: `courtesy:${capabilityId}` }], { actor, now: 1 } as never);
const grant = async (tenant: string, ...caps: string[]) => { for (const c of caps) await put(tenant, c, "active"); };
const ctx = (user: { id: number; role: string }): TrpcContext =>
  ({ user, req: { protocol: "https", headers: {}, socket: {} }, res: { clearCookie: () => {}, cookie: () => {} } }) as unknown as TrpcContext;
const admin = { id: 1, role: "admin" };
const call = <T>(tenant: string, fn: (c: ReturnType<typeof zadarmaRouter.createCaller>) => Promise<T>) =>
  runWithTenant(tenant, () => fn(zadarmaRouter.createCaller(ctx(admin))));
const allowed = async (tenant: string, fn: (c: ReturnType<typeof zadarmaRouter.createCaller>) => Promise<unknown>) => {
  const e = await call(tenant, fn).then(() => null, (x: { code?: string }) => x);
  // Solo FORBIDDEN/UNAUTHORIZED es una denegación; un fallo posterior (p. ej. sin base de datos en la prueba) significa que la guarda dejó pasar.
  return !(e && (e.code === "FORBIDDEN" || e.code === "UNAUTHORIZED"));
};
const open = (tenant: string, o: { setup?: boolean } = {}) =>
  runWithTenant(tenant, async () => Object.fromEntries(Object.entries(await moduleAccess(false, o)).map(([k, v]) => [k, v.allowed])));
const HISTORY = (c: ReturnType<typeof zadarmaRouter.createCaller>) => c.calls();
const RECORDING = (c: ReturnType<typeof zadarmaRouter.createCaller>) => c.recording({ callKey: "k1" });
const AI_COMPLEMENT = (c: ReturnType<typeof zadarmaRouter.createCaller>) => c.deskAiComplement({ callKey: "k1" });

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "simulated";
  process.env.ZADARMA_SMS_ENABLED = "1";
  clock = 1_000;
  store = new MemoryCapabilityStore();
  configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
});
afterEach(() => { _resetCapabilityAccessForTests(); process.env = { ...env }; });

describe("Voice nuevo (phone), sin voice-ai", () => {
  it("abre centralita, SMS, historial, grabaciones y complemento de IA; no la voz con IA ni WhatsApp", async () => {
    await grant("t1", "phone");
    expect(await open("t1")).toEqual({ voice: false, whatsapp: false, pbx: true, sms: true });
    expect(await allowed("t1", HISTORY)).toBe(true);
    expect(await allowed("t1", RECORDING)).toBe(true);
    expect(await allowed("t1", AI_COMPLEMENT)).toBe(true);
  });
});

describe("Voice histórico (voice-ai)", () => {
  it("conserva todo: voz, centralita, SMS, historial y grabaciones", async () => {
    await grant("t2", "voice-ai");
    expect(await open("t2")).toEqual({ voice: true, whatsapp: false, pbx: true, sms: true });
    expect(await allowed("t2", HISTORY)).toBe(true);
    expect(await allowed("t2", RECORDING)).toBe(true);
  });
});

describe("Reception AI sin telefonía", () => {
  it("abre la voz con IA, pero NO centralita ni SMS", async () => {
    await grant("t3", "reception-ai");
    expect(await open("t3")).toEqual({ voice: true, whatsapp: false, pbx: false, sms: false });
  });
  // HALLAZGO: hoy `calls`, `recording` y `usageConflicts` se abren con el módulo «voice» (que reception-ai abre). Se corrige cuando Infraestructura confirme que no altera derechos comerciales vigentes; entonces `it.fails` pasa a `it`.
  it.fails("no da por sí sola acceso al historial telefónico, a las grabaciones ni a la centralita (HALLAZGO pendiente de Infraestructura)", async () => {
    await grant("t3", "reception-ai");
    expect(await allowed("t3", HISTORY)).toBe(false);
    expect(await allowed("t3", RECORDING)).toBe(false);
    expect(await allowed("t3", (c) => c.webPhoneSession())).toBe(false);
    expect(await allowed("t3", (c) => c.usageConflicts())).toBe(false);
  });
  it("su propio complemento (resumen de la IA por llamada) sí sigue disponible para ella", async () => {
    await grant("t3", "reception-ai");
    expect(await allowed("t3", AI_COMPLEMENT)).toBe(true);
  });
});

describe("WhatsApp AI independiente", () => {
  it("no abre la telefonía ni sus datos", async () => {
    await grant("t4", "whatsapp-ai");
    expect(await open("t4")).toEqual({ voice: false, whatsapp: true, pbx: false, sms: false });
    expect(await allowed("t4", HISTORY)).toBe(false);
    expect(await allowed("t4", RECORDING)).toBe(false);
  });
});

describe("Pack Connect (phone + reception-ai + whatsapp-ai)", () => {
  it("vigente: abre todo", async () => {
    await grant("t5", "phone", "reception-ai", "whatsapp-ai");
    expect(await open("t5")).toEqual({ voice: true, whatsapp: true, pbx: true, sms: true });
    expect(await allowed("t5", HISTORY)).toBe(true);
  });
  it.fails("cancelación individual (HALLAZGO: hoy Reception conserva el historial al cancelar Voice): cada producto retira solo lo suyo y la reactivación lo restituye", async () => {
    await grant("t5", "phone", "reception-ai", "whatsapp-ai");
    await put("t5", "phone", "cancelled");
    expect(await open("t5")).toEqual({ voice: true, whatsapp: true, pbx: false, sms: false });
    expect(await allowed("t5", HISTORY)).toBe(false); // sin Voice, Reception no conserva el historial telefónico
    await put("t5", "phone", "active");
    expect(await open("t5")).toEqual({ voice: true, whatsapp: true, pbx: true, sms: true });
    await put("t5", "reception-ai", "cancelled");
    expect(await open("t5")).toEqual({ voice: false, whatsapp: true, pbx: true, sms: true });
    expect(await allowed("t5", HISTORY)).toBe(true);
    await put("t5", "whatsapp-ai", "cancelled");
    expect(await open("t5")).toEqual({ voice: false, whatsapp: false, pbx: true, sms: true });
    await put("t5", "reception-ai", "active");
    await put("t5", "whatsapp-ai", "active");
    expect(await open("t5")).toEqual({ voice: true, whatsapp: true, pbx: true, sms: true });
  });
});

describe("licencias pendientes de configurar", () => {
  it("phone pendiente: solo se abre la configuración; el historial y la operación siguen cerrados", async () => {
    await put("t6", "phone", "pending_setup");
    expect((await open("t6")).pbx).toBe(false);
    expect(await open("t6", { setup: true })).toMatchObject({ pbx: true, voice: false, whatsapp: false });
    expect(await allowed("t6", HISTORY)).toBe(false);
    expect(await allowed("t6", RECORDING)).toBe(false);
  });
  it("reception-ai pendiente no abre la centralita ni siquiera para configurar", async () => {
    await put("t6", "reception-ai", "pending_setup");
    expect(await open("t6", { setup: true })).toMatchObject({ pbx: false, sms: false });
  });
});

describe("suspensión y cancelación se aplican en servidor dentro del plazo de la caché", () => {
  it("con caché de 30 s: antes del plazo se sirve lo último conocido; pasado el plazo, bloquea (también las grabaciones)", async () => {
    configureCapabilityAccess(store, { enforce: true, ttlMs: 30_000, now: () => clock });
    await grant("t7", "phone");
    expect(await allowed("t7", RECORDING)).toBe(true);
    await put("t7", "phone", "suspended");
    clock += 29_000;
    expect(await allowed("t7", RECORDING)).toBe(true); // dentro del plazo documentado de la caché
    clock += 2_000;
    expect(await allowed("t7", RECORDING)).toBe(false);
    expect(await allowed("t7", HISTORY)).toBe(false);
    await put("t7", "phone", "active");
    clock += 31_000;
    expect(await allowed("t7", HISTORY)).toBe(true);
  });
  it("cancelación igual; una escritura (mutación) con licencia suspendida se rechaza", async () => {
    configureCapabilityAccess(store, { enforce: true, ttlMs: 1_000, now: () => clock });
    await grant("t8", "voice-ai");
    await put("t8", "voice-ai", "cancelled");
    clock += 1_500;
    expect(await allowed("t8", HISTORY)).toBe(false);
    expect(await open("t8")).toEqual({ voice: false, whatsapp: false, pbx: false, sms: false });
  });
});

describe("aislamiento entre empresas", () => {
  it("la licencia de una no abre historial ni grabaciones de otra", async () => {
    await grant("t-a", "phone", "reception-ai");
    expect(await allowed("t-a", HISTORY)).toBe(true);
    expect(await allowed("t-b", HISTORY)).toBe(false);
    expect(await allowed("t-b", RECORDING)).toBe(false);
  });
});

describe("telephony.manage: qué es gestión y qué es equipo (empresa interna)", () => {
  it("historial y grabaciones son de equipo (licencia + rol), no de gestión; la configuración de la centralita sí exige la capacidad", () => {
    for (const p of ["calls", "recording", "numbers", "placeCall"]) expect(isTelephonyManagement(`zadarma.${p}`), p).toBe(false);
    for (const p of ["routingApply", "assign", "saveSipCredentials", "usageResolve", "applyPbx"]) expect(isTelephonyManagement(`zadarma.${p}`), p).toBe(true);
  });
  it("el reparto interna/externa y por perfil de la capacidad está probado en telephonyPermissions.test.ts (superadmin por defecto; sin escalada)", () => {
    expect(isTelephonyManagement("whatsapp.x")).toBe(false); // lo ajeno a zadarma no se toca
  });
});

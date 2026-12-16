/**
 * Elephant Phone (16/12/2026): telefonía convencional independiente de la IA, incluida en Elephant Voice y sin duplicar licencias.
 * Reglas: Phone abre centralita y SMS sin IA; Voice los incluye y conserva todo; desactivar un producto no retira lo que concede
 * el otro; WhatsApp AI funciona sin Phone; la licencia «pendiente de configurar» solo abre la configuración.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import { moduleAccess } from "./runtime";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
type St = "active" | "pending_setup" | "cancelled";
const put = (store: MemoryCapabilityStore, capabilityId: string, source: string, status: St) =>
  store.apply("t-phone", [{ capabilityId, siteId: "", status, validUntil: null, source }], { actor, now: 1 } as never);
const open = async (o: { setup?: boolean } = {}) => {
  const a = await moduleAccess(false, o);
  return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.allowed]));
};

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

describe("Elephant Phone y Elephant Voice AI: dependencias", () => {
  it("Phone sola abre centralita y SMS, pero no la voz con IA ni WhatsApp", async () => {
    await put(store, "phone", "courtesy:1", "active");
    await runWithTenant("t-phone", async () => {
      expect(await open()).toEqual({ voice: false, whatsapp: false, pbx: true, sms: true });
    });
  });
  it("Voice incluye la telefonía convencional: abre también centralita y SMS sin necesitar Phone", async () => {
    await put(store, "voice-ai", "courtesy:2", "active");
    await runWithTenant("t-phone", async () => {
      expect(await open()).toEqual({ voice: true, whatsapp: false, pbx: true, sms: true });
    });
  });
  it("WhatsApp AI funciona sin Phone: no abre la telefonía", async () => {
    await put(store, "whatsapp-ai", "courtesy:3", "active");
    await runWithTenant("t-phone", async () => {
      expect(await open()).toEqual({ voice: false, whatsapp: true, pbx: false, sms: false });
    });
  });
  it("activar Voice sobre una empresa con Phone no cierra nada; desactivar Voice conserva Phone", async () => {
    await put(store, "phone", "courtesy:1", "active");
    await runWithTenant("t-phone", async () => {
      const before = await open();
      await put(store, "voice-ai", "courtesy:2", "active");
      const withVoice = await open();
      expect(withVoice).toEqual({ ...before, voice: true });
      await put(store, "voice-ai", "courtesy:2", "cancelled");
      expect(await open()).toEqual(before);
    });
  });
  it("desactivar Phone conserva la telefonía cuando Voice sigue vigente (y a la inversa)", async () => {
    await put(store, "phone", "courtesy:1", "active");
    await put(store, "voice-ai", "courtesy:2", "active");
    await runWithTenant("t-phone", async () => {
      await put(store, "phone", "courtesy:1", "cancelled");
      expect(await open()).toMatchObject({ voice: true, pbx: true, sms: true });
      await put(store, "phone", "courtesy:1", "active");
      await put(store, "voice-ai", "courtesy:2", "cancelled");
      expect(await open()).toMatchObject({ voice: false, pbx: true, sms: true });
    });
  });
  it("sin ninguna licencia de telefonía no se abre nada; con Phone pendiente de configurar solo se abre la configuración", async () => {
    await runWithTenant("t-phone", async () => {
      expect(await open()).toEqual({ voice: false, whatsapp: false, pbx: false, sms: false });
    });
    await put(store, "phone", "courtesy:1", "pending_setup");
    await runWithTenant("t-phone", async () => {
      expect((await open()).pbx).toBe(false);
      expect((await open({ setup: true })).pbx).toBe(true);
      expect((await open({ setup: true })).voice).toBe(false);
    });
  });
  it("aislamiento entre empresas: la licencia de una no abre la telefonía de otra", async () => {
    await put(store, "phone", "courtesy:1", "active");
    await runWithTenant("t-otra", async () => {
      expect(await open()).toEqual({ voice: false, whatsapp: false, pbx: false, sms: false });
    });
  });
});

describe("numeración compartida: rutas de entrada", () => {
  it("un número admite varios servicios, pero solo uno contesta las llamadas entrantes", async () => {
    const { assignmentPlan } = await import("@shared/zadarmaProcess");
    expect(assignmentPlan(["pbx"], "voice").replaces).toEqual(["pbx"]);
    expect(assignmentPlan(["voice"], "pbx").replaces).toEqual(["voice"]);
    // WhatsApp y SMS son canales independientes de la ruta de entrada: conviven sin sustituir nada
    expect(assignmentPlan(["pbx"], "sms").replaces).toEqual([]);
    expect(assignmentPlan(["pbx", "sms"], "whatsapp").replaces).toEqual([]);
    expect(assignmentPlan([], "voice").replaces).toEqual([]);
    // Meta puede llamar o enviar un SMS de verificación: aviso, no bloqueo
    expect(assignmentPlan(["voice"], "whatsapp").warnings.length).toBeGreaterThan(0);
  });
  it("la compatibilidad con Meta y con el audio real figura como pendiente de validación, no como garantizada", async () => {
    const { PENDING_REAL_VALIDATION } = await import("@shared/zadarmaProcess");
    expect(PENDING_REAL_VALIDATION.whatsapp).toMatch(/no está certificada|aún no/);
    expect(PENDING_REAL_VALIDATION.voice).toMatch(/aún no/);
  });
});

describe("Phone pendiente de configuración abre el panel de Telefonía", () => {
  it("la capacidad phone cuenta como «configurable» para la navegación (sin esto, la ruta daba «No incluido en tu plan»)", async () => {
    const { CONNECT_SETUP_CAPABILITIES } = await import("../_core/capabilities/setupAccess");
    const { CONNECT_SETUP_SCREENS, routeAccess } = await import("../../shared/adminNav");
    expect(CONNECT_SETUP_CAPABILITIES.has("phone")).toBe(true);
    expect(CONNECT_SETUP_SCREENS.has("phone")).toBe(true);
    const pending = (id: string) => CONNECT_SETUP_CAPABILITIES.has(id) && id === "phone";
    expect(routeAccess("/admin/atencion-comercial/telefonia", () => null, undefined, pending)).toBe("pending_setup");
    expect(routeAccess("/admin/atencion-comercial/telefonia/configurar", () => null, undefined, () => false)).toBe("not_included");
  });
});

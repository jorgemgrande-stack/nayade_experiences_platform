/**
 * Recorrido de configuración de los módulos Connect: menú, fases y pasos, vuelta desde Integraciones y verificación del
 * webhook con la licencia pendiente. Los cuatro casos: módulo pendiente, activo, empresa sin módulo y usuario sin permiso.
 */
import { describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));

import { capabilityStateFrom, resolveNav, setupPendingFrom, TASK_NAV, type NavLicensing } from "../shared/adminNav";
import { integrationReturnFrom, integrationsHref, modulePhase, nextStep, progressOf, type ModuleStep } from "../shared/connectModuleState";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "./_core/capabilities/access";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { whatsappVerifyHandler, whatsappEventsHandler } from "./whatsappCloud/httpRoute";

const lic = (o: Partial<NavLicensing>): NavLicensing => ({ licensing: "capabilities", visible: ["admin-panel"], readOnly: [], setupPending: [], ...o });
const menu = (l: NavLicensing, role = "admin") =>
  resolveNav(TASK_NAV, { role, isFlagVisible: () => true, isModuleVisible: () => true, capabilityState: capabilityStateFrom(l), setupPending: setupPendingFrom(l) }).flatMap((s) => s.items);
const item = (l: NavLicensing, key: string, role?: string) => menu(l, role).find((i) => i.key === key);

describe("menú del panel", () => {
  const pending = lic({ setupPending: ["whatsapp-ai", "email-campaigns", "voice-ai"] });
  it("módulo pendiente: la administración lo ve, marcado, como una sola entrada", () => {
    const wa = item(pending, "x-whatsapp");
    expect(wa).toMatchObject({ href: "/admin/atencion-comercial/whatsapp-business", pendingSetup: true, readOnly: false });
    expect(wa?.children).toBeUndefined();
    expect(item(pending, "x-campanas")).toMatchObject({ pendingSetup: true });
    // pantalla secundaria y resumen de varios módulos: no se duplican
    expect(item(pending, "x-brevo")).toBeUndefined();
    expect(item(pending, "x-marketing-resumen")).toBeUndefined();
    expect(item(pending, "x-voz")?.href).toBe("/admin/atencion-comercial/agente-ia/puesta-en-marcha");
  });
  it("Llamadas IA con solo Reception AI pendiente: aparece como pendiente de configurar", () => {
    const only = lic({ setupPending: ["reception-ai"] });
    expect(item(only, "x-voz")).toMatchObject({ href: "/admin/atencion-comercial/agente-ia/puesta-en-marcha", pendingSetup: true });
  });
  it("resumen de varios módulos sin pantalla propia: no aparece aunque haya uno pendiente", () => {
    expect(item(lic({ setupPending: ["email-campaigns"] }), "x-marketing-resumen")).toBeUndefined();
  });
  it("módulo activo: la entrada de siempre, sin marca", () => {
    const wa = item(lic({ visible: ["admin-panel", "whatsapp-ai"] }), "x-whatsapp");
    expect(wa?.pendingSetup).toBeUndefined();
    expect(wa?.children?.length).toBeGreaterThan(0);
  });
  it("empresa sin el módulo: no aparece", () => {
    expect(item(lic({}), "x-whatsapp")).toBeUndefined();
  });
  it("sin permiso para configurarlo (ventas, solo lectura): no aparece", () => {
    for (const role of ["agente", "readonly"]) expect(item(pending, "x-whatsapp", role), role).toBeUndefined();
  });
});

describe("fases y pasos", () => {
  const step = (id: string, state: ModuleStep["state"]): ModuleStep => ({ id, label: id, state });
  it("pendiente: configurar, después esperar la activación; activo y conectado: operativo", () => {
    expect(modulePhase("pending_setup", false)).toBe("setup");
    expect(modulePhase("pending_setup", true)).toBe("awaiting_activation");
    expect(modulePhase("active", false)).toBe("setup");
    expect(modulePhase("active", true)).toBe("operational");
    expect(modulePhase("read_only", true)).toBe("read_only");
  });
  it("el siguiente paso salta lo que se hace con el módulo activo", () => {
    const steps = [step("a", "done"), step("b", "later"), step("c", "error")];
    expect(nextStep(steps)?.id).toBe("c");
    expect(progressOf(steps)).toEqual({ done: 1, total: 3 });
  });
  it("desde Integraciones se vuelve al mismo paso, y un paso raro se descarta", () => {
    const back = (q: string) => integrationReturnFrom(q)?.href;
    expect(back(integrationsHref("brevo_marketing", "campanas", "cuenta").split("?")[1])).toBe("/admin/marketing/campanas?paso=cuenta");
    expect(back("volver=whatsapp&paso=claves")).toBe("/admin/atencion-comercial/whatsapp-business?tab=conexion&paso=claves");
    for (const bad of ["paso=a%26tab%3Dia", "paso=https://malo.example", "paso=" + "a".repeat(40)]) expect(back("volver=campanas&" + bad), bad).toBe("/admin/marketing/campanas");
  });
  it("desde Integraciones solo se vuelve a pantallas de la lista cerrada", () => {
    const href = integrationsHref("whatsapp_cloud", "whatsapp");
    expect(integrationReturnFrom(href.split("?")[1])?.href).toBe("/admin/atencion-comercial/whatsapp-business?tab=conexion");
    for (const bad of ["volver=https://malo.example", "volver=//malo.example", "volver=toString", ""]) expect(integrationReturnFrom(bad), bad).toBeNull();
  });
});

describe("webhook de WhatsApp con la licencia pendiente", () => {
  const TOKEN = "t".repeat(32);
  async function run(status: "pending_setup" | "active" | "suspended" | null) {
    _resetCapabilityAccessForTests();
    const store = new MemoryCapabilityStore();
    const { getTenantIdOrDefault } = await import("./_core/tenant");
    if (status) await store.apply(getTenantIdOrDefault(), [{ capabilityId: "whatsapp-ai", siteId: "", status, validUntil: null, source: "subscription:1" }], { actor: "t", reason: null, now: Date.now() });
    configureCapabilityAccess(store, { enforce: true });
    const out = { code: 0, body: "" };
    const res = { status: (c: number) => ((out.code = c), res), type: () => res, send: (b: string) => ((out.body = b), res), json: () => res } as unknown as Response;
    const req = { query: { "hub.mode": "subscribe", "hub.verify_token": TOKEN, "hub.challenge": "123" } } as unknown as Request;
    await whatsappVerifyHandler({ credentials: async () => ({ verifyToken: TOKEN }) })(req, res);
    return out;
  }
  it("Meta puede verificar la dirección con el módulo pendiente o activo, y no sin él ni suspendido", async () => {
    expect(await run("pending_setup")).toEqual({ code: 200, body: "123" });
    expect((await run("active")).code).toBe(200);
    expect((await run("suspended")).code).toBe(403);
    expect((await run(null)).code).toBe(403);
    _resetCapabilityAccessForTests();
  });
  it("los mensajes entrantes NO usan la puerta de configuración: pendiente, no se guarda ni se responde nada", async () => {
    const licensed = vi.fn(async () => false);
    const service = vi.fn();
    const res = { status: () => res, json: () => res } as unknown as Response;
    const { createHmac } = await import("node:crypto");
    const body = Buffer.from("{}");
    const sig = `sha256=${createHmac("sha256", "s".repeat(32)).update(body).digest("hex")}`;
    await whatsappEventsHandler({ credentials: async () => ({ appSecret: "s".repeat(32) }), licensed, service })({ body, headers: { "x-hub-signature-256": sig } } as unknown as Request, res);
    expect(licensed).toHaveBeenCalledWith(true);
    expect(service).not.toHaveBeenCalled();
  });
});

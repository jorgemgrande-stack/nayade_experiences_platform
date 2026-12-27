/**
 * «Abrir Integraciones» desde los pasos «cuenta» y «claves» de WhatsApp Business (empresa con el módulo contratado y pendiente
 * de configurar, sin plan general): la ruta no debe llevar a «No incluido en tu plan», la administración debe poder guardar
 * sus datos (ficticios aquí) y volver al paso, sin ver otras integraciones. Pruebas sin Meta, sin BD y sin secretos reales.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true, getTenantMode: () => "multi" }));
vi.mock("./db", async (orig) => ({ ...(await orig<object>()), getDb: async () => null }));
// Bóveda en memoria: guarda lo que recibe y expone el estado como la real (sin cifrado ni base de datos)
const saved: Array<{ provider: string; keys: string[] }> = [];
const vaultCalls: string[] = [];
const configuredIds = new Set<string>();
// Sin servicios externos: la comprobación de conexión de cualquier proveedor es un doble
vi.mock("./_core/credentials/testers", () => ({ testProvider: async () => ({ ok: true, message: "simulado", outcome: "unsupported" }) }));
vi.mock("./_core/credentials/runtime", async () => {
  const { PROVIDERS } = await import("./_core/credentials/catalog");
  return {
    getVault: () => ({
      status: async () => PROVIDERS.map((p) => ({ id: p.id, name: p.name, description: p.description, configured: configuredIds.has(p.id), fields: p.fields.map((f) => ({ key: f.key, label: f.label, secret: !!f.secret, required: !!f.required, set: false, display: null, updatedAt: null })) })),
      save: async (provider: string, values: Record<string, string>) => { vaultCalls.push("save:" + provider); saved.push({ provider, keys: Object.keys(values) }); return { saved: Object.keys(values) }; },
      clear: async (provider: string) => { vaultCalls.push("clear:" + provider); },
      resolve: async (provider: string) => { vaultCalls.push("resolve:" + provider); return {}; },
    }),
  };
});

import { configureCapabilityAccess, getCapabilityAccess, _resetCapabilityAccessForTests } from "./_core/capabilities/access";
import { integrationVisible } from "./_core/credentials/presentation";
import { PROVIDERS } from "./_core/credentials/catalog";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { buildSubscriptionOverview } from "./subscriptionOverview";
import { capabilityStateFrom, routeAccess, routeCapabilities, setupPendingFrom, CONNECT_SETUP_SCREENS } from "../shared/adminNav";
import { focusIntegration, type PanelIntegration } from "../shared/integrationsPanel";
import { integrationReturnFrom, integrationsHref } from "../shared/connectModuleState";
import type { CapabilityGrant } from "./_core/capabilities/model";
import type { TrpcContext } from "./_core/context";

const NOW = Date.UTC(2026, 11, 18, 10);
const ROUTE = "/admin/configuracion/integraciones";
const grant = (capabilityId: string, status: CapabilityGrant["status"]): CapabilityGrant => ({ tenantId: "default", capabilityId, siteId: "", status, validUntil: null, source: "subscription:7", updatedAt: 0, updatedBy: "t" });
const access = (grants: CapabilityGrant[]) => {
  const o = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants, now: NOW });
  return routeAccess(ROUTE, capabilityStateFrom(o as never), [], setupPendingFrom(o as never));
};

describe("ruta Integraciones desde el asistente de WhatsApp", () => {
  it("el enlace del asistente apunta a Integraciones y la vuelta conserva el paso (lista cerrada)", () => {
    expect(integrationsHref("whatsapp_cloud", "whatsapp", "cuenta")).toBe(`${ROUTE}?servicio=whatsapp_cloud&volver=whatsapp&paso=cuenta`);
    expect(integrationReturnFrom("servicio=whatsapp_cloud&volver=whatsapp&paso=claves")?.href).toBe("/admin/atencion-comercial/whatsapp-business?tab=conexion&paso=claves");
    expect(integrationReturnFrom("volver=https://otro.example&paso=cuenta")).toBeNull();
  });
  it("módulo contratado y pendiente de configurar, sin plan general: la ruta se abre (antes: «No incluido en tu plan»)", () => {
    expect(access([grant("whatsapp-ai", "pending_setup")])).toBe("pending_setup");
    expect(routeCapabilities(ROUTE)?.some((c) => CONNECT_SETUP_SCREENS.has(c))).toBe(true);
  });
  it("módulo activo: se abre; sin el módulo, suspendido, cancelado o sin activar: sigue «No incluido» y se mantiene el control", () => {
    expect(access([grant("whatsapp-ai", "active")])).toBe("allowed");
    expect(access([grant("crm-leads", "active")])).toBe("not_included");
    expect(access([grant("whatsapp-ai", "suspended")])).toBe("not_included");
    expect(access([grant("whatsapp-ai", "cancelled")])).toBe("not_included");
    expect(access([grant("whatsapp-ai", "contracted")])).toBe("not_included");
  });
  it("una licencia pendiente de otro módulo (Hotel Net) no abre Integraciones", () => {
    expect(access([grant("hotel-net", "pending_setup")])).toBe("not_included");
  });
  it("con el plan general la ruta se comporta como siempre", () => {
    expect(access([grant("admin-panel", "active")])).toBe("allowed");
  });
});

describe("vista acotada al servicio pedido", () => {
  const list = [{ id: "whatsapp_cloud" }, { id: "zadarma" }, { id: "stripe" }] as PanelIntegration[];
  it("solo el servicio de la dirección; sin servicio o desconocido, nada", () => {
    expect(focusIntegration(list, "whatsapp_cloud").map((p) => p.id)).toEqual(["whatsapp_cloud"]);
    expect(focusIntegration(list, null)).toEqual([]);
    expect(focusIntegration(list, "no_existe")).toEqual([]);
  });
});

describe("API integrations: rol, licencia y aislamiento", { timeout: 60_000 }, () => {
  const admin = { id: 1, role: "admin", email: "a@example.invalid", name: "Admin" };
  const agent = { id: 2, role: "agente", email: "b@example.invalid", name: "Agente" };
  const plain = { id: 3, role: "user", email: "c@example.invalid", name: "Usuario" };
  const ctx = (user: unknown): TrpcContext => ({ user, req: { protocol: "https", headers: {}, socket: {} } as never, res: { clearCookie: () => {}, cookie: () => {} } as never }) as TrpcContext;
  const caller = async (user: unknown) => {
    const { router } = await import("./_core/trpc");
    const { integrationsRouter } = await import("./routers/integrations");
    return router({ integrations: integrationsRouter }).createCaller(ctx(user)).integrations;
  };
  const withGrants = async (grants: Array<{ tenantId: string; capabilityId: string; status: CapabilityGrant["status"] }>) => {
    _resetCapabilityAccessForTests();
    const store = new MemoryCapabilityStore();
    for (const g of grants) await store.apply(g.tenantId, [{ capabilityId: g.capabilityId, siteId: "", status: g.status, validUntil: null, source: "subscription:7" }], { actor: "t", reason: null, now: NOW });
    configureCapabilityAccess(store as never, { enforce: true, now: () => NOW });
  };
  const FICTICIO = { phoneNumberId: "123456789", wabaId: "987654321", accessToken: "T".repeat(40) };

  it("administración con el módulo pendiente: ve WhatsApp, guarda datos ficticios y no necesita ampliar nada", async () => {
    await withGrants([{ tenantId: "default", capabilityId: "whatsapp-ai", status: "pending_setup" }]);
    saved.length = 0;
    try {
      const c = await caller(admin);
      const ids = (await c.list()).map((p) => p.id);
      expect(ids).toContain("whatsapp_cloud");
      // Solo lo que sirve a su licencia: nada de pasarelas de pago ni de correo (el servidor ya filtra; la página acota además al servicio)
      expect(ids.every((id) => ["whatsapp_cloud", "zadarma"].includes(id)), ids.join(",")).toBe(true);
      await expect(c.save({ provider: "whatsapp_cloud", values: FICTICIO })).resolves.toBeTruthy();
      expect(saved).toEqual([{ provider: "whatsapp_cloud", keys: Object.keys(FICTICIO) }]);
      // Los datos que gestiona «Conectar con Meta» no se escriben desde aquí
      await expect(c.save({ provider: "whatsapp_cloud", values: { connectionMode: "platform" } })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("rol sin permiso: ni listar ni guardar", async () => {
    await withGrants([{ tenantId: "default", capabilityId: "whatsapp-ai", status: "pending_setup" }]);
    try {
      for (const u of [agent, plain]) {
        const c = await caller(u);
        await expect(c.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
        await expect(c.save({ provider: "whatsapp_cloud", values: FICTICIO })).rejects.toMatchObject({ code: "FORBIDDEN" });
      }
      await expect((await caller(null)).list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("sin licencia de WhatsApp, o con la licencia de OTRA empresa: la lista no enseña WhatsApp", async () => {
    for (const grants of [
      [{ tenantId: "default", capabilityId: "crm-leads", status: "active" as const }],
      [{ tenantId: "otra", capabilityId: "whatsapp-ai", status: "pending_setup" as const }],
    ]) {
      await withGrants(grants);
      try {
        expect((await (await caller(admin)).list()).map((p) => p.id)).not.toContain("whatsapp_cloud");
      } finally {
        _resetCapabilityAccessForTests();
      }
    }
  });
});

describe("servidor: gestionar (save/test/clear) exige licencia que sirva al proveedor, no solo verlo", { timeout: 60_000 }, () => {
  const admin = { id: 1, role: "admin", email: "a@example.invalid", name: "Admin" };
  const ctx = (user: unknown): TrpcContext => ({ user, req: { protocol: "https", headers: {}, socket: {} } as never, res: { clearCookie: () => {}, cookie: () => {} } as never }) as TrpcContext;
  const caller = async () => {
    const { router } = await import("./_core/trpc");
    const { integrationsRouter } = await import("./routers/integrations");
    return router({ integrations: integrationsRouter }).createCaller(ctx(admin)).integrations;
  };
  type G = { tenantId: string; capabilityId: string; status: CapabilityGrant["status"] };
  const run = async (grants: G[], body: (c: Awaited<ReturnType<typeof caller>>) => Promise<void>, o: { enforce?: boolean; configured?: string[] } = {}) => {
    _resetCapabilityAccessForTests();
    const store = new MemoryCapabilityStore();
    for (const g of grants) await store.apply(g.tenantId, [{ capabilityId: g.capabilityId, siteId: "", status: g.status, validUntil: null, source: "subscription:7" }], { actor: "t", reason: null, now: NOW });
    configureCapabilityAccess(store as never, { enforce: o.enforce ?? true, now: () => NOW });
    vaultCalls.length = 0;
    configuredIds.clear();
    for (const id of o.configured ?? []) configuredIds.add(id);
    try {
      await body(await caller());
    } finally {
      _resetCapabilityAccessForTests();
      configuredIds.clear();
    }
  };
  const FICT = { phoneNumberId: "123456789", wabaId: "987654321", accessToken: "T".repeat(40) };
  const WA_ONLY: G[] = [{ tenantId: "default", capabilityId: "whatsapp-ai", status: "pending_setup" }];
  const REDSYS = { provider: "redsys", values: { environment: "test", merchantCode: "123456789" } };
  const BREVO = { provider: "brevo_marketing", values: { apiKey: "xkeysib-" + "f".repeat(40) } };
  const FORBIDDEN = { code: "FORBIDDEN" };

  it("solo whatsapp-ai: WhatsApp sí (guardar, comprobar); pago con tarjeta y correo no (guardar, comprobar, quitar), y la bóveda no se toca", async () => {
    await run(WA_ONLY, async (c) => {
      await expect(c.save({ provider: "whatsapp_cloud", values: FICT })).resolves.toBeTruthy();
      await expect(c.test({ provider: "whatsapp_cloud" })).resolves.toBeTruthy();
      expect(vaultCalls).toEqual(["save:whatsapp_cloud", "resolve:whatsapp_cloud"]);
      vaultCalls.length = 0;
      for (const p of [REDSYS, BREVO]) {
        await expect(c.save(p)).rejects.toMatchObject(FORBIDDEN);
        await expect(c.test({ provider: p.provider })).rejects.toMatchObject(FORBIDDEN);
        await expect(c.clear({ provider: p.provider })).rejects.toMatchObject(FORBIDDEN);
      }
      expect(vaultCalls).toEqual([]);
    });
  });
  it("ni el parámetro ni el proveedor elegido amplían derechos: el servidor decide solo por proveedor y licencia", async () => {
    await run(WA_ONLY, async (c) => {
      // La API no lee `?servicio=`: cualquier proveedor ajeno, escrito como sea, se rechaza igual
      for (const provider of ["redsys", "mail_smtp", "postmark", "google_ads", "meta", "ai", "turnstile"]) await expect(c.save({ provider, values: {} }), provider).rejects.toMatchObject(FORBIDDEN);
      await expect(c.save({ provider: "no_existe", values: {} })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(vaultCalls).toEqual([]);
    });
  });
  it("Zadarma: WhatsApp AI no gestiona las credenciales de telefonía (son de Voice/centralita); las de la extensión SIP, solo de voz", async () => {
    const zadarma = PROVIDERS.find((p) => p.id === "zadarma")!;
    expect(zadarma.panel.requires).not.toContain("whatsapp-ai");
    expect(integrationVisible(zadarma, false, { licensed: true, can: (id) => id === "whatsapp-ai" })).toBe(false);
    expect(integrationVisible(zadarma, false, { licensed: true, can: (id) => id === "phone" })).toBe(true);
    expect(integrationVisible(zadarma, false, { licensed: true, can: (id) => id === "voice-ai" })).toBe(true);
    const sip = PROVIDERS.find((p) => p.id === "zadarma_sip")!;
    expect(integrationVisible(sip, false, { licensed: true, can: (id) => id === "whatsapp-ai" })).toBe(false);
    expect(integrationVisible(sip, false, { licensed: true, can: (id) => id === "reception-ai" })).toBe(true);
    expect(zadarma.fields.every((f) => f.panel?.hidden)).toBe(true);
    await run(WA_ONLY, async (c) => {
      expect((await c.list()).map((p) => p.id)).not.toContain("zadarma");
      await expect(c.save({ provider: "zadarma", values: { userKey: "ficticia1234" } })).rejects.toMatchObject(FORBIDDEN);
      await expect(c.clear({ provider: "zadarma" })).rejects.toMatchObject(FORBIDDEN);
      expect(vaultCalls).toEqual([]);
    });
    await run([{ tenantId: "default", capabilityId: "crm-leads", status: "active" }], async (c) => {
      await expect(c.save({ provider: "zadarma", values: {} })).rejects.toMatchObject(FORBIDDEN);
    });
  });
  it("tener datos previos no da derecho a gestionar: se ve, pero guardar, comprobar y quitar no", async () => {
    await run(WA_ONLY, async (c) => {
      expect((await c.list()).map((p) => p.id)).toContain("redsys");
      await expect(c.save(REDSYS)).rejects.toMatchObject(FORBIDDEN);
      await expect(c.test({ provider: "redsys" })).rejects.toMatchObject(FORBIDDEN);
      expect(vaultCalls).toEqual([]);
      await expect(c.clear({ provider: "redsys" })).rejects.toMatchObject(FORBIDDEN);
      expect(vaultCalls).toEqual([]);
    }, { configured: ["redsys"] });
  });
  it("licencia en solo lectura: ver sí; guardar, comprobar y quitar no", async () => {
    await run([{ tenantId: "default", capabilityId: "whatsapp-ai", status: "read_only" }], async (c) => {
      expect((await c.list()).map((p) => p.id)).toContain("whatsapp_cloud");
      await expect(c.save({ provider: "whatsapp_cloud", values: FICT })).rejects.toMatchObject(FORBIDDEN);
      await expect(c.test({ provider: "whatsapp_cloud" })).rejects.toMatchObject(FORBIDDEN);
      await expect(c.clear({ provider: "whatsapp_cloud" })).rejects.toMatchObject(FORBIDDEN);
      expect(vaultCalls).toEqual([]);
    }, { configured: ["whatsapp_cloud"] });
  });
  it("suspendida, cancelada o solo contratada: sin acceso", async () => {
    for (const status of ["suspended", "cancelled", "contracted"] as const) {
      await run([{ tenantId: "default", capabilityId: "whatsapp-ai", status }], async (c) => {
        await expect(c.save({ provider: "whatsapp_cloud", values: FICT }), status).rejects.toMatchObject(FORBIDDEN);
        expect(vaultCalls).toEqual([]);
      });
    }
  });
  it("usos legítimos ya contratados: la pasarela con shop-checkout activo sigue guardando; whatsapp-ai activo también", async () => {
    await run([{ tenantId: "default", capabilityId: "shop-checkout", status: "active" }], async (c) => {
      await expect(c.save(REDSYS)).resolves.toBeTruthy();
      await expect(c.save({ provider: "whatsapp_cloud", values: FICT })).rejects.toMatchObject(FORBIDDEN);
    });
    await run([{ tenantId: "default", capabilityId: "whatsapp-ai", status: "active" }], async (c) => {
      await expect(c.save({ provider: "whatsapp_cloud", values: FICT })).resolves.toBeTruthy();
      await expect(c.save(REDSYS)).rejects.toMatchObject(FORBIDDEN);
    });
  });
  it("aislamiento: la licencia de otra empresa no abre nada; sin licencias por capacidad, como siempre", async () => {
    await run([{ tenantId: "otra", capabilityId: "whatsapp-ai", status: "active" }], async (c) => {
      await expect(c.save({ provider: "whatsapp_cloud", values: FICT })).rejects.toMatchObject(FORBIDDEN);
      expect(vaultCalls).toEqual([]);
    });
    await run([], async (c) => {
      await expect(c.save(REDSYS)).resolves.toBeTruthy();
    }, { enforce: false });
  });
  it("si no se pueden leer las licencias, se deniega (no se abre por defecto)", async () => {
    await run(WA_ONLY, async (c) => {
      const spy = vi.spyOn(getCapabilityAccess(), "list").mockRejectedValue(new Error("fallo simulado"));
      try {
        await expect(c.save({ provider: "whatsapp_cloud", values: FICT })).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
        expect(vaultCalls).toEqual([]);
      } finally {
        spy.mockRestore();
      }
    });
  });
});

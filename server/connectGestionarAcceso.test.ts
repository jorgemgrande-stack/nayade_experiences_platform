/**
 * «Gestionar» en un módulo Connect contratado y pendiente de configurar (pending_setup): el marketplace, la pantalla de la
 * ruta y la API aplican la MISMA regla (server/_core/capabilities/setupAccess.ts). Pruebas puras (sin BD ni Meta ni Brevo):
 *  - los dos orígenes de la licencia (condiciones personalizadas `subscription:<id>` y módulo comprado por separado
 *    `module-purchase:<id>`);
 *  - una empresa sin el módulo;
 *  - un usuario sin permiso de rol;
 *  - el aislamiento entre empresas y que operar sigue cerrado con la licencia pendiente.
 */
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";

vi.mock("./_core/tenant", async (orig) => ({ ...(await orig<object>()), isMultiTenant: () => true }));
// Sin base de datos: los roles se resuelven por el rol de siempre (checkRbacOrLegacy)
vi.mock("./db", async (orig) => ({ ...(await orig<object>()), getDb: async () => null }));
// Los servicios reales hablan con Meta, Brevo, Vapi… y con la base: aquí solo importa quién pasa la puerta de licencia
const SERVICE_OK = new Proxy({}, { get: () => async () => ({ stub: true }) });
vi.mock("./whatsappCloud/runtime", async (orig) => ({ ...(await orig<object>()), whatsappService: () => SERVICE_OK, metaSignupDeps: () => ({}) }));
vi.mock("./brevoMarketing/runtime", async (orig) => ({ ...(await orig<object>()), brevoMarketingService: () => SERVICE_OK }));
vi.mock("./connectCampaigns/runtime", async (orig) => ({ ...(await orig<object>()), campaignService: () => SERVICE_OK }));

import { decide, type CapabilityGrant } from "./_core/capabilities/model";
import { CapabilityAccess, configureCapabilityAccess, _resetCapabilityAccessForTests } from "./_core/capabilities/access";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { capabilityRouteGuard } from "./_core/capabilities/routeGuard";
import { CONNECT_SETUP_CAPABILITIES, SETUP_MUTATIONS, checkConnectLicence, setupAllowed } from "./_core/capabilities/setupAccess";
import { buildSubscriptionOverview } from "./subscriptionOverview";
import { deriveConnectState } from "../shared/connectMarketplace";
import { primaryAction } from "../shared/connectShowcase";
import { capabilityStateFrom, routeAccess, setupPendingFrom, TASK_NAV } from "../shared/adminNav";
import { CONNECT_ASSISTED } from "../shared/connectAssisted";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import { integrationVisible } from "./_core/credentials/presentation";
import { PROVIDERS } from "./_core/credentials/catalog";
import type { TrpcContext } from "./_core/context";

const NOW = Date.UTC(2026, 11, 13, 10);
const DAY = 86_400_000;
const WA = "whatsapp-ai";
const CAMPAIGNS = "email-campaigns";
const g = (over: Partial<CapabilityGrant>): CapabilityGrant => ({ tenantId: "quantum", capabilityId: WA, siteId: "", status: "pending_setup", validUntil: null, source: "subscription:7", updatedAt: 0, updatedBy: "t", ...over });

async function accessWith(grants: Array<Partial<CapabilityGrant> & { tenantId: string }>) {
  const store = new MemoryCapabilityStore();
  for (const x of grants) {
    const gr = g(x);
    await store.apply(gr.tenantId, [{ capabilityId: gr.capabilityId, siteId: gr.siteId, status: gr.status, validUntil: gr.validUntil, source: gr.source }], { actor: "t", reason: null, now: NOW });
  }
  return new CapabilityAccess(store, { enforce: true, now: () => NOW });
}

describe("decide: la licencia pendiente de configurar abre solo la configuración", () => {
  it("sin `setup`, pending_setup sigue cerrada (nadie que no lo pida gana acceso)", () => {
    expect(decide([g({})], WA, { write: false, now: NOW })).toMatchObject({ allowed: false, status: "pending_setup" });
    expect(decide([g({})], WA, { write: true, now: NOW })).toMatchObject({ allowed: false, status: "pending_setup" });
  });
  it("con `setup`, pending_setup vigente pasa (lectura y escritura de configuración)", () => {
    expect(decide([g({})], WA, { write: false, now: NOW, setup: true })).toEqual({ allowed: true, status: "pending_setup" });
    expect(decide([g({})], WA, { write: true, now: NOW, setup: true })).toEqual({ allowed: true, status: "pending_setup" });
    expect(decide([g({ validUntil: NOW + DAY })], WA, { write: true, now: NOW, setup: true }).allowed).toBe(true);
  });
  it("`setup` no abre nada que no sea pending_setup: contratada sin activar, suspendida, cancelada, caducada o sin licencia", () => {
    for (const status of ["contracted", "suspended", "cancelled"] as const) expect(decide([g({ status })], WA, { write: false, now: NOW, setup: true }).allowed, status).toBe(false);
    expect(decide([g({ validUntil: NOW - 1 })], WA, { write: false, now: NOW, setup: true }).allowed).toBe(false);
    expect(decide([], WA, { write: false, now: NOW, setup: true })).toMatchObject({ allowed: false, status: "not_contracted" });
    // una licencia de otra capacidad no vale
    expect(decide([g({ capabilityId: CAMPAIGNS })], WA, { write: false, now: NOW, setup: true }).allowed).toBe(false);
  });
  it("las licencias activas y de solo lectura no cambian", () => {
    expect(decide([g({ status: "active" })], WA, { write: true, now: NOW, setup: true })).toEqual({ allowed: true, status: "active" });
    expect(decide([g({ status: "read_only" })], WA, { write: true, now: NOW, setup: true })).toMatchObject({ allowed: false, status: "read_only" });
  });
});

describe("regla de configuración (setupAccess)", () => {
  it("solo capacidades de módulos Connect de contratación asistida, derivadas del catálogo", () => {
    for (const cap of [WA, CAMPAIGNS, "voice-ai", "reception-ai", "ads-manager", "seo-control", "automations-advanced", "copilot-advanced", "pos-advanced"]) expect(CONNECT_SETUP_CAPABILITIES.has(cap), cap).toBe(true);
    // lo que no es Connect asistido no entra (Net, CRM, direct sale…)
    for (const cap of ["hotel-net", "crm-leads", "people-hr", "tax-filings", "geo-control", "learning"]) expect(CONNECT_SETUP_CAPABILITIES.has(cap), cap).toBe(false);
    // Los paquetes no añaden capacidades propias
    for (const a of CONNECT_ASSISTED.filter((x) => x.bundleOf)) expect(PRODUCTS.find((p) => p.key === a.key)?.draft.catalog.capabilities ?? []).toEqual([]);
  });
  it("WhatsApp AI: se consulta y se configura la conexión; no se responde, ni se envía plantilla, ni se pide IA", () => {
    expect(setupAllowed(WA, "whatsappCloud.status", "query")).toBe(true);
    for (const p of ["whatsappCloud.setup", "whatsappCloud.metaRequirements", "whatsappCloud.metaSignup", "whatsappCloud.settings"]) expect(setupAllowed(WA, p, "query"), p).toBe(true);
    for (const p of ["whatsappCloud.conversations", "whatsappCloud.conversation", "whatsappCloud.templates", "whatsappCloud.aiLog"]) expect(setupAllowed(WA, p, "query"), p).toBe(false);
    for (const p of ["whatsappCloud.verify", "whatsappCloud.subscribe", "whatsappCloud.metaStart", "whatsappCloud.metaComplete", "whatsappCloud.metaContinue", "whatsappCloud.saveSettings"]) expect(setupAllowed(WA, p, "mutation"), p).toBe(true);
    for (const p of ["whatsappCloud.reply", "whatsappCloud.sendTemplate", "whatsappCloud.suggest", "whatsappCloud.markRead", "whatsappCloud.setNeedsHuman"]) expect(setupAllowed(WA, p, "mutation"), p).toBe(false);
    // Preparar el conocimiento es configuración: texto propio, sin envíos ni IA
    expect(setupAllowed(WA, "whatsappCloud.knowledge", "query")).toBe(true);
    for (const p of ["whatsappCloud.addKnowledge", "whatsappCloud.updateKnowledge", "whatsappCloud.archiveKnowledge"]) expect(setupAllowed(WA, p, "mutation"), p).toBe(true);
  });
  it("Campaigns: se conecta Brevo; no se sincroniza, ni se da consentimiento, ni se crea, prueba o lanza una campaña", () => {
    expect(setupAllowed(CAMPAIGNS, "brevoMarketing.status", "query")).toBe(true);
    for (const p of ["brevoMarketing.lists", "brevoMarketing.campaigns.status"]) expect(setupAllowed(CAMPAIGNS, p, "query"), p).toBe(true);
    for (const p of ["brevoMarketing.clients", "brevoMarketing.runs", "brevoMarketing.preview", "brevoMarketing.campaigns.list", "brevoMarketing.campaigns.audience", "brevoMarketing.campaigns.tags", "brevoMarketing.campaigns.senders", "brevoMarketing.campaigns.get"]) expect(setupAllowed(CAMPAIGNS, p, "query"), p).toBe(false);
    for (const p of ["brevoMarketing.testConnection", "brevoMarketing.chooseList", "brevoMarketing.disconnect"]) expect(setupAllowed(CAMPAIGNS, p, "mutation"), p).toBe(true);
    for (const p of ["brevoMarketing.setAutoSync", "brevoMarketing.sync", "brevoMarketing.grantConsent", "brevoMarketing.retry", "brevoMarketing.campaigns.create", "brevoMarketing.campaigns.sendTest", "brevoMarketing.campaigns.launch"]) expect(setupAllowed(CAMPAIGNS, p, "mutation"), p).toBe(false);
  });
  it("Reception AI: se completa asistente, conocimiento y canales; no se atiende, ni se prueba la IA, ni se ven conversaciones", () => {
    for (const p of ["receptionAi.overview", "receptionAi.voiceStatus"]) expect(setupAllowed("reception-ai", p, "query"), p).toBe(true);
    for (const p of ["receptionAi.saveSettings", "receptionAi.addKnowledge", "receptionAi.updateKnowledge", "receptionAi.archiveKnowledge", "receptionAi.syncVoice"]) expect(setupAllowed("reception-ai", p, "mutation"), p).toBe(true);
    expect(setupAllowed("reception-ai", "receptionAi.tryChat", "mutation")).toBe(false);
    for (const p of ["receptionAi.conversations", "receptionAi.stats", "receptionAi.previewPrompt"]) expect(setupAllowed("reception-ai", p, "query"), p).toBe(false);
  });
  it("una mutación solo entra si está declarada, y una capacidad que no es Connect asistido nunca entra", () => {
    expect(setupAllowed(WA, "whatsappCloud.algoNuevo", "mutation")).toBe(false);
    expect(setupAllowed("hotel-net", "hotel.status", "query")).toBe(false);
    expect(setupAllowed(WA, "whatsappCloud.status", "subscription")).toBe(false);
    expect(setupAllowed("copilot-advanced", "copilot.quick", "query")).toBe(false);
    expect(setupAllowed("copilot-advanced", "copilot.conversations", "query")).toBe(false);
    expect(setupAllowed("copilot-advanced", "copilot.status", "query")).toBe(true);
  });
  it("cada acción de configuración declarada pertenece a un módulo cuya capacidad está cubierta", () => {
    const owner: Record<string, string> = { whatsappCloud: WA, brevoMarketing: CAMPAIGNS, voiceSetup: "voice-ai", receptionAi: "reception-ai", adsManager: "ads-manager" };
    for (const p of Array.from(SETUP_MUTATIONS)) expect(CONNECT_SETUP_CAPABILITIES.has(owner[p.split(".")[0]]), p).toBe(true);
  });
});

describe("los dos orígenes de la licencia y una empresa sin el módulo", () => {
  const cases: Array<[string, string]> = [
    ["condiciones personalizadas (subscription)", "subscription:7"],
    ["módulo comprado por separado (module-purchase)", "module-purchase:3"],
  ];
  for (const [name, source] of cases) {
    it(`${name}: pendiente de configurar → abre la configuración; operar, no`, async () => {
      const access = await accessWith([{ tenantId: "quantum", source }]);
      expect((await access.check(WA, { write: false, tenantId: "quantum", setup: setupAllowed(WA, "whatsappCloud.status", "query") })).allowed).toBe(true);
      expect((await access.check(WA, { write: true, tenantId: "quantum", setup: setupAllowed(WA, "whatsappCloud.metaStart", "mutation") })).allowed).toBe(true);
      expect((await access.check(WA, { write: true, tenantId: "quantum", setup: setupAllowed(WA, "whatsappCloud.reply", "mutation") })).allowed).toBe(false);
    });
    it(`${name}: activa → todo, como siempre`, async () => {
      const access = await accessWith([{ tenantId: "quantum", source, status: "active" }]);
      expect((await access.check(WA, { write: true, tenantId: "quantum", setup: false })).allowed).toBe(true);
    });
  }
  it("una empresa SIN el módulo no abre ni la configuración (el bloqueo «No incluido» queda para ella)", async () => {
    const access = await accessWith([{ tenantId: "quantum", capabilityId: "crm-leads", status: "active" }]);
    const d = await access.check(WA, { write: false, tenantId: "quantum", setup: true });
    expect(d).toMatchObject({ allowed: false, status: "not_contracted" });
  });
  it("aislamiento entre empresas: la licencia pendiente de una no abre nada en otra", async () => {
    const access = await accessWith([{ tenantId: "quantum" }, { tenantId: "otra", capabilityId: "crm-leads", status: "active" }]);
    expect((await access.check(WA, { write: false, tenantId: "quantum", setup: true })).allowed).toBe(true);
    expect((await access.check(WA, { write: false, tenantId: "otra", setup: true })).allowed).toBe(false);
  });
  it("checkConnectLicence usa la empresa en curso, no una cualquiera", async () => {
    _resetCapabilityAccessForTests();
    const store = new MemoryCapabilityStore();
    await store.apply("default", [{ capabilityId: WA, siteId: "", status: "pending_setup", validUntil: null, source: "subscription:7" }], { actor: "t", reason: null, now: NOW });
    await store.apply("otra", [{ capabilityId: CAMPAIGNS, siteId: "", status: "active", validUntil: null, source: "operator" }], { actor: "t", reason: null, now: NOW });
    configureCapabilityAccess(store as never, { enforce: true, now: () => NOW });
    try {
      expect((await checkConnectLicence(WA, { type: "query", path: "whatsappCloud.status" })).allowed).toBe(true);
      expect((await checkConnectLicence(WA, { type: "mutation", path: "whatsappCloud.reply" })).allowed).toBe(false);
      expect((await checkConnectLicence(CAMPAIGNS, { type: "query", path: "brevoMarketing.status" })).allowed).toBe(false);
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
});

describe("el marketplace, la pantalla de la ruta y la API dicen lo mismo", () => {
  const grants = (cap: string, status: CapabilityGrant["status"] = "pending_setup") => [g({ capabilityId: cap, status })];
  const routeOf = (cap: string) => {
    for (const s of TASK_NAV) for (const it of s.items) for (const c of [it, ...(it.children ?? [])]) if ((c.capabilities ?? it.capabilities)?.includes(cap) && c.href.startsWith("/admin/")) return c.href.split("?")[0];
    return null;
  };
  for (const a of CONNECT_ASSISTED.filter((x) => !x.bundleOf)) {
    const caps = PRODUCTS.find((p) => p.key === a.key)?.draft.catalog.capabilities ?? [];
    for (const cap of caps) {
      it(`${a.name} (${cap}): «Contratado · falta configurar» + «Gestionar» ⇒ la ruta se abre y la API deja configurar`, () => {
        const grantList = grants(cap);
        const ctx = { capabilityStatus: () => "pending_setup" as const, plan: "enterprise", productActive: () => false };
        const state = deriveConnectState({ kind: "module", commercialStatus: "on_request", capabilities: [cap], dependencies: [], plans: [] }, ctx);
        expect(state.state).toBe("pending_setup");
        const route = routeOf(cap);
        expect(route, `ruta del menú de ${cap}`).toBeTruthy();
        const action = primaryAction({ state: "pending_setup", openPath: route } as never, {} as never);
        expect(action).toMatchObject({ kind: "manage", label: "Gestionar", href: route });
        // Pantalla: la ruta no se bloquea con «No incluido»
        const o = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: grantList, now: NOW });
        expect(o.setupPending).toContain(cap);
        expect(o.visible).not.toContain(cap);
        const access = routeAccess(route!, capabilityStateFrom(o as never), [], setupPendingFrom(o as never));
        expect(access).toBe("pending_setup");
        // API: una consulta del módulo pasa con la misma licencia
        expect(decide(grantList, cap, { write: false, now: NOW, setup: true }).allowed).toBe(true);
        // …y operar con ella no
        expect(decide(grantList, cap, { write: true, now: NOW, setup: false }).allowed).toBe(false);
      });
    }
  }
  it("sin el módulo, la ruta sigue siendo «No incluido en tu plan»", () => {
    const o = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: [g({ capabilityId: "crm-leads", status: "active" })], now: NOW });
    expect(o.setupPending).toEqual([]);
    expect(routeAccess("/admin/atencion-comercial/whatsapp-business", capabilityStateFrom(o as never), [], setupPendingFrom(o as never))).toBe("not_included");
  });
  it("suspendida, cancelada o contratada sin activar: tampoco abre la pantalla", () => {
    for (const status of ["suspended", "cancelled", "contracted"] as const) {
      const o = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: [g({ status })], now: NOW });
      expect(o.setupPending, status).toEqual([]);
      expect(routeAccess("/admin/atencion-comercial/whatsapp-business", capabilityStateFrom(o as never), [], setupPendingFrom(o as never)), status).toBe("not_included");
    }
  });
  it("una licencia pendiente que no es de un módulo Connect asistido (p. ej. Hotel Net) no abre la pantalla", () => {
    const o = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: [g({ capabilityId: "hotel-net" })], now: NOW });
    expect(o.setupPending).toEqual([]);
  });
  it("«Configuración › Integraciones» enseña la conexión de un módulo pendiente de configurar", () => {
    for (const [provider, cap] of [["whatsapp", WA], ["brevo", CAMPAIGNS]] as const) {
      const p = PROVIDERS.find((x) => x.panel.requires?.includes(cap));
      expect(p, provider).toBeTruthy();
      const o = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: grants(cap), now: NOW });
      const visible = new Set([...o.visible, ...o.setupPending]);
      expect(integrationVisible(p!, false, { licensed: true, can: (id) => visible.has(id) }), cap).toBe(true);
      expect(integrationVisible(p!, false, { licensed: true, can: (id) => new Set(o.visible).has(id) }), `${cap} sin la regla`).toBe(false);
    }
  });
});

describe("guardián HTTP de tRPC (misma regla)", () => {
  async function serve(access: CapabilityAccess) {
    const app = express();
    app.use("/api/trpc", capabilityRouteGuard(() => access));
    app.use("/api/trpc", (_req, res) => void res.json({ ok: true }));
    const server = http.createServer(app);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    const call = (method: string, path: string) =>
      new Promise<number>((resolve) => {
        const req = http.request({ host: "127.0.0.1", port, path, method }, (res) => {
          res.resume();
          res.on("end", () => resolve(res.statusCode ?? 0));
        });
        req.end();
      });
    return { call, close: () => new Promise<void>((r) => server.close(() => r())) };
  }
  it("pendiente de configurar: consultas y configuración sí (200); responder, sincronizar y lanzar no (403); lote con una operación, 403", async () => {
    const s = await serve(await accessWith([{ tenantId: "default", capabilityId: WA }, { tenantId: "default", capabilityId: CAMPAIGNS }]));
    try {
      expect(await s.call("GET", "/api/trpc/whatsappCloud.status")).toBe(200);
      expect(await s.call("GET", "/api/trpc/whatsappCloud.conversations")).toBe(403);
      expect(await s.call("POST", "/api/trpc/whatsappCloud.metaStart")).toBe(200);
      expect(await s.call("POST", "/api/trpc/whatsappCloud.reply")).toBe(403);
      expect(await s.call("POST", "/api/trpc/whatsappCloud.metaStart,whatsappCloud.reply")).toBe(403);
      expect(await s.call("POST", "/api/trpc/brevoMarketing.testConnection")).toBe(200);
      expect(await s.call("POST", "/api/trpc/brevoMarketing.sync")).toBe(403);
      expect(await s.call("POST", "/api/trpc/brevoMarketing.chooseList")).toBe(200);
      expect(await s.call("POST", "/api/trpc/brevoMarketing.setAutoSync")).toBe(403);
      expect(await s.call("GET", "/api/trpc/brevoMarketing.clients")).toBe(403);
    } finally {
      await s.close();
    }
  });
  it("sin el módulo: todo 403; y las capacidades que no son de Connect asistido no cambian", async () => {
    const s = await serve(await accessWith([{ tenantId: "default", capabilityId: "hotel-net" }]));
    try {
      expect(await s.call("GET", "/api/trpc/whatsappCloud.status")).toBe(403);
      expect(await s.call("POST", "/api/trpc/whatsappCloud.metaStart")).toBe(403);
      expect(await s.call("GET", "/api/trpc/travel.list")).toBe(403);
    } finally {
      await s.close();
    }
  });
});

describe("routers de Connect: rol y licencia", { timeout: 60_000 }, () => {
  const admin = { id: 1, role: "admin", email: "a@example.invalid", name: "Admin" };
  const agent = { id: 2, role: "agente", email: "b@example.invalid", name: "Agente" };
  const plain = { id: 3, role: "user", email: "c@example.invalid", name: "Usuario" };
  const ctx = (user: unknown): TrpcContext => ({ user, req: { protocol: "https", headers: {}, socket: {} } as never, res: { clearCookie: () => {}, cookie: () => {} } as never }) as TrpcContext;
  /** Como en la aplicación: el procedimiento llega con su espacio de nombres (`whatsappCloud.status`). */
  const app = async () => {
    const { router } = await import("./_core/trpc");
    const { whatsappCloudRouter } = await import("./whatsappCloud/router");
    const { brevoMarketingRouter } = await import("./brevoMarketing/router");
    // Las campañas cuelgan de brevoMarketing (brevoMarketing.campaigns.*)
    return router({ whatsappCloud: whatsappCloudRouter, brevoMarketing: brevoMarketingRouter });
  };
  const withLicence = async (cap: string, status: CapabilityGrant["status"]) => {
    _resetCapabilityAccessForTests();
    const store = new MemoryCapabilityStore();
    await store.apply("default", [{ capabilityId: cap, siteId: "", status, validUntil: null, source: status === "active" ? "module-purchase:3" : "subscription:7" }], { actor: "t", reason: null, now: NOW });
    configureCapabilityAccess(store as never, { enforce: true, now: () => NOW });
  };
  it("WhatsApp AI pendiente: la administración abre la conexión (el asistente de Meta y los ajustes) y no responde conversaciones", async () => {
    await withLicence(WA, "pending_setup");
    try {
      const c = (await app()).createCaller(ctx(admin)).whatsappCloud;
      await expect(c.status()).resolves.toBeTruthy();
      await expect(c.setup()).resolves.toBeTruthy();
      await expect(c.metaRequirements()).resolves.toBeTruthy();
      await expect(c.verify()).resolves.toBeTruthy();
      await expect(c.settings()).resolves.toBeTruthy();
      await expect(c.saveSettings({} as never)).rejects.not.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.conversations()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.reply({ id: 1, text: "Hola", fromSuggestion: false })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.markRead({ id: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("WhatsApp AI pendiente: se prepara el conocimiento y los ajustes, pero la respuesta automática no se deja armada", async () => {
    await withLicence(WA, "pending_setup");
    try {
      const c = (await app()).createCaller(ctx(admin)).whatsappCloud;
      const base = { autoHours: [], autoDailyLimit: 50, handoffKeywords: null, extraRules: null, timezone: "Europe/Madrid" };
      await expect(c.saveSettings({ ...base, aiMode: "suggest" })).resolves.toBeTruthy();
      await expect(c.saveSettings({ ...base, aiMode: "auto" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
      await withLicence(WA, "active");
      await expect(c.saveSettings({ ...base, aiMode: "auto" })).resolves.toBeTruthy();
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("Campaigns pendiente: la administración conecta Brevo y no lanza campañas", async () => {
    await withLicence(CAMPAIGNS, "pending_setup");
    try {
      const b = (await app()).createCaller(ctx(admin)).brevoMarketing;
      await expect(b.status()).resolves.toBeTruthy();
      await expect(b.testConnection()).resolves.toBeTruthy();
      await expect(b.lists()).resolves.toBeDefined();
      await expect(b.chooseList({ listId: 1 })).resolves.toBeDefined();
      await expect(b.setAutoSync({ on: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.sync()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(b.clients({ q: "" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      const c = (await app()).createCaller(ctx(admin)).brevoMarketing.campaigns;
      await expect(c.status()).resolves.toBeTruthy();
      await expect(c.audience({ tagIds: [], tagMode: "any", audienceKind: "tags" } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.sendTest({ id: 1, email: "x@example.invalid" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.launch({ id: 1 } as never)).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("módulo comprado por separado (activo): sigue operando como antes", async () => {
    await withLicence(WA, "active");
    try {
      const c = (await app()).createCaller(ctx(admin)).whatsappCloud;
      await expect(c.status()).resolves.toBeTruthy();
      await expect(c.reply({ id: 1, text: "Hola", fromSuggestion: false })).resolves.toBeTruthy();
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("empresa sin el módulo: «no incluido», también para la administración", async () => {
    await withLicence("crm-leads", "active");
    try {
      const c = (await app()).createCaller(ctx(admin)).whatsappCloud;
      await expect(c.status()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(c.metaRequirements()).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
  it("usuario sin permiso: el rol se conserva aunque la licencia esté pendiente (administración para configurar; el equipo, para consultar)", async () => {
    await withLicence(WA, "pending_setup");
    try {
      // Sin rol de panel: ni consultar
      await expect((await app()).createCaller(ctx(plain)).whatsappCloud.status()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect((await app()).createCaller(ctx(plain)).whatsappCloud.metaRequirements()).rejects.toMatchObject({ code: "FORBIDDEN" });
      // Un agente (no administración) no configura la conexión
      const a = (await app()).createCaller(ctx(agent)).whatsappCloud;
      await expect(a.metaRequirements()).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(a.verify()).rejects.toMatchObject({ code: "FORBIDDEN" });
      // Sin sesión
      await expect((await app()).createCaller(ctx(null)).whatsappCloud.status()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    } finally {
      _resetCapabilityAccessForTests();
    }
  });
});

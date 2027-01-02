/**
 * «Suscripción → Módulos y ampliaciones» dice lo mismo que Elephant Connect sobre lo que la empresa tiene: un módulo (o
 * paquete) pendiente de configurar o activo ofrece «Gestionar», nunca contratarlo otra vez. En Quantum Soulrise salían
 * WhatsApp AI «Disponible · Añadir» y Campaigns «Pídelo» estando contratados y pendientes de configurar (13/12).
 *
 * Con un doble del plano de control. La pantalla se pinta en el servidor con lo que devuelve `subscription.catalog`.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Router } from "wouter";
import type { TrpcContext } from "./_core/context";
import type { CommerceClient } from "./commerceClient";

(globalThis as { React?: unknown }).React = React;

const screen = vi.hoisted(() => ({ catalog: undefined as unknown, connect: undefined as unknown }));

vi.mock("./commerceClient", async (orig) => {
  const real = await orig<typeof import("./commerceClient")>();
  const monthly = { amountCents: 2900, currency: "EUR", taxIncluded: false, unit: null };
  const mod = (key: string, name: string, capabilities: string[], o: Record<string, unknown> = {}) => ({ key, name, family: "connect", kind: "module", metric: null, step: null, commercialStatus: "available", capabilities, monthly, purchasable: true, activation: { state: "none" }, ...o });
  const items = [
    mod("connect-whatsapp-ai", "Elephant WhatsApp AI", ["whatsapp-ai"]),
    mod("connect-campaigns", "Elephant Campaigns", ["email-campaigns"], { commercialStatus: "on_request", purchasable: false }),
    mod("connect-people", "Elephant People", ["people-hr"]),
    mod("connect-deals", "Elephant Deals", ["deals-cap"]),
    mod("connect-ads-manager", "Elephant Ads Manager", ["ads-manager"], { commercialStatus: "on_request", purchasable: false }),
    mod("connect-seo-control", "Elephant SEO Control", ["seo-control"], { commercialStatus: "on_request", purchasable: false }),
    mod("connect-geo-control", "Elephant GEO Control", ["geo-control"], { commercialStatus: "available", purchasable: true }),
    mod("connect-reception-ai", "Elephant Reception AI", ["reception-ai"], { commercialStatus: "on_request", purchasable: false }),
    mod("connect-voice", "Elephant Voice", ["voice-ai"], { commercialStatus: "on_request", purchasable: false }),
    mod("connect-pack-marketing", "Paquete Marketing", [], { family: "connect_bundle", commercialStatus: "on_request", purchasable: false }),
    mod("connect-pack-communications", "Paquete Communications", [], { family: "connect_bundle", commercialStatus: "in_preparation", purchasable: false }),
  ];
  // «empresa-quantum»: condiciones personalizadas; las demás, estándar
  const client: Partial<CommerceClient> = { catalog: async (t) => ({ purchasesEnabled: true, customTerms: t === "empresa-quantum", items }) };
  return { ...real, commerceClientFromEnv: () => client as CommerceClient };
});
vi.mock("./subscriptionDb", async (orig) => ({ ...(await orig<typeof import("./subscriptionDb")>()), countPanelUsers: async () => 1 }));
vi.mock("./supportContact", () => ({ resolveSupportContact: async () => ({ email: "ayuda@elephant.example" }) }));
vi.mock("@/lib/trpc", () => {
  const idle = () => ({ mutate: () => undefined, reset: () => undefined, isPending: false });
  return {
    trpc: {
      useUtils: () => ({}),
      auth: { me: { useQuery: () => ({ data: undefined }) } },
      connect: { catalog: { useQuery: () => ({ data: screen.connect }) }, request: { useMutation: idle } },
      config: { getPublicSettings: { useQuery: () => ({ data: undefined }) } },
      panel: { navigation: { useQuery: () => ({ data: undefined }) } },
      aiCredits: { status: { useQuery: () => ({ data: null }) } },
      subscription: {
        catalog: { useQuery: () => ({ data: screen.catalog, isLoading: false, isError: false }) },
        overview: { useQuery: () => ({ data: { upgradeUrl: "https://precios.example" } }) },
        purchasePreview: { useMutation: idle },
        purchase: { useMutation: idle },
        reductionPreview: { useMutation: idle },
        reduce: { useMutation: idle },
      },
    },
  };
});
// La pantalla de licencia corporativa (#1344) envuelve estas páginas y lee la sesión con useAuth; en el entorno de pruebas no hay localStorage
vi.mock("@/_core/hooks/useAuth", () => ({ useAuth: () => ({ user: null, loading: false, error: null, isAuthenticated: false, logout: async () => undefined }) }));
vi.mock("@/components/AdminLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => React.createElement("main", null, children) }));

import { router } from "./_core/trpc";
import { subscriptionRouter } from "./routers/subscriptionRouter";
import { connectRouter } from "./routers/connectRouter";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "./_core/capabilities/access";
import { MemoryCapabilityStore } from "./_core/capabilities/store";
import { capabilitiesOfTier } from "./catalog/capabilities";
import { runWithTenant } from "./_core/tenant";
import ModulesPage from "../client/src/pages/admin/subscription/ModulesPage";

const app = router({ subscription: subscriptionRouter, connect: connectRouter });
const ctx: TrpcContext = {
  user: { id: 1, openId: "o", email: "ana@empresa.example", name: "Ana", loginMethod: "local", role: "admin", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date() } as NonNullable<TrpcContext["user"]>,
  req: { protocol: "https", headers: {} } as TrpcContext["req"],
  res: {} as TrpcContext["res"],
};
const clock = Date.UTC(2026, 11, 13, 10);
const store = new MemoryCapabilityStore();
const env = { ...process.env };
type Panel = { modules: Array<{ key: string; state: string; purchasable: boolean; manageHref?: string }> };
/** Quantum (13/12): condiciones personalizadas y solo WhatsApp AI y Campaigns, pendientes de configurar. */
const QUANTUM = "empresa-quantum";
/** La misma situación con condiciones estándar. */
const STANDARD = "empresa-estandar";
/** Con todos los componentes del paquete Marketing (pendientes) y People activo. */
const FULL = "empresa-completa";

beforeAll(async () => {
  process.env.TENANT_MODE = "multi";
  configureCapabilityAccess(store, { now: () => clock, enforce: true, ttlMs: 0 });
  const grant = (capabilityId: string, status: "active" | "pending_setup") => ({ capabilityId, siteId: "", status, validUntil: null, source: "subscription:2" });
  const base = capabilitiesOfTier("business").map((c) => grant(c, "active"));
  const quantum = [...base, grant("whatsapp-ai", "pending_setup"), grant("email-campaigns", "pending_setup")];
  const meta = { actor: "test", reason: null, now: clock };
  await store.apply(QUANTUM, quantum, meta);
  await store.apply(STANDARD, quantum, meta);
  await store.apply(FULL, [...quantum, grant("ads-manager", "pending_setup"), grant("seo-control", "pending_setup"), grant("geo-control", "pending_setup"), grant("people-hr", "active")], meta);
});
afterAll(() => {
  process.env = env;
  _resetCapabilityAccessForTests();
});

/** Las dos consultas de una empresa y la pantalla pintada con ellas. */
async function view(tenant: string) {
  const call = () => app.createCaller(ctx);
  const panel = (await runWithTenant(tenant, () => call().subscription.catalog())) as unknown as Panel;
  const connect = await runWithTenant(tenant, () => call().connect.catalog());
  screen.catalog = panel;
  screen.connect = connect;
  const html = renderToStaticMarkup(React.createElement(Router, { ssrPath: "/admin/suscripcion/modulos" }, React.createElement(ModulesPage)));
  const cards = new Map(Array.from(html.matchAll(/<h3[^>]*>([^<]+)<\/h3>([\s\S]*?)(?=<h3|<\/section>|$)/g), (m) => [m[1], m[2]]));
  const card = (name: string) => {
    const c = cards.get(name);
    expect(c, `tarjeta ${name}`).toBeDefined();
    return c!;
  };
  return { panel, connect, card, by: (key: string) => panel.modules.find((m) => m.key === key)! };
}
const PENDING = "Contratado · pendiente de configuración";

describe("Módulos y ampliaciones frente a Elephant Connect", () => {
  it("el mismo estado de licencia en las dos pantallas, en las tres empresas", async () => {
    for (const tenant of [QUANTUM, STANDARD, FULL]) {
      const { panel, connect } = await view(tenant);
      for (const m of panel.modules) if (["active", "pending_setup"].includes(m.state)) expect(connect.items.find((i) => i.key === m.key)?.state, `${tenant} ${m.key}`).toBe(m.state);
      for (const i of connect.items) if (i.state === "pending_setup") expect(panel.modules.find((m) => m.key === i.key)?.state, `${tenant} ${i.key}`).toBe("pending_setup");
    }
  });

  it("Quantum: WhatsApp AI y Campaigns pendientes, con «Gestionar» a su configuración", async () => {
    const { card, by } = await view(QUANTUM);
    expect(by("connect-whatsapp-ai")).toMatchObject({ state: "pending_setup", manageHref: "/admin/atencion-comercial/whatsapp-business" });
    expect(by("connect-campaigns")).toMatchObject({ state: "pending_setup", manageHref: "/admin/marketing/campanas" });
    for (const name of ["Elephant WhatsApp AI", "Elephant Campaigns"]) {
      expect(card(name), name).toContain(PENDING);
      expect(card(name), name).toContain(">Gestionar</a>");
      expect(card(name), name).not.toMatch(/Añadir|Solicitar información|29,00/);
    }
  });

  it("Quantum: con un solo componente, los paquetes NO constan como contratados", async () => {
    const { card, by, connect } = await view(QUANTUM);
    for (const [key, name, has] of [["connect-pack-marketing", "Paquete Marketing", "Elephant Campaigns"], ["connect-pack-communications", "Paquete Communications", "Elephant WhatsApp AI"]]) {
      expect(by(key).state, key).not.toBe("pending_setup");
      // Connect no distingue «en preparación» de «próximamente» en su estado (sí en la etiqueta)
      expect(connect.items.find((i) => i.key === key)?.state, key).toBe(by(key).state === "in_preparation" ? "coming_soon" : by(key).state);
      expect(card(name), name).not.toMatch(/Contratado|Gestionar|Añadir/);
      expect(card(name), name).toContain(`Ya tienes ${has}. Para ampliar a este paquete`);
    }
    expect(card("Paquete Marketing")).toContain("Solicitar información");
  });

  it("con todos sus componentes, el paquete sí es «Contratado» y ofrece «Gestionar»", async () => {
    const { card } = await view(FULL);
    expect(card("Paquete Marketing")).toContain(PENDING);
    expect(card("Paquete Marketing")).toContain(">Gestionar</a>");
    expect(card("Elephant People")).toContain(">Gestionar</a>");
    expect(card("Elephant People")).not.toContain("Añadir");
  });

  it("en una sesión de soporte no se ofrece contratar: el servidor veta la compra", async () => {
    const user = ctx.user as unknown as { loginMethod: string; supportGrantId?: string };
    Object.assign(user, { loginMethod: "support", supportGrantId: "g1" });
    try {
      const { connect, card } = await view(STANDARD);
      expect(connect.purchaseBlock).toBe("support");
      expect(connect.canPurchase).toBe(false);
      expect(card("Elephant People")).not.toContain("Añadir");
    } finally {
      user.loginMethod = "local";
      delete user.supportGrantId;
    }
  });

  it("sin contratar: «Añadir» con condiciones estándar; «Solicitar información» con condiciones personalizadas", async () => {
    const standard = await view(STANDARD);
    expect(standard.connect.purchaseBlock).toBeNull();
    for (const name of ["Elephant People", "Elephant Deals"]) {
      expect(standard.card(name), name).toContain("Añadir");
      expect(standard.card(name), name).not.toContain("Solicitar información");
    }
    // Contratación asistida (sin cobro): la misma acción que Elephant Connect
    expect(standard.card("Elephant Voice")).toContain("Contratar e iniciar implantación");
    const custom = await view(QUANTUM);
    expect(custom.connect.purchaseBlock).toBe("custom_terms");
    expect(custom.card("Elephant Voice")).toContain("Contratar e iniciar implantación");
    for (const name of ["Elephant People", "Elephant Deals"]) {
      expect(custom.card(name), name).toContain("Solicitar información");
      expect(custom.card(name), name).not.toContain("Añadir");
    }
    expect(custom.card("Elephant People")).toContain("condiciones personalizadas");
  });
});

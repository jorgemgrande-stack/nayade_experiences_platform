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

const screen = vi.hoisted(() => ({ catalog: undefined as unknown }));

vi.mock("./commerceClient", async (orig) => {
  const real = await orig<typeof import("./commerceClient")>();
  const monthly = { amountCents: 2900, currency: "EUR", taxIncluded: false, unit: null };
  const mod = (key: string, name: string, capabilities: string[], o: Record<string, unknown> = {}) => ({ key, name, family: "connect", kind: "module", metric: null, step: null, commercialStatus: "available", capabilities, monthly, purchasable: true, ...o });
  const items = [
    mod("connect-whatsapp-ai", "Elephant WhatsApp AI", ["whatsapp-ai"]),
    mod("connect-campaigns", "Elephant Campaigns", ["email-campaigns"], { commercialStatus: "on_request", purchasable: false }),
    mod("connect-people", "Elephant People", ["people-hr"]),
    mod("connect-deals", "Elephant Deals", ["deals-cap"]),
    mod("connect-pack-marketing", "Paquete Marketing", [], { family: "connect_bundle", commercialStatus: "on_request", purchasable: false }),
  ];
  const client: Partial<CommerceClient> = { catalog: async () => ({ purchasesEnabled: true, items }) };
  return { ...real, commerceClientFromEnv: () => client as CommerceClient };
});
vi.mock("./subscriptionDb", async (orig) => ({ ...(await orig<typeof import("./subscriptionDb")>()), countPanelUsers: async () => 1 }));
vi.mock("./supportContact", () => ({ resolveSupportContact: async () => ({ email: "ayuda@elephant.example" }) }));
vi.mock("@/lib/trpc", () => {
  const idle = () => ({ mutate: () => undefined, reset: () => undefined, isPending: false });
  return {
    trpc: {
      useUtils: () => ({}),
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
const TENANT = "empresa-connect";
const clock = Date.UTC(2026, 11, 13, 10);
const store = new MemoryCapabilityStore();
const env = { ...process.env };
type Panel = { modules: Array<{ key: string; state: string; purchasable: boolean; manageHref?: string }> };
let panel: Panel;

beforeAll(async () => {
  process.env.TENANT_MODE = "multi";
  configureCapabilityAccess(store, { now: () => clock, enforce: true, ttlMs: 0 });
  const grant = (capabilityId: string, status: "active" | "pending_setup") => ({ capabilityId, siteId: "", status, validUntil: null, source: "subscription:2" });
  await store.apply(TENANT, [
    ...capabilitiesOfTier("enterprise").map((c) => grant(c, "active")),
    grant("whatsapp-ai", "pending_setup"),
    grant("email-campaigns", "pending_setup"),
    grant("ads-manager", "pending_setup"),
    grant("seo-control", "pending_setup"),
    grant("geo-control", "pending_setup"),
    grant("people-hr", "active"),
  ], { actor: "test", reason: null, now: clock });
  panel = (await runWithTenant(TENANT, () => app.createCaller(ctx).subscription.catalog())) as unknown as Panel;
});
afterAll(() => {
  process.env = env;
  _resetCapabilityAccessForTests();
});

const by = (key: string) => panel.modules.find((m) => m.key === key)!;

describe("Módulos y ampliaciones frente a Elephant Connect", () => {
  it("pendiente, activo y no contratado: el mismo estado de licencia en las dos pantallas", async () => {
    const connect = await runWithTenant(TENANT, () => app.createCaller(ctx).connect.catalog());
    for (const m of panel.modules) expect(connect.items.find((i) => i.key === m.key)?.state, m.key).toBe(m.state);
    expect(by("connect-whatsapp-ai")).toMatchObject({ state: "pending_setup", purchasable: false });
    expect(by("connect-campaigns")).toMatchObject({ state: "pending_setup", purchasable: false });
    expect(by("connect-people")).toMatchObject({ state: "active", purchasable: false });
    expect(by("connect-deals")).toMatchObject({ state: "available", purchasable: true });
    expect(by("connect-deals").manageHref).toBeUndefined();
  });

  it("la pantalla: «Contratado · pendiente de configuración» y «Gestionar»; «Añadir» solo para lo que no tiene", async () => {
    screen.catalog = panel;
    const html = renderToStaticMarkup(React.createElement(Router, { ssrPath: "/admin/suscripcion/modulos" }, React.createElement(ModulesPage)));
    const cards = new Map(Array.from(html.matchAll(/<h3[^>]*>([^<]+)<\/h3>([\s\S]*?)(?=<h3|<\/section>|$)/g), (m) => [m[1], m[2]]));
    const card = (name: string) => {
      const c = cards.get(name);
      expect(c, `tarjeta ${name}`).toBeDefined();
      return c!;
    };
    for (const name of ["Elephant WhatsApp AI", "Elephant Campaigns", "Paquete Marketing"]) {
      expect(card(name), name).toContain("Contratado · pendiente de configuración");
      expect(card(name), name).toContain(">Gestionar</a>");
      expect(card(name), name).not.toMatch(/Añadir|Disponible|Implantación acompañada|29,00/);
    }
    expect(card("Elephant People")).toContain(">Gestionar</a>");
    expect(card("Elephant People")).not.toContain("Añadir");
    expect(card("Elephant Deals")).toContain("Añadir");
    expect(card("Elephant Deals")).not.toContain("Gestionar");
  });
});

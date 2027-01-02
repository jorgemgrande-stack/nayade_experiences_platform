/**
 * Navegación corporativa de Mi Big Elephant dentro del panel y corrección del plan en la empresa interna.
 *  - Lógica pura (shared/corporateNav.ts): módulos desde licencias reales, destinos del CRM en lista cerrada y permisos.
 *  - Barra: se pinta solo con contexto corporativo, con los enlaces permitidos y los módulos activos; el aspecto comercial
 *    no cambia (sin contexto no hay barra ni cambios en el menú).
 *  - Plan: «Licencia corporativa · Big Elephant» (es/de) en lugar de un plan; sin pruebas, límites ni ofertas de mejora.
 * Sin entorno DOM: render en servidor.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Router } from "wouter";

(globalThis as { React?: unknown }).React = React;

const m = vi.hoisted(() => ({ locale: "es" as "es" | "de" }));
vi.mock("@/i18n/I18nProvider", async () => {
  const { createTranslator, createFormatters } = await import("../shared/i18n/core");
  const { FLAT, loadLocale } = await import("../client/src/i18n/catalog");
  await loadLocale("de");
  return {
    useI18n: () => {
      const tr = createTranslator(m.locale, FLAT);
      return { locale: m.locale, t: tr.t, format: createFormatters(m.locale), setLocale: () => {} };
    },
  };
});

import { CorporateBarView, type CorporateCtx } from "../client/src/components/CorporateBar";
import { CorporateLicenseView } from "../client/src/components/admin/CorporateLicensePage";
import { navLabel } from "../shared/i18n/navLabels";
import { INTERNAL_MODULES } from "../shared/corporateNav";
import { ContractedBlock } from "../client/src/pages/admin/home/ContractedBlock";
import { contractedNextSteps, summarizeContracted, type ContractedOverview } from "../shared/inicioContratado";
import { buildSubscriptionOverview } from "./subscriptionOverview";
import { INTERNAL_MODULES, corporateNavSections, crmBase, crmLinks, crmTargetUrl, isCrmTarget, modulesWhere, navCapabilities } from "../shared/corporateNav";

const BACK = "https://crm.elephant.test/#/mi-big-elephant/espacio";
const ALL = ["modules.view", "usage.view"];
const h = React.createElement as (...a: any[]) => React.ReactElement;
const bar = (c: CorporateCtx, modules: any[], location: string) => h(CorporateBarView, { ctx: c, modules, location, onBack: () => undefined, onCrm: () => undefined });
const render = (node: React.ReactElement, path = "/admin") => renderToStaticMarkup(React.createElement(Router, { ssrPath: path }, node));
const mods = (...ids: string[]) => INTERNAL_MODULES.filter((x) => ids.includes(x.id));

describe("destinos del CRM: lista cerrada, validados y con permisos", () => {
  it("solo cuatro destinos conocidos; cualquier otro valor se rechaza", () => {
    expect(isCrmTarget("space")).toBe(true);
    for (const bad of ["https://evil.example", "../x", "", undefined, null, 3, "SPACE"]) expect(isCrmTarget(bad)).toBe(false);
  });
  it("la base del CRM se obtiene de la dirección de regreso (sin hash ni consulta)", () => {
    expect(crmBase("https://crm.elephant.test/app/?a=1#/x")).toBe("https://crm.elephant.test/app/");
    expect(crmBase("no es una url")).toBeNull();
  });
  it("cada destino cae en el CRM de regreso, nunca en otro origen", () => {
    expect(crmTargetUrl(BACK, "dashboard", [])).toBe("https://crm.elephant.test/#/dashboard");
    expect(crmTargetUrl(BACK, "space", ALL)).toBe("https://crm.elephant.test/#/mi-big-elephant/espacio");
    expect(crmTargetUrl(BACK, "connect", ALL)).toBe("https://crm.elephant.test/#/mi-big-elephant/connect");
    expect(crmTargetUrl(BACK, "resources", ALL)).toBe("https://crm.elephant.test/#/mi-big-elephant/recursos");
    for (const l of crmLinks(BACK, ALL)) expect(new URL(l.href).origin).toBe("https://crm.elephant.test");
  });
  it("respeta los permisos corporativos: sin usage.view no hay «Mis recursos»; sin modules.view, solo el Dashboard", () => {
    expect(crmLinks(BACK, ["modules.view"]).map((l) => l.target)).toEqual(["dashboard", "space", "connect"]);
    expect(crmLinks(BACK, ["usage.view"]).map((l) => l.target)).toEqual(["dashboard", "resources"]);
    expect(crmLinks(BACK, []).map((l) => l.target)).toEqual(["dashboard"]);
    expect(crmTargetUrl(BACK, "resources", ["modules.view"])).toBeNull();
  });
  it("del pase solo se conservan los permisos que usa la navegación (lista cerrada)", () => {
    expect(navCapabilities(["usage.view", "cost.authorize", "modules.view", "x", "usage.view"])).toEqual(["modules.view", "usage.view"]);
    expect(navCapabilities("modules.view")).toEqual([]);
    expect(navCapabilities(undefined)).toEqual([]);
  });
});

describe("módulos corporativos: salen de las licencias reales, no de un menú fijo", () => {
  it("solo aparecen los módulos con TODAS sus capacidades concedidas", () => {
    const has = (...caps: string[]) => (c: string) => caps.includes(c);
    expect(modulesWhere(has()).map((x) => x.id)).toEqual([]);
    expect(modulesWhere(has("cms-pages-forms")).map((x) => x.id)).toEqual([]); // Studio exige las dos
    expect(modulesWhere(has("cms-pages-forms", "cms-editor", "whatsapp-ai")).map((x) => x.id)).toEqual(["studio", "web-pages", "web-content", "web-brand", "whatsapp-ai"]);
  });
  it("revocar una licencia hace desaparecer el módulo", () => {
    expect(modulesWhere((c) => ["whatsapp-ai", "email-campaigns"].includes(c)).map((x) => x.id)).toEqual(["whatsapp-ai", "campaigns"]);
    expect(modulesWhere((c) => ["email-campaigns"].includes(c)).map((x) => x.id)).toEqual(["campaigns"]);
  });
});

const ctx = (o: Partial<CorporateCtx> = {}): CorporateCtx => ({ corporate: true, returnUrl: BACK, name: "Ana Pérez", licenseClass: "corporate_internal", links: crmLinks(BACK, ALL), ...o });
const noop = () => undefined;

describe("barra corporativa", () => {
  it("identifica a Big Elephant, lleva al CRM y enlaza los módulos activos con el actual marcado", () => {
    const html = render(bar(ctx(), mods("studio", "whatsapp-ai"), "/admin/studio"), "/admin/studio");
    expect(html).toContain("data-corporate-bar");
    expect(html).toContain("Big Elephant");
    for (const t of ["Dashboard del CRM", "Mi espacio", "Elephant Connect", "Mis recursos", "Volver al CRM"]) expect(html).toContain(t);
    expect(html).toContain('data-module="studio"');
    expect(html).toContain('data-module="whatsapp-ai"');
    expect(html).toMatch(/data-module="studio"[^>]*aria-current="page"|aria-current="page"[^>]*data-module="studio"/);
    expect(html).not.toMatch(/data-module="whatsapp-ai"[^>]*aria-current/);
    expect(html).toContain("Ana Pérez");
    expect(html).toContain('href="/admin/studio"'); // cambiar de módulo sin pasar por el CRM
    expect(html).toContain('href="https://crm.elephant.test/#/mi-big-elephant/connect"');
  });
  it("sin permiso de recursos no ofrece «Mis recursos»; sin módulos no pinta la lista de módulos", () => {
    const html = render(bar(ctx({ links: crmLinks(BACK, ["modules.view"]) }), [], "/admin"));
    expect(html).not.toContain("Mis recursos");
    expect(html).toContain("Mi espacio");
    expect(html).not.toContain("data-corporate-modules");
  });
  it("en alemán", () => {
    m.locale = "de";
    try {
      const html = render(bar(ctx(), mods("studio"), "/admin"));
      expect(html).toContain("CRM-Dashboard");
      expect(html).toContain("Meine Ressourcen");
      expect(html).toContain("Zurück zum CRM");
    } finally {
      m.locale = "es";
    }
  });
});

const overview = (o: Partial<ContractedOverview> = {}): ContractedOverview => ({
  licensing: "capabilities",
  plan: null,
  state: "active",
  trial: null,
  capabilities: [{ id: "cms-editor", group: "cms", status: "active" }],
  limits: [],
  ...o,
});
const blockProps = { overview: overview({ licenseClass: "corporate_internal" }), loading: false, error: false, onRetry: noop, facts: null, factsStatus: "ready" as const, onRetryFacts: noop, can: { invoices: false, catalog: false, web: true, clients: false }, contractHref: "/admin/suscripcion#planes", setupHref: "/admin/primeros-pasos" };

describe("plan: la empresa interna no figura bajo ningún plan comercial", () => {
  it("el resumen del servidor no lleva plan, prueba, límites ni enlace de mejora, aunque sus capacidades coincidan con las de un plan", () => {
    const now = Date.UTC(2026, 11, 15);
    const grants = ["cms-pages-forms", "cms-editor"].map((capabilityId) => ({ tenantId: "t", capabilityId, siteId: "", status: "active", validUntil: now + 86_400_000 * 10, source: "trial:x", updatedAt: now, updatedBy: "t" }));
    const comm = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: grants as never, now, upgradeUrl: "https://pricing.example/" });
    expect(comm.plan?.name).toBeTruthy(); // un cliente SÍ tiene plan y prueba
    expect(comm.trial).not.toBeNull();
    const internal = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: grants as never, now, upgradeUrl: "https://pricing.example/", licenseClass: "corporate_internal" });
    expect(internal.licenseClass).toBe("corporate_internal");
    expect(internal.plan).toBeNull();
    expect(internal.trial).toBeNull();
    expect(internal.limits).toEqual([]);
    expect(internal.upgradeUrl).toBeNull();
    expect(internal.state).toBe("active"); // sin prueba que vencer
    expect(internal.visible).toEqual(comm.visible); // las capacidades (y por tanto el menú) no cambian
  });
  it("un tenant comercial no cambia: ni marca de clase ni cambios en el resumen", () => {
    const now = Date.UTC(2026, 11, 15);
    const grants = [{ tenantId: "t", capabilityId: "cms-editor", siteId: "", status: "active", validUntil: null, source: "subscription:1", updatedAt: now, updatedBy: "t" }];
    const a = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: grants as never, now });
    const b = buildSubscriptionOverview({ mode: "multi", enforcing: true, grants: grants as never, now, licenseClass: null });
    expect(b).toEqual(a);
    expect("licenseClass" in a).toBe(false);
  });
  it("«Tu plan» pasa a «Licencia corporativa · Big Elephant» (es y de) y no aparece el plan", () => {
    const withPlan = { ...blockProps, overview: overview({ licenseClass: "corporate_internal", plan: { key: "essential", name: "Essential" } }) };
    const es = render(h(ContractedBlock, withPlan));
    expect(es).toContain("Licencia corporativa · Big Elephant");
    expect(es).not.toContain("Essential");
    expect(es).not.toContain("Tu plan");
    expect(es).not.toContain("Sin plan identificado");
    m.locale = "de";
    try {
      const de = render(h(ContractedBlock, withPlan));
      expect(de).toContain("Unternehmenslizenz · Big Elephant");
      expect(de).not.toContain("Essential");
    } finally {
      m.locale = "es";
    }
  });
  it("un cliente comercial sigue viendo su plan", () => {
    const html = render(h(ContractedBlock, { ...blockProps, overview: overview({ plan: { key: "essential", name: "Essential" } }) }));
    expect(html).toContain("Tu plan");
    expect(html).toContain("Essential");
    expect(html).not.toContain("Licencia corporativa");
  });
  it("nunca se propone contratar ni ampliar usuarios a una empresa corporativa; a un cliente en prueba sí", () => {
    const trial = { endsAt: Date.UTC(2026, 11, 20), daysLeft: 5 };
    const base = { facts: null, can: blockProps.can, contractHref: "/x", setupHref: "/y" };
    const corp = overview({ licenseClass: "corporate_internal", state: "trial", trial, limits: [{ metric: "users", included: 1, used: 1 }] });
    expect(contractedNextSteps({ ...base, overview: corp }).map((s) => s.id)).toEqual([]);
    expect(summarizeContracted(corp).corporate).toBe(true);
    const comm = overview({ state: "trial", trial, limits: [{ metric: "users", included: 1, used: 1 }] });
    expect(contractedNextSteps({ ...base, overview: comm }).map((s) => s.id)).toEqual(["contract", "users"]);
  });
  it("las pantallas comerciales se sustituyen por la licencia corporativa con sus módulos y el acceso a Connect", () => {
    const html = render(h(CorporateLicenseView, { modules: mods("studio"), connectHref: "https://crm.elephant.test/#/mi-big-elephant/connect" }));
    expect(html).toContain("Licencia corporativa · Big Elephant");
    expect(html).toContain("no está bajo ningún plan comercial");
    expect(html).toContain("Elephant Studio");
    expect(html).toContain('data-crm-target="connect"');
    expect(html).not.toMatch(/Ampliar|Contratar|renovaci[oó]n(?!es)/);
  });
});

describe("menú del panel", () => {
  const sections = [
    { id: "inicio", label: null as string | null, items: [{ key: "t-inicio", label: "Inicio" }] },
    { id: "suscripcion", label: "Suscripción", items: [{ key: "t-suscripcion", label: "Plan y uso" }, { key: "t-ampliar", label: "Amplía tu empresa" }] },
  ];
  it("en la empresa corporativa: «Amplía tu empresa» pasa a «Elephant Connect» y la suscripción a ser la licencia", () => {
    const out = corporateNavSections(sections, { sectionLabel: "Licencia corporativa", itemLabel: "Licencia corporativa" });
    expect(out[0]).toBe(sections[0]);
    expect(out[1].items).toEqual([{ key: "t-suscripcion", label: "Licencia corporativa" }, { key: "t-ampliar", label: "Elephant Connect" }]);
    expect(out[1].label).toBe("Licencia corporativa");
  });
  it("las empresas comerciales no pasan por esta función: el menú original queda intacto", () => {
    expect(sections[1].items).toHaveLength(2);
    expect(sections[1].label).toBe("Suscripción");
  });
});

describe("nombres de módulos de la licencia en alemán", () => {
  it("ningún módulo se queda en español (salvo nombres de producto)", () => {
    const sinTraducir = INTERNAL_MODULES.filter((m) => !/^(Elephant |WhatsApp|Copilot|Campaigns|Ads Manager|SEO Control|Blog$)/.test(m.label) && navLabel(m.label, "de") === m.label).map((m) => m.label);
    expect(sinTraducir).toEqual([]);
  });
});

/**
 * Inicio — bloque «Qué tienes contratado y próximos pasos» (instrucción #5). Se comprueba la derivación (solo datos
 * reales: sin suscripción, en prueba, vencida, rol limitado, cuota de usuarios) y que el componente se pinta con los
 * tres estados (carga, error, datos) en español y alemán, sin importes. Sin entorno DOM: render en servidor.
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

import { ContractedBlock, type ContractedBlockProps } from "../client/src/pages/admin/home/ContractedBlock";
import { contractedNextSteps, showContractedBlock, summarizeContracted, type ContractedOverview } from "../shared/inicioContratado";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 10, 28);
const caps = (rows: Array<[string, string, string]>) => rows.map(([id, group, status]) => ({ id, group, status }));
const overview = (o: Partial<ContractedOverview> = {}): ContractedOverview => ({
  licensing: "capabilities",
  plan: { key: "essential", name: "Elephant Core Essential" },
  state: "active",
  trial: null,
  capabilities: caps([["crm-contacts", "crm", "active"], ["crm-quotes", "crm", "active"], ["bill-invoices", "billing", "active"], ["shop-catalog", "ecommerce", "read_only"], ["old", "crm", "cancelled"]]),
  limits: [{ metric: "users", included: 3, used: 1 }, { metric: "sites", included: 1, used: null }],
  consultation: { available: true, until: null, endedAt: null },
  ...o,
});
const facts = { fiscal: true, products: 4, clients: 9, webEdited: true };
const all = { invoices: true, catalog: true, web: true, clients: true };
const base = { contractHref: "/admin/suscripcion#planes", setupHref: "/admin/primeros-pasos" };

describe("showContractedBlock: rol y modo", () => {
  it("solo administración con licencias por capacidad", () => {
    expect(showContractedBlock({ isAdmin: true, overview: overview() })).toBe(true);
    expect(showContractedBlock({ isAdmin: false, overview: overview() })).toBe(false);
    expect(showContractedBlock({ isAdmin: true, overview: overview({ licensing: "legacy" }) })).toBe(false);
    expect(showContractedBlock({ isAdmin: true, overview: undefined })).toBe(false);
  });
});

describe("summarizeContracted: solo lo que dice la suscripción", () => {
  it("cuenta módulos en vigor por área y excluye los cancelados", () => {
    const s = summarizeContracted(overview());
    expect(s.modules).toEqual({ total: 4, readOnly: 1, groups: [{ group: "crm", count: 2 }, { group: "billing", count: 1 }, { group: "ecommerce", count: 1 }] });
    expect(s.planName).toBe("Elephant Core Essential");
    expect(s.users).toEqual({ used: 1, included: 3 });
    expect(s.date).toBeNull(); // sin vencimiento conocido no se inventa ninguno
  });
  it("sin suscripción: sin plan, sin módulos, sin fecha", () => {
    const s = summarizeContracted(overview({ plan: null, state: "none", capabilities: [], limits: [] }));
    expect(s).toMatchObject({ planName: null, state: "none", date: null, users: null, modules: { total: 0, groups: [] } });
  });
  it("prueba en curso y prueba vencida llevan la fecha real", () => {
    const end = NOW + 5 * DAY;
    expect(summarizeContracted(overview({ state: "trial", trial: { endsAt: end, daysLeft: 5 } })).date).toEqual({ kind: "trial_ends", at: end });
    expect(summarizeContracted(overview({ state: "trial_expired", trial: { endsAt: NOW - DAY, daysLeft: 0 } })).date).toEqual({ kind: "trial_ended", at: NOW - DAY });
  });
  it("solo consulta con plazo enseña hasta cuándo; sin plazo, nada", () => {
    expect(summarizeContracted(overview({ state: "read_only", consultation: { available: true, until: NOW + 10 * DAY, endedAt: null } })).date).toEqual({ kind: "consult_until", at: NOW + 10 * DAY });
    expect(summarizeContracted(overview({ state: "read_only", consultation: { available: false, until: null, endedAt: NOW } })).date).toBeNull();
  });
  it("sin dato de uso o de tope no hay línea de usuarios", () => {
    expect(summarizeContracted(overview({ limits: [{ metric: "users", included: null, used: 2 }] })).users).toBeNull();
    expect(summarizeContracted(overview({ limits: [{ metric: "users", included: 3, used: null }] })).users).toBeNull();
  });
});

describe("contractedNextSteps: cada paso sale de un dato real", () => {
  it("todo en orden: ningún paso", () => {
    expect(contractedNextSteps({ overview: overview(), facts, can: all, ...base })).toEqual([]);
  });
  it("sin hechos del asistente (rol sin acceso o aún cargando) solo salen los de la suscripción", () => {
    const steps = contractedNextSteps({ overview: overview({ state: "trial", trial: { endsAt: NOW + 2 * DAY, daysLeft: 2 } }), facts: null, can: all, ...base });
    expect(steps.map((s) => s.id)).toEqual(["contract"]);
    expect(steps[0]).toMatchObject({ href: "/admin/suscripcion#planes", values: { days: 2 } });
  });
  it("en prueba, datos fiscales, producto, web y cliente vacíos: máximo tres, en orden de prioridad", () => {
    const steps = contractedNextSteps({
      overview: overview({ state: "trial", trial: { endsAt: NOW + 9 * DAY, daysLeft: 9 } }),
      facts: { fiscal: false, products: 0, clients: 0, webEdited: false },
      can: all,
      ...base,
    });
    expect(steps.map((s) => s.id)).toEqual(["contract", "fiscal", "product"]);
  });
  it("no propone lo que el plan no incluye o el rol no puede escribir", () => {
    const steps = contractedNextSteps({ overview: overview(), facts: { fiscal: false, products: 0, clients: 0, webEdited: false }, can: { invoices: false, catalog: false, web: true, clients: false }, ...base });
    expect(steps.map((s) => s.id)).toEqual(["web"]);
  });
  it("cuota de usuarios agotada: paso con el uso real; con margen, nada", () => {
    const full = contractedNextSteps({ overview: overview({ limits: [{ metric: "users", included: 3, used: 3 }] }), facts, can: all, ...base });
    expect(full).toEqual([{ id: "users", href: "/admin/suscripcion", values: { used: 3, included: 3 } }]);
    expect(contractedNextSteps({ overview: overview({ limits: [{ metric: "users", included: 3, used: 2 }] }), facts, can: all, ...base })).toEqual([]);
  });
  it("prueba vencida o solo consulta: no ofrece pasos de «contratar» propios (lo explica el aviso de recuperación)", () => {
    const ids = (o: Partial<ContractedOverview>) => contractedNextSteps({ overview: overview(o), facts, can: all, ...base }).map((s) => s.id);
    expect(ids({ state: "trial_expired", trial: { endsAt: NOW - DAY, daysLeft: 0 } })).toEqual([]);
    expect(ids({ state: "read_only" })).toEqual([]);
  });
});

const props = (o: Partial<ContractedBlockProps> = {}): ContractedBlockProps => ({
  overview: overview(),
  loading: false,
  error: false,
  onRetry: () => {},
  facts,
  factsStatus: "ready",
  onRetryFacts: () => {},
  can: all,
  ...base,
  ...o,
});
const render = (p: ContractedBlockProps, locale: "es" | "de" = "es") => {
  m.locale = locale;
  return renderToStaticMarkup(React.createElement(Router, { ssrPath: "/admin" }, React.createElement(ContractedBlock, p)));
};

describe("ContractedBlock", () => {
  it("con datos: plan, estado, módulos por área y paso real; sin importes", () => {
    const html = render(props({ overview: overview({ state: "trial", trial: { endsAt: NOW + 3 * DAY, daysLeft: 3 } }), facts: { ...facts, products: 0 } }));
    expect(html).toContain("Qué tienes contratado y próximos pasos");
    expect(html).toContain("Elephant Core Essential");
    expect(html).toContain("En prueba");
    expect(html).toContain("La prueba termina el 1 de diciembre de 2026");
    expect(html).toContain("4 módulos");
    expect(html).toContain("1 solo en consulta");
    expect(html).toContain("Usuarios: 1 de 3");
    expect(html).toContain("Contrata antes de que termine la prueba");
    expect(html).toContain("Crea tu primer producto");
    expect(html).toContain('href="/admin/productos/experiencias?nuevo=1"');
    expect(html).not.toMatch(/€|EUR|\$\s?\d/);
  });
  it("en alemán, en tono informal (du) y con las mismas fechas reales", () => {
    const html = render(props({ overview: overview({ state: "trial", trial: { endsAt: NOW + 3 * DAY, daysLeft: 3 } }), facts: { ...facts, fiscal: false } }), "de");
    expect(html).toContain("Das hast du gebucht und deine nächsten Schritte");
    expect(html).toContain("In der Testphase");
    expect(html).toContain("Die Testphase endet am 1. Dezember 2026");
    expect(html).toContain("Steuerdaten vervollständigen");
    expect(html).not.toContain("Sie ");
  });
  it("sin pasos pendientes dice que no hay pasos; sin módulos lo dice", () => {
    expect(render(props())).toContain("No hay pasos pendientes con lo que tienes contratado.");
    expect(render(props({ overview: overview({ capabilities: [] }) }))).toContain("Todavía no hay módulos en vigor.");
  });
  it("sin suscripción identificada no inventa plan", () => {
    const html = render(props({ overview: overview({ plan: null, state: "none", capabilities: [], limits: [] }) }));
    expect(html).toContain("Sin plan identificado");
    expect(html).toContain("Sin suscripción");
  });
  it("carga y error: estados propios con accesibilidad", () => {
    expect(render(props({ loading: true, overview: undefined }))).toContain('aria-busy="true"');
    const err = render(props({ error: true, overview: undefined }));
    expect(err).toContain('role="alert"');
    expect(err).toContain("No se ha podido cargar tu suscripción");
    expect(err).toContain("Reintentar");
  });
  it("hechos del asistente cargando o con error: no inventa pasos, lo dice", () => {
    expect(render(props({ facts: null, factsStatus: "loading" }))).toContain('aria-busy="true"');
    expect(render(props({ facts: null, factsStatus: "error" }))).toContain("No se han podido calcular los próximos pasos");
  });
  it("sin scroll horizontal: textos que rompen línea y rejilla sin anchos fijos", () => {
    const html = render(props());
    expect(html).toContain("break-words");
    expect(html).toContain("md:grid-cols-3");
    expect(html).not.toMatch(/\bw-\[\d+px\]|min-w-\[\d{3,}/);
  });
});

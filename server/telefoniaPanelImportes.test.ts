// @vitest-environment node
/**
 * COM-01: tras «Actualizar», el panel de telefonía caía entero. Las llamadas de centralita que no casan con su fila de coste se
 * guardaban con moneda vacía y `Intl.NumberFormat` lanza con ella. Datos sintéticos con la forma que entrega Zadarma.
 */
import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import esA from "../shared/i18n/locales/es/telefoniaA";
import { HttpZadarmaClient, type ZadarmaFetch } from "./zadarma/client";
import { summarizeUsage } from "./zadarma/onboarding";
import { createFormatters } from "../shared/i18n/core";

const state = vi.hoisted(() => ({ panel: undefined as unknown }));
vi.mock("@/i18n/I18nProvider", () => ({
  useI18n: () => ({
    t: (key: string, p?: Record<string, unknown>) => {
      const text = key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], { telefoniaA: esA }) as string | undefined;
      return (text ?? `??${key}`).replace(/\{(\w+)\}/g, (_m, k) => String(p?.[k] ?? ""));
    },
    format: {},
  }),
}));
vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));
vi.mock("@/components/AdminLayout", () => ({ default: ({ children }: { children: ReactNode }) => createElement("div", null, children) }));
vi.mock("@/components/admin/PanelUi", () => ({ PanelPageHeader: () => null, StatusBadge: ({ children }: { children: ReactNode }) => createElement("span", null, children) }));
vi.mock("@/components/admin/PanelStates", () => ({ PanelError: () => null, PanelLoading: () => null, toastError: () => undefined }));
vi.mock("@/components/admin/ConfirmHost", () => ({ confirmAction: async () => false }));
vi.mock("sonner", () => ({ toast: { success: () => undefined } }));
vi.mock("@/lib/trpc", () => {
  const proxy = new Proxy({}, {
    get: (_t, name) => new Proxy({}, {
      get: (_t2, p) => p === "useMutation" ? () => ({ mutate: () => undefined, isPending: false })
        : () => (name === "panel" ? { isLoading: false, isError: false, data: state.panel, error: null } : { isLoading: true }),
    }),
  });
  return { trpc: { zadarma: proxy, useUtils: () => ({ zadarma: proxy }) } };
});

const client = (general: unknown[], pbx: unknown[]) => {
  const fetch: ZadarmaFetch = async (url) => ({ status: 200, text: async () => JSON.stringify({ status: "success", stats: url.includes("/statistics/pbx/") ? pbx : general }) });
  return new HttpZadarmaClient({ credentials: { userKey: "k".repeat(16), userSecret: "s".repeat(16) }, fetch });
};
const FROM = new Date("2026-12-01T00:00:00Z");
const TO = new Date("2026-12-31T00:00:00Z");
const general = [{ id: "g1", callstart: "2026-12-30 10:00:03", to: "34600000001", billseconds: 60, billcost: 3.4, currency: "EUR", disposition: "answered" }];
const pbx = [
  // Mismo destino, otra hora de inicio: no casa con la fila de coste.
  { call_id: "p1", callstart: "2026-12-30 10:00:00", clid: "100", destination: "34600000001", seconds: 60, disposition: "answered" },
  { call_id: "p2", callstart: "", clid: "34600000002", destination: "101", seconds: 0, disposition: "no answer" },
];

const panel = (usage: unknown, extra: Record<string, unknown> = {}) => ({
  mode: "live", connection: { state: "active", connected: true }, balance: { amount: 97, currency: "EUR", threshold: null, low: false, status: "ok" },
  syncedAt: "2026-12-31T08:00:00.000Z", tariff: { status: "ok", value: { name: "Tarifa", monthlyFee: 0, currency: "", activeUntil: null } },
  usage: { status: "ok", value: usage }, sms: null, numbers: [], pbx: null, incidents: [], licences: [], ...extra,
});

describe("COM-01: importes y fechas que el proveedor no entrega", { timeout: 60_000 }, () => {
  it("el total del mes sale de los importes informados aunque no casen con la centralita", async () => {
    const usage = summarizeUsage(await client(general, pbx).statistics(FROM, TO), FROM, TO);
    expect(usage.cost).toEqual([{ currency: "EUR", amount: 3.4 }]);
    expect(usage.unpriced).toBe(0);
  });
  it("sin importe alguno no se inventa un cero: se cuenta como no informado", async () => {
    const usage = summarizeUsage(await client([], pbx).statistics(FROM, TO), FROM, TO);
    expect(usage.cost).toEqual([]);
    expect(usage.unpriced).toBe(2);
  });
  it("el panel se pinta con la copia ya guardada (moneda vacía y fecha ilegible)", async () => {
    const { default: TelefoniaPanel } = await import("../client/src/pages/admin/telefonia/TelefoniaPanel");
    const call = { id: "p2", startedAt: "0000-00-00 00:00:00", direction: "in", seconds: 0, cost: 0, currency: "", disposition: "missed", from: "a", to: "101" };
    state.panel = panel({ from: "", to: "", inbound: 1, outbound: 0, missed: 1, seconds: 0, cost: [{ currency: "", amount: 0 }], recent: [call] });
    const html = renderToStaticMarkup(createElement(TelefoniaPanel));
    expect(html).toContain("Importe no informado");
    expect(html).toContain("0000-00-00");
  });
  it("con importes parciales avisa de que el total puede ser mayor", async () => {
    const { default: TelefoniaPanel } = await import("../client/src/pages/admin/telefonia/TelefoniaPanel");
    state.panel = panel({ from: "", to: "", inbound: 0, outbound: 1, missed: 0, seconds: 60, cost: [{ currency: "EUR", amount: 3.4 }], unpriced: 2, recent: [] });
    expect(renderToStaticMarkup(createElement(TelefoniaPanel))).toContain("el total puede ser mayor");
  });
  it("el formateador común tampoco lanza con una moneda vacía", () => {
    expect(() => createFormatters("es").currency(3.4, "")).not.toThrow();
  });
});

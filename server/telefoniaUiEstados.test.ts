// @vitest-environment node
/**
 * Pruebas de render de los estados de la pantalla de Telefonía: sin acceso por cada causa (solo «plan» ofrece comprar),
 * y tarjetas que ya no desaparecen en silencio. Render de servidor (react-dom/server) con tRPC e i18n simulados.
 */
import { describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import esA from "../shared/i18n/locales/es/telefoniaA";
import deA from "../shared/i18n/locales/de/telefoniaA";
import esAuth from "../shared/i18n/locales/es/telefoniaAuth";
import deAuth from "../shared/i18n/locales/de/telefoniaAuth";

const state = vi.hoisted(() => ({ locale: "es", q: { isLoading: false, isError: false, data: undefined as unknown, error: null as unknown } }));
const dict = (): Record<string, unknown> => ({ telefoniaA: state.locale === "es" ? esA : deA, telefoniaAuth: state.locale === "es" ? esAuth : deAuth });

vi.mock("@/i18n/I18nProvider", () => ({
  useI18n: () => ({
    t: (key: string) => key.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], dict()) as string ?? `??${key}`,
    format: {},
  }),
}));
vi.mock("wouter", () => ({ Link: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));
vi.mock("@/components/admin/PanelStates", () => ({
  PanelEmpty: ({ title, description, children }: { title: string; description: string; children?: ReactNode }) => createElement("div", { "data-empty": true }, createElement("h3", null, title), createElement("p", null, description), children),
  PanelError: () => null, PanelLoading: () => null, toastError: () => undefined,
}));
vi.mock("@/lib/trpc", () => {
  const hook = () => state.q;
  const mut = () => ({ mutate: () => undefined, isPending: false });
  const proxy = new Proxy({}, { get: () => new Proxy({}, { get: (_t, p) => (p === "useMutation" ? mut : p === "invalidate" ? () => undefined : hook) }) });
  return { trpc: { zadarma: proxy, useUtils: () => ({ zadarma: proxy }) } };
});
vi.mock("@/components/admin/ConfirmHost", () => ({ confirmAction: async () => false }));
vi.mock("sonner", () => ({ toast: { success: () => undefined } }));

const forbidden = (message: string) => ({ data: { code: "FORBIDDEN" }, message });
// Mensajes reales del servidor (server/zadarma/router.ts, runtime.ts, _core/trpc.ts)
const OFF = forbidden("La telefonía no está disponible en esta instalación.");
const PLAN = forbidden("No está incluido en tu plan.");
const ROLE = forbidden("No tienes permiso para realizar esta acción (10002)");

describe("causa del FORBIDDEN", async () => {
  const { forbiddenCause } = await import("../client/src/pages/admin/telefonia/forbidden");
  it("distingue instalación apagada, plan y rol con tres errores sintéticos", () => {
    expect(forbiddenCause(OFF)).toBe("off");
    expect(forbiddenCause(PLAN)).toBe("plan");
    expect(forbiddenCause(ROLE)).toBe("role");
  });
  it("lo desconocido y los errores no FORBIDDEN no ofrecen compra", () => {
    expect(forbiddenCause(forbidden("Algo raro"))).toBe("unknown");
    expect(forbiddenCause(forbidden("No se pudo comprobar la licencia."))).toBe("checkFailed");
    expect(forbiddenCause(forbidden("Elephant SMS aún no está abierto: su producto comercial está pendiente de decisión."))).toBe("notOpen");
    expect(forbiddenCause({ data: { code: "INTERNAL_SERVER_ERROR" }, message: "plan" })).toBeNull();
    expect(forbiddenCause(null)).toBeNull();
  });
});

describe("estado sin acceso", async () => {
  const { ForbiddenState } = await import("../client/src/pages/admin/telefonia/ForbiddenState");
  const { forbiddenCause } = await import("../client/src/pages/admin/telefonia/forbidden");
  const html = (e: unknown, locale = "es") => { state.locale = locale; return renderToStaticMarkup(createElement(ForbiddenState, { cause: forbiddenCause(e)! })); };
  it("plan: explica y ofrece planes", () => { const h = html(PLAN); expect(h).toContain("no incluye Telefonía"); expect(h).toContain("Ver planes y ampliaciones"); expect(h).toContain("<a "); });
  it("instalación apagada: sin enlace a planes", () => { const h = html(OFF); expect(h).toContain("no está activada"); expect(h).not.toContain("<a "); });
  it("rol: pide acceso a un administrador, sin enlace a planes", () => { const h = html(ROLE); expect(h).toContain("administrador"); expect(h).not.toContain("<a "); });
  it("alemán: mismas reglas", () => { expect(html(PLAN, "de")).toContain("Tarife und Erweiterungen"); expect(html(ROLE, "de")).not.toContain("<a "); });
});

describe("tarjetas que ya no se ocultan en silencio", async () => {
  const { UsageReviewLink, Diagnosis } = await import("../client/src/pages/admin/telefonia/TelefoniaPanel");
  const { PbxAuthorizationCard } = await import("../client/src/pages/admin/telefonia/PbxAuthorizationCard");
  const set = (q: Partial<typeof state.q>) => { state.locale = "es"; state.q = { isLoading: false, isError: false, data: undefined, error: null, ...q }; };
  it("error genérico: mensaje visible", () => {
    set({ isError: true, error: { data: { code: "INTERNAL_SERVER_ERROR" }, message: "x" } });
    expect(renderToStaticMarkup(createElement(UsageReviewLink))).toContain("No se pudo comprobar");
    expect(renderToStaticMarkup(createElement(Diagnosis))).toContain("No se pudo cargar el diagnóstico");
    expect(renderToStaticMarkup(createElement(PbxAuthorizationCard))).toContain("pbx-authorization-error");
  });
  it("sin acceso (FORBIDDEN): la tarjeta no aplica y no estorba", () => {
    set({ isError: true, error: PLAN });
    expect(renderToStaticMarkup(createElement(UsageReviewLink))).toBe("");
    expect(renderToStaticMarkup(createElement(Diagnosis))).toBe("");
  });
  it("cargando: nada", () => { set({ isLoading: true }); expect(renderToStaticMarkup(createElement(UsageReviewLink))).toBe(""); });
});

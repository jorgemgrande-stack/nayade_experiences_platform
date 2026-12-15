import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ notices: [] as Array<{ title: string }> }));
vi.mock("./adapters/notification", () => ({ notifyOwner: async (n: { title: string }) => (h.notices.push(n), true) }));

import { aiCreditsFor, planAiCredits } from "../shared/aiCredits";
import { isAiExhausted, warnAiCredits, withAiCreditPlan } from "./ai/credits";
import { DEFAULT_QUOTAS } from "./_core/erm/quota";
import { QuotaExceededError } from "./_core/erm/types";

const grant = (capabilityId: string, o: { status?: string; validUntil?: number | null } = {}) => ({ capabilityId, status: o.status ?? "active", validUntil: o.validUntil ?? null }) as any;
const status = (used: number, limit: number | null = 500) => ({ source: "platform" as const, used, limit, resetsAt: "2027-01-01T00:00:00.000Z" });

afterEach(() => (h.notices.length = 0));

describe("Elephant IA: créditos", () => {
  it("un crédito es una respuesta corriente; la larga cuesta más y ninguna menos de 1", () => {
    expect(aiCreditsFor(3000, 150)).toBe(1);
    expect(aiCreditsFor(0, 0)).toBe(1);
    expect(aiCreditsFor(12_000, 400)).toBe(3);
  });

  it("toda empresa tiene 500 incluidos", () => {
    expect(DEFAULT_QUOTAS.find((q) => q.metric === "ai.credits")).toMatchObject({ period: "month", limit: 500, enforcement: "hard" });
  });

  it("manda el tramo mayor vigente; lo cancelado o caducado no cuenta", () => {
    expect(planAiCredits([grant("whatsapp-ai")], 10)).toBeNull();
    expect(planAiCredits([grant("ai-credits-3000"), grant("ai-credits-10000")], 10)).toBe(10_000);
    expect(planAiCredits([grant("ai-credits-3000", { status: "cancelled" }), grant("ai-credits-10000", { validUntil: 5 })], 10)).toBeNull();
  });

  it("el tramo sube créditos y topes de tokens; un límite propio de la empresa gana", async () => {
    const own = { tenantId: "t1", metric: "ai.credits", period: "month" as const, limit: 50, enforcement: "hard" as const };
    const grants = { list: async () => [grant("ai-credits-3000")] };
    const plan = await withAiCreditPlan({ listQuotas: async () => [] }, grants).listQuotas("t1");
    expect(plan.find((q) => q.metric === "ai.credits")!.limit).toBe(3000);
    expect(plan.find((q) => q.metric === "llm.tokens.input")!.limit).toBe(24_000_000);
    const limited = await withAiCreditPlan({ listQuotas: async () => [own] }, grants).listQuotas("t1");
    expect(limited.filter((q) => q.metric === "ai.credits")).toEqual([own]);
  });

  it("si las licencias no se pueden leer, quedan los valores de plataforma", async () => {
    const r = withAiCreditPlan({ listQuotas: async () => [] }, { list: async () => Promise.reject(new Error("caído")) });
    await expect(r.listQuotas("t1")).resolves.toEqual([]);
  });

  it("avisa una vez al cruzar el 80 % y otra al agotar", () => {
    warnAiCredits(status(398), 1);
    expect(h.notices).toHaveLength(0);
    warnAiCredits(status(399), 2);
    warnAiCredits(status(401), 2);
    warnAiCredits(status(499), 1);
    warnAiCredits(status(500), 1);
    expect(h.notices.map((n) => n.title)).toEqual(["Elephant IA: has usado el 80 % de tus créditos", "Elephant IA: créditos agotados"]);
  });

  it("reconoce la bolsa agotada", () => {
    const d = { allowed: false, reason: "exceeded" as const, metric: "ai.credits" };
    expect(isAiExhausted(new QuotaExceededError("ai.credits", d))).toBe(true);
    expect(isAiExhausted(new QuotaExceededError("email.sent", d))).toBe(false);
    expect(isAiExhausted(new Error("x"))).toBe(false);
  });
});

import { AI_TIERS } from "../shared/aiCredits";
import { tierReplacesOf, twoOfOneFamily } from "../shared/productTiers";
import { elephantIaItems } from "./catalog/review20261215elephantIa";
import { capabilitiesOf } from "./licensing/service";

describe("Elephant IA: tramos", () => {
  it("precios aprobados y venta cerrada de salida", () => {
    expect(AI_TIERS.map((t) => [t.credits, t.monthlyCents])).toEqual([[3000, 1900], [10_000, 4900], [30_000, 9900]]);
    expect(elephantIaItems().map((i) => i.draft.catalog.commercialStatus)).toEqual(Array(5).fill("coming_soon"));
  });

  it("un tramo sustituye a la ficha y a los inferiores; no se compran dos de la misma familia", () => {
    expect(tierReplacesOf("connect-ai-3000")).toEqual([]);
    expect(tierReplacesOf("connect-ai-30000")).toEqual(["connect-ai", "connect-ai-3000", "connect-ai-10000"]);
    expect(twoOfOneFamily(["connect-ai-3000", "connect-ai-10000"])).toBe(true);
    expect(twoOfOneFamily(["connect-ai-3000", "connect-academy-50"])).toBe(false);
  });

  it("la licencia del tramo lleva la marca de créditos", () => {
    const p = { key: "connect-ai-3000", capabilities: ["ai-plus"], inherits: null, bundleOf: [] } as any;
    expect(Array.from(capabilitiesOf(p, new Map()))).toEqual(["ai-plus", "ai-credits-3000"]);
  });
});

import { testProvider } from "./_core/credentials/testers";

describe("Elephant IA: clave propia", () => {
  it("se comprueba con una consulta de solo lectura a OpenAI, con la clave en la cabecera", async () => {
    const calls: Array<[string, any]> = [];
    const r = await testProvider("ai", { apiKey: "sk-prueba-0000" }, (async (url: string, o: any) => (calls.push([url, o]), { ok: true, status: 200, json: async () => ({}), text: async () => "" })) as any);
    expect(r.ok).toBe(true);
    expect(calls[0][0]).toBe("https://api.openai.com/v1/models");
    expect(calls[0][1].headers.Authorization).toBe("Bearer sk-prueba-0000");
  });
});

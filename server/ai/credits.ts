/**
 * Créditos de IA en el Core: cupo (cuota `ai.credits` del Resource Manager), consumo y avisos. Ver shared/aiCredits.ts.
 */
import { AI_EXHAUSTED_MESSAGE, planAiCredits, type AiCreditStatus } from "../../shared/aiCredits";
import { notifyOwner } from "../adapters/notification";
import { getErm } from "../_core/erm/runtime";
import type { Quota, QuotaPolicyReader } from "../_core/erm/types";
import type { CapabilityReader } from "../_core/capabilities/store";
import { Metrics } from "../_core/metering";
import { opsLog } from "../_core/ops/log";
import { getTenantId, getTenantMode } from "../_core/tenant";
import { licensedAiProvider } from "./own";

/** Topes de tokens que acompañan a un tramo, para que nunca corten antes que los créditos. */
const TOKENS_PER_CREDIT = { input: 8000, output: 2000 };

/**
 * El tramo de Elephant IA contratado fija el cupo de créditos (y sube los topes de tokens). Un límite propio puesto
 * desde el plano de control gana siempre. Si las licencias no se pueden leer, quedan los valores de plataforma.
 */
export function withAiCreditPlan(reader: QuotaPolicyReader, grants: Pick<CapabilityReader, "list">, now: () => number = Date.now): QuotaPolicyReader {
  return {
    async listQuotas(tenantId: string): Promise<Quota[]> {
      const own = await reader.listQuotas(tenantId);
      let credits: number | null;
      try {
        credits = planAiCredits(await grants.list(tenantId), now());
      } catch (e) {
        opsLog("warn", "AiCredits", "grants_unavailable", { error: e instanceof Error ? e.name : "error" });
        return own;
      }
      if (credits === null) return own;
      const plan: Array<[string, number]> = [
        [Metrics.AI_CREDITS, credits],
        [Metrics.LLM_TOKENS_INPUT, credits * TOKENS_PER_CREDIT.input],
        [Metrics.LLM_TOKENS_OUTPUT, credits * TOKENS_PER_CREDIT.output],
      ];
      const extra = plan.filter(([metric]) => !own.some((q) => q.metric === metric && q.period === "month"));
      return [...own, ...extra.map(([metric, limit]) => ({ tenantId, metric, period: "month" as const, limit, enforcement: "hard" as const }))];
    },
  };
}

const nextMonth = (now: number) => {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString();
};

/** Consumo del mes de la empresa en curso; null si no hay nada que medir (una sola empresa o sin Resource Manager). */
export async function aiCreditStatus(now: number = Date.now()): Promise<AiCreditStatus | null> {
  if (getTenantMode() !== "multi") return null;
  if ((await licensedAiProvider())?.source === "tenant") return { source: "own", used: 0, limit: null, resetsAt: nextMonth(now) };
  try {
    const erm = getErm();
    if (!erm) return null;
    const tenantId = getTenantId();
    const quota = (await erm.engine.quotasFor(tenantId)).find((q) => q.metric === Metrics.AI_CREDITS && q.period === "month");
    const { used } = await erm.engine.usage(tenantId, Metrics.AI_CREDITS, "month");
    return { source: "platform", used: Math.ceil(used), limit: quota?.limit ?? null, resetsAt: nextMonth(now) };
  } catch (e) {
    opsLog("warn", "AiCredits", "status_unavailable", { error: e instanceof Error ? e.name : "error" });
    return null;
  }
}

/** Aviso al administrador, una vez, al cruzar el 80 % y al agotar la bolsa. Nunca lanza. */
export function warnAiCredits(before: AiCreditStatus | null, spent: number): void {
  if (!before || before.limit === null || before.limit <= 0) return;
  const after = before.used + spent;
  const crossed = (n: number) => before.used < n && after >= n;
  const exhausted = crossed(before.limit);
  if (!exhausted && !crossed(Math.ceil(before.limit * 0.8))) return;
  void notifyOwner({
    title: exhausted ? "Elephant IA: créditos agotados" : "Elephant IA: has usado el 80 % de tus créditos",
    content: exhausted
      ? `${AI_EXHAUSTED_MESSAGE}\nPara seguir ahora, amplía en «Suscripción › Módulos».`
      : `Llevas ${after} de ${before.limit} créditos de IA de este mes. Cuando se agoten, la IA dejará de responder hasta el día 1; para evitarlo, amplía en «Suscripción › Módulos».`,
  }).catch((e) => opsLog("warn", "AiCredits", "notice_failed", { error: e instanceof Error ? e.name : "error" }));
}

/** ¿El error es la bolsa de créditos (o sus topes de tokens) agotada? */
export const isAiExhausted = (e: unknown): boolean =>
  (e as { name?: string })?.name === "QuotaExceededError" && /^(ai\.credits|llm\.tokens\.)/.test((e as { metric?: string }).metric ?? "");

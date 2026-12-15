/**
 * Montaje de las alertas de «Mis recursos»: preferencias en el servidor, registro de alertas avisadas, correo (simulado
 * salvo configuración expresa) y servicio de evaluación sobre el sistema de alertas administrativas existente.
 * Lo usan el plano de control (rutas y tarea periódica) y la pila de pruebas, para que ambos monten exactamente lo mismo.
 */
import type mysql from "mysql2/promise";
import type { CostModel } from "../_core/erm/costs";
import type { DefaultQuota } from "../_core/erm/quota";
import type { Quota, UsageStore } from "../_core/erm/types";
import type { BudgetStore } from "./budgets";
import { effectiveCapabilities, type CapabilityStore } from "./capabilities";
import { MysqlClaimStore, ResourceAlertService, type ResourceAlertDeps } from "./resourceAlerts";
import { MysqlOutboxStore, ResourceEmailChannel, emailModeFromEnv, type EmailTransport } from "./resourceEmail";
import { MysqlPrefsStore } from "./resourcePrefs";
import { resourcesProvider } from "./resources";
import type { CorporateServices } from "./api";

export function buildInternalAlerts(o: {
  pool: mysql.Pool;
  env: NodeJS.ProcessEnv;
  usage?: Pick<UsageStore, "list" | "sum">;
  quotas: { listQuotas(tenantId: string): Promise<Quota[]> };
  quotaDefaults: DefaultQuota[];
  budgets?: BudgetStore;
  caps?: CapabilityStore;
  operators?: { list(): Promise<Array<{ id: number; displayName: string; email: string | null; role: string; status?: string }>> };
  costModel: () => Promise<CostModel>;
  allTenantIds: () => Promise<string[]>;
  company: (tenantId: string) => Promise<string | null>;
  raise?: ResourceAlertDeps["raise"];
  /** Transporte de correo real: hoy el plano de control no inyecta ninguno, así que ni siquiera `live` envía. */
  transport?: EmailTransport | null;
  /** Fuerza el modo (solo pruebas). */
  mode?: "off" | "simulated" | "live";
}): CorporateServices["alerts"] | undefined {
  if (!o.usage || !o.budgets || !o.caps || !o.operators) return undefined;
  const { mode, downgraded } = o.mode ? { mode: o.mode, downgraded: false } : emailModeFromEnv(o.env);
  const prefs = new MysqlPrefsStore(o.pool);
  const claims = new MysqlClaimStore(o.pool);
  const outbox = new MysqlOutboxStore(o.pool);
  const channel = new ResourceEmailChannel({ mode, outbox, transport: o.transport ?? null });
  const operators = o.operators;
  const caps = o.caps;
  const service = new ResourceAlertService({
    prefs,
    claims,
    channel,
    resources: resourcesProvider({ usage: o.usage, quotas: o.quotas, quotaDefaults: o.quotaDefaults, budgets: o.budgets, costModel: o.costModel, allTenantIds: o.allTenantIds, thresholds: (id) => prefs.getTenant(id) }),
    operators: async () =>
      Promise.all(
        (await operators.list()).map(async (p) => ({ id: p.id, displayName: p.displayName, email: p.email, eligible: (p.status === undefined || p.status === "active") && effectiveCapabilities(p.role, await caps.get(p.id)).has("usage.view") })),
      ),
    company: o.company,
    raise: o.raise,
  });
  return { prefs, claims, outbox, service, channel, emailDowngraded: downgraded };
}

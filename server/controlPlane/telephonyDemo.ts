/**
 * Recorrido LOCAL de la administración central de telefonía con datos FICTICIOS y todo en memoria (sin bases de datos, sin red,
 * sin proveedor). Para ver y capturar las pantallas del CRM. No se puede arrancar en un despliegue.
 *
 *   pnpm exec tsx server/controlPlane/telephonyDemo.ts
 *
 * Opcionales: CP_DEMO_PORT (4112), CP_DEMO_ORIGIN (http://localhost:5173), CP_DEMO_PASSWORD (si falta, se genera y se imprime).
 */
import crypto from "node:crypto";
import { createControlPlaneApp } from "./api";
import { OperatorAuthService, generatePassword } from "./operatorAuth";
import { MemoryOperatorStore } from "./operatorStore";
import { MemoryTenantRegistryStore } from "../_core/tenantRegistry/memoryStore";
import { TenantRegistryService, type Actor } from "../_core/tenantRegistry/service";
import { keyringFromEnv } from "../_core/tenantRegistry/crypto";
import { MemoryTelephonyStore } from "./telephonyStore";
import { MemoryUsageStore, hourOf } from "../_core/erm/usage";
import type { TenantTelephony } from "./telephonyCompanies";

const DAY = 86_400_000;
const none: TenantTelephony = { installed: true, mode: null, linkState: "none", confirmation: null, lastSyncAt: null, numbers: [], assignments: [], orders: [], documents: [] };

/** Empresas inventadas: cada una enseña una situación distinta. */
export const DEMO_COMPANIES: Array<{ id: string; name: string; probe: TenantTelephony | "unavailable"; modules: string[] }> = [
  {
    id: "demo-hotel", name: "Hotel Ficticio del Faro", modules: ["voice-ai", "whatsapp-ai"],
    probe: { installed: true, mode: "simulated", linkState: "active", confirmation: "unknown", lastSyncAt: Date.now() - DAY / 4, numbers: [{ status: "active", country: "PT", count: 2 }], assignments: [{ module: "voice", count: 1 }, { module: "whatsapp", count: 1 }], orders: [{ state: "active", count: 2 }], documents: [] },
  },
  {
    id: "demo-clinica", name: "Clínica Imaginaria Norte", modules: ["voice-ai"],
    probe: { installed: true, mode: "simulated", linkState: "active", confirmation: "code", lastSyncAt: Date.now() - 3 * DAY, numbers: [{ status: "active", country: "FR", count: 1 }, { status: "docs_pending", country: "DE", count: 1 }], assignments: [{ module: "voice", count: 1 }, { module: "pbx", count: 1 }], orders: [{ state: "active", count: 1 }, { state: "failed", count: 1 }], documents: [{ state: "rejected", count: 1 }] },
  },
  {
    id: "demo-taller", name: "Talleres Inventados", modules: [],
    probe: { ...none, mode: "simulated", linkState: "pending_code", confirmation: "code", lastSyncAt: Date.now() - DAY },
  },
  { id: "demo-academia", name: "Academia de Ejemplo", modules: [], probe: { ...none, installed: false } },
  { id: "demo-tienda", name: "Tienda Supuesta", modules: ["whatsapp-ai"], probe: "unavailable" },
];

export async function buildDemo(o: { origin: string; password: string }) {
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const reader = new MemoryTenantRegistryStore();
  const registry = new TenantRegistryService(reader, () => ring);
  const boot: Actor = { type: "operator", id: "demo" };
  for (const c of DEMO_COMPANIES) {
    await registry.createTenant({ id: c.id, displayName: c.name }, boot);
    await reader.transaction(async (tx) => void (await tx.updateTenant(c.id, 1, { status: c.id === "demo-taller" ? "trial" : "active" })));
  }

  const operators = new OperatorAuthService(new MemoryOperatorStore());
  await operators.bootstrap({ username: "demo", displayName: "Operador de demostración", password: o.password });

  const store = new MemoryTelephonyStore();
  const seed = (action: string) => ({ actor: "operator:demo", action });
  await store.saveConfig(
    { mode: "simulated", collaboration: "undetermined", modalities: ["existing_account"], orderingCountries: ["PT", "FR"], partnerPublicUrl: null, pilotTenants: ["demo-hotel"] },
    null,
    seed("telephony.config.update"),
  );
  // Porcentaje, importes y referencias inventados
  await store.addRate({ rateBps: 800, validFrom: "2026-09-01", validTo: null, note: "Porcentaje ficticio de demostración" }, seed("telephony.economics.rate_add"));
  await store.setAttribution({ tenantId: "demo-hotel", state: "confirmed", attributedFrom: "2026-10-01", note: "Atribución ficticia" }, seed("telephony.economics.attribution"));
  const topup = (tenantId: string, date: string, amountMinor: number, currency: "EUR" | "USD", n: number) => ({ kind: "topup" as const, tenantId, period: date.slice(0, 7), date, amountMinor, currency, reference: `DEMO-REC-${n}`, note: null });
  const settled = (kind: "commission" | "settlement", period: string, date: string, amountMinor: number, ref: string) => ({ kind, tenantId: null, period, date, amountMinor, currency: "EUR" as const, reference: ref, note: null });
  await store.addEntries(
    [
      topup("demo-hotel", "2026-10-05", 10_000, "EUR", 1),
      topup("demo-hotel", "2026-11-09", 25_000, "EUR", 2),
      topup("demo-hotel", "2026-11-20", 5_000, "USD", 3),
      topup("demo-clinica", "2026-11-12", 8_000, "EUR", 4),
      settled("commission", "2026-10", "2026-11-02", 1_000, "DEMO-EXT-10"),
      settled("settlement", "2026-10", "2026-11-15", 1_000, "DEMO-LIQ-10"),
      settled("commission", "2026-11", "2026-12-02", 2_500, "DEMO-EXT-11"),
      settled("settlement", "2026-11", "2026-12-01", 1_500, "DEMO-LIQ-11"),
    ],
    "manual",
    seed("telephony.economics.entry_add"),
  );

  // Consumo inventado de telefonía para la pantalla de recursos de la empresa de demostración
  const usage = new MemoryUsageStore();
  const figures: Array<[string, number]> = [["ext.zadarma.calls", 184], ["ext.zadarma.errors", 3], ["telephony.api.retries", 2], ["ext.zadarma.ms", 41_500], ["telephony.webhook.events", 96], ["telephony.webhook.duplicates", 4], ["telephony.calls.in", 52], ["telephony.calls.out", 17], ["telephony.minutes.in", 138], ["telephony.minutes.out", 44], ["telephony.sms.out", 6]];
  await usage.add(figures.map(([metric, quantity]) => ({ tenantId: "demo-hotel", metric, quantity, hourStart: hourOf(Date.now() - DAY) })));

  const env = { ZADARMA_MODE: "simulated", ZADARMA_ORDER_COUNTRIES: "PT,FR", ZADARMA_PILOT_TENANTS: "demo-hotel" } as NodeJS.ProcessEnv;
  return createControlPlaneApp({
    tokens: [],
    registry,
    reader,
    entitlements: { listEntitlements: async () => [], grant: async () => undefined, setStatus: async () => undefined, revoke: async () => undefined },
    quotas: { listQuotas: async () => [], set: async () => undefined, remove: async () => undefined },
    platformTarget: "",
    allowedOrigins: [o.origin],
    operators,
    usage,
    cookieSecure: false,
    perMinute: 10_000,
    capabilities: {
      list: async (tenantId: string) =>
        (DEMO_COMPANIES.find((c) => c.id === tenantId)?.modules ?? []).map((capabilityId) => ({ tenantId, capabilityId, siteId: "", status: "active" as const, validUntil: null, source: "operator", updatedAt: Date.now(), updatedBy: "demo" })),
      apply: async () => [],
      expiredOperatorGrants: async () => [],
      events: async () => [],
    },
    telephony: {
      store,
      env,
      probe: async (id) => {
        const p = DEMO_COMPANIES.find((c) => c.id === id)?.probe;
        if (p === "unavailable") throw new Error("demo: base no disponible");
        return p ?? null;
      },
    },
  });
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("server/controlPlane/telephonyDemo.ts")) {
  if (process.env.NODE_ENV === "production" || process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME) {
    console.error("El recorrido de demostración es solo para un equipo local.");
    process.exit(1);
  }
  const port = Number(process.env.CP_DEMO_PORT ?? 4112);
  const origin = process.env.CP_DEMO_ORIGIN ?? "http://localhost:5173";
  const password = process.env.CP_DEMO_PASSWORD || generatePassword();
  void buildDemo({ origin, password }).then((app) =>
    app.listen(port, "127.0.0.1", () => console.log(`Plano de control de DEMOSTRACIÓN en http://localhost:${port} (CRM en ${origin})\nUsuario: demo\nContraseña: ${password}`)),
  );
}

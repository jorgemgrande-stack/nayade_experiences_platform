/**
 * «Mis recursos» perfeccionado: nombres comprensibles es/de, unidades, preferencias en el servidor, alertas integradas con el
 * sistema de alertas administrativas EXISTENTE (una por umbral y periodo) y correo simulado que nunca sale.
 */
import { describe, expect, it } from "vitest";
import { ESTIMATED_COST_MODEL } from "../_core/erm/costs";
import { DEFAULT_QUOTAS } from "../_core/erm/quota";
import { BUSINESS_METRICS } from "../_core/erm/policy";
import { MemoryUsageStore } from "../_core/erm/usage";
import { AdminAlertService, type AlertMailer } from "../adminAlerts/service";
import { MemoryAdminAlertStore } from "../adminAlerts/store";
import { MemorySettingsStore } from "../crm/leadNotices";
import { MemoryBudgetStore } from "./budgets";
import { formatEuros, formatQuantity, metricMeta } from "./resourceCatalog";
import { MemoryClaimStore, ResourceAlertService, budgetEvents, limitEvents } from "./resourceAlerts";
import { MemoryOutboxStore, ResourceEmailChannel, emailModeFromEnv, resourceAlertEmail, type EmailTransport } from "./resourceEmail";
import { MemoryPrefsStore, defaultTenantPrefs, effectivePrefs, normalizeThresholds } from "./resourcePrefs";
import { internalResources, resourcesProvider } from "./resources";

const T = "propia";
const NOW = Date.UTC(2026, 11, 15, 10, 0, 0);
const HOUR = Math.floor(NOW / 3_600_000) * 3_600_000;

describe("catálogo: nombres comprensibles, unidades y ayudas (es/de)", () => {
  const metrics = [...ESTIMATED_COST_MODEL.rates.map((r) => r.metric), ...DEFAULT_QUOTAS.map((q) => q.metric), ...BUSINESS_METRICS];
  it("ninguna métrica conocida del sistema enseña su identificador técnico, en ningún idioma", () => {
    for (const m of metrics) {
      for (const lang of ["es", "de"] as const) {
        const meta = metricMeta(m, lang);
        expect(meta.label, `${m}/${lang}`).not.toMatch(/[a-z]+\.[a-z_]+/);
        expect(meta.label).not.toBe(m);
        expect(meta.help.length, `${m}/${lang} ayuda`).toBeGreaterThan(10);
      }
    }
  });
  it("una métrica desconocida no se muestra tal cual y las integraciones externas se nombran por su proveedor", () => {
    expect(metricMeta("algo.raro.nuevo", "es")).toMatchObject({ label: "Otro recurso medido", known: false });
    expect(metricMeta("algo.raro.nuevo", "de").label).toBe("Weitere gemessene Ressource");
    expect(metricMeta("ext.ghl.calls", "es").label).toBe("Llamadas a GoHighLevel");
    expect(metricMeta("ext.ghl.calls", "de").label).toBe("Aufrufe an GoHighLevel");
  });
  it("cantidades con la unidad adecuada y el formato del idioma", () => {
    expect(formatQuantity("bytes", 2_500_000_000, "es")).toBe("2,5 GB");
    expect(formatQuantity("bytes", 2_500_000_000, "de")).toBe("2,5 GB");
    expect(formatQuantity("bytes", 5_000_000, "es")).toBe("5 MB");
    expect(formatQuantity("seconds", 600, "es")).toBe("10 min");
    expect(formatQuantity("ms", 7_200_000, "de")).toBe("2 Std.");
    expect(formatQuantity("tokens", 2_000_000, "es")).toBe("2.000.000 tokens");
    expect(formatQuantity("messages", 500, "de")).toBe("500 E-Mails");
    expect(formatQuantity("microusd", 1_500_000, "es")).toBe("1,5 USD");
    expect(formatEuros(1234, "de")).toContain("12,34");
  });
});

describe("preferencias en el servidor", () => {
  it("los escalones se normalizan (100 % siempre, sin repetir) y lo no válido se rechaza", () => {
    expect(normalizeThresholds([85, 70, 70])).toEqual([70, 85, 100]);
    expect(normalizeThresholds([50])).toEqual([50, 100]);
    expect(normalizeThresholds([0])).toBeNull();
    expect(normalizeThresholds([101])).toBeNull();
    expect(normalizeThresholds([])).toBeNull();
    expect(normalizeThresholds([1.5])).toBeNull();
  });
  it("empresa y persona: la persona hereda lo que no fija y sus cambios no tocan los de otra", async () => {
    const p = new MemoryPrefsStore();
    expect(await p.getTenant(T)).toMatchObject({ warnPct: 80, limitThresholds: [70, 85, 100] });
    await p.setTenant(T, { warnPct: 60, limitThresholds: [60, 100] }, "operator:1", 1);
    await p.setUser(T, { operatorId: 7, warnPct: null, limitThresholds: null, emailAlerts: true, locale: "de" }, 2);
    await p.setUser(T, { operatorId: 8, warnPct: 50, limitThresholds: [40, 100], emailAlerts: false, locale: null }, 3);
    const tenant = await p.getTenant(T);
    expect(effectivePrefs(tenant, await p.getUser(T, 7))).toEqual({ warnPct: 60, limitThresholds: [60, 100] });
    expect(effectivePrefs(tenant, await p.getUser(T, 8))).toEqual({ warnPct: 50, limitThresholds: [40, 100] });
    expect((await p.listEmailOptIns(T)).map((u) => u.operatorId)).toEqual([7]);
    expect((await p.getUser(T, 99)).emailAlerts).toBe(false); // apagado por defecto
    expect(defaultTenantPrefs().updatedAt).toBeNull();
  });
});

describe("correo de alertas: contrato, plantilla y modo simulado", () => {
  const msg = { tenantId: T, operatorId: 7, to: "persona@empresa.example", locale: "es" as const, subject: "Asunto", text: "Texto", dedupeKey: "k1" };
  const spy = () => {
    const calls: unknown[] = [];
    const transport: EmailTransport = { send: async (m) => void calls.push(m) };
    return { calls, transport };
  };
  it("por defecto está apagado: ni cola ni envío", async () => {
    expect(emailModeFromEnv({})).toMatchObject({ mode: "off" });
    const { calls, transport } = spy();
    const outbox = new MemoryOutboxStore();
    const ch = new ResourceEmailChannel({ mode: "off", outbox, transport });
    expect((await ch.deliver(msg)).status).toBe("disabled");
    expect(outbox.rows).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });
  it("simulado: queda registrado en la outbox y NUNCA se llama al transporte, aunque exista; el mismo hecho no se repite", async () => {
    const { calls, transport } = spy();
    const outbox = new MemoryOutboxStore();
    const ch = new ResourceEmailChannel({ mode: "simulated", outbox, transport });
    expect((await ch.deliver(msg)).status).toBe("simulated");
    expect((await ch.deliver(msg)).status).toBe("duplicate");
    expect((await ch.deliver({ ...msg, operatorId: 8, dedupeKey: "k1" })).status).toBe("simulated");
    expect(outbox.rows.map((r) => r.status)).toEqual(["simulated", "simulated"]);
    expect(calls).toHaveLength(0);
  });
  it("«live» solo es real en producción: en desarrollo y pruebas se degrada a simulado", () => {
    expect(emailModeFromEnv({ MIBE_RESOURCE_EMAIL: "live" })).toMatchObject({ mode: "simulated", downgraded: true });
    expect(emailModeFromEnv({ MIBE_RESOURCE_EMAIL: "live", NODE_ENV: "development" })).toMatchObject({ mode: "simulated", downgraded: true });
    expect(emailModeFromEnv({ MIBE_RESOURCE_EMAIL: "live", NODE_ENV: "production", VITEST: "true" })).toMatchObject({ mode: "simulated" });
    expect(emailModeFromEnv({ MIBE_RESOURCE_EMAIL: "live", NODE_ENV: "production" })).toMatchObject({ mode: "live", downgraded: false });
    expect(emailModeFromEnv({ MIBE_RESOURCE_EMAIL: "simulated" })).toMatchObject({ mode: "simulated" });
    expect(emailModeFromEnv({ MIBE_RESOURCE_EMAIL: "cualquier cosa" })).toMatchObject({ mode: "off" });
  });
  it("«live» sin transporte deja el mensaje en cola; con transporte lo envía y lo marca", async () => {
    const outbox = new MemoryOutboxStore();
    expect((await new ResourceEmailChannel({ mode: "live", outbox }).deliver(msg)).status).toBe("queued");
    const { calls, transport } = spy();
    expect((await new ResourceEmailChannel({ mode: "live", outbox, transport }).deliver({ ...msg, dedupeKey: "k2" })).status).toBe("sent");
    expect(calls).toHaveLength(1);
    const failing = new ResourceEmailChannel({ mode: "live", outbox, transport: { send: async () => { throw new Error("boom"); } } });
    expect((await failing.deliver({ ...msg, dedupeKey: "k3" })).status).toBe("failed");
  });
  it("la plantilla sale en el idioma pedido, sin identificadores técnicos", () => {
    const es = resourceAlertEmail({ locale: "es", company: "Big Elephant", name: "Ana", kind: "budget", reached: true, label: "Inteligencia artificial", pct: 120, amounts: { spent: "12,00 €", budget: "10,00 €", period: "2026-12" } });
    expect(es.subject).toBe("[Big Elephant] Presupuesto superado: Inteligencia artificial");
    expect(es.text).toContain("Hola Ana,");
    const de = resourceAlertEmail({ locale: "de", company: "Big Elephant", name: "Ana", kind: "limit", reached: false, label: "KI: Eingabe-Tokens", pct: 85, amounts: { used: "3 Mio.", limit: "4 Mio." } });
    expect(de.subject).toBe("[Big Elephant] Verbrauch nahe am Limit: KI: Eingabe-Tokens");
    expect(de.text).toContain("Hallo Ana,");
    expect(`${es.text}${de.text}`).not.toMatch(/llm\.|http\./);
  });
});

describe("alertas de consumo sobre el sistema de alertas existente", () => {
  async function setup(o: { budgetCents?: number; warnPct?: number; mode?: "off" | "simulated" | "live" } = {}) {
    const usage = new MemoryUsageStore();
    // 2 M de tokens de entrada (≈ 0,28 € con la tarifa de referencia) y 500 correos
    await usage.add([{ tenantId: T, metric: "llm.tokens.input", hourStart: HOUR, quantity: 2_000_000 }, { tenantId: T, metric: "email.sent", hourStart: HOUR, quantity: 500 }]);
    const budgets = new MemoryBudgetStore();
    if (o.budgetCents !== undefined) await budgets.upsert({ tenantId: T, scope: "ia", monthlyCents: o.budgetCents, warnPct: o.warnPct ?? 80, updatedBy: "t", updatedAt: 1 });
    const prefs = new MemoryPrefsStore();
    const claims = new MemoryClaimStore();
    const outbox = new MemoryOutboxStore();
    const transportCalls: unknown[] = [];
    const channel = new ResourceEmailChannel({ mode: o.mode ?? "simulated", outbox, transport: { send: async (m) => void transportCalls.push(m) } });
    // Sistema de alertas administrativas REAL (memoria) con su bandeja de correo ficticia
    const alertStore = new MemoryAdminAlertStore();
    const platformMail: Array<{ key: string; to: string }> = [];
    const mailer: AlertMailer = { policy: { mode: "sandbox" }, send: async (_t, key, _c, to) => { platformMail.push({ key, to }); return { status: "pending", reason: null, duplicate: false, id: platformMail.length } as never; } };
    const admin = new AdminAlertService({ store: alertStore, settings: new MemorySettingsStore(), mailer, envRecipients: [], crmUrl: "https://admin.example", environment: "pruebas", now: () => NOW });
    const raised: string[] = [];
    const resources = resourcesProvider({
      usage,
      quotas: { listQuotas: async () => [] },
      quotaDefaults: [{ metric: "email.sent", period: "day", limit: 1000, enforcement: "hard" }],
      budgets,
      costModel: async () => ESTIMATED_COST_MODEL,
      allTenantIds: async () => [T],
      thresholds: (id) => prefs.getTenant(id),
      now: () => NOW,
    });
    const service = new ResourceAlertService({
      prefs,
      claims,
      channel,
      resources,
      operators: async () => [{ id: 7, displayName: "Ana", email: "ana@empresa.example", eligible: true }, { id: 8, displayName: "Luis", email: "luis@empresa.example", eligible: false }],
      company: async () => "Big Elephant",
      raise: async (id, f) => { raised.push(`${id}|${f.key}`); return admin.raise(id, f as never); },
      now: () => NOW,
    });
    return { service, prefs, claims, outbox, transportCalls, raised, platformMail, alertStore, resources, budgets };
  }

  it("la vista nombra cada recurso con su unidad y su ayuda, y no inventa un precio de lista", async () => {
    const { resources } = await setup({ budgetCents: 1000 });
    const es = await resources(T, 30, "es");
    const tokens = es.lines.find((l) => l.metric === "llm.tokens.input")!;
    expect(tokens.label).toBe("IA: tokens de entrada");
    expect(tokens.meta).toMatchObject({ unit: "tokens" });
    expect(tokens.meta.help.length).toBeGreaterThan(10);
    expect(es.byModule.map((m) => m.label)).toContain("Inteligencia artificial");
    expect(es.limits?.rows.find((r) => r.metric === "email.sent")?.meta.label).toBe("Correos enviados");
    const de = await resources(T, 30, "de");
    expect(de.lines.find((l) => l.metric === "llm.tokens.input")!.label).toBe("KI: Eingabe-Tokens");
    expect(de.budgets[0].label).toBe("Künstliche Intelligenz");
    // sin catálogo con precio: ni cifra ni inventos
    expect(es.commercialEquivalent).toMatchObject({ monthlyCents: null, priced: 0 });
    expect(JSON.stringify(es.alerts)).not.toMatch(/llm\.|email\.sent/);
  });
  it("un presupuesto superado avisa UNA vez por el sistema de alertas administrativas y no se repite en otra pasada", async () => {
    const { service, claims, raised, platformMail, alertStore } = await setup({ budgetCents: 10 });
    const first = await service.run(T);
    expect(first.newEvents).toBe(1);
    expect(raised).toHaveLength(1);
    expect(raised[0]).toBe(`admin.quota_reached|mibe:budget:${T}:ia:2026-12:100`);
    expect(platformMail.length).toBeGreaterThan(0);
    const logRows = await alertStore.list({ limit: 10 } as never);
    expect(logRows.some((r: { alertId: string }) => r.alertId === "admin.quota_reached")).toBe(true);
    const sentBefore = platformMail.length;
    const again = await service.run(T);
    expect(again.newEvents).toBe(0);
    expect(raised).toHaveLength(1);
    expect(platformMail).toHaveLength(sentBefore);
    expect(await claims.list(T)).toHaveLength(1);
  });
  it("subir de escalón (aviso → superado) avisa de nuevo; dentro del mismo escalón, no", async () => {
    const { service, raised, budgets } = await setup({ budgetCents: 30, warnPct: 80 }); // 0,28 € de 0,30 € → 93 %: aviso
    expect((await service.run(T)).newEvents).toBe(1);
    expect(raised[0]).toMatch(/^admin\.quota_near\|/);
    expect((await service.run(T)).newEvents).toBe(0);
    await budgets.upsert({ tenantId: T, scope: "ia", monthlyCents: 20, warnPct: 80, updatedBy: "t", updatedAt: 2 });
    expect((await service.run(T)).newEvents).toBe(1);
    expect(raised[1]).toMatch(/^admin\.quota_reached\|/);
  });
  it("los límites usan los escalones guardados de la empresa (500 de 1000 correos al día = 50 %)", async () => {
    const { service, prefs, raised } = await setup();
    await prefs.setTenant(T, { warnPct: 80, limitThresholds: [60, 100] }, "t", 1);
    expect((await service.run(T)).events).toBe(0); // 50 % < 60 %
    await prefs.setTenant(T, { warnPct: 80, limitThresholds: [50, 100] }, "t", 2);
    const r = await service.run(T);
    expect(r.newEvents).toBe(1);
    expect(raised[0]).toMatch(/^admin\.quota_near\|erm:quota:propia:email\.sent:day:\d+:50$/);
  });
  it("el correo personal va a quien lo pidió y puede ver consumos, simulado y sin duplicados; la otra persona no recibe nada", async () => {
    const { service, prefs, outbox, transportCalls } = await setup({ budgetCents: 10 });
    await prefs.setUser(T, { operatorId: 7, warnPct: null, limitThresholds: null, emailAlerts: true, locale: "de" }, 1);
    await prefs.setUser(T, { operatorId: 8, warnPct: null, limitThresholds: null, emailAlerts: true, locale: null }, 1); // sin permiso de consumos
    const r = await service.run(T);
    expect(r.emails.simulated).toBeGreaterThan(0);
    expect(outbox.rows.every((x) => x.operatorId === 7 && x.status === "simulated" && x.locale === "de")).toBe(true);
    expect(outbox.rows[0].subject).toContain("Budget überschritten");
    const n = outbox.rows.length;
    await service.run(T);
    expect(outbox.rows).toHaveLength(n);
    expect(transportCalls).toHaveLength(0);
  });
  it("con el interruptor apagado (por defecto) no se registra ningún correo aunque haya quien lo pida", async () => {
    const { service, prefs, outbox, transportCalls } = await setup({ budgetCents: 10, mode: "off" });
    await prefs.setUser(T, { operatorId: 7, warnPct: null, limitThresholds: null, emailAlerts: true, locale: null }, 1);
    const r = await service.run(T);
    expect(r.newEvents).toBe(1); // el aviso interno sí
    expect(outbox.rows).toHaveLength(0);
    expect(transportCalls).toHaveLength(0);
  });
  it("un umbral personal más bajo da su propio aviso sin tocar el de la empresa", async () => {
    const { service, prefs, outbox } = await setup({ budgetCents: 100, warnPct: 90 }); // 0,28 € de 1 € = 28 %: la empresa no avisa
    await prefs.setUser(T, { operatorId: 7, warnPct: 25, limitThresholds: null, emailAlerts: true, locale: "es" }, 1);
    const r = await service.run(T);
    expect(r.events).toBe(0);
    expect(outbox.rows).toHaveLength(1);
    expect(outbox.rows[0].dedupeKey).toBe(`mibe:budget:${T}:ia:2026-12:25`);
  });
  it("sin sistema de alertas disponible el hecho no se da por avisado y se reintenta", async () => {
    const { service, claims } = await setup({ budgetCents: 10 });
    const down = new ResourceAlertService({ ...(service as unknown as { d: ConstructorParameters<typeof ResourceAlertService>[0] }).d, raise: async () => ({ status: "unavailable" }) });
    expect((await down.run(T)).newEvents).toBe(0);
    expect(await claims.list(T)).toHaveLength(0);
    expect((await service.run(T)).newEvents).toBe(1);
  });
  it("las funciones puras respetan el periodo: la clave lleva el mes del presupuesto", async () => {
    const { resources } = await setup({ budgetCents: 10 });
    const res = await resources(T, 30, "es");
    expect(budgetEvents(res, null)[0]).toMatchObject({ level: 100, reached: true, periodKey: "2026-12" });
    expect(limitEvents(res, [70, 85, 100])).toEqual([]);
    expect(internalResources).toBeTypeOf("function");
  });
});

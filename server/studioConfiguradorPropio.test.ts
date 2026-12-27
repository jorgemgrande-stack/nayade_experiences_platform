/**
 * CAP-09 sobre el catálogo PROPIO de cada empresa + solicitud de presupuesto (decisión 2 de Dirección). Sin base de datos ni red:
 * proyección del catálogo propio, motor generalizado (métricas y familias del catálogo, IVA incluido, pago único, restricciones del bloque),
 * ruta pública con `source=own` y aislamiento entre dos empresas, opciones del bloque, y el recorrido de la solicitud (cálculo en servidor,
 * precio manipulado rechazado, idempotencia, 409/429/503, lead en el CRM de la empresa correcta). Catálogos SINTÉTICOS.
 */
import express from "express";
import type { AddressInfo } from "net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBlock } from "../shared/pageBlocks";
import { moduleDef } from "../shared/studio/modules";
import { normalizeBlocks } from "./_core/pageBlocks";
import { computeQuote, type QuoteInput } from "../shared/studio/quoteEngine";
import { parseQuoteCatalog, type QuoteCatalogView } from "../shared/studio/quoteCatalogView";
import { quoteEngineOptions, readQuoteBlock } from "../shared/studio/quoteBlock";
import { buildQuoteRequestForm, quoteFingerprint } from "../shared/studio/quoteRequest";
import { projectOwnQuoteCatalog, type OwnQuoteRows } from "./dataSources/ownQuoteProjection";
import { loadOwnQuoteCatalog } from "./dataSources/ownQuoteCatalog";
import { QUOTE_CATALOG_PATH, quoteCatalogHandler } from "./dataSources/quoteCatalogRoute";
import { DataSourceRegistry } from "./dataSources/registry";
import { MemoryDataGrantStore } from "./dataSources/store";
import type { SourceContext, SourceItem } from "./dataSources/model";
import { MemoryIdempotencyStore, QuoteRequestError, processQuoteRequest, type QuoteRequestDeps, type QuoteRequestInput } from "./studioQuoteRequest";
import { studioQuoteInput, studioQuoteRouter } from "./routers/studioQuote";
import { keyedLock, type SubmissionRecord } from "./_core/studioFormsSubmit";
import { PUBLIC_TRPC_ROUTES } from "./authGuard";
import { synthSite } from "./dataSources/quoteCatalog.fixture";
import { projectQuoteCatalog } from "./dataSources/quoteCatalogProjection";
import { studioLevelFor } from "./internalTenants/studioPermissions";

const plan = (key: string, name: string, over: Record<string, unknown> = {}) => ({ key, name, commercialStatus: "available", ...over });
const tariff = (planKey: string, kind: "monthly" | "yearly", amountCents: number, over: Record<string, unknown> = {}) =>
  ({ key: `${planKey}:${kind}`, plan: planKey, tariff: kind, amountCents, currency: "EUR", taxTreatment: "excluded", taxRateBp: 2100, ...over });
const product = (key: string, kind: "experience" | "pack", name: string, amountCents: number, over: Record<string, unknown> = {}) =>
  ({ key, kind, name, slug: key, amountCents, currency: "EUR", taxRateBp: 2100, offerMode: "fixed", ...over });

/** Empresa A: planes SIN IVA y una experiencia con IVA incluido (base distinta). */
const ROWS_A: OwnQuoteRows = {
  version: "a-1",
  plans: [plan("basico", "Básico"), plan("pro", "Pro"), plan("enterprise", "Enterprise", { commercialStatus: "on_request" }), plan("viejo", "Viejo", { commercialStatus: "retired" })],
  tariffs: [tariff("basico", "monthly", 2000), tariff("basico", "yearly", 20000), tariff("pro", "monthly", 5000), tariff("enterprise", "monthly", 9000)],
  products: [product("experience-1", "experience", "Taller de cerámica", 12100), product("pack-1", "pack", "Pack familiar", 24200, { offerMode: "request" })],
};
/** Empresa B: todo con IVA incluido y nombres distintos. */
const ROWS_B: OwnQuoteRows = {
  version: "b-7",
  plans: [plan("gold", "Gold")],
  tariffs: [tariff("gold", "monthly", 2420, { taxTreatment: "included" })],
  products: [product("experience-9", "experience", "Visita guiada", 1210)],
};
const viewOf = (rows: OwnQuoteRows): QuoteCatalogView => projectOwnQuoteCatalog(rows)!;
const q = (cat: QuoteCatalogView, input: QuoteInput, opts = {}) => computeQuote(cat, input, opts);

describe("proyección del catálogo propio al cotizador", () => {
  it("los planes salen con su tarifa mensual y anual; los productos como pago único; lo retirado no sale", () => {
    const v = viewOf(ROWS_A);
    expect(v.items.map((i) => i.key)).toEqual(["basico", "pro", "enterprise", "experience-1", "pack-1"]);
    expect(v.items.find((i) => i.key === "basico")).toMatchObject({ family: "core_plan", monthlyCents: 2000, yearlyCents: 20000, taxIncluded: false, taxRateBp: 2100 });
    expect(v.items.find((i) => i.key === "experience-1")).toMatchObject({ family: "experience", onceCents: 12100, taxIncluded: true, commercialStatus: "available" });
    expect(v.items.find((i) => i.key === "pack-1")?.commercialStatus).toBe("on_request");
    expect(v.config).toMatchObject({ metrics: [], mixedBasis: "on_quote", families: { experience: "Experiencias", pack: "Packs" } });
  });
  it("sin planes propios no hay catálogo (nunca se rellena con otro); un plan con tarifas de distinta base queda sin precio", () => {
    expect(projectOwnQuoteCatalog({ version: "v", plans: [], tariffs: [], products: [product("experience-1", "experience", "X", 100)] })).toBeNull();
    const amb = projectOwnQuoteCatalog({ version: "v", plans: [plan("p", "P")], tariffs: [tariff("p", "monthly", 1000), tariff("p", "yearly", 10000, { taxTreatment: "included" })], products: [] })!;
    expect(amb.items[0]).toMatchObject({ monthlyCents: null, yearlyCents: null, currency: null });
  });
  it("la vista que sale se valida con el mismo analizador del catálogo concedido (sin descartes)", () => {
    const again = parseQuoteCatalog({ version: "a-1", items: viewOf(ROWS_A).items, config: viewOf(ROWS_A).config });
    expect(again.ok && again.catalog.rejected).toEqual([]);
  });
});

describe("motor generalizado: sin acoplamientos a Big Elephant, mismos importes en el catálogo de serie", () => {
  it("catálogo propio: plan + periodicidad, sin métricas, totales y paquetes del propio catálogo", () => {
    const v = viewOf(ROWS_A);
    const r = q(v, { plan: "basico", interval: "year" });
    expect(r.ok).toBe(true);
    expect(r.totals).toMatchObject({ yearlyCents: 20000, monthlyCents: 0, onceCents: 0, taxIncluded: false, yearlyTaxCents: 4200 });
    expect(r.savings.planYearlyCents).toBe(4000);
    // sin métricas definidas por el catálogo, usuarios/sedes/almacenamiento no se interpretan
    expect(q(v, { plan: "basico", interval: "month", users: 999_999_999, sites: 0 }).ok).toBe(true);
  });
  it("producto de pago único con IVA incluido en un catálogo de la misma base: total único e IVA contenido", () => {
    const v = viewOf(ROWS_B);
    const r = q(v, { plan: "gold", interval: "month", items: [{ key: "experience-9", quantity: 2 }] });
    expect(r.ok).toBe(true);
    expect(r.totals).toMatchObject({ monthlyCents: 2420, onceCents: 2420, taxIncluded: true, monthlyTaxCents: 420, onceTaxCents: 420 });
    expect(r.lines.find((l) => l.key === "experience-9")).toMatchObject({ interval: "once", quantity: 2, unitCents: 1210, amountCents: 2420, status: "charged" });
  });
  it("bases distintas (plan sin IVA, producto con IVA incluido): esa línea queda a presupuesto, nunca mezclada", () => {
    const r = q(viewOf(ROWS_A), { plan: "basico", interval: "month", items: [{ key: "experience-1" }] });
    expect(r.available).toBe(true);
    expect(r.lines.find((l) => l.key === "experience-1")).toMatchObject({ status: "on_quote", amountCents: 0 });
    expect(r.totals?.monthlyCents).toBe(2000);
    expect(r.totals?.onceCents).toBe(0);
    expect(r.contracting.state).toBe("request");
  });
  it("el catálogo de serie sigue dando fatal con bases mixtas (regla existente) y el IVA aparte de siempre", () => {
    const v = parseQuoteCatalog({ version: "1", items: projectQuoteCatalog(synthSite()).items });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.catalog.config.mixedBasis).toBe("fatal");
    expect(v.catalog.config.metrics.map((m) => m.key)).toEqual(["users", "sites", "storage_gb"]);
    const r = computeQuote(v.catalog, { plan: "business", interval: "month" });
    expect(r.totals).toMatchObject({ monthlyCents: 7900, monthlyTaxCents: 1659, taxIncluded: false, onceCents: 0 });
  });
  it("métricas propias del catálogo (habitaciones): cuota incluida, ampliación por tramos y límites del catálogo", () => {
    const cat = parseQuoteCatalog({
      version: "h-1",
      config: { metrics: [{ key: "rooms", label: "Habitaciones", min: 1, max: 200, defaultValue: 1 }] },
      items: [
        { key: "hotel", name: "Hotel", family: "core_plan", commercialStatus: "available", planned: false, scope: "company", unit: null, monthlyCents: 5000, currency: "EUR", taxRateBp: 2100, quotas: [{ metric: "rooms", included: 10 }] },
        { key: "extra-rooms", name: "Habitaciones extra", family: "addon", commercialStatus: "available", planned: false, scope: "company", unit: "por 5", monthlyCents: 700, currency: "EUR", taxRateBp: 2100, addonFor: { metric: "rooms", step: 5, plans: [] } },
      ],
    });
    expect(cat.ok).toBe(true);
    if (!cat.ok) return;
    const r = computeQuote(cat.catalog, { plan: "hotel", interval: "month", metrics: { rooms: 17 } });
    expect(r.ok).toBe(true);
    expect(r.totals?.monthlyCents).toBe(5000 + 2 * 700);
    expect(computeQuote(cat.catalog, { plan: "hotel", interval: "month", metrics: { rooms: 500 } }).errors[0]).toBe("Habitaciones: valor entre 1 y 200");
    // una métrica oculta no se pide: se ignora su entrada
    expect(computeQuote(cat.catalog, { plan: "hotel", interval: "month", metrics: { rooms: 500 } }, { hiddenMetrics: ["rooms"] }).ok).toBe(true);
  });
  it("restricciones del bloque: planes y productos ofrecidos, y rutas de salida configurables", () => {
    const v = viewOf(ROWS_A);
    expect(q(v, { plan: "pro", interval: "month" }, { allowedPlans: ["basico"] })).toMatchObject({ available: false, reason: "plan_unavailable" });
    expect(q(v, { plan: "basico", interval: "month", items: [{ key: "pack-1" }] }, { allowedItems: ["experience-1"] }).errors[0]).toContain("Producto no disponible");
    const withPaths = q(v, { plan: "basico", interval: "year" }, { paths: { contract: "/contratar", request: "/presupuesto" } });
    expect(withPaths.contracting.links).toEqual({ contract: "/contratar?plan=basico&periodo=anual", request: "/presupuesto?plan=basico&periodo=anual&solicitud=presupuesto" });
    expect(q(v, { plan: "basico", interval: "year" }).contracting.links.request).toBe("/contratacion?plan=basico&periodo=anual&solicitud=presupuesto");
  });
});

describe("ruta pública con source=own: cada empresa ve SOLO su catálogo, sin fallback", () => {
  const servers: Array<{ close: () => void }> = [];
  afterEach(() => { while (servers.length) servers.pop()!.close(); });
  /** Fuente propia sintética: devuelve las filas de la empresa del contexto y falla si se le pide otra distinta de la que consulta. */
  const own = (rows: Record<string, OwnQuoteRows>) => ({
    version: async (ctx: SourceContext) => rows[ctx.tenantId]?.version ?? "0",
    list: async (ctx: SourceContext, collection: string): Promise<SourceItem[]> => {
      const r = rows[ctx.tenantId];
      if (!r) return [];
      return (collection === "planes" ? r.plans : collection === "tarifas" ? r.tariffs : r.products) as SourceItem[];
    },
  });
  async function serve() {
    const app = express();
    app.get(QUOTE_CATALOG_PATH, quoteCatalogHandler({ registry: new DataSourceRegistry(new MemoryDataGrantStore()), tenantOf: (req) => String(req.headers["x-test-tenant"] ?? "") || null, own: own({ acme: ROWS_A, beta: ROWS_B }) as never }));
    const s = app.listen(0, "127.0.0.1");
    await new Promise((r) => s.once("listening", r));
    servers.push(s);
    const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    return async (tenant: string, qs = "?source=own") => (await fetch(`${base}${QUOTE_CATALOG_PATH}${qs}`, { headers: { "x-test-tenant": tenant } })).json() as Promise<Record<string, any>>;
  }
  it("acme y beta reciben su propio catálogo; una empresa sin catálogo, «unavailable»; el parámetro tenant se ignora", async () => {
    const get = await serve();
    const a = await get("acme");
    const b = await get("beta");
    expect(a.state).toBe("available");
    expect(a.items.map((i: { key: string }) => i.key)).toContain("basico");
    expect(b.items.map((i: { key: string }) => i.key)).toEqual(["gold", "experience-9"]);
    expect(JSON.stringify(b)).not.toMatch(/basico|Taller|a-1/);
    expect(JSON.stringify(a)).not.toMatch(/gold|Visita|b-7/);
    expect(await get("gamma")).toEqual({ state: "unavailable" });
    expect((await get("beta", "?source=own&tenant=acme&tenantId=acme")).items.map((i: { key: string }) => i.key)).toEqual(["gold", "experience-9"]);
  });
  it("sin source=own se mantiene el comportamiento concedido de siempre (aquí, sin concesión: unavailable) y nunca cae en el propio", async () => {
    const get = await serve();
    expect(await get("acme", "")).toEqual({ state: "unavailable" });
  });
  it("un fallo de la fuente propia es «unavailable», nunca datos parciales", async () => {
    const bad = { version: async () => { throw new Error("db caída"); }, list: async () => [] } as never;
    expect(await loadOwnQuoteCatalog(bad, "acme")).toEqual({ state: "unavailable" });
  });
});

describe("opciones del bloque: selectores sobre el catálogo, valores de serie compatibles", () => {
  const one = (type: "quote" | "configurator", data: Record<string, unknown>) => normalizeBlocks([{ id: "c1", type, data }])[0] as any;
  it("un bloque guardado antes no cambia: las opciones nuevas no se guardan si valen lo de serie", () => {
    const base = createBlock("configurator").data as Record<string, unknown>;
    const saved = one("configurator", base).data;
    for (const k of ["source", "planKeys", "defaultInterval", "hiddenMetrics", "showTax", "urlRead", "requestMode", "reqPhone", "reqCompany", "reqNotify", "reqCaptcha", "reqCampaign"]) expect(saved).not.toHaveProperty(k);
    expect(readQuoteBlock(saved)).toMatchObject({ source: "granted", defaultInterval: "month", showTax: true, urlRead: true, requestMode: "links", reqPhone: "optional", reqCompany: "hidden", reqNotify: true, reqCaptcha: false });
  });
  it("las opciones elegidas se guardan, las claves se limpian y las rutas peligrosas se descartan", () => {
    const d = one("configurator", { ...createBlock("configurator").data, source: "own", planKeys: "Basico, pro\n mal$ ", defaultInterval: "year", hiddenMetrics: "users storage_gb", showTax: "off", requestMode: "form", reqPhone: "required", reqRedirect: "javascript:alert(1)", reqAfterUrl: "/gracias", reqCampaign: "  verano  ", reqNotify: "off" }).data;
    expect(d).toMatchObject({ source: "own", planKeys: "basico\npro", defaultInterval: "year", hiddenMetrics: "users\nstorage_gb", showTax: "off", requestMode: "form", reqPhone: "required", reqAfterUrl: "/gracias", reqCampaign: "verano", reqNotify: "off" });
    expect(d).not.toHaveProperty("reqRedirect");
    expect(one("configurator", { ...createBlock("configurator").data, source: "otra", requestMode: "x", reqPhone: "z" }).data).not.toHaveProperty("source");
  });
  it("todas las opciones se manejan desde el inspector con selectores (nada de JSON ni claves a mano)", () => {
    for (const type of ["quote", "configurator"] as const) {
      const f = new Map(moduleDef(type)!.fields.map((x) => [x.key, x]));
      expect(f.get("defaultPlan")).toMatchObject({ kind: "quoteCatalog", pick: "plan" });
      expect(f.get("planKeys")).toMatchObject({ kind: "quoteCatalog", pick: "plans" });
      expect(f.get("visibleKeys")).toMatchObject({ kind: "quoteCatalog", pick: "items" });
      expect(f.get("hiddenMetrics")).toMatchObject({ kind: "quoteCatalog", pick: "metrics" });
      for (const k of ["source", "defaultInterval", "showTax", "urlRead", "requestMode", "reqPhone", "reqCompany", "reqMessage", "reqNotify", "reqCaptcha"]) expect(f.get(k)?.kind, `${type}.${k}`).toBe("select");
      for (const k of ["reqSubmitLabel", "reqConsentText", "reqSuccess", "reqAfterLabel", "reqCampaign"]) expect(f.get(k)?.kind, `${type}.${k}`).toBe("text");
      for (const k of ["reqAfterUrl", "reqRedirect"]) expect(f.get(k)?.kind, `${type}.${k}`).toBe("link");
      expect(f.get("reqPhone")?.onlyWhen).toEqual({ key: "requestMode", value: "form" });
    }
  });
  it("el formulario de la solicitud se construye con CAP-07: campos según las opciones, consentimiento siempre, resumen del servidor siempre el último", () => {
    const a = buildQuoteRequestForm(readQuoteBlock({ requestMode: "form", reqPhone: "hidden", reqMessage: "hidden" } as never));
    expect(a.form.fields.map((f) => f.role)).toEqual(["name", "email", "none"]);
    expect(a.keys).toEqual({ name: "f0", email: "f1", summary: "f2" });
    const b = buildQuoteRequestForm(readQuoteBlock({ requestMode: "form", reqPhone: "required", reqCompany: "optional", reqCampaign: "otoño", reqCaptcha: "on", reqNotify: "off", reqRedirect: "/gracias" } as never));
    expect(b.keys).toEqual({ name: "f0", email: "f1", phone: "f2", company: "f3", message: "f4", summary: "f5" });
    expect(b.form).toMatchObject({ consent: "on", captcha: "on", notifyOwner: "off", redirectUrl: "/gracias", title: "Solicitud de presupuesto · otoño" });
    expect(b.form.fields[2].required).toBe("on");
  });
});

describe("solicitud de presupuesto: el servidor recalcula, valida y registra en la empresa correcta", () => {
  const BLOCK_DATA = { ...createBlock("configurator").data, source: "own", requestMode: "form", reqCampaign: "web-verano", reqAfterLabel: "Ver tarifas", reqAfterUrl: "/tarifas", reqSuccess: "¡Recibido!" } as never;
  const CATALOGS: Record<string, QuoteCatalogView> = { acme: viewOf(ROWS_A), beta: viewOf(ROWS_B) };
  const PERSON = { name: "Ana Pérez", email: "ana@ejemplo.es", phone: "+34 600 000 000", message: "Quiero saber más" };

  function setup(tenant = "acme", over: Partial<QuoteRequestDeps> = {}, data: unknown = BLOCK_DATA) {
    const leads: Array<Record<string, unknown>> = [];
    const subs: SubmissionRecord[] = [];
    const notes: string[] = [];
    const loaded: string[] = [];
    const deps: QuoteRequestDeps = {
      tenantId: tenant,
      now: () => 1_700_000_000_000,
      allow: () => true,
      getBlock: async () => ({ slug: "presupuesto", type: "configurator", data: data as never }),
      loadCatalog: async (source) => { loaded.push(source); return source === "own" ? CATALOGS[tenant] ?? null : null; },
      submit: {
        tenantId: tenant, now: () => 1_700_000_000_000, captchaConfig: async () => null, verifyCaptcha: async () => true,
        findRecent: async () => null,
        createLead: async (l) => { leads.push({ tenant, ...l }); return leads.length; },
        addLeadNote: async (_id, t) => { notes.push(t); },
        recordSubmission: async (r) => { subs.push(r); },
        notifyOwner: async () => {}, lock: keyedLock, ipSecret: "secreto",
      },
      idempotency: new MemoryIdempotencyStore(),
      ...over,
    };
    return { deps, leads, subs, notes, loaded };
  }
  const input = (over: Partial<QuoteRequestInput> = {}): QuoteRequestInput => ({
    slug: "presupuesto", blockId: "b1", requestId: "req-0123456789abcdef", selection: { plan: "basico", interval: "month" }, values: PERSON, consent: true, elapsedMs: 9000, meta: { page: "/presupuesto", utm: { source: "news", campaign: "verano" } }, ...over,
  });
  const fails = async (p: Promise<unknown>) => (await p.then(() => null, (e) => e)) as QuoteRequestError;

  it("camino feliz: calcula en servidor, crea UNA oportunidad con el resumen, origen, campaña y UTM, y devuelve confirmación y acción posterior", async () => {
    const s = setup();
    const r = await processQuoteRequest(input({ seen: { monthlyCents: 2000, yearlyCents: 0, onceCents: 0, catalogVersion: "a-1" } }), "1.2.3.4", s.deps);
    expect(r).toMatchObject({ ok: true, id: 1, message: "¡Recibido!", replay: false, totals: { monthlyCents: 2000 }, after: { label: "Ver tarifas", url: "/tarifas" } });
    expect(s.loaded).toEqual(["own"]);
    expect(s.leads).toHaveLength(1);
    expect(s.leads[0]).toMatchObject({ tenant: "acme", name: "Ana Pérez", email: "ana@ejemplo.es", phone: "+34 600 000 000" });
    const msg = String(s.leads[0].message);
    expect(msg).toContain("Plan: Básico · mensual");
    expect(msg).toContain("Total mensual:");
    expect(msg).toContain("Origen: Configurador · /presupuesto · campaña web-verano");
    expect(msg).toContain("UTM campaign: verano");
    expect(msg).toContain("Versión del catálogo: a-1");
    expect(s.subs[0]).toMatchObject({ leadId: 1, slug: "presupuesto", blockId: "b1", utm: { source: "news", campaign: "verano" } });
  });
  it("PRECIO MANIPULADO: lo que el navegador diga haber visto no se usa; si no coincide con el servidor, 409 y no se registra nada", async () => {
    const s = setup();
    const e = await fails(processQuoteRequest(input({ seen: { monthlyCents: 1, yearlyCents: 0, onceCents: 0, catalogVersion: "a-1" } }), "1.2.3.4", s.deps));
    expect(e).toBeInstanceOf(QuoteRequestError);
    expect(e).toMatchObject({ code: "CONFLICT", reason: "price_changed", current: { totals: { monthlyCents: 2000 } } });
    expect(s.leads).toHaveLength(0);
    // catálogo cambiado desde que la persona calculó
    const e2 = await fails(processQuoteRequest(input({ seen: { monthlyCents: 2000, yearlyCents: 0, onceCents: 0, catalogVersion: "a-0" } }), "1.2.3.4", s.deps));
    expect(e2.reason).toBe("price_changed");
  });
  it("el contrato público no admite importes: cualquier campo de precio sobrante se rechaza por el esquema", () => {
    const ok = { slug: "p", blockId: "b1", requestId: "req-0123456789abcdef", selection: { plan: "basico", interval: "month" }, values: { name: "A", email: "a@b.es" }, consent: true };
    expect(studioQuoteInput.safeParse(ok).success).toBe(true);
    expect(studioQuoteInput.safeParse({ ...ok, totalCents: 1 }).success).toBe(false);
    expect(studioQuoteInput.safeParse({ ...ok, selection: { ...ok.selection, monthlyCents: 1 } }).success).toBe(false);
    expect(studioQuoteInput.safeParse({ ...ok, tenantId: "otra" }).success).toBe(false);
    expect(studioQuoteInput.safeParse({ ...ok, tenant: "otra" }).success).toBe(false);
    expect(Object.keys(studioQuoteRouter._def.procedures)).toEqual(["request"]);
  });
  it("selección no válida o no ofrecida por el bloque: 409 sin registrar (plan inexistente, plan no marcado, producto inexistente, producto no contratable)", async () => {
    const s = setup();
    expect((await fails(processQuoteRequest(input({ selection: { plan: "no-existe", interval: "month" } }), "ip", s.deps))).code).toBe("CONFLICT");
    const limited = setup("acme", {}, { ...(BLOCK_DATA as object), planKeys: "basico" });
    expect((await fails(processQuoteRequest(input({ selection: { plan: "pro", interval: "month" } }), "ip", limited.deps))).reason).toBe("plan_unavailable");
    const e = await fails(processQuoteRequest(input({ selection: { plan: "basico", interval: "month", items: [{ key: "no-existe" }] } }), "ip", s.deps));
    expect(e).toMatchObject({ code: "CONFLICT", reason: "invalid_selection" });
    const nye = await fails(processQuoteRequest(input({ selection: { plan: "basico", interval: "month", items: [{ key: "experience-1", quantity: 1 }], metrics: {} } }), "ip", s.deps));
    expect(nye).toBeNull(); // a presupuesto, pero contratable por solicitud: válido
    expect(s.leads.length).toBe(1);
  });
  it("idempotencia: la misma clave y selección devuelve lo mismo sin otra oportunidad; con otra selección, 409", async () => {
    const s = setup();
    const a = await processQuoteRequest(input(), "ip", s.deps);
    const b = await processQuoteRequest(input(), "ip", s.deps);
    expect(s.leads).toHaveLength(1);
    expect(a).toMatchObject({ ok: true, id: 1, replay: false });
    expect(b).toMatchObject({ ok: true, id: 1, replay: true });
    const e = await fails(processQuoteRequest(input({ selection: { plan: "pro", interval: "month" } }), "ip", s.deps));
    expect(e).toMatchObject({ code: "CONFLICT", reason: "idempotency_mismatch" });
    // dos pulsaciones a la vez: una sola oportunidad
    const t = setup();
    const [x, y] = await Promise.all([processQuoteRequest(input(), "ip", t.deps), processQuoteRequest(input(), "ip", t.deps)]);
    expect(t.leads).toHaveLength(1);
    expect([x, y].filter((r) => r.ok && r.replay)).toHaveLength(1);
    expect(quoteFingerprint({ plan: "a", interval: "month", items: [{ key: "x" }, { key: "y", quantity: 2 }] })).toBe(quoteFingerprint({ plan: "a", interval: "month", items: [{ key: "y", quantity: 2 }, { key: "x" }] }));
  });
  it("estados distintos: 429 límite, 503 catálogo caído o sin catálogo propio, 404 bloque inexistente o sin formulario, 400 clave de idempotencia rara", async () => {
    expect((await fails(processQuoteRequest(input(), "ip", setup("acme", { allow: () => false }).deps))).code).toBe("TOO_MANY_REQUESTS");
    expect((await fails(processQuoteRequest(input(), "ip", setup("gamma").deps))).code).toBe("SERVICE_UNAVAILABLE"); // empresa sin catálogo: nada de caer en otro
    expect((await fails(processQuoteRequest(input(), "ip", setup("acme", { loadCatalog: async () => { throw new Error("caído"); } }).deps))).code).toBe("SERVICE_UNAVAILABLE");
    expect((await fails(processQuoteRequest(input(), "ip", setup("acme", { getBlock: async () => null }).deps))).code).toBe("NOT_FOUND");
    expect((await fails(processQuoteRequest(input(), "ip", setup("acme", {}, { ...(BLOCK_DATA as object), requestMode: "links" }).deps))).code).toBe("NOT_FOUND");
    expect((await fails(processQuoteRequest(input({ requestId: "x" }), "ip", setup().deps))).code).toBe("BAD_REQUEST");
    expect((await fails(processQuoteRequest(input({ selection: { plan: "BAD KEY", interval: "month" } as never }), "ip", setup().deps))).code).toBe("BAD_REQUEST");
  });
  it("validación del formulario (CAP-07): correo no válido o sin consentimiento = errores por campo y nada se registra; campo trampa y envío instantáneo = respuesta de éxito sin lead", async () => {
    const s = setup();
    const bad = await processQuoteRequest(input({ values: { ...PERSON, email: "no-es-correo" } }), "ip", s.deps);
    expect(bad).toMatchObject({ ok: false, errors: { f1: expect.any(String) } });
    const noConsent = await processQuoteRequest(input({ consent: false }), "ip", s.deps);
    expect(noConsent).toMatchObject({ ok: false, errors: { consent: expect.any(String) } });
    expect(s.leads).toHaveLength(0);
    const trap = await processQuoteRequest(input({ website: "http://spam" }), "ip", s.deps);
    const fast = await processQuoteRequest(input({ requestId: "req-fedcba9876543210", elapsedMs: 100 }), "ip", s.deps);
    expect(trap).toMatchObject({ ok: true, id: 0 });
    expect(fast).toMatchObject({ ok: true, id: 0 });
    expect(s.leads).toHaveLength(0);
  });
  it("el aviso de duplicado de CAP-07 sigue funcionando: mismo correo y bloque = nota en la oportunidad existente", async () => {
    const s = setup("acme", {});
    s.deps.submit.findRecent = async () => ({ leadId: 41 });
    const r = await processQuoteRequest(input(), "ip", s.deps);
    expect(r).toMatchObject({ ok: true, id: 41 });
    expect(s.leads).toHaveLength(0);
    expect(s.notes[0]).toContain("Plan: Básico");
  });
  it("AISLAMIENTO entre dos empresas: cada solicitud usa el catálogo y el CRM de su empresa; las claves de una no existen en la otra", async () => {
    const a = setup("acme");
    const b = setup("beta");
    const ra = await processQuoteRequest(input({ selection: { plan: "basico", interval: "month" } }), "ip", a.deps);
    const rb = await processQuoteRequest(input({ selection: { plan: "gold", interval: "month", items: [{ key: "experience-9" }] } }), "ip", b.deps);
    expect(ra).toMatchObject({ ok: true, totals: { monthlyCents: 2000, taxIncluded: false } });
    expect(rb).toMatchObject({ ok: true, totals: { monthlyCents: 2420, onceCents: 1210, taxIncluded: true } });
    expect(a.leads.every((l) => l.tenant === "acme")).toBe(true);
    expect(b.leads.every((l) => l.tenant === "beta")).toBe(true);
    expect(String(b.leads[0].message)).not.toMatch(/Básico|Taller/);
    // la clave de beta en acme y la de acme en beta se rechazan
    expect((await fails(processQuoteRequest(input({ requestId: "req-aaaaaaaaaaaaaaaa", selection: { plan: "gold", interval: "month" } }), "ip", setup("acme").deps))).reason).toBe("plan_unavailable");
    expect((await fails(processQuoteRequest(input({ requestId: "req-bbbbbbbbbbbbbbbb", selection: { plan: "basico", interval: "month" } }), "ip", setup("beta").deps))).reason).toBe("plan_unavailable");
    // la misma clave de idempotencia en dos empresas no se cruza
    const sharedStore = new MemoryIdempotencyStore();
    const a2 = setup("acme", { idempotency: sharedStore });
    const b2 = setup("beta", { idempotency: sharedStore });
    await processQuoteRequest(input({ requestId: "req-cccccccccccccccc" }), "ip", a2.deps);
    const rb2 = await processQuoteRequest(input({ requestId: "req-cccccccccccccccc", selection: { plan: "gold", interval: "month" } }), "ip", b2.deps);
    expect(rb2).toMatchObject({ ok: true, replay: false });
    expect(b2.leads).toHaveLength(1);
  });
  it("con el catálogo concedido el bloque no toca el propio y viceversa (la fuente la fija el bloque publicado, no el navegador)", async () => {
    const s = setup("acme", {}, { ...(BLOCK_DATA as object), source: undefined });
    delete (s.deps as { loadCatalog?: unknown }).loadCatalog;
    const spy = vi.fn(async () => null);
    s.deps.loadCatalog = spy;
    const e = await fails(processQuoteRequest(input(), "ip", s.deps));
    expect(spy).toHaveBeenCalledWith("granted");
    expect(e.code).toBe("SERVICE_UNAVAILABLE");
  });
});

describe("permisos y exposición", () => {
  it("la solicitud es pública (la web no tiene sesión) y se limita a ese único procedimiento; la gestión del catálogo sigue siendo del equipo", () => {
    expect(PUBLIC_TRPC_ROUTES.has("studioQuote.request")).toBe(true);
    for (const p of ["studioCatalog.listPlans", "studioCatalog.listProducts", "studioCatalog.overview", "studioCatalog.createPlan"]) expect(PUBLIC_TRPC_ROUTES.has(p), p).toBe(false);
    expect([...PUBLIC_TRPC_ROUTES].filter((p) => p.startsWith("studioQuote."))).toEqual(["studioQuote.request"]);
  });
  it("el inspector lee el catálogo con permisos de edición del Studio; publicar el catálogo exige publicación (sin cambios respecto a la Fase A)", () => {
    expect(studioLevelFor("studioCatalog.listPlans")).toBe("edit");
    expect(studioLevelFor("studioCatalog.listProducts")).toBe("edit");
    expect(studioLevelFor("studioCatalog.publishPrice")).toBe("publish");
  });
  it("QUOTE_CATALOG_ROUTE: sigue apagada por defecto y la concesión «catalogo-cotizador» no se activa desde este código", async () => {
    const { installQuoteCatalogRoute } = await import("./dataSources/installQuoteCatalogRoute");
    const app = { get: vi.fn() };
    expect(installQuoteCatalogRoute(app as never, {} as NodeJS.ProcessEnv)).toBe(false);
    expect(installQuoteCatalogRoute(app as never, { QUOTE_CATALOG_ROUTE: "off" } as NodeJS.ProcessEnv)).toBe(false);
    expect(app.get).not.toHaveBeenCalled();
  });
  it("las opciones del bloque se aplican igual en el navegador y en el servidor (misma función de restricciones)", () => {
    const o = readQuoteBlock({ planKeys: "basico", visibleKeys: "experience-1", hiddenMetrics: "users" } as never);
    expect(quoteEngineOptions(o)).toEqual({ allowedPlans: ["basico"], allowedItems: ["experience-1"], hiddenMetrics: ["users"] });
  });
});

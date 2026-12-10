/**
 * Entidades fiscales: el alta aplica el MISMO límite que muestra Cuotas (plan vigente, concesiones sin cargo y
 * excepciones), y perder el plan conserva lo que ya existe. API real del plano de control con base de datos real.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startElephantStack, DAY, type ElephantStack, type Res } from "./elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;

describe.skipIf(!URL_)("límite de entidades fiscales (e2e)", () => {
  let s: ElephantStack;
  let companyId = 0;
  let tenantId = "";
  let enterpriseId = 0;
  let n = 0;

  const op = (method: string, p: string, body?: unknown, token?: string) => s.cp(method, p, { token: token ?? s.operatorTokens.admin, body });
  const ok = (r: Res, status = 200) => {
    if (r.status !== status) throw new Error(`HTTP ${r.status} ${r.raw.slice(0, 500)}`);
    return r.json;
  };
  const grant = async (productKey: string, endsAt: number | null, extra: Record<string, unknown> = {}) =>
    ok(await op("POST", `/courtesy/companies/${companyId}/grants`, { productKey, endsAt, reason: "Prueba de límites", ...extra })).grant;
  const create = () => {
    n += 1;
    return op("POST", `/tenants/${tenantId}/fiscal-entities`, { entityId: `sociedad-${n}`, legalName: `Sociedad ${n} SL`, taxId: `B1000000${n}` });
  };
  /** Lo que se ve en Cuotas y lo que usa el alta: tienen que ser el mismo número. */
  const limit = async () => {
    const policy = ok(await op("GET", `/tenants/${tenantId}/quotas/policy`, undefined));
    const shown = policy.business.find((b: { metric: string }) => b.metric === "fiscal_entities").limit as number | null;
    const org = ok(await op("GET", `/tenants/${tenantId}/organization`, undefined));
    expect(org.limits.fiscal_entities).toBe(shown);
    return shown;
  };
  const active = async () => (ok(await op("GET", `/tenants/${tenantId}/organization`, undefined)).used as { fiscal_entities: number }).fiscal_entities;
  const exception = async (newLimit: number) =>
    ok(await op("POST", `/tenants/${tenantId}/quotas/exceptions`, { metric: "fiscal_entities", newLimit, reason: "Excepción de la prueba", startsAt: s.clock.now, expiresAt: Date.now() + 90 * DAY }), 201).exception;
  const rejected = async (max: number) => {
    const before = await active();
    const r = await create();
    expect(r.status).toBe(422);
    expect(r.json.message).toContain(`El límite vigente es de ${max} `);
    expect(await active()).toBe(before);
  };

  beforeAll(async () => {
    s = await startElephantStack(URL_!, { label: "fisc" });
    companyId = ok(await op("POST", "/crm/companies", { name: "Sociedades Piloto" }, s.adminToken), 201).company.id;
    const contact = ok(await op("POST", `/crm/companies/${companyId}/contacts`, { name: "Administradora Piloto", email: `admin-${s.run}@piloto.example` }, s.adminToken), 201).contact;
    tenantId = `fisc-${s.run}`;
    await grant("essential", null, { platform: { tenantId, adminContactId: contact.id } });
    s.tenants.push(tenantId);
  }, 180_000);

  afterAll(async () => {
    await s?.close();
  }, 120_000);

  it("plan con límite (Essential concedido): una entidad; la segunda se rechaza", async () => {
    expect(await limit()).toBe(1);
    ok(await create());
    await rejected(1);
  });

  it("una excepción de cuota amplía el límite hasta su valor, y al retirarla vuelve el del plan", async () => {
    const e = await exception(2);
    expect(await limit()).toBe(2);
    ok(await create());
    await rejected(2);
    ok(await op("POST", `/tenants/${tenantId}/quotas/exceptions/${e.id}/revoke`, { reason: "Fin de la excepción" }));
    expect(await limit()).toBe(1);
    // Por encima del límite: no se borra nada, solo se bloquean las altas
    expect(await active()).toBe(2);
    await rejected(1);
  });

  it("Enterprise concedido sin cargo: sin límite, se pueden dar de alta más", async () => {
    enterpriseId = (await grant("enterprise", null)).id;
    expect(await limit()).toBeNull();
    ok(await create());
    ok(await create());
    expect(await active()).toBe(4);
  });

  it("con Enterprise, una excepción más baja también manda", async () => {
    const e = await exception(4);
    expect(await limit()).toBe(4);
    await rejected(4);
    ok(await op("POST", `/tenants/${tenantId}/quotas/exceptions/${e.id}/revoke`, { reason: "Fin de la excepción" }));
    expect(await limit()).toBeNull();
  });

  it("al retirar la concesión vuelve el límite de lo que sigue vigente y se conservan las entidades", async () => {
    ok(await op("POST", `/courtesy/grants/${enterpriseId}/revoke`, { reason: "Fin del piloto" }));
    const max = await limit();
    expect(max).toBe(1);
    expect(await active()).toBe(4);
    await rejected(1);
  });

  it("una concesión vencida deja de contar sin que nadie la retire", async () => {
    await grant("enterprise", s.clock.now + 10 * DAY);
    expect(await limit()).toBeNull();
    ok(await create());
    s.clock.now += 11 * DAY;
    expect(await limit()).toBe(1);
    expect(await active()).toBe(5);
    await rejected(1);
  });
});

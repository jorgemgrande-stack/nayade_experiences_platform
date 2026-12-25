import { describe, expect, it } from "vitest";
import { HttpZadarmaClient, ZadarmaError, type ZadarmaFetch } from "./client";
import { MemoryPartnerClientStore, PartnerService, tenantSpainJourney, type PartnerDeps } from "./partnerClients";
import { ZadarmaServiceError } from "./deps";
import { isPilotAllowed } from "./pilotReadOnly";
import { SIM_CONFIRM_CODE, SimDirectory, SimulatedZadarmaClient } from "./simulated";
import { makeKit } from "./testkit";
import { currentSpainStep, spainJourney, stageOf, factsFromProviderClient } from "../../shared/zadarmaSocios";

const KEY = "ci-only-placeholder-not-a-secret-key01";
const SECRET = "ci-only-placeholder-not-a-secret-sec01";

function setup(o: { mode?: "simulated" | "live"; sw?: boolean; open?: boolean; api?: boolean } = {}) {
  const directory = new SimDirectory();
  const sim = new SimulatedZadarmaClient(undefined, directory);
  const store = new MemoryPartnerClientStore();
  sim.scenario.registration = "link";
  const calls: string[] = [];
  const api = new Proxy(sim, { get: (t, p) => { const v = Reflect.get(t, p); return typeof v === "function" && ["registerUser", "confirmRegistration"].includes(String(p)) ? (...a: unknown[]) => { calls.push(String(p)); return (v as (...x: unknown[]) => unknown).apply(t, a); } : v; } });
  const deps: PartnerDeps = {
    store, partnerApi: async () => (o.api === false ? null : api), mode: () => o.mode ?? "simulated", realActionsOpen: () => o.open ?? false,
    registrationSwitch: () => o.sw ?? false, now: () => new Date("2026-12-23T10:00:00Z"),
  };
  return { svc: new PartnerService(deps), store, sim, calls };
}
const client = { tenantSlug: "empresa-uno", email: "Cliente@Uno.example", firstName: "Ana" };
const ok = { confirm: true, by: 1 };

describe("lecturas del socio (cliente HTTP)", () => {
  const fetchOf = (body: unknown, seen: string[] = []): ZadarmaFetch => async (url, init) => { seen.push(`${init.method} ${url}`); return { status: 200, text: async () => JSON.stringify(body) }; };
  it("normaliza la cuenta del socio sin inventar campos ausentes", async () => {
    const c = new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch: fetchOf({ status: "success", balance: 12.5, currency: "EUR", reseller_fee: 10 }) });
    expect(await c.resellerAccount()).toEqual({ balance: 12.5, credit: null, currency: "EUR", resellerFee: 10, userFee: null });
  });
  it("lista clientes con paginación y sin mezclar nulos con ceros", async () => {
    const seen: string[] = [];
    const c = new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch: fetchOf({ status: "success", total: 1, total_pages: 1, page: 1, users: [{ id: 77, email: "a@b.example", balance: "3.10", currency: "EUR", is_active: true, allow_api_requests: false }] }, seen) });
    const p = await c.resellerUsers(1);
    expect(seen[0]).toMatch(/^GET https:\/\/api\.zadarma\.com\/v1\/reseller\/users\/list\/\?page=1/);
    expect(p).toMatchObject({ total: 1, totalPages: 1, page: 1 });
    expect(p.clients[0]).toMatchObject({ id: "77", balance: 3.1, active: true, allowApi: false, sipsCount: null, firstName: null });
  });
  it("traduce el rechazo de distribuidor", async () => {
    const f: ZadarmaFetch = async () => ({ status: 403, text: async () => JSON.stringify({ status: "error", message: "Forbidden: reseller only" }) });
    const c = new HttpZadarmaClient({ credentials: { userKey: KEY, userSecret: SECRET }, fetch: f });
    await expect(c.resellerUsers(1)).rejects.toMatchObject({ kind: "not_distributor" });
  });
  it("las lecturas del socio ya están en la lista del piloto; el alta y las claves no", () => {
    for (const p of ["/v1/reseller/account/info/", "/v1/reseller/users/list/"]) expect(isPilotAllowed("GET", p)).toBe(true);
    expect(isPilotAllowed("POST", "/v1/reseller/users/registration/new/")).toBe(false);
    expect(isPilotAllowed("GET", "/v1/reseller/users/api_key/")).toBe(false);
  });
});

describe("cuenta y clientes del socio", () => {
  it("sin claves de socio: no disponible, sin datos inventados", async () => {
    const { svc } = setup({ api: false });
    expect(await svc.account()).toMatchObject({ available: false, kind: "no_credentials" });
    expect(await svc.clients()).toMatchObject({ available: false });
  });
  it("recargas, comisiones y liquidaciones constan como no disponibles", async () => {
    const a = await setup().svc.account();
    expect(a.available && a.topups.available === false && a.commissions.available === false && a.settlements.available === false).toBe(true);
  });
  it("not_distributor se explica, no se oculta", async () => {
    const { svc, sim } = setup();
    sim.resellerAccount = async () => { throw new ZadarmaError("not_distributor", "x"); };
    expect(await svc.account()).toMatchObject({ available: false, kind: "not_distributor" });
  });
});

describe("registro de clientes asociados", () => {
  it("exige confirmación expresa", async () => {
    const { svc, calls } = setup();
    await expect(svc.register(client, { confirm: false as unknown as boolean, by: 1 })).rejects.toBeInstanceOf(ZadarmaServiceError);
    expect(calls).toEqual([]);
  });
  it("en modo real está cerrado por defecto (interruptor apagado) y no sale ninguna petición", async () => {
    const { svc, calls, store } = setup({ mode: "live", sw: false, open: true });
    await expect(svc.register(client, ok)).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toEqual([]);
    expect(await store.list()).toEqual([]);
  });
  it("en modo real también exige la autorización de acciones reales", async () => {
    const { svc, calls } = setup({ mode: "live", sw: true, open: false });
    await expect(svc.register(client, ok)).rejects.toMatchObject({ code: "forbidden" });
    expect(calls).toEqual([]);
  });
  it("simulado: registra, espera la confirmación del cliente y lo ve activo tras su confirmación", async () => {
    const { svc, sim, store } = setup();
    const r = await svc.register(client, ok);
    expect(r).toMatchObject({ tenantSlug: "empresa-uno", email: "cliente@uno.example", stage: "awaiting_confirmation", confirmation: "link", providerUserId: null });
    sim.clickLink("cliente@uno.example");
    const after = await svc.refresh("empresa-uno");
    expect(after.providerUserId).toBeTruthy();
    expect(after.stage).toBe("confirmed");
    expect((await store.byProviderUser(after.providerUserId!))?.tenantSlug).toBe("empresa-uno");
    const list = await svc.clients();
    expect(list.available && list.clients[0]).toMatchObject({ tenantSlug: "empresa-uno", stage: "confirmed", active: true });
  });
  it("no registra dos veces la misma empresa ni el mismo cliente en dos empresas", async () => {
    const { svc, sim } = setup();
    await svc.register(client, ok);
    sim.clickLink("cliente@uno.example");
    await svc.refresh("empresa-uno");
    await expect(svc.register(client, ok)).rejects.toMatchObject({ code: "conflict" });
    await expect(svc.register({ ...client, tenantSlug: "empresa-dos" }, ok)).rejects.toBeDefined();
    const second = await svc.register({ ...client, tenantSlug: "empresa-dos", email: "otro@dos.example" }, ok);
    expect(second.tenantSlug).toBe("empresa-dos");
  });
  it("modo código: se confirma con el código del correo y solo con confirmación expresa", async () => {
    const { svc, sim } = setup();
    sim.scenario.registration = "code";
    expect((await svc.register(client, ok)).confirmation).toBe("code");
    await expect(svc.confirmWithCode("empresa-uno", SIM_CONFIRM_CODE, { confirm: false as unknown as boolean })).rejects.toMatchObject({ code: "invalid_input" });
    await expect(svc.confirmWithCode("empresa-uno", "000000", { confirm: true })).rejects.toBeDefined();
    expect((await svc.confirmWithCode("empresa-uno", SIM_CONFIRM_CODE, { confirm: true })).stage).toBe("confirmed");
  });
  it("tiempo agotado: queda en registro y no se repite el alta", async () => {
    const { svc, sim, store } = setup();
    sim.scenario.nextRegistrationTimeout = "executed";
    await expect(svc.register(client, ok)).rejects.toMatchObject({ code: "unavailable" });
    expect((await store.byTenant("empresa-uno"))?.stage).toBe("registering");
    sim.clickLink("cliente@uno.example");
    expect((await svc.refresh("empresa-uno")).providerUserId).toBeTruthy();
  });
  it("valida datos antes de llamar", async () => {
    const { svc, calls } = setup();
    for (const bad of [{ ...client, tenantSlug: "../x" }, { ...client, email: "no" }, { ...client, firstName: " " }, { ...client, country: "ESP" }]) await expect(svc.register(bad, ok)).rejects.toMatchObject({ code: "invalid_input" });
    expect(calls).toEqual([]);
  });
});

describe("vinculación cliente de Zadarma - empresa", () => {
  it("vincula, es única en los dos sentidos y no existe vinculación a usuarios ajenos", async () => {
    const { svc, sim } = setup();
    await svc.register(client, ok);
    sim.clickLink("cliente@uno.example");
    const id = (await svc.refresh("empresa-uno")).providerUserId!;
    await expect(svc.link({ tenantSlug: "empresa-dos", providerUserId: id }, 1)).rejects.toMatchObject({ code: "conflict" });
    await expect(svc.link({ tenantSlug: "empresa-uno", providerUserId: "999999" }, 1)).rejects.toMatchObject({ code: "not_found" });
    await expect(svc.link({ tenantSlug: "Empresa Uno", providerUserId: id }, 1)).rejects.toMatchObject({ code: "invalid_input" });
    expect((await svc.link({ tenantSlug: "empresa-uno", providerUserId: id }, 1)).providerUserId).toBe(id);
  });
  it("vincula a una empresa un cliente que ya existía como asociado", async () => {
    const { svc, sim } = setup();
    await sim.registerUser({ email: "previo@x.example", firstName: "P", country: "ES" });
    sim.clickLink("previo@x.example");
    const u = await sim.findUser({ email: "previo@x.example" });
    const row = await svc.link({ tenantSlug: "empresa-tres", providerUserId: u!.id }, 5);
    expect(row).toMatchObject({ tenantSlug: "empresa-tres", email: "previo@x.example", createdBy: 5 });
  });
  it("sincroniza solo las empresas vinculadas", async () => {
    const { svc, sim, store } = setup();
    await svc.register(client, ok);
    sim.clickLink("cliente@uno.example");
    await svc.refresh("empresa-uno");
    const u = await sim.findUser({ email: "cliente@uno.example" });
    await sim.topupUser(u!.id, 10, "EUR");
    expect(await svc.sync()).toEqual({ pages: 1, updated: 1 });
    expect(await store.byTenant("empresa-uno")).toMatchObject({ stage: "funded", lastBalance: 10 });
  });
});

describe("recorrido de España", () => {
  it("modela el orden y quién hace cada paso", () => {
    const s = spainJourney({ requested: true, registrationFiled: true, confirmed: false, funded: null, numberOrdered: null, numberActive: null, servicesConfigured: null });
    expect(s.map((x) => x.state)).toEqual(["done", "done", "current", "todo", "todo", "todo", "todo", "todo"]);
    expect(currentSpainStep(s)?.id).toBe("confirmation");
    const owners = Object.fromEntries(s.map((x) => [x.id, x.owner]));
    expect(owners).toMatchObject({ registration: "big_elephant", confirmation: "client_on_zadarma", recharge: "client_on_zadarma", number_order: "client_on_zadarma", activation: "elephant_auto" });
  });
  it("un paso posterior hecho da por hechos los anteriores aunque no conste su dato", () => {
    const s = spainJourney({ requested: null, registrationFiled: null, confirmed: null, funded: null, numberOrdered: null, numberActive: true, servicesConfigured: null });
    expect(s.slice(0, 7).every((x) => x.state === "done")).toBe(true);
    expect(s[7]).toMatchObject({ id: "services", state: "current" });
  });
  it("el saldo no se supone: sin saldo informado, no consta recarga", () => {
    expect(factsFromProviderClient({ active: true, balance: null }).funded).toBeNull();
    expect(stageOf(factsFromProviderClient({ active: true, balance: null }))).toBe("confirmed");
    expect(stageOf(factsFromProviderClient({ active: true, balance: 5 }))).toBe("funded");
    expect(stageOf(factsFromProviderClient({ active: false, balance: 5 }), { awaitingConfirmation: true })).toBe("awaiting_confirmation");
  });
  it("visto desde la empresa: solo con sus datos, sin cuenta no consta nada más allá de la solicitud", async () => {
    const kit = makeKit();
    const empty = await tenantSpainJourney(kit.deps);
    expect(empty.steps.every((s) => s.state !== "done")).toBe(true);
    expect(empty.balance).toBeNull();
    await kit.deps.store.saveAccount({ state: "pending_link", mode: "simulated" });
    const pending = await tenantSpainJourney(kit.deps);
    expect(currentSpainStep(pending.steps)?.id).toBe("confirmation");
  });
});

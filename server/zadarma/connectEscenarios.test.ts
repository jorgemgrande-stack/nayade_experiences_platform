/**
 * Cierre de Elephant Connect (27/12): escenarios A, D, E, M y N del bloque Voice con datos sintéticos (sin proveedor, sin llamadas reales).
 *  A solo Voice · D Connect completo · E ninguno de los tres · M un módulo cancelado y otros activos · N empresa nueva sin configurar.
 * Se comprueba, por escenario: acceso (navegación/permisos de módulo), uso (llamada consolidada), historial, consumo, cancelación,
 * aislamiento entre empresas y reversión. Los destinos hacia Vapi solo salen de números propios.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryCapabilityStore } from "../_core/capabilities/store";
import { configureCapabilityAccess, _resetCapabilityAccessForTests } from "../_core/capabilities/access";
import { runWithTenant } from "../_core/tenant";
import { moduleAccess } from "./runtime";
import { CallsService } from "./calls";
import { NumbersService, companyNumbers } from "./numbers";
import { vapiDestinationForCompany } from "./vapiDestination";
import { callEvent, HOLDER, makeKit } from "./testkit";

const env = { ...process.env };
const actor = { type: "operator", id: "test" } as never;
type St = "active" | "pending_setup" | "cancelled";
let store: MemoryCapabilityStore;
const put = (tenant: string, capabilityId: string, status: St) =>
  store.apply(tenant, [{ capabilityId, siteId: "", status, validUntil: null, source: `courtesy:${capabilityId}` }], { actor, now: 1 } as never);
const open = (tenant: string, o: { setup?: boolean; write?: boolean } = {}) =>
  runWithTenant(tenant, async () => {
    const a = await moduleAccess(o.write ?? false, { setup: o.setup });
    return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v.allowed]));
  });
const licensed = (tenant: string) => runWithTenant(tenant, async () => Object.values(await moduleAccess(true)).some((a) => a.allowed));

beforeEach(() => {
  process.env.TENANT_MODE = "multi";
  process.env.ZADARMA_MODE = "simulated";
  process.env.ZADARMA_SMS_ENABLED = "1";
  store = new MemoryCapabilityStore();
  configureCapabilityAccess(store, { enforce: true, ttlMs: 0 });
});
afterEach(() => {
  _resetCapabilityAccessForTests();
  process.env = { ...env };
});

const DID = "34910000011";
async function company() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  await new NumbersService(k.deps).registerAccount(HOLDER);
  await new NumbersService(k.deps).orderNumber({ directionId: "3001", numberId: "sim-34910000011", e164: "+34910000011", actor: 1 });
  return { ...k, calls: new CallsService(k.deps) };
}
const ev = (e: string, id: string, x: Record<string, unknown> = {}) => callEvent(e, id, { caller_id: "34600111222", called_did: DID, ...x });
/** Entrante a 100 y 101: la 100 cancela, la 101 contesta 40 s. */
const answeredCall = (id: string) => [
  ev("NOTIFY_START", id), ev("NOTIFY_INTERNAL", id, { internal: "100" }), ev("NOTIFY_INTERNAL", id, { internal: "101" }),
  ev("NOTIFY_ANSWER", id, { internal: "101", destination: DID }),
  ev("NOTIFY_END", id, { internal: "100", duration: 0, disposition: "cancel" }),
  ev("NOTIFY_END", id, { internal: "101", duration: 40, disposition: "answered" }),
];
const run = async (c: CallsService, events: Array<Record<string, unknown>>) => { for (const e of events) await c.handle(e); };

describe("A · solo Voice", () => {
  it("abre voz, centralita y SMS, no WhatsApp; el webhook se acepta", async () => {
    await put("t-a", "voice-ai", "active");
    expect(await open("t-a")).toEqual({ voice: true, whatsapp: false, pbx: true, sms: true });
    expect(await licensed("t-a")).toBe(true);
  });
  it("uso → historial → consumo: una llamada contestada por la 101 consta una vez, sin pendiente y con 40 s", async () => {
    const { calls, store: s } = await company();
    const r = [];
    for (const e of answeredCall("a1")) r.push(await calls.handleDetailed(e));
    const list = await calls.list({});
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ disposition: "answered", missed: false, answeredBy: "101" });
    expect(await s.followups({ state: "pending" })).toHaveLength(0);
    expect(r.filter((x) => x.billable?.newCall)).toHaveLength(1);
    expect(r.reduce((n, x) => n + (x.billable?.extraSeconds ?? 0), 0)).toBe(40);
  });
  it("destino hacia el asistente: solo del número propio", async () => {
    const { deps } = await company();
    expect(await vapiDestinationForCompany(deps, "+34910000011")).toEqual({ ok: true, destination: "+34910000011@sip.vapi.ai" });
    expect(await vapiDestinationForCompany(deps, "+34600000000")).toMatchObject({ ok: false, reason: "not_company_number" });
  });
});

describe("D · Connect completo", () => {
  it("Voice + WhatsApp AI + Phone abren todo; cancelar Voice cierra la voz y conserva el resto; reactivar lo restituye", async () => {
    for (const c of ["voice-ai", "whatsapp-ai", "phone"]) await put("t-d", c, "active");
    expect(await open("t-d")).toEqual({ voice: true, whatsapp: true, pbx: true, sms: true });
    await put("t-d", "voice-ai", "cancelled");
    expect(await open("t-d")).toEqual({ voice: false, whatsapp: true, pbx: true, sms: true });
    await put("t-d", "voice-ai", "active");
    expect(await open("t-d")).toEqual({ voice: true, whatsapp: true, pbx: true, sms: true });
  });
  it("aislamiento: dos empresas con datos distintos no comparten historial, números ni destino", async () => {
    const a = await company();
    const b = await company();
    await run(a.calls, answeredCall("d1"));
    expect(await a.calls.list({})).toHaveLength(1);
    expect(await b.calls.list({})).toHaveLength(0);
    // la misma pbx_call_id en otra empresa es otra llamada
    await run(b.calls, [ev("NOTIFY_START", "d1"), ev("NOTIFY_END", "d1", { internal: "100", duration: 0, disposition: "cancel" })]);
    expect((await a.calls.list({}))[0]).toMatchObject({ disposition: "answered" });
    expect((await b.calls.list({}))[0]).toMatchObject({ missed: true });
    expect(await vapiDestinationForCompany(b.deps, "+34910000011")).toMatchObject({ ok: true }); // su propio número
    expect(await companyNumbers(a.deps)).toEqual(["+34910000011"]);
  });
});

describe("E · ninguno de los tres", () => {
  it("no se abre nada y el webhook se ignora como «no licenciado»", async () => {
    expect(await open("t-e")).toEqual({ voice: false, whatsapp: false, pbx: false, sms: false });
    expect(await open("t-e", { write: true, setup: true })).toEqual({ voice: false, whatsapp: false, pbx: false, sms: false });
    expect(await licensed("t-e")).toBe(false);
  });
  it("una empresa con licencia no abre la de otra sin ella", async () => {
    await put("t-con", "voice-ai", "active");
    expect(await licensed("t-con")).toBe(true);
    expect(await licensed("t-e")).toBe(false);
  });
});

describe("M · un módulo cancelado y otros activos", () => {
  it("Voice cancelado con WhatsApp AI y Phone activos: telefonía y WhatsApp siguen; solo cae la voz con IA", async () => {
    await put("t-m", "whatsapp-ai", "active");
    await put("t-m", "phone", "active");
    await put("t-m", "voice-ai", "cancelled");
    expect(await open("t-m")).toEqual({ voice: false, whatsapp: true, pbx: true, sms: true });
  });
  it("cancelar también Phone cierra la telefonía, pero WhatsApp AI sigue; el historial ya guardado no se borra", async () => {
    const { calls } = await company();
    await run(calls, answeredCall("m1"));
    await put("t-m", "whatsapp-ai", "active");
    await put("t-m", "phone", "cancelled");
    await put("t-m", "voice-ai", "cancelled");
    expect(await open("t-m")).toEqual({ voice: false, whatsapp: true, pbx: false, sms: false });
    expect(await calls.list({})).toHaveLength(1); // consulta del histórico ya registrado: intacto
    await put("t-m", "phone", "active");
    expect(await open("t-m")).toMatchObject({ pbx: true, whatsapp: true });
  });
});

describe("N · empresa nueva sin configurar", () => {
  it("Phone pendiente de configurar: solo la configuración se abre; sin números ni historial; ningún destino hacia Vapi", async () => {
    await put("t-n", "phone", "pending_setup");
    expect((await open("t-n")).pbx).toBe(false);
    expect(await open("t-n", { setup: true })).toMatchObject({ pbx: true, voice: false });
    const k = makeKit();
    const calls = new CallsService(k.deps);
    expect(await companyNumbers(k.deps)).toEqual([]);
    expect(await calls.list({})).toEqual([]);
    expect(await vapiDestinationForCompany(k.deps, "+34910000011")).toMatchObject({ ok: false, reason: "not_company_number" });
    expect(await vapiDestinationForCompany(k.deps, "")).toMatchObject({ ok: false, reason: "invalid_number" });
  });
  it("sin configurar, una llamada que llegara por el webhook sobre un número que no es suyo no se registra nada", async () => {
    const k = makeKit();
    const calls = new CallsService(k.deps);
    await calls.handle(ev("NOTIFY_START", "n1"));
    await calls.handle(ev("NOTIFY_END", "n1", { internal: "100", duration: 0, disposition: "cancel" }));
    expect(await companyNumbers(k.deps)).toEqual([]);
    expect(await calls.list({})).toHaveLength(0);
    expect(await k.store.followups({ state: "pending" })).toHaveLength(0);
  });
});

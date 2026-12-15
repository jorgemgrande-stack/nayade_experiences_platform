/** Asistente y panel de telefonía: estados deducidos en el servidor, licencias, contratación externa y consulta cacheada. */
import { describe, expect, it } from "vitest";
import { ZadarmaError } from "./client";
import { NumbersService } from "./numbers";
import { OnboardingService, type Access, type Externals } from "./onboarding";
import { PbxService } from "./pbx";
import { makeKit, makeWorld } from "./testkit";

const KEYS = { userKey: "ci-only-placeholder-not-a-secret-key-asistente", userSecret: "ci-only-placeholder-not-a-secret-asistente" };
const yes = { allowed: true, reason: null };
const no = { allowed: false, reason: "No está incluido en tu plan." };
const ALL: Access = { voice: yes, whatsapp: yes, pbx: yes, sms: yes };
const ONLY_WHATSAPP: Access = { voice: no, whatsapp: yes, pbx: no, sms: no };

function setup(o: Parameters<typeof makeKit>[0] = {}, ext: Partial<Externals> = {}) {
  const k = makeKit(o);
  // Política real: ningún país contratable desde Elephant.
  k.flags.policy = { ...k.flags.policy, modalities: ["existing_account"], orderingCountries: [] };
  const svc = new OnboardingService(k.deps, { whatsappConnected: async () => false, voiceEngineReady: async () => false, ...ext });
  const numbers = new NumbersService(k.deps);
  return { ...k, svc, numbers };
}
async function connected(o: Parameters<typeof makeKit>[0] = {}, ext: Partial<Externals> = {}) {
  const s = setup(o, ext);
  await s.numbers.connectExistingAccount(KEYS);
  return s;
}
const service = (v: Awaited<ReturnType<OnboardingService["view"]>>, id: string) => v.services.find((x) => x.service === id)!;

describe("asistente de telefonía", () => {
  it("sin cuenta: pendiente de registro, modalidades con su estado y nada disponible", async () => {
    const { svc } = setup();
    const v = await svc.view(ALL);
    expect(v.process.state).toBe("registration_pending");
    expect(v.steps.account).toBe("todo");
    expect(v.modalities.map((m) => [m.id, m.enabled])).toEqual([["existing_account", true], ["reseller_api", false], ["partner_link", false]]);
    expect(v.modalities[1].note).toMatch(/Pendiente de activación/);
    expect(v.partnerPublicUrl).toBeNull();
    // Solo WhatsApp puede seguir adelante sin cuenta (con un número propio).
    expect(v.services.filter((s) => s.available).map((s) => s.service)).toEqual(["whatsapp"]);
  });

  it("guarda por dónde va y lo recupera (registro iniciado fuera)", async () => {
    const { svc } = setup();
    await svc.save({ accountPath: "create", invitationSent: true }, ALL);
    const v = await svc.view(ALL);
    expect(v.data.accountPath).toBe("create");
    expect(v.process.state).toBe("invitation_sent");
  });

  it("número contratado fuera: se detecta al sincronizar y el estado avanza hasta configurado", async () => {
    const { svc, sim, numbers, deps } = await connected();
    await svc.save({ waitingForNumber: true }, ALL);
    expect((await svc.view(ALL)).process.state).toBe("number_contract_pending");
    await svc.simulateExternalContract(sim, "+34910000011");
    let v = await svc.view(ALL);
    expect(v.process.state).toBe("number_detected");
    expect(sim.ledger.filter((l) => l.op === "order")).toHaveLength(0);
    await svc.save({ services: ["pbx"] }, ALL);
    await numbers.assign(v.numbers[0].id, "pbx", null, 1);
    v = await svc.view(ALL);
    expect(v.process.state).toBe("configuration_pending");
    expect(service(v, "pbx").state).toBe("needs_action");
    const pbx = new PbxService(deps);
    await pbx.save({ mainNumber: "+34910000011", greeting: { text: "Hola" }, extensions: [{ number: "101", name: "Recepción" }], groups: [], fallback: { type: "voicemail", destination: null }, voiceTransfer: { destination: null, message: null } }, 1);
    await pbx.apply();
    v = await svc.view(ALL);
    expect(service(v, "pbx").state).toBe("simulated_ok");
    expect(v.process.state).toBe("configured");
    expect(v.steps).toEqual({ account: "done", number: "done", services: "done", check: "done" });
  });

  it("tener número no conecta WhatsApp: queda pendiente de Meta hasta que Meta lo verifique", async () => {
    const a = await connected();
    await a.svc.simulateExternalContract(a.sim, "+34910000011");
    const id = (await a.numbers.numbers())[0].id;
    await a.numbers.assign(id, "whatsapp", null, 1);
    expect(service(await a.svc.view(ALL), "whatsapp").state).toBe("needs_action");
    const b = setup({}, { whatsappConnected: async () => true });
    expect(service(await b.svc.view(ALL), "whatsapp").state).toBe("operational");
  });

  it("número propio compatible: no necesita cuenta de telefonía y no cuenta como conectado", async () => {
    const { svc } = setup();
    await svc.save({ compatibleNumber: "+34 600 11 12 22" }, ONLY_WHATSAPP);
    const s = service(await svc.view(ONLY_WHATSAPP), "whatsapp");
    expect(s.state).toBe("needs_action");
    expect(s.available).toBe(true);
    await expect(svc.save({ compatibleNumber: "600" }, ONLY_WHATSAPP)).rejects.toThrow(/prefijo/);
  });

  it("la licencia se exige en el servidor y se enseña aparte del estado técnico", async () => {
    const { svc } = await connected();
    await expect(svc.save({ services: ["voice"] }, ONLY_WHATSAPP)).rejects.toThrow(/plan/);
    await expect(svc.save({ compatibleNumber: "+34600111222" }, { ...ALL, whatsapp: no })).rejects.toThrow(/plan/);
    const v = await svc.view(ONLY_WHATSAPP);
    expect(service(v, "voice").state).toBe("not_licensed");
    expect(v.commercial.find((c) => c.module === "voice")!.licensed).toBe(false);
  });

  it("un número para Voice y centralita a la vez: conflicto que requiere intervención", async () => {
    const { svc, sim, numbers } = await connected({}, { voiceEngineReady: async () => true });
    await svc.simulateExternalContract(sim, "+34910000011");
    const id = (await numbers.numbers())[0].id;
    await numbers.assign(id, "voice", null, 1);
    await numbers.assign(id, "pbx", null, 1);
    const v = await svc.view(ALL);
    expect(v.process.state).toBe("needs_attention");
    expect(service(v, "voice").pending.join(" ")).toMatch(/solo pueden ir a un sitio/);
    expect((await svc.voiceChecks(ALL)).checks.find((c) => c.label.startsWith("El número solo"))!.ok).toBe(false);
    expect((await svc.voiceChecks(ALL)).realCalls.blocked).toBe(true);
  });

  it("la contratación simulada no existe en modo real", async () => {
    const { svc, sim } = setup({ mode: "live", realActionsOpen: true });
    await expect(svc.simulateExternalContract(sim)).rejects.toThrow(/prueba/);
  });

  it("cada empresa solo ve lo suyo", async () => {
    const world = makeWorld();
    const a = await connected({ world, tenant: "a" });
    await a.svc.save({ waitingForNumber: true }, ALL);
    await a.svc.simulateExternalContract(a.sim, "+34910000011");
    const b = setup({ world, tenant: "b" });
    const v = await b.svc.view(ALL);
    expect(v.numbers).toEqual([]);
    expect(v.data.waitingForNumber).toBe(false);
  });
});

describe("panel de telefonía", () => {
  it("la pantalla no consulta al proveedor; «actualizar» guarda saldo, tarifa y consumo", async () => {
    const { svc, sim } = await connected();
    await svc.simulateExternalContract(sim, "+34910000011");
    sim.setBalance(3);
    let calls = 0;
    const real = sim.statistics.bind(sim);
    sim.statistics = async (a, b) => { calls++; return real(a, b); };
    expect((await svc.panel(ALL)).usage.status).toBe("never");
    expect(calls).toBe(0);
    await svc.setLowBalanceThreshold(5);
    await svc.refreshPanel();
    await svc.refreshPanel();
    expect(calls).toBe(1);
    const p = await svc.panel(ALL);
    expect(p.balance).toMatchObject({ amount: 3, low: true });
    expect(p.tariff.status).toBe("ok");
    expect(p.incidents.some((i) => /saldo/.test(i.message))).toBe(true);
    expect(calls).toBe(1);
  });

  it("dato sin permiso: se dice «pendiente de permiso», no se inventa", async () => {
    const { svc, sim } = await connected();
    sim.tariff = async () => null;
    sim.statistics = async () => { throw new ZadarmaError("auth", "sin permiso"); };
    await svc.refreshPanel();
    const p = await svc.panel(ALL);
    expect(p.tariff).toEqual({ status: "no_permission", value: null });
    expect(p.usage.status).toBe("no_permission");
  });

  it("sin cuenta no se consulta nada", async () => {
    await expect(setup().svc.refreshPanel()).rejects.toThrow(/conecta/i);
  });
});

// COM-02: con el número en la centralita, Elephant Voice se configura como extensión (respaldo), sin retirarlo ni pedir otro.
import { describe, expect, it } from "vitest";
import { NumbersService } from "./numbers";
import { OnboardingService, type Access, type Externals } from "./onboarding";
import { SipCredentialsService } from "./sipCredentials";
import { HOLDER, makeKit, orderOk } from "./testkit";

const access = Object.fromEntries(["voice", "pbx", "whatsapp", "sms"].map((m) => [m, { allowed: true, reason: null }])) as Access;
const externals: Externals = { whatsappConnected: async () => false, voiceEngineReady: async () => true };

async function company() {
  const k = makeKit();
  k.sim.scenario.registration = "created";
  const numbers = new NumbersService(k.deps);
  await numbers.registerAccount(HOLDER);
  await orderOk(k, "3001", "34910000011");
  const id = (await k.deps.store.numbers())[0].id;
  await numbers.assign(id, "pbx", null, 1);
  const onboarding = new OnboardingService(k.deps, externals);
  await onboarding.save({ services: ["pbx", "voice"] }, access);
  const voice = async () => (await onboarding.view(access)).services.find((s) => s.service === "voice")!;
  return { k, numbers, id, onboarding, voice };
}

describe("COM-02: agente de voz como extensión de la centralita", () => {
  it("no exige un número: ofrece la extensión y el número se queda en la centralita", async () => {
    const c = await company();
    const voice = await c.voice();
    expect(voice.viaExtension).toBe(true);
    expect(voice.available).toBe(true);
    expect(voice.pending.join(" ")).toContain("extensión SIP");
    expect(voice.pending.join(" ")).not.toContain("Elige el número");
    expect((await c.k.deps.store.numbers())[0].assignments.map((a) => a.module)).toEqual(["pbx"]);
  });
  it("con la extensión SIP guardada, las comprobaciones dejan de pedir número", async () => {
    const c = await company();
    await new SipCredentialsService(c.k.deps).save({ pbxId: "123456", extension: "103", password: "synthetic-pass-1" }, "user:1");
    expect((await c.voice()).works.join(" ")).toContain("Extensión SIP del agente guardada");
    const labels = (await c.onboarding.voiceChecks(access)).checks.map((x) => x.label);
    expect(labels).toContain("Extensión SIP del agente guardada");
    expect(labels).not.toContain("Número activo asignado al agente");
    const diag = (await c.onboarding.diagnosis(access)).items.find((i) => i.service === "voice_ai")!;
    expect(diag.checks[0]).toMatchObject({ label: "Extensión de la centralita para el agente", status: "ok" });
  });
  it("la ruta exclusiva del número no cambia: pasarlo a Voice sigue exigiendo confirmación", async () => {
    const c = await company();
    await expect(c.numbers.assign(c.id, "voice", null, 1)).rejects.toThrow(/Confirma el cambio/);
  });
});

// COM-03: contratado y sin marcar como operativo no es «No contratado».
import { describe, expect, it } from "vitest";
import { OnboardingService, type Access, type Externals } from "./onboarding";
import { makeKit } from "./testkit";

const access = (allowed: boolean) => Object.fromEntries(["voice", "pbx", "whatsapp", "sms"].map((m) => [m, { allowed, reason: allowed ? null : "No está incluido en tu plan." }])) as Access;
const externals: Externals = { whatsappConnected: async () => false, voiceEngineReady: async () => false, receptionLicensed: async () => false, receptionPendingSetup: async () => true };

describe("COM-03: licencia contratada y pendiente de configurar", () => {
  it("el asistente y el diagnóstico lo dicen así, sin invitar a comprar de nuevo", async () => {
    const service = new OnboardingService(makeKit().deps, externals);
    const view = await service.view(access(false), access(true));
    expect(view.services.find((s) => s.service === "voice")).toMatchObject({ state: "pending_setup", stateLabel: "Contratado, pendiente de configuración", available: false });
    const items = (await service.diagnosis(access(false), access(true))).items;
    for (const id of ["voice_ai", "reception_ai"]) expect(items.find((i) => i.service === id)!.stateLabel).toBe("Contratado, pendiente de configuración");
  });
  it("sin licencia sigue siendo «No contratado»", async () => {
    const view = await new OnboardingService(makeKit().deps, externals).view(access(false), access(false));
    expect(view.services.find((s) => s.service === "voice")!.state).toBe("not_licensed");
  });
});

/** Requisito de activación: numeración sincronizada antes de registrar el aviso de llamadas. Sin llamadas reales a Zadarma. */
import { describe, expect, it } from "vitest";
import { CallsService } from "./calls";
import { NumbersService } from "./numbers";
import { OnboardingService } from "./onboarding";
import { callEvent, makeKit } from "./testkit";
import { assertReadyForWebhook, readyForWebhook } from "./webhookReadiness";

const KEYS = { userKey: "ci-only-placeholder-not-a-secret-key-asistente", userSecret: "ci-only-placeholder-not-a-secret-asistente" };

describe("readyForWebhook", () => {
  it("sin cuenta conectada: lo dice y no está listo", async () => {
    const k = makeKit();
    const r = await readyForWebhook(k.deps);
    expect(r.ready).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/cuenta de telefonía no está conectada/);
    expect(r.reasons.join(" ")).toMatch(/numeración aún no se ha sincronizado/);
    await expect(assertReadyForWebhook(k.deps)).rejects.toThrow(/No se puede registrar el aviso/);
  });

  it("conectar la cuenta sincroniza la numeración justo después: queda lista, con aviso si hay 0 números", async () => {
    const k = makeKit();
    await new NumbersService(k.deps).connectExistingAccount(KEYS);
    expect(await k.store.getSetting("numbering")).toMatchObject({ count: 0 });
    const r = await readyForWebhook(k.deps);
    expect(r.ready).toBe(true);
    expect(r.warnings.join(" ")).toMatch(/Sin numeración: los avisos de números no se asociarán a ninguna empresa/);
    await expect(assertReadyForWebhook(k.deps)).resolves.toBeUndefined();
  });

  it("con números sincronizados no hay aviso", async () => {
    const k = makeKit();
    const n = new NumbersService(k.deps);
    await n.connectExistingAccount(KEYS);
    k.sim.contractExternally("+34910000011");
    await n.syncNumbers();
    const r = await readyForWebhook(k.deps);
    expect(r).toMatchObject({ ready: true, warnings: [], numbering: { count: 1 } });
  });

  it("una sincronización de más de 24 horas ya no vale", async () => {
    const k = makeKit();
    await new NumbersService(k.deps).connectExistingAccount(KEYS);
    await k.store.setSetting("numbering", { syncedAt: "2026-12-10T10:00:00.000Z", count: 1 });
    const r = await readyForWebhook(k.deps);
    expect(r.ready).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/más de 24 horas/);
  });

  it("modo real sin autorización de la empresa: motivo concreto", async () => {
    const k = makeKit({ mode: "live", realActionsOpen: false });
    const r = await readyForWebhook(k.deps);
    expect(r.reasons.join(" ")).toMatch(/no está autorizada para el piloto/);
  });

  it("la llamada interna (sin called_did) NO se descarta aunque no haya numeración; un número ajeno sí", async () => {
    const k = makeKit();
    await new NumbersService(k.deps).connectExistingAccount(KEYS);
    const calls = new CallsService(k.deps);
    expect(await calls.handle(callEvent("NOTIFY_ANSWER", "int1", { caller_id: "100", destination: "101", internal: "101" }))).toBe("applied");
    expect(await calls.handle(callEvent("NOTIFY_END", "int1", { caller_id: "100", internal: "101", duration: 5, disposition: "answered" }))).toBe("applied");
    expect(await calls.handle(callEvent("NOTIFY_START", "ext1", { caller_id: "34600000001", called_did: "34910000099" }))).toBe("foreign");
  });

  it("el estado se expone en la vista del asistente", async () => {
    const k = makeKit();
    await new NumbersService(k.deps).connectExistingAccount(KEYS);
    const svc = new OnboardingService(k.deps, { whatsappConnected: async () => false, voiceEngineReady: async () => false });
    const yes = { allowed: true, reason: null };
    const v = await svc.view({ voice: yes, whatsapp: yes, pbx: yes, sms: yes });
    expect(v.webhookReadiness.ready).toBe(true);
  });
});

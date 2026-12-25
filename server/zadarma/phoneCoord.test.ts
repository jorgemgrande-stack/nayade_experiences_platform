import { describe, expect, it } from "vitest";
import { STALE_MS, TAKEOVER_COOLDOWN_MS, isRingCandidate, leaderAlive, resolvePhoneStatus, shouldTakeover, type LeaderBeat, type SharedCall } from "../../shared/phoneCoord";

const beat = (o: Partial<LeaderBeat> = {}): LeaderBeat => ({ tabId: "L", at: 1000, visible: false, registration: "registered", call: null, soundReady: true, ...o });
const ring: SharedCall = { id: "c1", dir: "in", number: "34653628731", displayName: "", status: "ringing", startedAt: null, muted: false };
const base = { isLeader: false, sessionAvailable: true, visible: true, beat: beat(), now: 2000, lastAttemptAt: null, localCallActive: false };

describe("coordinación del teléfono entre pestañas", () => {
  it("latido: vivo hasta STALE_MS", () => {
    expect(leaderAlive(beat({ at: 1000 }), 1000 + STALE_MS)).toBe(true);
    expect(leaderAlive(beat({ at: 1000 }), 1001 + STALE_MS)).toBe(false);
    expect(leaderAlive(null, 0)).toBe(false);
  });
  it("la pestaña visible pide el teléfono si el líder está en segundo plano", () => expect(shouldTakeover(base)).toBe(true));
  it("no lo pide si el líder también está visible", () => expect(shouldTakeover({ ...base, beat: beat({ visible: true }) })).toBe(false));
  it("nunca quita una llamada sonando o en curso al líder vivo", () => {
    expect(shouldTakeover({ ...base, beat: beat({ call: ring }) })).toBe(false);
    expect(shouldTakeover({ ...base, beat: beat({ call: { ...ring, status: "talking" } }) })).toBe(false);
  });
  it("sí lo pide si el líder está muerto, aunque su último latido tuviera una llamada", () => expect(shouldTakeover({ ...base, now: 1000 + STALE_MS + 1, beat: beat({ call: ring, visible: true }) })).toBe(true));
  it("sin líder (nadie lo tiene) lo pide", () => expect(shouldTakeover({ ...base, beat: null })).toBe(true));
  it("no en segundo plano, sin sesión, siendo ya líder, con llamada propia o en enfriamiento", () => {
    expect(shouldTakeover({ ...base, visible: false })).toBe(false);
    expect(shouldTakeover({ ...base, sessionAvailable: false })).toBe(false);
    expect(shouldTakeover({ ...base, isLeader: true })).toBe(false);
    expect(shouldTakeover({ ...base, localCallActive: true })).toBe(false);
    expect(shouldTakeover({ ...base, lastAttemptAt: 2000 - TAKEOVER_COOLDOWN_MS + 1 })).toBe(false);
    expect(shouldTakeover({ ...base, lastAttemptAt: 2000 - TAKEOVER_COOLDOWN_MS })).toBe(true);
  });
});

describe("estado del teléfono que ve la persona", () => {
  const lead = { available: true, isLeader: true, phase: "ready" as const, registration: "registered" as const, call: null, soundReady: true, beat: null, now: 0 };
  it("preparado solo con extensión registrada y sonido listo", () => {
    expect(resolvePhoneStatus(lead)).toBe("ready");
    expect(resolvePhoneStatus({ ...lead, soundReady: false })).toBe("sound_pending");
    expect(resolvePhoneStatus({ ...lead, registration: "failed" })).toBe("unregistered");
    expect(resolvePhoneStatus({ ...lead, registration: "unregistered" })).toBe("unregistered");
    // Widget cargado sin evidencia de registro: nunca «preparado».
    expect(resolvePhoneStatus({ ...lead, registration: "lazy" })).toBe("loaded");
    expect(resolvePhoneStatus({ ...lead, registration: "lazy", soundReady: false })).toBe("sound_pending");
    expect(resolvePhoneStatus({ ...lead, registration: "connecting" })).toBe("connecting");
    expect(resolvePhoneStatus({ ...lead, phase: "loading" })).toBe("connecting");
  });
  it("sin sesión disponible o con error, desconectado", () => {
    expect(resolvePhoneStatus({ ...lead, available: false })).toBe("disconnected");
    expect(resolvePhoneStatus({ ...lead, phase: "error" })).toBe("disconnected");
  });
  it("llamadas: sonando y en curso (la saliente cuenta como en curso)", () => {
    expect(resolvePhoneStatus({ ...lead, call: ring })).toBe("ringing");
    expect(resolvePhoneStatus({ ...lead, call: { ...ring, status: "talking" } })).toBe("in_call");
    expect(resolvePhoneStatus({ ...lead, call: { ...ring, dir: "out" } })).toBe("in_call");
    expect(resolvePhoneStatus({ ...lead, call: { ...ring, status: "ended" } })).toBe("ready");
  });
  it("pestaña no líder: manda el estado del líder vivo; sin latido, conectando", () => {
    const w = { ...lead, isLeader: false, phase: "waiting" as const, registration: "connecting" as const };
    expect(resolvePhoneStatus({ ...w, beat: beat({ at: 0 }), now: 100 })).toBe("ready");
    expect(resolvePhoneStatus({ ...w, beat: beat({ at: 0, registration: "failed" }), now: 100 })).toBe("unregistered");
    expect(resolvePhoneStatus({ ...w, beat: beat({ at: 0 }), now: STALE_MS + 1 })).toBe("connecting");
    expect(resolvePhoneStatus({ ...w, beat: null })).toBe("connecting");
  });
  it("timbre: suenan las visibles; si ninguna lo está, la líder", () => {
    expect(isRingCandidate({ visible: true, isLeader: false, leaderVisible: false })).toBe(true);
    expect(isRingCandidate({ visible: false, isLeader: false, leaderVisible: false })).toBe(false);
    expect(isRingCandidate({ visible: false, isLeader: true, leaderVisible: false })).toBe(true);
  });
});

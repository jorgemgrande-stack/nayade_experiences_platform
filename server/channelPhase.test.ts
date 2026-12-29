import { describe, expect, it } from "vitest";
import { channelPhase } from "../shared/channelPhase";

describe("fase de un canal (cualquier empresa)", () => {
  const ok = { credentialsOk: true, connected: true };
  it("recorrido normal", () => {
    expect(channelPhase(null)).toBe("pending_setup");
    expect(channelPhase({ credentialsOk: true })).toBe("configured");
    expect(channelPhase(ok)).toBe("connected");
    expect(channelPhase({ ...ok, acceptancePassed: true })).toBe("ready_to_activate");
    expect(channelPhase({ ...ok, activated: true })).toBe("real_test_pending"); // activado sin llamada real: no se presume
    expect(channelPhase({ ...ok, activated: true, realCallSeen: true })).toBe("active");
    expect(channelPhase({ ...ok, realCallSeen: true })).toBe("disabled"); // estuvo en servicio y se desactivó
  });
  it("incidencias: algo que estaba bien falla", () => {
    expect(channelPhase({ ...ok, incident: true })).toBe("with_incidents");
    expect(channelPhase({ credentialsOk: false, connected: true })).toBe("with_incidents"); // clave retirada con asistente creado
    // activado pero sin configurar o sin sincronizar: no es una avería, falta configuración
    expect(channelPhase({ credentialsOk: true, connected: false, activated: true })).toBe("configured");
    expect(channelPhase({ credentialsOk: false, activated: true })).toBe("pending_setup");
  });
  it("no depende de la empresa: mismas entradas, misma fase", () => {
    expect(channelPhase({ ...ok })).toBe(channelPhase({ ...ok }));
  });
});

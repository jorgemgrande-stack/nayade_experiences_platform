import { describe, expect, it } from "vitest";
import { resolveStartCallStatus } from "../../shared/phoneStartCall";

describe("resolveStartCallStatus", () => {
  const ok = { available: true };
  it("sin licencia no se ofrece llamar", () => expect(resolveStartCallStatus({ contracted: false, session: undefined, sessionError: null })).toBe("voice_not_contracted"));
  it("cargando", () => { expect(resolveStartCallStatus({ contracted: "loading", session: undefined, sessionError: null })).toBe("loading"); expect(resolveStartCallStatus({ contracted: true, session: undefined, sessionError: null })).toBe("loading"); });
  it("listo", () => expect(resolveStartCallStatus({ contracted: true, session: ok, sessionError: null })).toBe("ready"));
  it("sin extensión", () => expect(resolveStartCallStatus({ contracted: true, session: { available: false, reason: "no_extension" }, sessionError: null })).toBe("no_extension"));
  it("pendiente de configurar (apagado/cerrado/simulado)", () => { for (const r of ["off", "closed", "simulated"]) expect(resolveStartCallStatus({ contracted: true, session: { available: false, reason: r }, sessionError: null })).toBe("pending_setup"); });
  it("incidencia del proveedor", () => expect(resolveStartCallStatus({ contracted: true, session: { available: false, reason: "provider" }, sessionError: null })).toBe("provider_issue"));
  it("sin permiso del empleado", () => expect(resolveStartCallStatus({ contracted: true, session: undefined, sessionError: { code: "FORBIDDEN" } })).toBe("no_permission"));
  it("otro error = incidencia, no permiso", () => expect(resolveStartCallStatus({ contracted: true, session: undefined, sessionError: { code: "INTERNAL_SERVER_ERROR" } })).toBe("provider_issue"));
});

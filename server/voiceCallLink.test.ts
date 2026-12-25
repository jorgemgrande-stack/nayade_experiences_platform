import { describe, expect, it } from "vitest";
import { assertManualLink, callOrigin, extractPbxCallId, LinkError, resolveLink, type Candidate, type CommercialCallLookup } from "./voiceCallLink";

const T0 = new Date("2026-12-25T10:00:00Z");
const cand = (id: string, at = "2026-12-25T10:00:03Z"): Candidate => ({ pbxCallId: id, startedAt: at, from: "+34600111222" });
const lookup = (known: string[], candidates: Candidate[] = []): CommercialCallLookup => ({
  exists: async (id) => known.includes(id),
  candidates: async () => candidates,
});

describe("origen de la llamada", () => {
  it("distingue navegador de teléfono", () => {
    expect(callOrigin({ message: { call: { type: "webCall" } } })).toBe("web");
    expect(callOrigin({ message: { call: { type: "inboundPhoneCall" } } })).toBe("phone");
    expect(callOrigin({})).toBe("unknown");
  });
});

describe("identificador inequívoco de la centralita", () => {
  it("lo toma de metadatos o de cabeceras SIP, nunca de otros campos", () => {
    expect(extractPbxCallId({ message: { call: { metadata: { pbx_call_id: "abc123def" } } } })).toBe("abc123def");
    expect(extractPbxCallId({ message: { call: { phoneCallProviderDetails: { sip: { headers: [{ name: "X-Pbx-Call-Id", value: "zz-9988-77" }] } } } } })).toBe("zz-9988-77");
    expect(extractPbxCallId({ message: { call: { id: "vapi-1", customer: { number: "+34600111222" }, startedAt: "2026-12-25T10:00:00Z" } } })).toBeNull();
  });
  it("rechaza valores raros (inyección, demasiado cortos o largos)", () => {
    expect(extractPbxCallId({ message: { call: { metadata: { pbx_call_id: "a b;drop" } } } })).toBeNull();
    expect(extractPbxCallId({ message: { call: { metadata: { pbx_call_id: "ab" } } } })).toBeNull();
  });
});

describe("vinculación: solo con identificador inequívoco", () => {
  const base = { number: "+34600111222", startedAt: T0 };

  it("la prueba desde el navegador no pertenece a ninguna llamada telefónica", async () => {
    const r = await resolveLink({ ...base, origin: "web", pbxCallId: null, lookup: lookup([]) });
    expect(r.state).toBe("not_applicable");
  });

  it("identificador conocido por Phone → vinculada", async () => {
    const r = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-1", lookup: lookup(["pbx-1"]) });
    expect(r).toMatchObject({ state: "linked", method: "pbx_call_id", pbxCallId: "pbx-1" });
  });

  it("identificador que esta empresa no conoce (otra empresa) → NO se vincula", async () => {
    const r = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-ajeno", lookup: lookup(["pbx-1"]) });
    expect(r.state).toBe("pending");
    expect(r.evidence?.reason).toBe("pbx_call_not_seen");
  });

  it("eventos desordenados: el aviso de Vapi llega antes que el de la centralita → pendiente, y se vincula al reintentar", async () => {
    const known: string[] = [];
    const l = lookup(known);
    const first = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-2", lookup: l });
    expect(first.state).toBe("pending");
    known.push("pbx-2");
    const second = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-2", lookup: l });
    expect(second.state).toBe("linked");
  });

  it("sin identificador y con UNA candidata por número y hora: NO se vincula sola", async () => {
    const r = await resolveLink({ ...base, origin: "phone", pbxCallId: null, lookup: lookup([], [cand("pbx-3")]) });
    expect(r.state).toBe("pending");
    expect(r.method).toBeNull();
    expect(r.pbxCallId).toBeNull();
    expect(r.evidence?.candidates).toHaveLength(1);
  });

  it("dos llamadas del mismo número en pocos segundos: ambigua, nunca asociada al cliente equivocado", async () => {
    const r = await resolveLink({ ...base, origin: "phone", pbxCallId: null, lookup: lookup([], [cand("pbx-4"), cand("pbx-5", "2026-12-25T10:00:09Z")]) });
    expect(r.state).toBe("ambiguous");
    expect(r.pbxCallId).toBeNull();
  });

  it("una llamada comercial se cuenta una sola vez: si ya tiene otra conversación, queda ambigua", async () => {
    const r = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-6", lookup: lookup(["pbx-6"]), takenByOther: async () => true });
    expect(r.state).toBe("ambiguous");
    expect(r.evidence?.reason).toBe("pbx_call_already_linked");
  });

  it("evento duplicado de la misma conversación: mismo resultado (idempotente)", async () => {
    const a = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-7", lookup: lookup(["pbx-7"]) });
    const b = await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-7", lookup: lookup(["pbx-7"]) });
    expect(b).toEqual(a);
  });

  it("si Phone no responde, no se inventa nada: pendiente", async () => {
    const broken: CommercialCallLookup = { exists: async () => { throw new Error("caído"); }, candidates: async () => { throw new Error("caído"); } };
    expect((await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-8", lookup: broken })).state).toBe("pending");
    expect((await resolveLink({ ...base, origin: "phone", pbxCallId: null, lookup: broken })).state).toBe("pending");
    expect((await resolveLink({ ...base, origin: "phone", pbxCallId: "pbx-8", lookup: null })).state).toBe("pending");
  });

  it("sin hora válida no hay evidencia auxiliar, pero tampoco error", async () => {
    const r = await resolveLink({ origin: "phone", pbxCallId: null, number: "+34600111222", startedAt: new Date("x"), lookup: lookup([], [cand("pbx-9")]) });
    expect(r).toMatchObject({ state: "pending", pbxCallId: null });
  });
});

describe("confirmación manual", () => {
  const ok = { call: { linkState: "pending" }, pbxCallId: "pbx-10", exists: true, takenByOther: false };
  it("acepta una conciliación válida", () => { expect(() => assertManualLink(ok)).not.toThrow(); });
  it("rechaza conversación inexistente, llamada de otra empresa, ya usada y pruebas web", () => {
    expect(() => assertManualLink({ ...ok, call: null })).toThrow(LinkError);
    expect(() => assertManualLink({ ...ok, exists: false })).toThrow(/historial telefónico de esta empresa/);
    expect(() => assertManualLink({ ...ok, takenByOther: true })).toThrow(/una sola vez/);
    expect(() => assertManualLink({ ...ok, call: { linkState: "not_applicable" } })).toThrow(/navegador/);
    expect(() => assertManualLink({ ...ok, pbxCallId: "a b" })).toThrow(/no válido/);
  });
});

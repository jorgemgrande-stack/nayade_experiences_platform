import { describe, expect, it } from "vitest";
import { planZadarmaRoute } from "./voiceZadarmaRoute";

import { zadarmaDestinationFor } from "./voiceZadarmaAdapter";
// Misma regla que vapiDestinationForCompany (Phone): solo dígitos; sin número propio, sin destino.
const own = (n: string[]) => ({ destinationFor: async (v: string) => n.some((o) => o.replace(/\D/g, "") === v.replace(/\D/g, "")) ? { ok: true as const, destination: zadarmaDestinationFor(v)! } : { ok: false as const, reason: "not_company_number" as const } });

describe("plan del desvío Zadarma → Vapi con titularidad", () => {
  it("número propio: destino +N@sip.vapi.ai, sin aplicar nada", async () => {
    const r = await planZadarmaRoute("+34 900 111 222", own(["34900111222"]));
    expect(r).toMatchObject({ ok: true, destination: "+34900111222@sip.vapi.ai", applied: false });
    if (r.ok) expect(r.redirection).toEqual({ type: "sip_uri", destination: "+34900111222@sip.vapi.ai", status: "on", condition: "always" });
  });
  it("número de otra empresa: sin destino", async () => {
    const r = await planZadarmaRoute("+34900111222", own(["+34911000000"]));
    expect(r).toMatchObject({ ok: false, reason: "not_owned" });
    expect(JSON.stringify(r)).not.toContain("sip.vapi.ai");
  });
  it("lista no disponible: falla cerrado", async () => {
    const r = await planZadarmaRoute("+34900111222", { destinationFor: async () => { throw new Error("sin BD"); } });
    expect(r).toMatchObject({ ok: false, reason: "numbers_unavailable" });
  });
  it("sin «+» o inválido: no se adivina", async () => {
    expect(await planZadarmaRoute("34900111222", own(["+34900111222"]))).toMatchObject({ ok: false, reason: "invalid_number" });
    expect(await planZadarmaRoute(null, own([]))).toMatchObject({ ok: false, reason: "invalid_number" });
  });
  it("condición 'noanswer' se respeta", async () => {
    const r = await planZadarmaRoute("+34900111222", own(["+34900111222"]), "noanswer");
    expect(r.ok && r.redirection.condition).toBe("noanswer");
  });
});

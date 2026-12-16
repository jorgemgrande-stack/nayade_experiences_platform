import { describe, expect, it } from "vitest";
import { voiceBridgePlan, ZADARMA_SIP_ACL } from "./voiceBridge";

describe("plan de conexión Voice ↔ Zadarma", () => {
  const plan = voiceBridgePlan({ number: "+34910000011", assistantId: "asst-1234", sipLogin: "sip-1", transferTo: "+34600111222", transferMessage: "Te paso" });
  it("usa los datos documentados del trunk de Zadarma y no incluye secretos", () => {
    const o = plan.outbound.credential as any;
    expect(o.gateways[0]).toMatchObject({ ip: "sip.zadarma.com", port: 5061 });
    expect(JSON.stringify(plan)).not.toMatch(/secret|password":"[^<]/i);
    expect(ZADARMA_SIP_ACL).toContain("185.45.152.216");
  });
  it("entrante por SIP URI externa; transferencia a un teléfono humano", () => {
    expect(plan.inbound.setSipId).toContain("sip:+34910000011@");
    expect(plan.transfer.tool).toMatchObject({ type: "transferCall", destinations: [{ number: "+34600111222" }] });
  });
  it("lo no comprobado queda como pendiente de validar", () => {
    expect(plan.checks.filter((c) => c.state === "pending_validation").length).toBeGreaterThanOrEqual(3);
  });
  it("transferencia a una extensión no inventa una herramienta", () => {
    expect(voiceBridgePlan({ number: "+34910000011", assistantId: null, sipLogin: null, transferTo: "101", transferMessage: null }).transfer.tool).toBeNull();
  });
});

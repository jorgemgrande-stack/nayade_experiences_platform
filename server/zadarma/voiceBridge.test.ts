import { describe, expect, it } from "vitest";
import { voiceBridgePlan } from "./voiceBridge";

describe("plan de conexión Voice ↔ Zadarma", () => {
  const plan = voiceBridgePlan({ number: "+34910000011", assistantId: "asst-1234", sipLogin: "sip-1", transferTo: "+34600111222", transferMessage: "Te paso" });
  it("usa los datos documentados del trunk de Zadarma y no incluye secretos", () => {
    const o = plan.outbound.credential as any;
    expect(o.gateways[0]).toMatchObject({ ip: "pbx.zadarma.com", inboundEnabled: false });
    expect(o.outboundLeadingPlusEnabled).toBe(true);
    expect(JSON.stringify(plan)).not.toMatch(/secret|password":"[^<]/i);
  });
  it("entrante: desvío de la extensión a un servidor externo (SIP URI) en el panel del proveedor; transferencia a un teléfono humano", () => {
    expect(plan.inbound.forwardTo).toBe("+34910000011@sip.vapi.ai");
    expect(plan.inbound.providerPanelStep).toMatch(/Servidor externo \(SIP URI\)/);
    expect(plan.outsideSteps.length).toBeGreaterThanOrEqual(3);
    expect(plan.transfer.tool).toMatchObject({ type: "transferCall", destinations: [{ number: "+34600111222" }] });
  });
  it("lo no comprobado queda como pendiente de validar", () => {
    expect(plan.checks.filter((c) => c.state === "pending_validation").length).toBeGreaterThanOrEqual(2);
  });
  it("el usuario SIP es <centralita>-<extensión> y nunca incluye la contraseña", () => {
    const p = voiceBridgePlan({ number: "+34910000011", assistantId: null, sipLogin: "1234-100", transferTo: null, transferMessage: null });
    expect((p.outbound.credential as any).outboundAuthenticationPlan.authUsername).toBe("1234-100");
    expect(JSON.stringify(p)).toContain("nunca se muestra");
  });
  it("transferencia a una extensión no inventa una herramienta", () => {
    expect(voiceBridgePlan({ number: "+34910000011", assistantId: null, sipLogin: null, transferTo: "101", transferMessage: null }).transfer.tool).toBeNull();
  });
});

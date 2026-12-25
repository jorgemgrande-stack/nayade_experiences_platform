import { describe, expect, it } from "vitest";
import { extractCallData } from "./vapiWebhookRouter";

describe("Voz IA: informe de fin de llamada", () => {
  const report = {
    message: {
      type: "end-of-call-report", endedReason: "customer-ended-call", cost: 0.12,
      startedAt: "2026-12-24T22:34:00Z", endedAt: "2026-12-24T22:35:46Z",
      customer: { number: "+34600111222" },
      call: { id: "c1", status: "queued", assistantId: "a1" },
      analysis: { summary: "Interés en gestión hotelera", structuredData: { name: "Ana" } },
      artifact: { transcript: "AI: hola\nUser: soy Ana" },
    },
  };
  it("marca la llamada como terminada aunque la foto de la llamada diga «queued»", () => {
    const d = extractCallData(report);
    expect(d.status).toBe("ended");
    expect(d.durationSeconds).toBe(106);
    expect(d.summary).toBe("Interés en gestión hotelera");
    expect(d.customerName).toBe("Ana");
  });
  it("toma el teléfono del llamante del nivel del mensaje (llamadas telefónicas)", () => {
    expect(extractCallData(report).phoneNumber).toBe("+34600111222");
  });
  it("durante la llamada conserva el estado que informa Vapi", () => {
    const d = extractCallData({ message: { type: "status-update", status: "in-progress", call: { id: "c1" } } });
    expect(d.status).toBe("in-progress");
  });
});

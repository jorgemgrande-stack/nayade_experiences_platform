import { describe, expect, it } from "vitest";
import { persistedTranscript, scrubVapiPayload, storeTranscripts } from "./vapiPrivacy";

const payload = {
  message: {
    type: "end-of-call-report", cost: 0.12, costBreakdown: { llm: 0.01 }, durationSeconds: 40,
    analysis: { summary: "Hotel de 35 habitaciones", structuredData: { name: "Ana" } },
    transcript: "AI: hola\nUser: soy Ana", recordingUrl: "https://r/x.wav", stereoRecordingUrl: "https://r/s.wav",
    messages: [{ role: "user", message: "hola" }],
    artifact: { transcript: "AI: hola", recordingUrl: "https://r/x.wav", messages: [{ role: "user" }] },
    call: { id: "c1", customer: { number: "+34600000000" }, artifact: { transcript: "x", recordingUrl: "u" }, messages: [1] },
  },
};

describe("Voz IA: privacidad de lo que se guarda de una llamada", () => {
  it("por defecto quita transcripción, mensajes y grabaciones y conserva coste, resumen y datos", () => {
    const s: any = scrubVapiPayload(payload, false);
    const j = JSON.stringify(s);
    expect(j).not.toMatch(/recordingUrl|stereoRecording|transcript|"messages"|artifact/);
    expect(s.message.cost).toBe(0.12);
    expect(s.message.costBreakdown).toEqual({ llm: 0.01 });
    expect(s.message.analysis.summary).toBe("Hotel de 35 habitaciones");
    expect(s.message.call.id).toBe("c1");
    expect(s.message.call.customer.number).toBe("+34600000000");
    expect((payload as any).message.transcript).toBeDefined(); // no modifica el original
  });
  it("con la transcripción autorizada la conserva, pero nunca las grabaciones", () => {
    const s: any = scrubVapiPayload(payload, true);
    expect(s.message.transcript).toBeDefined();
    expect(JSON.stringify(s)).not.toMatch(/recordingUrl|stereoRecording|r\/x\.wav/);
  });
  it("la transcripción solo se guarda con la variable expresa", () => {
    expect(storeTranscripts({})).toBe(false);
    expect(storeTranscripts({ VAPI_STORE_TRANSCRIPTS: "1" })).toBe(true);
    expect(persistedTranscript("hola", false)).toBeNull();
    expect(persistedTranscript("hola", true)).toBe("hola");
    expect(persistedTranscript(null, true)).toBeNull();
  });
});

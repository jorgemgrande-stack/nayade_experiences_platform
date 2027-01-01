import { describe, expect, it } from "vitest";
import { applyVoiceChoice, sanitizeVoiceChoice } from "./voiceChoice";

const live = { voice: { provider: "azure", voiceId: "es-ES-TrianaNeural", speed: 1.21 } };

describe("voz y velocidad elegidas por la empresa", () => {
  it("sin elección no se toca nada; con ella cambia solo lo elegido", () => {
    expect(applyVoiceChoice(live, { voiceId: null, speed: null })).toBe(live);
    expect(applyVoiceChoice(live, { voiceId: null, speed: 1.1 }).voice).toEqual({ provider: "azure", voiceId: "es-ES-TrianaNeural", speed: 1.1 });
    expect(applyVoiceChoice(live, { voiceId: "es-ES-ElviraNeural", speed: null }).voice).toEqual({ provider: "azure", voiceId: "es-ES-ElviraNeural", speed: 1.21 });
    // Decisión 1/1/2027: una voz de otro proveedor puesta en Vapi no la sustituye una elección de Azure guardada en el panel
    const other = { voice: { provider: "11labs", voiceId: "x", stability: 1 } };
    expect(applyVoiceChoice(other, { voiceId: "es-ES-TrianaNeural", speed: 1.21 }).voice).toEqual(other.voice);
  });
  it("una voz fuera del catálogo o una velocidad fuera de margen se descartan", () => {
    expect(sanitizeVoiceChoice({ voiceId: "otra", speed: 9 })).toEqual({ voiceId: null, speed: null });
    expect(sanitizeVoiceChoice({ voiceId: "es-ES-TrianaNeural", speed: 1.214 })).toEqual({ voiceId: "es-ES-TrianaNeural", speed: 1.21 });
  });
});

describe("idioma y proveedor", () => {
  it("no aplica una voz de otro idioma ni velocidad a un proveedor distinto de Azure", () => {
    const de = { voice: { provider: "azure", voiceId: "de-DE-KatjaNeural" }, transcriber: { language: "de" } };
    expect(applyVoiceChoice(de, { voiceId: "es-ES-TrianaNeural", speed: null })).toEqual(de);
    const other = { voice: { provider: "11labs", voiceId: "x" } };
    expect(applyVoiceChoice(other, { voiceId: null, speed: 1.8 })).toBe(other);
  });
});

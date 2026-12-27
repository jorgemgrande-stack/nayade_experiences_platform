import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { setupAllowed } from "./_core/capabilities/setupAccess";
import { voiceSetupRouter } from "./routers/voiceSetup";
import es from "../shared/i18n/locales/es/voiceSetup";
import de from "../shared/i18n/locales/de/voiceSetup";

const get = (o: any, path: string): unknown => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);

describe("Voice IA: acceso de puesta en marcha con la licencia pendiente de configurar", () => {
  it("abre Elea (vista previa, crear/actualizar y prueba web) y la puesta en marcha", () => {
    for (const p of ["voiceSetup.saveKey", "voiceSetup.connect", "voiceSetup.disconnect", "voiceSetup.eleaApply", "voiceSetup.webToken"]) {
      expect(setupAllowed("voice-ai", p, "mutation"), p).toBe(true);
    }
    for (const p of ["voiceSetup.status", "voiceSetup.resources", "voiceSetup.verify", "voiceSetup.eleaPreview"]) {
      expect(setupAllowed("voice-ai", p, "query"), p).toBe(true);
    }
  });
  it("el historial de llamadas de Voice se puede leer (no escribir) con la licencia pendiente", () => {
    for (const p of ["vapiCalls.getStats", "vapiCalls.listCalls", "vapiCalls.getCall"]) expect(setupAllowed("voice-ai", p, "query"), p).toBe(true);
    for (const p of ["vapiCalls.markReviewed", "vapiCalls.createLeadFromCall", "vapiCalls.syncCalls", "vapiCalls.saveCredentials"]) expect(setupAllowed("voice-ai", p, "mutation"), p).toBe(false);
  });
  it("no abre nada más y respeta el tipo de procedimiento", () => {
    expect(setupAllowed("voice-ai", "voiceSetup.eleaApply", "query")).toBe(false);
    expect(setupAllowed("voice-ai", "voiceSetup.eleaPreview", "mutation")).toBe(false);
    expect(setupAllowed("voice-ai", "receptionAi.something", "mutation")).toBe(false);
    expect(setupAllowed("otra-capacidad", "voiceSetup.eleaApply", "mutation")).toBe(false);
  });
  it("todos los procedimientos del router de Voice están clasificados como configuración (ninguno se queda sin abrir)", () => {
    const names = Object.keys((voiceSetupRouter as any)._def.procedures ?? (voiceSetupRouter as any)._def.record ?? {});
    expect(names.length).toBeGreaterThan(5);
    for (const n of names) {
      const type = (voiceSetupRouter as any)._def.procedures?.[n]?._def?.type ?? (voiceSetupRouter as any)._def.record?.[n]?._def?.type;
      expect(setupAllowed("voice-ai", `voiceSetup.${n}`, type), `${n} (${type})`).toBe(true);
    }
  });
});

describe("Voice IA: las claves de traducción que usa VoiceWebTest existen en ES y DE", () => {
  const src = readFileSync(new URL("../client/src/pages/admin/commercial/VoiceWebTest.tsx", import.meta.url), "utf8");
  const keys = Array.from(new Set(Array.from(src.matchAll(/t\("voiceSetup\.([A-Za-z0-9_.]+)"/g)).map((m) => m[1])));
  it("encuentra claves en el componente", () => expect(keys.length).toBeGreaterThan(10));
  for (const [name, loc] of [["es", es], ["de", de]] as const) {
    it(`${name}: todas las claves existen y son texto`, () => {
      for (const k of keys) {
        const v = get(loc, k);
        expect(typeof v, `${name}:${k}`).toBe("string");
        expect((v as string).length, `${name}:${k}`).toBeGreaterThan(0);
      }
    });
  }
});

import { sdkErrorKey } from "../client/src/pages/admin/commercial/VoiceWebTest";
describe("Voice IA: clasificación de errores del SDK en el navegador", () => {
  it("separa micrófono, dominio y conexión", () => {
    expect(sdkErrorKey({ name: "NotAllowedError", message: "Permission denied" })).toBe("errorMic");
    expect(sdkErrorKey({ error: { message: "Origin not allowed (403)" } })).toBe("errorDomain");
    expect(sdkErrorKey({ message: "WebRTC connection failed" })).toBe("errorNetwork");
    expect(sdkErrorKey({ message: "otra cosa" })).toBeNull();
  });
});

import { ensureMicrophone } from "../client/src/pages/admin/commercial/VoiceWebTest";
describe("Voice IA: comprobación previa del micrófono", () => {
  it("falla sin crear llamada cuando no hay dispositivos o el navegador los bloquea", async () => {
    await expect(ensureMicrophone()).rejects.toThrow(/microphone/);
    const stop = vi.fn();
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop }] }) } });
    await expect(ensureMicrophone()).resolves.toBeUndefined();
    expect(stop).toHaveBeenCalled();
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => { throw new DOMException("denied", "NotAllowedError"); } } });
    await expect(ensureMicrophone()).rejects.toThrow();
    vi.unstubAllGlobals();
  });
});

describe("Voice IA: claves de la sección «Atención telefónica de Elea»", () => {
  const src = readFileSync(new URL("../client/src/pages/admin/commercial/VoiceElaPhone.tsx", import.meta.url), "utf8");
  const keys = Array.from(new Set(Array.from(src.matchAll(/t\(\s*(?:enabled \? )?"voiceSetup\.([A-Za-z0-9_.]+)"/g)).map((m) => m[1])));
  const more = ["phone.onConfirm", "phone.offConfirm", "phone.onOk", "phone.offOk"];
  it("existen en ES y DE", () => {
    expect(keys.length).toBeGreaterThan(15);
    for (const k of [...keys, ...more]) for (const [n, loc] of [["es", es], ["de", de]] as const) expect(typeof get(loc, k), `${n}:${k}`).toBe("string");
  });
});

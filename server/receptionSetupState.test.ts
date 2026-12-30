import { describe, expect, it } from "vitest";
import { setupProgress } from "../shared/receptionSetupState";

// Configuración de la incidencia: todo cumplimentado y el chat marcado, con la recepcionista sin activar.
const saved = { enabled: false, assistantName: "Elea", businessSummary: "Plataforma de gestión", chatEnabled: true };

describe("recorrido de configuración de Reception AI", () => {
  it("guardado sin activar cuenta como configurado y el chat figura guardado, ni «sin guardar» ni activo", () => {
    expect(setupProgress(saved, 7, undefined, true)).toMatchObject({ assistant: true, knowledge: true, chat: true, chatState: "saved", channel: true, configured: true });
  });
  it("con la licencia activa, sin activar la recepcionista no figura atendiendo; activada, sí", () => {
    expect(setupProgress(saved, 1, undefined, false)).toMatchObject({ chatState: "saved", configured: false });
    expect(setupProgress({ ...saved, enabled: true }, 1, undefined, false)).toMatchObject({ chatState: "live", configured: true });
  });
  it("el chat sin marcar está sin configurar aunque la recepcionista esté activada", () => {
    expect(setupProgress({ ...saved, enabled: true, chatEnabled: false }, 0, undefined, false)).toMatchObject({ chatState: "not_set", channel: false, knowledge: false });
  });
  it("el asistente ya conectado en Llamadas IA cuenta como canal de voz", () => {
    const voice = { assistantId: null, inSync: null, external: { name: "Elea", ownInstructions: true } };
    expect(setupProgress({ ...saved, chatEnabled: false }, 1, voice, true)).toMatchObject({ call: true, channel: true });
    expect(setupProgress({ ...saved, chatEnabled: false }, 1, { assistantId: "a", inSync: false }, true)).toMatchObject({ call: false });
  });
  it("sin descripción del negocio el asistente sigue incompleto", () => {
    expect(setupProgress({ ...saved, businessSummary: "  " }, 1, undefined, true)).toMatchObject({ assistant: false, configured: false });
  });
});

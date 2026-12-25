/**
 * Estado funcional de Elephant Reception AI: indicadores con evidencia real, sin exigir un segundo número en Vapi ni
 * Elephant Voice. Funciones puras: ninguna llamada a Vapi.
 */
import { describe, it, expect } from "vitest";
import { receptionAiStates, isSipDestination, type ReceptionInput } from "../shared/voiceSetup";
import { assistantEvidence } from "./voiceReceptionStates";
import { buildPrompt, ELEA_PROFILE } from "./voiceElea";

const WEBHOOK = "https://acme.elephantsource.es/api/vapi/webhook";
const call = { at: "2026-12-24T22:36:00.000Z", durationSeconds: 106, status: "ended" };
const base = (o: Partial<ReceptionInput> = {}): ReceptionInput => ({
  setup: { key: { saved: true, check: "connected", checkMessage: null }, assistant: { id: "a1a1a1a1-0000-4000-8000-000000000001", name: "Elea" }, secretUsable: true, connectedAt: null, lastCall: call },
  assistantEvidence: { webhookOk: true, instructionsCurrent: true, recordingOff: true },
  phone: { provisioned: true, enabled: false, error: null },
  activity: { webTested: true, phoneTested: false },
  ...o,
});
const val = (i: ReceptionInput, id: string) => receptionAiStates(i).find((s) => s.id === id)!;

describe("estado de Elephant Reception AI", () => {
  it("el caso real de Big Elephant: lo preparado figura hecho, la atención pública apagada y la prueba telefónica pendiente", () => {
    const i = base();
    const v = (id: string) => val(i, id).value;
    expect(["vapiAccount", "assistant", "instructions", "webhookConfigured", "webhookVerified", "webTestAvailable", "webConversation", "phoneTarget"].map(v)).toEqual(Array(8).fill("yes"));
    expect(v("autoAttention")).toBe("no");
    expect(v("phoneTested")).toBe("no");
    // La centralita no es observable desde aquí: no se afirma ni se niega
    expect(v("pbxIntegration")).toBe("unknown");
  });

  it("«Conectado el» vacío no impide reconocer los avisos: la evidencia es un aviso aceptado, y no se inventa fecha de conexión", () => {
    const w = val(base(), "webhookConfigured");
    expect(w.value).toBe("yes");
    expect(w.at).toBeNull();
    expect(val(base(), "webhookVerified").at).toBe(call.at);
  });

  it("sin avisos ni llamadas: la verificación queda pendiente aunque el asistente apunte a la empresa", () => {
    const i = base({ setup: { ...base().setup, lastEventAt: null, lastCall: null } });
    expect(val(i, "webhookConfigured").value).toBe("yes"); // Vapi lo confirma al leer el asistente
    expect(val(i, "webhookVerified").value).toBe("no");
  });

  it("sin poder leer Vapi y sin evidencia: «no comprobable», no «hecho» ni «fallo»", () => {
    const i = base({ setup: { ...base().setup, lastEventAt: null, lastCall: null }, assistantEvidence: null });
    expect(val(i, "webhookConfigured").value).toBe("unknown");
    expect(val(i, "instructions").value).toBe("unknown");
  });

  it("clave de verificación inutilizable: los avisos no están configurados", () => {
    expect(val(base({ setup: { ...base().setup, secretUsable: false } }), "webhookConfigured").value).toBe("no");
  });

  it("asistente propio de la empresa: las instrucciones no se juzgan", () => {
    expect(val(base({ assistantEvidence: { webhookOk: true, instructionsCurrent: null, recordingOff: true } }), "instructions").value).toBe("unknown");
  });

  it("sin clave aceptada: nada de lo que depende de Vapi figura hecho", () => {
    const i = base({ setup: { ...base().setup, key: { saved: false, check: null, checkMessage: null } } });
    expect(["vapiAccount", "assistant", "webhookVerified", "webTestAvailable"].map((id) => val(i, id).value)).toEqual(["no", "no", "no", "no"]);
  });

  it("destino SIP con error o sin crear: no figura preparado; encendido: atención activa; llamada real: centralita probada", () => {
    expect(val(base({ phone: { provisioned: true, enabled: false, error: "El número SIP guardado ya no existe en Vapi." } }), "phoneTarget").value).toBe("no");
    expect(val(base({ phone: { provisioned: false, enabled: false, error: null } }), "phoneTarget").value).toBe("no");
    expect(val(base({ phone: { provisioned: true, enabled: true, error: null } }), "autoAttention").value).toBe("yes");
    const real = base({ activity: { webTested: true, phoneTested: true } });
    expect(val(real, "phoneTested").value).toBe("yes");
    expect(val(real, "pbxIntegration").value).toBe("yes");
  });

  it("evidencia anterior a un cambio de clave, de clave de verificación o de asistente: pendiente de comprobar (el historial no se toca)", () => {
    const s0 = base().setup;
    for (const changed of [{ credentialsChangedAt: "2026-12-25T10:00:00.000Z" }, { assistantChangedAt: "2026-12-25T10:00:00.000Z" }]) {
      const i = base({ setup: { ...s0, ...changed } });
      expect(val(i, "webhookVerified")).toMatchObject({ value: "no", at: null });
      // Vapi sigue confirmando que el asistente apunta a la empresa: configurada, pero sin verificar
      expect(val(i, "webhookConfigured").value).toBe("yes");
    }
    // Una llamada posterior al cambio sí prueba la configuración vigente
    const after = base({ setup: { ...s0, credentialsChangedAt: "2026-12-24T20:00:00.000Z" } });
    expect(val(after, "webhookVerified").value).toBe("yes");
  });

  it("el último aviso de la cuenta (otro asistente) no es evidencia del asistente elegido", () => {
    const i = base({ setup: { ...base().setup, lastCall: null, lastEventAt: call.at } as any, assistantEvidence: null });
    expect(val(i, "webhookVerified").value).toBe("no");
    expect(val(i, "webhookConfigured").value).toBe("unknown");
  });

  it("conexión guiada anterior a un cambio de claves ya no vale como «configurada»; con claves intactas sí", () => {
    const s0 = { ...base().setup, lastCall: null, connectedAt: "2026-12-20T10:00:00.000Z" };
    expect(val(base({ setup: { ...s0, credentialsChangedAt: "2026-12-21T10:00:00.000Z" }, assistantEvidence: null }), "webhookConfigured").value).toBe("unknown");
    const ok = val(base({ setup: { ...s0, credentialsChangedAt: "2026-12-20T09:59:00.000Z" }, assistantEvidence: null }), "webhookConfigured");
    expect(ok).toMatchObject({ value: "yes", at: "2026-12-20T10:00:00.000Z" });
  });

  it("clave de verificación inutilizable: nunca «sin configurar» y «verificada» a la vez", () => {
    const i = base({ setup: { ...base().setup, secretUsable: false } });
    expect(val(i, "webhookConfigured").value).toBe("no");
    expect(val(i, "webhookVerified")).toMatchObject({ value: "no", at: null });
  });

  it("el interruptor encendido no prueba la centralita ni una llamada real", () => {
    const i = base({ phone: { provisioned: true, enabled: true, error: null } });
    expect(val(i, "autoAttention").value).toBe("yes");
    expect(val(i, "pbxIntegration").value).toBe("unknown");
    expect(val(i, "phoneTested").value).toBe("no");
  });

  it("sin datos de actividad: «no comprobable»", () => {
    const i = base({ activity: null });
    expect(["webConversation", "phoneTested"].map((id) => val(i, id).value)).toEqual(["unknown", "unknown"]);
  });
});

describe("lectura del asistente en Vapi", () => {
  const elea = (o: Record<string, unknown> = {}) => ({
    name: "Elea",
    server: { url: WEBHOOK, secret: "no-se-lee" },
    serverMessages: ["end-of-call-report"],
    model: { messages: [{ role: "system", content: buildPrompt(ELEA_PROFILE) }] },
    analysisPlan: { structuredDataPlan: { enabled: true } },
    artifactPlan: { recordingEnabled: false },
    ...o,
  });

  it("asistente de la plataforma al día: avisos hacia la empresa, informe final, resultado estructurado y sin grabaciones", () => {
    expect(assistantEvidence(elea(), WEBHOOK)).toEqual({ webhookOk: true, instructionsCurrent: true, recordingOff: true });
  });

  it("detecta avisos a otra dirección, informe final ausente, instrucciones antiguas y grabaciones activas", () => {
    expect(assistantEvidence(elea({ server: { url: "https://otro.example/hook" } }), WEBHOOK).webhookOk).toBe(false);
    expect(assistantEvidence(elea({ serverMessages: ["conversation-update"] }), WEBHOOK).webhookOk).toBe(false);
    expect(assistantEvidence(elea({ analysisPlan: {} }), WEBHOOK).instructionsCurrent).toBe(false);
    expect(assistantEvidence(elea({ model: { messages: [{ role: "system", content: "antiguo" }] } }), WEBHOOK).instructionsCurrent).toBe(false);
    expect(assistantEvidence(elea({ artifactPlan: { recordingEnabled: true } }), WEBHOOK).recordingOff).toBe(false);
  });

  it("asistente con otro nombre: no se juzgan sus instrucciones", () => {
    expect(assistantEvidence(elea({ name: "Recepción Acme" }), WEBHOOK).instructionsCurrent).toBeNull();
  });
});

describe("destino telefónico", () => {
  it("distingue el destino SIP de un número de la cuenta de Vapi", () => {
    expect(isSipDestination("sip:elea-abc@sip.vapi.ai")).toBe(true);
    expect(isSipDestination("+34910000001")).toBe(false);
    expect(isSipDestination(null)).toBe(false);
  });
});

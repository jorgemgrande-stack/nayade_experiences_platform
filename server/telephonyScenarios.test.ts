import { describe, expect, it } from "vitest";
import { diagnoseTelephony, rollup, type DiagService, type DiagState, type TelephonyFacts } from "@shared/telephonyDiagnosis";

/** Escenarios simulables hoy frente a los que exigen certificación real (se listan en el informe). */
export const REQUIERE_CERTIFICACION_REAL = [5, 11, 12, 13, 14, 15] as const;

const caps = { voiceIn: true, voiceOut: true, smsIn: false, smsOut: true };
const num = (modules: any[] = [], over: Partial<{ status: any; capabilities: any }> = {}) => ({ status: "active" as const, capabilities: caps, modules, ...over });
const base = (over: Partial<TelephonyFacts> = {}): TelephonyFacts => ({
  account: "active", providerOk: true, lowBalance: false, numbers: [], pbx: { applied: false, extensions: 0, extensionsWithPerson: 0, sipSlots: 3 },
  voiceEngine: false, voiceAssistant: false, voiceTransfer: false, receptionConfigured: false, whatsappMeta: false, smsSender: false,
  licensed: { telephony: true, pbx: true, voice: true, reception: true, whatsapp: true, sms: true }, ...over,
});
const st = (f: TelephonyFacts, s: DiagService): DiagState => diagnoseTelephony(f).find((i) => i.service === s)!.state;
const full = (over: Partial<TelephonyFacts> = {}) => base({ numbers: [num(["pbx", "voice"])], pbx: { applied: true, extensions: 2, extensionsWithPerson: 2, sipSlots: 3 }, voiceEngine: true, voiceAssistant: true, voiceTransfer: true, receptionConfigured: true, ...over });

describe("diagnóstico: estados independientes", () => {
  it("una cuenta conectada sin numeración ni asistente NO deja Voice AI operativo", () => {
    const f = base();
    expect(st(f, "account")).toBe("operational");
    expect(st(f, "numbers")).toBe("not_configured");
    expect(st(f, "voice_ai")).toBe("not_configured");
    expect(st(f, "pbx")).toBe("not_configured");
  });
  it("con numeración pero sin agente, Voice AI queda pendiente y la telefonía convencional funciona", () => {
    const f = base({ numbers: [num(["pbx", "voice"])], pbx: { applied: true, extensions: 1, extensionsWithPerson: 1, sipSlots: 3 } });
    expect(st(f, "voice_ai")).toBe("pending");
    expect(st(f, "pbx")).toBe("operational");
  });
  it("la configuración sin constancia real del proveedor es «configurado», no «operativo»", () => {
    expect(st(full({ providerOk: null }), "voice_ai")).toBe("configured");
    expect(diagnoseTelephony(full({ providerOk: null })).find((i) => i.service === "voice_ai")).toMatchObject({ configured: true, verified: false });
  });
  it("una licencia sola nunca declara operativo", () => {
    const f = base({ account: "none", providerOk: null });
    for (const s of ["voice_ai", "reception_ai", "whatsapp_ai", "sms", "pbx", "sip"] as const) expect(st(f, s)).not.toBe("operational");
  });
  it("el estado general de Elephant Voice resume y detalla cada servicio", () => {
    const r = rollup(diagnoseTelephony(base({ numbers: [num(["pbx"])], pbx: { applied: true, extensions: 1, extensionsWithPerson: 1, sipSlots: 3 } })), ["account", "numbers", "pbx", "sip", "voice_ai"]);
    expect(r.label).toBe("Parcial");
    expect(r.summary).toContain("Voice AI");
    expect(r.detail.map((d) => d.service)).toEqual(["account", "numbers", "pbx", "sip", "voice_ai"]);
    expect(rollup(diagnoseTelephony(full()), ["account", "numbers", "pbx", "sip", "voice_ai"]).state).toBe("operational");
  });
});

describe("simulador de contratación y compatibilidades (16 escenarios)", () => {
  it("1. WhatsApp AI con número propio compatible: no exige Elephant Phone", () => {
    const f = base({ licensed: { ...base().licensed, pbx: false, voice: false }, numbers: [num(["whatsapp"])], whatsappMeta: true });
    expect(st(f, "whatsapp_ai")).toBe("operational");
    expect(st(f, "pbx")).toBe("not_licensed");
  });
  it("2. WhatsApp AI que necesita numeración: sin número, sin configurar", () => {
    expect(st(base(), "whatsapp_ai")).toBe("not_configured");
  });
  it("WhatsApp conectado en Meta con número propio: operativo sin asignar un número de Zadarma", () => {
    expect(st(base({ numbers: [num(["pbx"])], whatsappMeta: true }), "whatsapp_ai")).toBe("operational");
    expect(st(base({ numbers: [num(["pbx"])], whatsappMeta: false }), "whatsapp_ai")).not.toBe("operational");
  });
  it("3. Elephant Phone sin IA: la centralita opera y la IA no figura", () => {
    const f = full({ voiceEngine: null, voiceAssistant: null, licensed: { ...base().licensed, voice: false, reception: false, whatsapp: false } });
    expect(st(f, "pbx")).toBe("operational");
    expect(st(f, "voice_ai")).toBe("not_licensed");
    expect(st(f, "sip")).toBe("operational");
  });
  it("4. Phone y Voice AI: todo operativo", () => {
    const f = full();
    expect(st(f, "voice_ai")).toBe("operational");
    expect(st(f, "pbx")).toBe("operational");
  });
  it("6. Phone y WhatsApp AI con el mismo número: compatible solo si recibe voz o SMS", () => {
    expect(st(base({ numbers: [num(["pbx", "whatsapp"])], whatsappMeta: true }), "whatsapp_ai")).toBe("operational");
    expect(st(base({ numbers: [num(["whatsapp"], { capabilities: { voiceIn: false, voiceOut: false, smsIn: false, smsOut: true } })], whatsappMeta: true }), "whatsapp_ai")).toBe("pending");
  });
  it("7. Un número compartido entre servicios compatibles", () => {
    const f = full({ numbers: [num(["pbx", "voice", "whatsapp", "sms"])], whatsappMeta: true, smsSender: true });
    for (const s of ["pbx", "voice_ai", "whatsapp_ai", "sms"] as const) expect(st(f, s), s).toBe("operational");
  });
  it("8. Varios números y varios empleados", () => {
    const f = full({ numbers: [num(["pbx"]), num(["voice"]), num([])], pbx: { applied: true, extensions: 5, extensionsWithPerson: 4, sipSlots: 5 } });
    expect(st(f, "sip")).toBe("operational");
    expect(diagnoseTelephony(f).find((i) => i.service === "numbers")!.state).toBe("operational");
  });
  it("9. Desactivar Voice AI conservando la centralita", () => {
    const f = full({ licensed: { ...base().licensed, voice: false } });
    expect(st(f, "voice_ai")).toBe("not_licensed");
    expect(st(f, "pbx")).toBe("operational");
  });
  it("10. Desactivar Phone conservando WhatsApp AI y la cuenta", () => {
    const f = full({ licensed: { ...base().licensed, pbx: false, voice: false }, numbers: [num(["whatsapp"])], whatsappMeta: true });
    expect(st(f, "pbx")).toBe("not_licensed");
    expect(st(f, "whatsapp_ai")).toBe("operational");
    expect(st(f, "numbers")).toBe("operational");
  });
  it("11. Proveedor desconectado: incidencia en la cuenta y nada operativo que dependa de ella", () => {
    const f = full({ account: "disconnected", providerOk: false });
    expect(st(f, "account")).toBe("error");
    expect(st(f, "voice_ai")).not.toBe("operational");
    expect(st(f, "pbx")).not.toBe("operational");
  });
  it("12. Sin saldo: la cuenta queda pendiente, no operativa", () => {
    expect(st(full({ lowBalance: true }), "account")).toBe("pending");
  });
  it("13. Numeración rechazada por Meta: WhatsApp no operativo y el resto no se ve afectado", () => {
    const f = full({ numbers: [num(["pbx", "voice", "whatsapp"])], whatsappMeta: false });
    expect(st(f, "whatsapp_ai")).toBe("pending");
    expect(st(f, "pbx")).toBe("operational");
  });
  it("14. Cambio de credenciales: hasta la comprobación nueva, no hay constancia", () => {
    expect(st(full({ providerOk: null }), "account")).toBe("configured");
    expect(st(full({ providerOk: false }), "account")).toBe("error");
  });
  it("16. Empresa corporativa interna: activación directa, pero sin constancia no hay «Operativo»", () => {
    const f = base({ account: "none", providerOk: null });
    expect(st(f, "account")).toBe("not_configured");
  });
  it("los escenarios que exigen certificación real están identificados", () => {
    expect(REQUIERE_CERTIFICACION_REAL).toEqual([5, 11, 12, 13, 14, 15]);
  });
});

describe("telefonía convencional independiente de Voice AI (capacidad «phone»)", () => {
  it("centralita y SMS se abren con phone o con voice-ai (que la incluye); Voice y WhatsApp conservan la suya", async () => {
    const { capabilitiesFor, PHONE_CAPABILITY } = await import("@shared/zadarma");
    expect(capabilitiesFor("pbx")).toEqual([PHONE_CAPABILITY, "voice-ai"]);
    expect(capabilitiesFor("sms")).toEqual([PHONE_CAPABILITY, "voice-ai"]);
    expect(capabilitiesFor("voice")).toEqual(["voice-ai"]);
    expect(capabilitiesFor("whatsapp")).toEqual(["whatsapp-ai"]);
  });
});

describe("diagnóstico: comprobación caducada y servicios independientes (Phone / Voice / Reception)", () => {
  const base = (over: Partial<import("@shared/telephonyDiagnosis").TelephonyFacts> = {}): import("@shared/telephonyDiagnosis").TelephonyFacts => ({
    account: "active", providerOk: true, providerAgeMs: 1000, lowBalance: false,
    numbers: [{ status: "active", capabilities: { voiceIn: true, voiceOut: true, smsIn: false, smsOut: true } as never, modules: ["pbx"] }],
    pbx: { applied: true, extensions: 2, extensionsWithPerson: 1, sipSlots: 2 },
    voiceEngine: false, voiceAssistant: false, voiceTransfer: false, receptionConfigured: false, whatsappMeta: null, smsSender: false,
    licensed: { telephony: true, phone: true, pbx: true, voice: false, reception: false, whatsapp: false, sms: true }, ...over,
  });
  it("una comprobación reciente da la telefonía por operativa; la caducada deja de acreditarla", async () => {
    const { diagnoseTelephony, PROVIDER_CHECK_MAX_AGE_MS } = await import("@shared/telephonyDiagnosis");
    const st = (f: ReturnType<typeof base>, s: string) => diagnoseTelephony(f).find((i) => i.service === s)!.state;
    expect(st(base(), "account")).toBe("operational");
    expect(st(base({ providerAgeMs: PROVIDER_CHECK_MAX_AGE_MS + 1 }), "account")).toBe("stale");
    expect(st(base({ providerAgeMs: PROVIDER_CHECK_MAX_AGE_MS + 1 }), "pbx")).toBe("configured");
  });
  it("Phone puede estar operativa sin IA, y Voice AI no se declara operativa por ello", async () => {
    const { diagnoseTelephony, rollup } = await import("@shared/telephonyDiagnosis");
    const items = diagnoseTelephony(base());
    expect(rollup(items, ["account", "numbers", "pbx", "sip"]).state).not.toBe("error");
    expect(items.find((i) => i.service === "pbx")!.state).toBe("operational");
    expect(items.find((i) => i.service === "voice_ai")!.state).toBe("not_licensed");
    const withVoice = diagnoseTelephony(base({ licensed: { ...base().licensed, voice: true } }));
    expect(withVoice.find((i) => i.service === "voice_ai")!.state).not.toBe("operational");
  });
  it("Reception AI solo está incluida con su propia licencia, no con la de Voice", async () => {
    const { diagnoseTelephony } = await import("@shared/telephonyDiagnosis");
    const r = (f: ReturnType<typeof base>) => diagnoseTelephony(f).find((i) => i.service === "reception_ai")!.state;
    expect(r(base({ licensed: { ...base().licensed, voice: true } }))).toBe("not_licensed");
    expect(r(base({ licensed: { ...base().licensed, reception: true } }))).not.toBe("not_licensed");
  });
});

describe("Zadarma como proveedor: la conexión no acredita numeración ni telefonía", () => {
  const facts = (over: Partial<import("@shared/telephonyDiagnosis").TelephonyFacts> = {}): import("@shared/telephonyDiagnosis").TelephonyFacts => ({
    account: "active", providerOk: true, providerAgeMs: 1000, lowBalance: false, numbers: [],
    pbx: { applied: false, extensions: 0, extensionsWithPerson: 0, sipSlots: 0 },
    voiceEngine: false, voiceAssistant: false, voiceTransfer: false, receptionConfigured: false, whatsappMeta: null, smsSender: false,
    licensed: { telephony: true, phone: true, pbx: true, voice: false, reception: false, whatsapp: false, sms: true }, ...over,
  });
  it("saldo consultado con éxito: cuenta operativa, pero sin números ni centralita operativos", async () => {
    const { diagnoseTelephony } = await import("@shared/telephonyDiagnosis");
    const items = diagnoseTelephony(facts());
    const st = (s: string) => items.find((i) => i.service === s)!.state;
    expect(st("account")).toBe("operational");
    expect(st("numbers")).not.toBe("operational");
    expect(st("pbx")).not.toBe("operational");
    expect(st("voice_ai")).toBe("not_licensed");
  });
});

describe("combinaciones de licencias de comunicaciones (acceso por capacidad)", () => {
  it("cada combinación abre solo lo que le corresponde y la baja cruzada no quita lo de otro producto", async () => {
    const { capabilitiesFor } = await import("@shared/zadarma");
    const { readinessOf } = await import("@shared/connectReadiness");
    const grant = (...caps: string[]) => new Set(caps);
    const opens = (held: Set<string>, mod: "pbx" | "voice" | "whatsapp") => capabilitiesFor(mod).some((c) => held.has(c));
    const combos: Array<[string, string[], Record<"pbx" | "voice" | "whatsapp", boolean>]> = [
      ["Phone", ["phone"], { pbx: true, voice: false, whatsapp: false }],
      ["Voice", ["voice-ai"], { pbx: true, voice: true, whatsapp: false }],
      ["WhatsApp AI", ["whatsapp-ai"], { pbx: false, voice: false, whatsapp: true }],
      ["Reception AI", ["reception-ai"], { pbx: false, voice: false, whatsapp: false }],
      ["Phone + Voice", ["phone", "voice-ai"], { pbx: true, voice: true, whatsapp: false }],
      ["Communications (todas)", ["phone", "voice-ai", "whatsapp-ai", "reception-ai"], { pbx: true, voice: true, whatsapp: true }],
    ];
    for (const [name, caps, want] of combos) {
      const held = grant(...caps);
      for (const m of ["pbx", "voice", "whatsapp"] as const) expect(opens(held, m), `${name} → ${m}`).toBe(want[m]);
    }
    // baja cruzada: quitar voice-ai de «Phone + Voice» deja Phone; quitar phone deja Voice (que incluye Phone)
    const both = grant("phone", "voice-ai");
    both.delete("voice-ai"); expect(opens(both, "pbx")).toBe(true); expect(opens(both, "voice")).toBe(false);
    const both2 = grant("phone", "voice-ai");
    both2.delete("phone"); expect(opens(both2, "pbx")).toBe(true);
    // una conexión sin los proveedores que exige no acredita el servicio
    expect(readinessOf(["voice-ai"], [{ provider: "zadarma", connection: "connected" }], { display: true }).kind).not.toBe("ready");
    expect(readinessOf(["phone"], [{ provider: "vapi", connection: "connected" }]).kind).not.toBe("ready");
  });
});

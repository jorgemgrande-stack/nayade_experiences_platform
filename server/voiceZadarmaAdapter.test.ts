import { describe, expect, it } from "vitest";
import { RANDOM_SIP_URI_COMPATIBILITY } from "./voiceElaPhone";
import { ZADARMA_VAPI_CHECKLIST, isZadarmaCompatibleDestination, numberBelongsToTenant, zadarmaDestinationFor, zadarmaRedirectionFor, zadarmaVapiReady, zadarmaVirtualNumber } from "./voiceZadarmaAdapter";

describe("adaptador de Zadarma: solo +NÚMERO@sip.vapi.ai", () => {
  it("normaliza el número internacional y compone el destino sin sip:", () => {
    expect(zadarmaDestinationFor("+34 911 23 45 67")).toBe("+34911234567@sip.vapi.ai");
    expect(zadarmaDestinationFor("+34-911.234.567")).toBe("+34911234567@sip.vapi.ai");
    expect(zadarmaDestinationFor("+15551111111")).toBe("+15551111111@sip.vapi.ai");
  });
  it("nunca un destino a medias: sin +, corto, letras o vacío → null (no se adivina el prefijo)", () => {
    for (const bad of [null, undefined, "", "911234567", "34911234567", "+0123456789", "+34 abc", "+123", "+1234567890123456", "sip:abc@sip.vapi.ai"]) expect(zadarmaDestinationFor(bad as any)).toBeNull();
  });
  it("un URI aleatorio del contrato genérico NO es compatible con Zadarma", () => {
    expect(RANDOM_SIP_URI_COMPATIBILITY.zadarma).toBe("unconfirmed");
    expect(isZadarmaCompatibleDestination("sip:recepcion-abc123def456@sip.vapi.ai")).toBe(false);
    expect(isZadarmaCompatibleDestination("recepcion-abc123def456@sip.vapi.ai")).toBe(false);
    expect(isZadarmaCompatibleDestination("+34911234567@sip.vapi.ai")).toBe(true);
    expect(isZadarmaCompatibleDestination("+34911234567@otro.com")).toBe(false);
    expect(isZadarmaCompatibleDestination("+34911234567@sip.vapi.ai.evil.com")).toBe(false);
  });
  it("el cuerpo del desvío solo lleva los parámetros que Zadarma admite", () => {
    expect(zadarmaRedirectionFor("+34911234567")).toEqual({ type: "sip_uri", destination: "+34911234567@sip.vapi.ai", status: "on", condition: "always" });
    expect(Object.keys(zadarmaRedirectionFor("+34911234567")!).sort()).toEqual(["condition", "destination", "status", "type"]);
    expect(zadarmaRedirectionFor("nada")).toBeNull();
  });
  it("titularidad: un número solo vale si es de la cuenta de ESTA empresa (sin apropiación cruzada)", () => {
    const own = ["+34 911 234 567", "+34900111222"];
    expect(numberBelongsToTenant("+34911234567", own)).toBe(true);
    expect(numberBelongsToTenant("+34911234568", own)).toBe(false);
    expect(numberBelongsToTenant("+34911234567", [])).toBe(false);
    expect(numberBelongsToTenant(null, own)).toBe(false);
    expect(zadarmaVirtualNumber("+34 911")).toBeNull();
  });
  it("no se presenta como lista mientras haya puntos sin confirmar por Vapi", () => {
    expect(zadarmaVapiReady()).toBe(false);
    expect(ZADARMA_VAPI_CHECKLIST.some((c) => c.state === "unconfirmed_zadarma")).toBe(true);
    expect(ZADARMA_VAPI_CHECKLIST.find((c) => c.id === "zadarma_source_ips")?.state).toBe("unconfirmed_zadarma");
  });
});

import { zadarmaTrunkDestinationFor, zadarmaInboundGateways, ZADARMA_VAPI_ARCHITECTURES, zadarmaNativeDestinationFor, zadarmaVapiReadiness } from "./voiceZadarmaAdapter";
describe("Fase A/G: SIP nativo y niveles de preparación", () => {
  it("destino nativo: sin «sip:», sin «+», solo hosts de Vapi", () => {
    expect(zadarmaNativeDestinationFor("sip:elea-0123456789abcdef@sip.vapi.ai")).toBe("elea-0123456789abcdef@sip.vapi.ai");
    expect(zadarmaNativeDestinationFor("elea-0123456789@SIP.EU.VAPI.AI")).toBe("elea-0123456789@sip.eu.vapi.ai");
    for (const bad of [null, "", "sip:+34910000099@sip.vapi.ai", "sip:corto@sip.vapi.ai", "sip:elea-0123456789@otro.com", "sin-arroba", "sip:a b c d e f g@sip.vapi.ai"]) expect(zadarmaNativeDestinationFor(bad)).toBeNull();
  });
  it("la troncal propia confirmada por Vapi es la primera opción; el nativo queda como último recurso", () => {
    expect(ZADARMA_VAPI_ARCHITECTURES[0]).toMatchObject({ id: "byo_number_credential_host", state: "recommended_first" });
    expect(ZADARMA_VAPI_ARCHITECTURES.at(-1)).toMatchObject({ id: "native_sip", newVapiResources: [] });
  });
  it("destino de la troncal y gateways de entrada de las siete subredes", () => {
    expect(zadarmaTrunkDestinationFor("+34 910 000 099", "cred-1234-abcd")).toBe("+34910000099@cred-1234-abcd.sip.vapi.ai");
    expect(zadarmaTrunkDestinationFor("+34910000099", null)).toBeNull();
    const g = zadarmaInboundGateways();
    expect(g).toHaveLength(7);
    expect(g.every((x) => x.inboundEnabled && !x.outboundEnabled && x.netmask >= 24 && x.netmask <= 32)).toBe(true);
  });
  it("niveles: nunca «listo» sin prueba real; activa sin prueba o con incidencias = incidencia", () => {
    const cfg = { vapiResourceFound: true, vapiAssistantLinked: true, vapiWebhookConfigured: true, zadarmaNumberOwned: true, zadarmaForwardMatches: true };
    expect(zadarmaVapiReadiness(null)).toBe("development_ready");
    expect(zadarmaVapiReadiness({ vapiResourceFound: true })).toBe("provider_config_pending");
    expect(zadarmaVapiReadiness(cfg)).toBe("real_test_pending"); // configurado y validado en lectura, sin llamada real
    expect(zadarmaVapiReadiness({ ...cfg, realTestPassed: true })).toBe("ready_to_activate");
    expect(zadarmaVapiReadiness({ ...cfg, realTestPassed: true, activated: true })).toBe("active");
    expect(zadarmaVapiReadiness({ ...cfg, realTestPassed: true, activated: true, incidents: 2 })).toBe("with_incidents");
    expect(zadarmaVapiReadiness({ ...cfg, activated: true })).toBe("with_incidents"); // activar sin prueba real superada
    expect(zadarmaVapiReadiness({ vapiResourceFound: true, realTestPassed: true })).toBe("disabled");
    expect(zadarmaVapiReady()).toBe(false); // el bloqueo histórico no se fuerza
  });
});

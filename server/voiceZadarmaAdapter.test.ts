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
    expect(RANDOM_SIP_URI_COMPATIBILITY.zadarma).toBe(false);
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
    expect(ZADARMA_VAPI_CHECKLIST.some((c) => c.state === "unconfirmed_vapi")).toBe(true);
    expect(ZADARMA_VAPI_CHECKLIST.find((c) => c.id === "zadarma_source_ips")?.state).toBe("missing_in_both");
  });
});

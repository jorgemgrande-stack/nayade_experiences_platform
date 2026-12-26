import { describe, expect, it } from "vitest";
import { explicitE164, whatsappDialTarget } from "../shared/whatsappCall";

describe("destino de llamada desde WhatsApp", () => {
  it("un identificador de WhatsApp español equivale al teléfono", () => {
    expect(whatsappDialTarget("34693026894")).toEqual({ e164: "+34693026894", source: "whatsapp" });
  });
  it("prefiere el teléfono exacto del CRM", () => {
    expect(whatsappDialTarget("34693026894", [{ phone: "+34 693 02 68 94", confidence: "exact" }])).toEqual({ e164: "+34693026894", source: "crm" });
  });
  it("ignora coincidencias posibles y teléfonos sin prefijo", () => {
    expect(whatsappDialTarget("34693026894", [{ phone: "+34111111111", confidence: "possible" }, { phone: "693026894", confidence: "exact" }])?.source).toBe("whatsapp");
  });
  it("no marca identificadores que no equivalen a un número (México 521, Argentina 549) salvo teléfono exacto del CRM", () => {
    expect(whatsappDialTarget("5215512345678")).toBeNull();
    expect(whatsappDialTarget("5491155556666")).toBeNull();
    expect(whatsappDialTarget("5215512345678", [{ phone: "+525512345678", confidence: "exact" }])).toEqual({ e164: "+525512345678", source: "crm" });
  });
  it("rechaza vacíos, letras, ceros iniciales y longitudes imposibles", () => {
    for (const bad of [null, undefined, "", "abc", "0034693026894", "1234567", "1234567890123456", "34 693"]) expect(whatsappDialTarget(bad as string)).toBeNull();
  });
  it("explicitE164 exige prefijo internacional", () => {
    expect(explicitE164("0034693026894")).toBe("+34693026894");
    expect(explicitE164("693026894")).toBeNull();
    expect(explicitE164("+34 (0) 693 026 894")).toBe("+34693026894");
  });
});

import { callUi } from "../shared/whatsappCall";
describe("interfaz del botón Llamar", () => {
  const target = { e164: "+34693026894", source: "whatsapp" as const };
  const base = { target, readOnly: false, status: "ready" as const, voiceState: "active" as const, isAdmin: false, canPurchase: false };
  it("sin número válido no se puede llamar; solo lectura tampoco", () => {
    expect(callUi({ ...base, target: null })).toEqual({ kind: "disabled", reason: "no_number" });
    expect(callUi({ ...base, readOnly: true })).toEqual({ kind: "disabled", reason: "read_only" });
    expect(callUi({ ...base, status: "loading" })).toEqual({ kind: "disabled", reason: "loading" });
  });
  it("listo: llamar", () => expect(callUi(base)).toEqual({ kind: "call" }));
  it("no contratado: recomienda, y solo enseña la ficha a administración o a quien puede contratar", () => {
    const b = { ...base, status: "voice_not_contracted" as const, voiceState: "available" as const };
    expect(callUi(b)).toEqual({ kind: "recommend", canDiscover: false });
    expect(callUi({ ...b, canPurchase: true })).toEqual({ kind: "recommend", canDiscover: true });
    expect(callUi({ ...b, isAdmin: true })).toEqual({ kind: "recommend", canDiscover: true });
  });
  it("contratado según el catálogo pero sin teléfono: no vuelve a ofrecer la compra", () => {
    const b = { ...base, status: "voice_not_contracted" as const };
    expect(callUi({ ...b, voiceState: "active" }).kind).toBe("notice");
    expect(callUi({ ...b, voiceState: "pending_setup", isAdmin: true })).toEqual({ kind: "notice", notice: "pending_setup", setup: true });
    expect(callUi({ ...b, voiceState: "incident" })).toEqual({ kind: "notice", notice: "provider_issue", setup: false });
  });
  it("pendiente de configurar, sin extensión, sin permiso e incidencia: avisos; configurar solo a administración", () => {
    expect(callUi({ ...base, status: "pending_setup", isAdmin: true })).toEqual({ kind: "notice", notice: "pending_setup", setup: true });
    expect(callUi({ ...base, status: "pending_setup" })).toEqual({ kind: "notice", notice: "pending_setup", setup: false });
    expect(callUi({ ...base, status: "no_extension" })).toEqual({ kind: "notice", notice: "no_extension", setup: false });
    expect(callUi({ ...base, status: "no_permission", isAdmin: true })).toEqual({ kind: "notice", notice: "no_permission", setup: false });
    expect(callUi({ ...base, status: "provider_issue", isAdmin: true })).toEqual({ kind: "notice", notice: "provider_issue", setup: false });
  });
});

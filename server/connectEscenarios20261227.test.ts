/**
 * Elephant Connect: escenarios sintéticos de contratación y activación (plantilla de Dirección del 27/12/2026).
 * A solo Voice · B solo Reception AI · C solo WhatsApp AI · D Connect completo · E ninguno · F licencia histórica ·
 * G activación pendiente · L dos empresas distintas · M un módulo cancelado · N empresa nueva.
 * Datos totalmente sintéticos y funciones puras: sin pedidos, cobros, Stripe, llamadas ni empresas reales.
 */
import { describe, expect, it } from "vitest";
import { buildConnectCatalog } from "./connectMarketplace";
import type { CapabilityGrant } from "./_core/capabilities/model";
import type { PanelCatalogItemView } from "./panelModules";

const NOW = Date.UTC(2026, 11, 27, 12);
const none = { activation: { state: "none" } };
const item = (key: string, o: Partial<PanelCatalogItemView> = {}): PanelCatalogItemView => ({
  key, name: key, family: "connect", kind: "module", metric: null, step: null, commercialStatus: "on_request",
  capabilities: [], monthly: { amountCents: 3900, currency: "EUR", taxIncluded: false, unit: null }, purchasable: false, ...none, ...o,
});
const grant = (tenantId: string, capabilityId: string, o: Partial<CapabilityGrant> = {}): CapabilityGrant => ({
  tenantId, capabilityId, siteId: "", status: "active", validUntil: null, source: "subscription:1", updatedAt: NOW, updatedBy: "test", ...o,
});
const items = (pack: Partial<PanelCatalogItemView> = {}, part: Record<string, Partial<PanelCatalogItemView>> = {}) => ({
  items: [
    item("connect-pack-communications", { family: "connect_bundle", monthly: { amountCents: 9900, currency: "EUR", taxIncluded: false, unit: null }, ...pack }),
    item("connect-voice", { capabilities: ["phone"], ...part["connect-voice"] }),
    item("connect-reception-ai", { monthly: { amountCents: 4900, currency: "EUR", taxIncluded: false, unit: null }, capabilities: ["reception-ai"], ...part["connect-reception-ai"] }),
    item("connect-whatsapp-ai", { monthly: { amountCents: 2900, currency: "EUR", taxIncluded: false, unit: null }, capabilities: ["whatsapp-ai"], ...part["connect-whatsapp-ai"] }),
  ],
});
const states = (grants: CapabilityGrant[], cat = items()) =>
  Object.fromEntries(buildConnectCatalog(cat, grants, NOW, "essential").map((i) => [i.key, i.state]));
const PACK = "connect-pack-communications";

describe("escenarios sintéticos de Elephant Connect", () => {
  it("E y N · empresa sin nada o nueva: los tres módulos y el pack se ofrecen bajo solicitud asistida; nada se compra en línea", () => {
    const out = buildConnectCatalog(items(), [], NOW, "essential");
    for (const i of out) expect([i.key, i.state, i.purchasable]).toEqual([i.key, "on_request", false]);
    const pack = out.find((i) => i.key === PACK)!;
    expect(pack.assisted?.monthly.amountCents).toBe(9900);
    expect(pack.assisted?.monthly.taxIncluded).toBe(false);
    expect(pack.activation?.state).toBe("none");
  });
  it("A · solo Voice: Voice activa; Reception AI, WhatsApp AI y el pack siguen sin tenerse", () => {
    expect(states([grant("t-a", "phone")])).toEqual({ [PACK]: "on_request", "connect-voice": "active", "connect-reception-ai": "on_request", "connect-whatsapp-ai": "on_request" });
  });
  it("B · solo Reception AI", () => {
    expect(states([grant("t-b", "reception-ai")])).toEqual({ [PACK]: "on_request", "connect-voice": "on_request", "connect-reception-ai": "active", "connect-whatsapp-ai": "on_request" });
  });
  it("C · solo WhatsApp AI", () => {
    expect(states([grant("t-c", "whatsapp-ai")])).toEqual({ [PACK]: "on_request", "connect-voice": "on_request", "connect-reception-ai": "on_request", "connect-whatsapp-ai": "active" });
  });
  it("D · Connect completo con pedido del pack: pack y los tres módulos activos; los módulos figuran incluidos en el pack", () => {
    const cat = items({ activation: { state: "active" } });
    const g = [grant("t-d", "phone"), grant("t-d", "reception-ai"), grant("t-d", "whatsapp-ai")];
    const out = buildConnectCatalog(cat, g, NOW, "essential");
    expect(Object.fromEntries(out.map((i) => [i.key, i.state]))).toEqual({ [PACK]: "active", "connect-voice": "active", "connect-reception-ai": "active", "connect-whatsapp-ai": "active" });
    for (const i of out.filter((x) => x.key !== PACK)) expect(i.includedIn?.key).toBe(PACK);
  });
  it("F · licencia histórica voice-ai: Voice figura contratada (los derechos históricos se conservan)", () => {
    expect(states([grant("t-f", "voice-ai")])["connect-voice"]).toBe("active");
    // y con las tres (histórica + nuevas) el pack completo sigue sin romperse
    expect(states([grant("t-f", "voice-ai"), grant("t-f", "reception-ai"), grant("t-f", "whatsapp-ai")], items({ activation: { state: "active" } }))[PACK]).toBe("active");
  });
  it("G · activación parcial / pendiente de configurar: un módulo pendiente no quita lo operativo de los demás", () => {
    const s = states([grant("t-g", "phone"), grant("t-g", "reception-ai", { status: "pending_setup" }), grant("t-g", "whatsapp-ai")], items({ activation: { state: "active" } }));
    expect(s["connect-reception-ai"]).toBe("pending_setup");
    expect(s["connect-voice"]).toBe("active");
    expect(s["connect-whatsapp-ai"]).toBe("active");
    // contratado y aún sin activar
    expect(states([grant("t-g", "phone", { status: "contracted" })])["connect-voice"]).toBe("activating");
  });
  it("M · un módulo cancelado cuenta como no contratado y no arrastra a los demás", () => {
    const s = states([grant("t-m", "phone", { status: "cancelled" }), grant("t-m", "reception-ai"), grant("t-m", "whatsapp-ai")]);
    expect(s["connect-voice"]).not.toBe("active");
    expect(s["connect-voice"]).not.toBe("incident");
    expect(s["connect-reception-ai"]).toBe("active");
    expect(s["connect-whatsapp-ai"]).toBe("active");
  });
  it("L · dos empresas distintas: cada una ve solo lo suyo (las licencias de una no cuentan para la otra)", () => {
    const todas = [grant("t-1", "phone"), grant("t-2", "whatsapp-ai")];
    const de = (t: string) => states(todas.filter((g) => g.tenantId === t));
    expect(de("t-1")).toMatchObject({ "connect-voice": "active", "connect-whatsapp-ai": "on_request" });
    expect(de("t-2")).toMatchObject({ "connect-voice": "on_request", "connect-whatsapp-ai": "active" });
  });
});

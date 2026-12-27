import { describe, expect, it } from "vitest";
import { PHONE_INCLUDES, PHONE_PRODUCT_KEY, PILOT_MODULES, VOICE_INCLUDES, VOICE_PRODUCT_KEY, WHATSAPP_PRODUCT_KEY, numberOptionsCopy, pilotAction } from "../shared/connectPilot";
import { PBX_PATH, SMS_PATH } from "../shared/zadarma";

const ficha = (k: string) => `/admin/ampliar/${k}`;

describe("Centralita y SMS en «Amplía tu empresa»: botón según la empresa", () => {
  const [pbx, sms] = PILOT_MODULES;
  it("con Voice y la telefonía activada, abre su vista simulada", () => {
    expect(pilotAction(pbx, { hasVoice: true, telephonyOn: true }, ficha)).toMatchObject({ label: "Abrir vista simulada", href: PBX_PATH });
    expect(pilotAction(sms, { hasVoice: true, telephonyOn: true }, ficha).href).toBe(SMS_PATH);
  });
  it("con Voice pero sin la telefonía activada, no abre una pantalla oculta: lleva a la ficha de Voice", () => {
    expect(pilotAction(pbx, { hasVoice: true, telephonyOn: false }, ficha)).toMatchObject({ label: "Ver Elephant Phone", href: "/admin/ampliar/connect-phone" });
  });
  it("si la ficha de Elephant Phone no está en el catálogo, no se enlaza a ella: lleva a Soporte", () => {
    for (const m of PILOT_MODULES) for (const hasVoice of [true, false]) {
      const a = pilotAction(m, { hasVoice, telephonyOn: false, fichaPublished: false }, ficha);
      expect(a.href).toBe("/admin/soporte");
      expect(JSON.stringify(a)).not.toMatch(/connect-phone|Contratar|€/);
    }
  });
  it("sin Voice, lleva a su ficha y dice que primero hay que contratarlo", () => {
    const a = pilotAction(sms, { hasVoice: false, telephonyOn: true }, ficha);
    expect(a.href).toBe("/admin/ampliar/connect-phone");
    expect(a.note).toMatch(/primero hay que activarlo/);
  });
  it("nunca ofrece compra ni precio", () => {
    for (const m of PILOT_MODULES) for (const o of [{ hasVoice: true, telephonyOn: true }, { hasVoice: false, telephonyOn: false }]) expect(JSON.stringify(pilotAction(m, o, ficha))).not.toMatch(/Contratar|€|Comprar/);
  });
});

describe("Elephant Phone: ficha completa y piloto interno sin precio", () => {
  it("tiene descripción, requisitos, costes externos, funcionalidades y asistente, y no se vende", async () => {
    const { PRODUCTS } = await import("./catalog/elephantSourceV1");
    const { CONNECT_SETUP_SCREENS } = await import("../shared/adminNav");
    const seed = PRODUCTS.find((x) => x.key === "connect-phone") as unknown as { draft: Record<string, unknown>; prices: unknown[] };
    expect(seed).toBeTruthy();
    const p = seed.draft;
    expect(String(p.description).length).toBeGreaterThan(40);
    expect(String(p.thirdPartyCosts)).toMatch(/proveedor/);
    expect((p.requirements as string[]).length).toBeGreaterThan(0);
    expect(seed.prices).toHaveLength(0);
    expect(CONNECT_SETUP_SCREENS).toContain("phone");
  });
});

describe("Connect · bloque «número» de cada ficha habla de su propio producto", () => {
  it("Elephant Phone no habla del agente de voz ni de WhatsApp", () => {
    const c = numberOptionsCopy(PHONE_PRODUCT_KEY);
    expect(c.isWhatsapp).toBe(false);
    expect(`${c.title} ${c.own} ${c.manage}`).not.toMatch(/agente de voz|WhatsApp|Meta/i);
    expect(c.title).toMatch(/telefon/i);
  });
  it("Voice conserva su texto y WhatsApp AI el suyo (con la conexión con Meta aparte)", () => {
    expect(numberOptionsCopy(VOICE_PRODUCT_KEY)).toMatchObject({ isWhatsapp: false, title: "El número de tu agente de voz" });
    const w = numberOptionsCopy(WHATSAPP_PRODUCT_KEY);
    expect(w.isWhatsapp).toBe(true);
    expect(w.own).toMatch(/conexión con Meta es un paso aparte/);
    expect(w.own).not.toMatch(/nuevo|contratas/i);
  });
});

describe("Connect · coherencia entre Elephant Phone y Elephant Voice", () => {
  it("Voice no promete horarios que Phone declara previstos", () => {
    const horariosPrevistos = PHONE_INCLUDES.some((x) => /horarios/i.test(x.title) && x.status === "planned");
    const voiceDiceHorarios = VOICE_INCLUDES.filter((x) => /centralita/i.test(x.title)).some((x) => /(saludo|grupos?),? horarios/i.test(x.text));
    expect(horariosPrevistos).toBe(true);
    expect(voiceDiceHorarios).toBe(false);
  });
  it("Voice avisa de que la telefonía se prueba en simulación", () => {
    expect(VOICE_INCLUDES[0].text).toMatch(/simulaci/i);
  });
  it("lo no operativo con el proveedor real nunca se presenta como activo", () => {
    for (const x of PHONE_INCLUDES) expect(["simulated", "planned"]).toContain(x.status);
  });
  it("los textos de cliente no usan jerga interna ni dirigida a programadores", () => {
    const todo = JSON.stringify([PHONE_INCLUDES, VOICE_INCLUDES, PILOT_MODULES, numberOptionsCopy(PHONE_PRODUCT_KEY)]);
    expect(todo).not.toMatch(/tenant|webhook|endpoint|capability|reseller|\bCore\b|Zadarma simulado/i);
    for (const m of PILOT_MODULES) for (const o of [{ hasVoice: true, telephonyOn: true }, { hasVoice: true, telephonyOn: false }, { hasVoice: false, telephonyOn: false }]) expect(JSON.stringify(pilotAction(m, o, ficha))).not.toMatch(/Zadarma simulado|en el piloto/);
  });
});

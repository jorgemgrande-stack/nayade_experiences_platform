import { describe, expect, it } from "vitest";
import { PILOT_MODULES, pilotAction } from "../shared/connectPilot";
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

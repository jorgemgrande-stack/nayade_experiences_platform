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
    expect(pilotAction(pbx, { hasVoice: true, telephonyOn: false }, ficha)).toMatchObject({ label: "Ver Elephant Voice", href: "/admin/ampliar/connect-voice" });
  });
  it("sin Voice, lleva a su ficha y dice que primero hay que contratarlo", () => {
    const a = pilotAction(sms, { hasVoice: false, telephonyOn: true }, ficha);
    expect(a.href).toBe("/admin/ampliar/connect-voice");
    expect(a.note).toMatch(/primero hay que contratarlo/);
  });
  it("nunca ofrece compra ni precio", () => {
    for (const m of PILOT_MODULES) for (const o of [{ hasVoice: true, telephonyOn: true }, { hasVoice: false, telephonyOn: false }]) expect(JSON.stringify(pilotAction(m, o, ficha))).not.toMatch(/Contratar|€|Comprar/);
  });
});

import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { formNeeds, formStatus } from "../shared/studio/formStatus";

const trial = createBlock("trial_signup");
const cf = { ...createBlock("contact_form"), data: { ...createBlock("contact_form").data, captcha: "on" } } as PageBlock;
describe("ES-008 estado del formulario", () => {
  it("solo consulta lo que el bloque necesita", () => {
    expect(formNeeds(trial).trial).toBe(true);
    expect(formNeeds(cf).captcha).toBe(true);
    expect(formNeeds(createBlock("text"))).toEqual({ trial: false, captcha: false });
    expect(formNeeds(null)).toEqual({ trial: false, captcha: false });
  });
  it("sin dato todavía, no hay chip", () => {
    expect(formStatus(trial)).toBeNull();
    expect(formStatus(cf)).toBeNull();
  });
  it("alta cerrada = aviso; abierta = ok", () => {
    expect(formStatus(trial, false)?.tone).toBe("warn");
    expect(formStatus(trial, true)?.tone).toBe("ok");
  });
  it("antirrobots sin claves = aviso", () => {
    expect(formStatus(cf, undefined, false)?.tone).toBe("warn");
    expect(formStatus(cf, undefined, true)?.tone).toBe("ok");
  });
  it("otros bloques no tienen chip", () => { expect(formStatus(createBlock("text"), false, false)).toBeNull(); });
});

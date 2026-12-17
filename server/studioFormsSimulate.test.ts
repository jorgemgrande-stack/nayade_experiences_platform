/** ST-18: «Probar formulario» recorre el envío real sin efectos y valida lo que recibiría el CRM. */
import { describe, expect, it } from "vitest";
import { simulateStudioSubmission, crmIssues } from "./_core/studioFormsSimulate";
import { createBlock } from "../shared/pageBlocks";

const form = (extra: Record<string, unknown> = {}) => ({ ...createBlock("form").data, ...extra });
const good = { f0: "Persona de Prueba", f1: "prueba@example.com", f2: "600000000", f3: "Texto de prueba" };

describe("probar formulario", () => {
  it("el envío correcto responde como la web real y no avisa ni crea nada", async () => {
    const f = form({ notifyOwner: "on" });
    const r = await simulateStudioSubmission({ slug: "x", blockId: "b1", values: good, consent: true }, f, false);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.simulated).toBe(true);
    expect(r.confirmationMessage).toBe(f.successMessage);
    expect(r.lead).toMatchObject({ name: "Persona de Prueba", email: "prueba@example.com" });
    expect(r.crm).toEqual({ valid: true, issues: [] });
    expect(r.ownerWouldBeNotified).toBe(true);
    expect(r.notes[0]).toMatch(/sin efectos/);
    expect(JSON.stringify(r)).not.toMatch(/@(?!example\.com)/);
  });
  it("los errores de validación son los reales", async () => {
    const r = await simulateStudioSubmission({ slug: "x", blockId: "b1", values: { f0: "", f1: "no-es-correo" }, consent: true }, form(), false);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors)).toEqual(expect.arrayContaining(["f0", "f1"]));
  });
  it("avisa de antirrobots (sin ejecutarlo) y de formulario oculto", async () => {
    const r = await simulateStudioSubmission({ slug: "x", blockId: "b1", values: good, consent: true }, form({ captcha: "on" }), true);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notes.join(" ")).toMatch(/antirrobots[\s\S]*oculto/);
  });
  it("validación CRM: nombre, correo y mensaje", () => {
    expect(crmIssues({ name: "A", email: "x", message: "" })).toHaveLength(3);
    expect(crmIssues({ name: "Ana", email: "a@b.es", message: "hola" })).toEqual([]);
  });
});

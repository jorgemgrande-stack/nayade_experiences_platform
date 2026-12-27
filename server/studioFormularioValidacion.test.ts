/** ST-15 / ST-17: reglas del validador previo para formularios (CRM, opciones, condiciones). */
import { describe, expect, it } from "vitest";
import { prePublishIssues } from "../shared/studio/prePublish";
import { createBlock, newFormField } from "../shared/pageBlocks";

const form = (fields: ReturnType<typeof newFormField>[]) => [createBlock("form", { fields })];
const msgs = (b: ReturnType<typeof form>) => prePublishIssues(b as never).map((i) => i.message + (i.blocking ? " [B]" : ""));

describe("validador previo: formularios", () => {
  it("el formulario por defecto está limpio", () => {
    expect(prePublishIssues([createBlock("form")] as never).filter((i) => /formulario|campo/i.test(i.message))).toEqual([]);
  });
  it("sin campos: bloquea", () => {
    expect(msgs(form([]))).toContain("El formulario no tiene ningún campo que rellenar: nadie podría enviarlo. [B]");
  });
  it("sin correo ni nombre: avisa de lo que perdería el CRM", () => {
    const m = msgs(form([newFormField("text", "Asunto")])).join("|");
    expect(m).toMatch(/uso «Correo»/);
    expect(m).toMatch(/uso «Nombre»/);
  });
  it("dos campos de correo: avisa", () => {
    const m = msgs(form([newFormField("email", "A", { role: "email" }), newFormField("email", "B", { role: "email" }), newFormField("text", "N", { role: "name" })]));
    expect(m.join("|")).toMatch(/Hay 2 campos|Hay \{n\}/);
  });
  it("lista obligatoria sin opciones bloquea; opcional solo avisa", () => {
    const base = [newFormField("email", "E", { role: "email" }), newFormField("text", "N", { role: "name" })];
    expect(msgs(form([...base, newFormField("select", "Tipo", { required: "on", options: "" })]))).toContain("El campo obligatorio «{label}» no tiene opciones: nadie podría enviar el formulario. [B]");
    expect(msgs(form([...base, newFormField("select", "Tipo", { options: "" })])).some((x) => x.endsWith("[B]"))).toBe(false);
  });
  it("condición que apunta a una pregunta inexistente", () => {
    const base = [newFormField("email", "E", { role: "email" }), newFormField("text", "N", { role: "name" })];
    expect(msgs(form([...base, newFormField("text", "Extra", { showIf: "¿Quieres más?", showValue: "Sí" })])).join("|")).toMatch(/solo se muestra si/);
  });
});

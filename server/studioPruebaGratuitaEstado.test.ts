/** ES-008: el formulario de la prueba gratuita no aparece para desaparecer, y el editor avisa de lo que se verá en la web publicada. */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { prePublishIssues } from "../shared/studio/prePublish";

const read = (p: string) => fs.readFileSync(path.resolve(__dirname, "..", p), "utf8");
const trial = (mode = "signup") => [{ id: "t1", type: "trial_signup", data: { mode } }] as any[];

describe("prueba gratuita: estado real (ES-008)", () => {
  it("el render no pinta el formulario mientras no sabe si el alta está abierta, y un fallo de red no es «cerrado»", () => {
    const src = read("client/src/components/site/TrialSignup.tsx");
    expect(src).toContain("loading: !skip && !cfg.isFetched");
    expect(src).toContain("failed: !skip && cfg.isError");
    expect(src).toMatch(/const unavailable = !editing && fetched && !failed && !endpoint;/);
    expect(src.indexOf("if (loading) {")).toBeGreaterThan(0);
    expect(src.indexOf("if (loading) {")).toBeLessThan(src.indexOf("<form onSubmit={submit}"));
  });
  it("la vista previa consulta el estado real, no registra embudo y no envía", () => {
    const src = read("client/src/components/site/TrialSignup.tsx");
    // Solo el lienzo deja de consultar; la vista previa usa la misma configuración que la web publicada
    expect(src.match(/useTrialTransport\(!!editing\)/g)).toHaveLength(2);
    // Los dos pasos del embudo y el envío se frenan en vista previa aunque haya plano de control
    expect(src).toContain("if (preview || editing || !endpoint || counted.current.visit) return;");
    expect(src).toContain("if (preview || editing || !endpoint || counted.current.start) return;");
    expect(src.indexOf('if (preview || editing) return setProblem("Vista previa: no se envía nada.");')).toBeLessThan(src.indexOf("registerTrialRequest(endpoint, body, f)"));
    expect(src).toContain("data-trial-preview");
    expect(src).toContain("alta no disponible en esta empresa");
  });
  it("la revisión previa avisa (sin bloquear) si la empresa no tiene el alta abierta", () => {
    const issues = prePublishIssues(trial(), undefined, undefined, false);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("alta automática de la prueba gratuita no está disponible");
    expect(issues[0].blocking).toBeFalsy();
  });
  it("no avisa si se sabe que está abierta, si aún no se sabe, ni en la página de verificación del correo", () => {
    expect(prePublishIssues(trial(), undefined, undefined, true)).toHaveLength(0);
    expect(prePublishIssues(trial(), undefined, undefined, undefined)).toHaveLength(0);
    expect(prePublishIssues(trial("verify"), undefined, undefined, false)).toHaveLength(0);
  });
});

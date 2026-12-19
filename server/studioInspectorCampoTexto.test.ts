// ST-16: el inspector contextual de formularios no debe ofrecer opciones de desplegable/botones en un campo de texto corto.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { moduleDef } from "../shared/studio/modules";

type Sub = { key: string; onlyKinds?: readonly string[]; onlyKind?: string };
const sub = (k: string) => {
  const list = moduleDef("form")!.fields.find((f) => f.key === "fields") as unknown as { fields: Sub[] };
  return list.fields.find((f) => f.key === k)!;
};
// Misma regla que el inspector (Inspector.tsx): un subcampo se muestra si su tipo coincide
const visible = (s: Sub, kind: string) => (!s.onlyKind || kind === s.onlyKind) && (!s.onlyKinds || s.onlyKinds.includes(kind));

describe("ST-16 inspector contextual del campo de formulario", () => {
  it("«Opciones» solo aparece en desplegable, una opción y varias opciones", () => {
    for (const k of ["select", "radio", "multi"]) expect(visible(sub("options"), k)).toBe(true);
    for (const k of ["text", "textarea", "email", "phone", "number", "date", "time", "checkbox", "hidden", "file"]) expect(visible(sub("options"), k)).toBe(false);
  });
  it("«Valor fijo» solo aparece en campos ocultos", () => {
    expect(visible(sub("value"), "hidden")).toBe(true);
    for (const k of ["text", "select", "file"]) expect(visible(sub("value"), k)).toBe(false);
  });
  it("lo común sigue visible en texto corto (tipo, etiqueta, obligatorio, CRM)", () => {
    for (const k of ["kind", "label", "required", "role"]) expect(visible(sub(k), "text")).toBe(true);
  });
  it("el inspector aplica la regla por tipos", () => {
    expect(readFileSync("client/src/components/admin/studio/Inspector.tsx", "utf8")).toContain("sub.onlyKinds.includes(");
  });
});

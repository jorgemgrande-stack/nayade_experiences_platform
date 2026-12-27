/** Las líneas JSON del contenedor llegan de Railway con «message» vacío y los campos en «attributes»: no se pierden (22/12). */
import { describe, expect, it } from "vitest";
import { logLineText } from "../scripts/deploy/esRailwayLib";

describe("logLineText", () => {
  it("reconstruye la línea JSON desde attributes cuando message está vacío", () => {
    const t = logLineText({
      message: "",
      attributes: [
        { key: "orden", value: '"studio-import-piloto-completo"' },
        { key: "ok", value: "false" },
        { key: "motivo", value: '"Fuente privada no válida"' },
      ],
    });
    expect(JSON.parse(t)).toEqual({ orden: "studio-import-piloto-completo", ok: false, motivo: "Fuente privada no válida" });
  });
  it("respeta message cuando lo hay y tolera valores no JSON", () => {
    expect(logLineText({ message: "hola", attributes: [{ key: "a", value: "1" }] })).toBe("hola");
    expect(JSON.parse(logLineText({ message: "", attributes: [{ key: "a", value: "x y" }] }))).toEqual({ a: "x y" });
    expect(logLineText({ message: "", attributes: [] })).toBe("");
    expect(logLineText({ message: null })).toBe("");
  });
});

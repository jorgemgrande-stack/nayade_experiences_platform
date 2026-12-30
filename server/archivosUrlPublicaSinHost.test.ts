// @vitest-environment node
/**
 * Una imagen subida sin la dirección pública de la empresa a mano (p. ej. por el agente de IA) no debe llevar el host técnico de la
 * instalación (APP_URL): en multiempresa se devuelve la ruta `/files/<id>/<nombre>` de la propia web; en instalación única no cambia.
 */
import { afterEach, describe, expect, it } from "vitest";
import { urlForRow } from "./_core/files/service";

const row = { objectId: "gsr6j29ry1dz5bd57mgaby2xbp", visibility: "public", originalName: "IMG 1343.webp", category: "media", contentType: "image/webp" } as const;
const env = { ...process.env };
afterEach(() => { process.env = { ...env }; });

describe("URL de un fichero público", () => {
  it("multiempresa sin identidad precargada: ruta relativa, nunca el host técnico", () => {
    process.env.TENANT_MODE = "multi";
    process.env.APP_URL = "https://elephant-source-core.up.railway.app";
    expect(urlForRow(row as never)).toBe("/files/gsr6j29ry1dz5bd57mgaby2xbp/IMG-1343.webp");
  });
  it("instalación única: conserva la dirección configurada", () => {
    process.env.TENANT_MODE = "single";
    process.env.APP_URL = "https://app.ejemplo.test";
    expect(urlForRow(row as never)).toBe("https://app.ejemplo.test/files/gsr6j29ry1dz5bd57mgaby2xbp/IMG-1343.webp");
  });
});

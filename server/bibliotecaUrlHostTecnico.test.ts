// @vitest-environment node
/** La biblioteca entrega como ruta propia las direcciones guardadas con el host técnico de la instalación (multiempresa). */
import { describe, expect, it } from "vitest";
import { mediaUrlForOutput } from "../shared/studio/mediaUrl";

const HOST = "https://elephant-source-core.up.railway.app";
describe("mediaUrlForOutput", () => {
  it("multiempresa: el host técnico se quita, queda /files/…", () => {
    expect(mediaUrlForOutput(`${HOST}/files/gsr6j29ry1dz5bd57mgaby2xbp/IMG_1343.webp`, HOST, true)).toBe("/files/gsr6j29ry1dz5bd57mgaby2xbp/IMG_1343.webp");
    expect(mediaUrlForOutput(`${HOST}/files/x/a.png`, `${HOST}/`, true)).toBe("/files/x/a.png");
  });
  it("cualquier otra dirección queda intacta", () => {
    for (const u of ["https://www.quantum-soulrise.com/files/abc/a.png", "/files/abc/a.png", `${HOST}/api/files/abc`, `${HOST}.evil.test/files/a`, "https://cdn.ejemplo.test/a.jpg"]) expect(mediaUrlForOutput(u, HOST, true)).toBe(u);
  });
  it("instalación única o sin APP_URL: no cambia nada", () => {
    const u = `${HOST}/files/abc/a.png`;
    expect(mediaUrlForOutput(u, HOST, false)).toBe(u);
    expect(mediaUrlForOutput(u, undefined, true)).toBe(u);
  });
});

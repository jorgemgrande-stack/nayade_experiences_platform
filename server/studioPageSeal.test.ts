/** ST-28: el sello de origen es opaco, autenticado y ligado a la empresa y al contenido; falla cerrado. */
import { describe, expect, it } from "vitest";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { sealPage, verifyPageSeal } from "./studioPageSeal";

// Claves generadas en cada ejecución: ningún valor con aspecto de secreto en el repositorio
const SECRET = randomBytes(32).toString("hex");
const OTHER_KEY = randomBytes(32).toString("hex");
const doc = { format: "elephant-page", version: 1, exportedAt: "2026-12-18T10:00:00.000Z", page: { title: "Origen" }, blocks: [{ id: "b1", type: "hero", data: { title: "Hola", zeta: 1, alfa: 2 } }] };
const sealed = (d = doc, t = "empresa-a") => ({ ...d, seal: sealPage(d, t, SECRET) });

describe("sello de intercambio de páginas", () => {
  it("el sello de la misma empresa y el mismo contenido es válido (aunque cambie el orden de las claves o la fecha)", () => {
    const s = sealed();
    expect(verifyPageSeal(s, "empresa-a", SECRET)).toBe(true);
    const reordered = { ...s, exportedAt: "otra", blocks: [{ type: "hero", id: "b1", data: { alfa: 2, title: "Hola", zeta: 1 } }] };
    expect(verifyPageSeal(reordered, "empresa-a", SECRET)).toBe(true);
  });
  it("otra empresa lo rechaza", () => {
    expect(verifyPageSeal(sealed(), "empresa-b", SECRET)).toBe(false);
  });
  it("sello ausente, vacío, truncado o alterado se rechaza", () => {
    const s = sealed();
    expect(verifyPageSeal({ ...s, seal: undefined }, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal({ ...s, seal: "" }, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal({ ...s, seal: s.seal.slice(0, 30) }, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal({ ...s, seal: s.seal.slice(0, -2) + (s.seal.endsWith("AA") ? "BB" : "AA") }, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal({ ...s, seal: 123 }, "empresa-a", SECRET)).toBe(false);
  });
  it("tocar el título o los bloques invalida el sello", () => {
    const s = sealed();
    expect(verifyPageSeal({ ...s, page: { title: "Otro" } }, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal({ ...s, blocks: [{ ...s.blocks[0], data: { title: "Hackeado" } }] }, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal({ ...s, blocks: [] }, "empresa-a", SECRET)).toBe(false);
  });
  it("sin clave del servidor o con otra clave, falla cerrado; documentos no válidos también", () => {
    const s = sealed();
    expect(verifyPageSeal(s, "empresa-a", null)).toBe(false);
    expect(verifyPageSeal(s, "empresa-a", "")).toBe(false);
    expect(verifyPageSeal(s, "empresa-a", OTHER_KEY)).toBe(false);
    expect(verifyPageSeal(null, "empresa-a", SECRET)).toBe(false);
    expect(verifyPageSeal("texto", "empresa-a", SECRET)).toBe(false);
    expect(() => sealPage(doc, "empresa-a", "")).toThrow();
  });
  it("no se puede forjar con un hash público ni con otro propósito de la misma clave", () => {
    const s = sealed();
    const body = `empresa-a\n"elephant-page"\n1\n"Origen"\n[{"data":{"alfa":2,"title":"Hola","zeta":1},"id":"b1","type":"hero"}]`;
    const forgedOtherPurpose = createHmac("sha256", `connect-oauth-state:${SECRET}`).update(body).digest("base64url");
    expect(forgedOtherPurpose).not.toBe(s.seal);
    expect(verifyPageSeal({ ...s, seal: forgedOtherPurpose }, "empresa-a", SECRET)).toBe(false);
    const publicHash = createHash("sha256").update(body).digest("base64url");
    expect(verifyPageSeal({ ...s, seal: publicHash }, "empresa-a", SECRET)).toBe(false);
  });
  it("es opaco: no contiene la empresa ni el contenido", () => {
    const seal = sealPage(doc, "empresa-a", SECRET);
    expect(seal).not.toContain("empresa");
    expect(Buffer.from(seal, "base64url").toString("utf8")).not.toContain("Origen");
    expect(seal).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

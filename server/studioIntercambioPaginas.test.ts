/** ST-28 v1: intercambio de páginas (formato versionado, sin credenciales ni datos de otra empresa, solo borrador). */
import { describe, expect, it } from "vitest";
import { buildExport, validateImport, EXCHANGE_VERSION } from "../shared/studio/pageExchange";

const blocks = [
  { id: "h1", type: "hero", data: { title: "Hola", imageUrl: "/files/abc/foto.png", buttonLabel: "Ver", buttonUrl: "/servicios" }, style: { anchor: "inicio" }, effects: [{ id: "e1" }] },
  { id: "c1", type: "products", data: { title: "Tienda", productSlug: "camiseta-roja", categorySlug: "ropa", apiKey: "NO-DEBE-VIAJAR" } },
];

describe("exportar una página", () => {
  const doc = buildExport({ title: "Inicio", blocks, now: new Date("2026-12-17T00:00:00Z") });
  it("lleva formato, versión y los bloques con estilos, efectos y anclas", () => {
    expect(doc).toMatchObject({ format: "elephant-page", version: EXCHANGE_VERSION, page: { title: "Inicio" } });
    expect((doc.blocks[0] as { style: { anchor: string }; effects: unknown[] }).style.anchor).toBe("inicio");
    expect((doc.blocks[0] as { effects: unknown[] }).effects).toHaveLength(1);
  });
  it("no incluye credenciales ni datos de la empresa de origen", () => {
    const text = JSON.stringify(doc);
    expect(text).not.toContain("NO-DEBE-VIAJAR");
    expect(text).not.toMatch(/apiKey/);
    expect(Object.keys(doc).sort()).toEqual(["blocks", "dependencies", "exportedAt", "format", "page", "version"]);
  });
  it("lista las dependencias: medios, páginas enlazadas y referencias a datos", () => {
    expect(doc.dependencies.media).toEqual(["/files/abc/foto.png"]);
    expect(doc.dependencies.pages).toEqual(["/servicios"]);
    expect(doc.dependencies.dataRefs).toEqual([{ key: "productSlug", value: "camiseta-roja" }, { key: "categorySlug", value: "ropa" }]);
  });
});

describe("importar una página", () => {
  const doc = buildExport({ title: "Inicio", blocks });
  it("valida y avisa de lo que requiere revisión; las referencias a datos llegan vacías", () => {
    const r = validateImport(JSON.stringify(doc));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings.map((w) => w.code).sort()).toEqual(["dataRefs", "media", "pages"]);
    expect(JSON.stringify(r.blocks)).not.toContain("camiseta-roja");
    expect((r.blocks[1] as { data: { productSlug: string } }).data.productSlug).toBe("");
  });
  it("quita cualquier credencial que viniera en el archivo, aunque lo hayan editado a mano", () => {
    const hostile = { ...doc, blocks: [{ id: "x", type: "text", data: { title: "a", password: "s3cr3t", nested: { token: "t0k" } } }] };
    const r = validateImport(hostile);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(JSON.stringify(r.blocks)).not.toMatch(/s3cr3t|t0k/);
      expect(r.warnings.some((w) => w.code === "sensitiveRemoved")).toBe(true);
    }
  });
  it("rechaza lo que no es una página, un JSON roto, la falta de versión y los tamaños excesivos", () => {
    expect(validateImport("{no json").ok).toBe(false);
    expect(validateImport({ format: "otra-cosa", version: 1, blocks: [] }).ok).toBe(false);
    expect(validateImport({ format: "elephant-page", blocks: [] }).ok).toBe(false);
    expect(validateImport({ format: "elephant-page", version: 1, blocks: new Array(201).fill({}) }).ok).toBe(false);
  });
  it("una versión más nueva se acepta con aviso", () => {
    const r = validateImport({ ...doc, version: 9 });
    expect(r.ok && r.warnings.some((w) => w.code === "versionNewer")).toBe(true);
  });
});

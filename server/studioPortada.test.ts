/** Portada, columnas con fondo, beneficios en filas y cabecera superpuesta: qué se guarda y qué no cambia. */
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { normalizeBlocks } from "./_core/pageBlocks";

const normalize = (block: unknown) => normalizeBlocks([block])[0] as PageBlock & { data: Record<string, unknown> };
const hero = (data: Record<string, unknown>) => normalize({ id: "h", type: "hero", data: { title: "Uno", subtitle: "s", imageUrl: "", imageAlt: "", buttonLabel: "", buttonUrl: "", ...data } }).data;

describe("portada", () => {
  it("sin ajustes nuevos se guarda como siempre", () => {
    expect(Object.keys(hero({})).sort()).toEqual(["buttonLabel", "buttonUrl", "imageAlt", "imageUrl", "subtitle", "title"]);
    expect(hero({ textWidth: "auto", gapButton: "auto", titleColor: "", videoUrl: "" })).not.toHaveProperty("gapButton");
  });
  it("conserva la segunda parte del titular, los colores y las separaciones por dispositivo", () => {
    expect(hero({ titleHighlight: "Dos", highlightColor: "#E30613", gapSubtitle: "l", gapSubtitleMobile: "0", textWidth: "full" })).toMatchObject({ titleHighlight: "Dos", highlightColor: "#e30613", gapSubtitle: "l", gapSubtitleMobile: "0", textWidth: "full" });
  });
  it("como vídeo de fondo solo admite YouTube, Vimeo o un archivo de vídeo seguro", () => {
    for (const ok of ["https://youtu.be/eriSQovhFfE", "https://cdn.example.com/a.mp4", "/files/media/a.webm"]) expect(hero({ videoUrl: ok }).videoUrl).toBe(ok);
    for (const bad of ["javascript:alert(1)", "http://cdn.example.com/a.mp4", "https://cdn.example.com/pagina.html", "//otro.example/a.mp4"]) expect(hero({ videoUrl: bad })).not.toHaveProperty("videoUrl");
  });
});

describe("sección", () => {
  const section = (data: Record<string, unknown>) => normalize({ id: "s", type: "section", data: { ...createBlock("section").data, ...data } }).data;
  it("guarda el fondo y el relleno de cada columna, y descarta lo que no es de la lista", () => {
    expect(section({ columnStyles: [{ bg: "#1C1C1C", padX: "64", padY: "112" }, { bg: "red; x", padX: "999", valign: "center" }, { bg: "#000000" }] }).columnStyles).toEqual([{ bg: "#1c1c1c", padX: "64", padY: "112" }, { valign: "center" }]);
  });
  it("sin ajustes de columna ni solape no añade nada", () => {
    const d = section({ columnStyles: [{}, { padX: "0" }], overlap: "none" });
    expect(d).not.toHaveProperty("columnStyles");
    expect(d).not.toHaveProperty("overlap");
  });
  it("admite sin separación, de borde a borde y solape", () => {
    expect(section({ gap: "none", width: "bleed", overlap: "xl", overlapMobile: "off" })).toMatchObject({ gap: "none", width: "bleed", overlap: "xl", overlapMobile: "off" });
  });
});

describe("beneficios e imagen", () => {
  it("guarda las filas con su icono y la máscara circular solo si se eligen", () => {
    const f = normalize({ id: "f", type: "features", data: { ...createBlock("features").data, variant: "rows", iconShape: "circle", iconBg: "#FFFFFF", iconSize: "auto" } }).data;
    expect(f).toMatchObject({ variant: "rows", iconShape: "circle", iconBg: "#ffffff" });
    expect(f).not.toHaveProperty("iconSize");
    expect(normalize(createBlock("features")).data).not.toHaveProperty("variant");
    expect(normalize({ id: "i", type: "image", data: { url: "/files/a.jpg", shape: "circle" } }).data.shape).toBe("circle");
    expect(normalize({ id: "i", type: "image", data: { url: "/files/a.jpg" } }).data).not.toHaveProperty("shape");
  });
});

/**
 * Carrusel de fotos y vídeos, tarjetas de anverso y reverso y bloque «Mapa» de Elephant Studio: lo que el servidor
 * admite al guardar y que lo ya publicado no cambia.
 */
import { describe, expect, it } from "vitest";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { createBlock, newCard, type BlockDataMap, type BlockType, type PageBlock } from "../shared/pageBlocks";
import { resolveMap, safeMapEmbed, safeMapLink } from "../shared/mapEmbed";
import { listTextFields } from "../shared/i18n";

const data = <K extends BlockType>(type: K, d: unknown) => normalizeBlocks([{ id: "b1", type, data: d }])[0].data as BlockDataMap[K];
const MYMAPS = "https://www.google.com/maps/d/embed?mid=1Pa_vNzVtz5VNOmLfkwJFKdCCrJ4fhx0&ehbc=2E312F";

describe("carrusel de fotos y vídeos", () => {
  it("un carrusel publicado solo con fotos queda exactamente igual", () => {
    const images = [{ url: "/files/a.jpg", alt: "Placas" }, { url: "https://example.com/b.jpg", alt: "" }];
    expect(data("carousel", { title: "Obras", images, perView: "3", autoplay: "off", lightbox: "on" }).images).toEqual(images);
  });
  it("mezcla fotos y vídeos conservando el orden, el texto alternativo y la portada", () => {
    const images = [
      { kind: "video", url: "/files/portada.jpg", alt: "Portada", videoUrl: "https://youtu.be/dQw4w9WgXcQ", title: "Instalación" },
      { url: "/files/a.jpg", alt: "Placas" },
      { kind: "video", url: "", alt: "", videoUrl: "https://vimeo.com/123456789", title: "" },
    ];
    expect(data("carousel", { images }).images).toEqual(images);
  });
  it("no guarda enlaces de otros proveedores ni elementos vacíos", () => {
    const out = data("carousel", {
      images: [
        { kind: "video", url: "/files/p.jpg", alt: "", videoUrl: "https://example.com/v.mp4" },
        { kind: "video", url: "", alt: "", videoUrl: "javascript:alert(1)" },
        { url: "", alt: "vacía" },
      ],
    }).images;
    expect(out).toEqual([{ url: "/files/p.jpg", alt: "", kind: "video", videoUrl: "", title: "" }]);
  });
  it("el título del vídeo se traduce; su enlace y su tipo, no", () => {
    const blocks = normalizeBlocks([{ id: "b1", type: "carousel", data: { images: [{ kind: "video", url: "", alt: "Vista", videoUrl: "https://youtu.be/dQw4w9WgXcQ", title: "Instalación" }] } }]);
    expect(listTextFields(blocks).map((f) => f.path)).toEqual(["images[0].alt", "images[0].title"]);
  });
});

describe("tarjetas de anverso y reverso", () => {
  it("guarda las dos caras y descarta enlaces no admitidos", () => {
    const card = { ...newCard("Luz"), backTitle: "Qué revisamos", backText: "Potencia y peajes", backButtonLabel: "Pedir estudio", backButtonUrl: "/contacto" };
    const out = data("cards", { variant: "flip", items: [card, { ...card, backButtonUrl: "javascript:alert(1)" }] });
    expect(out.variant).toBe("flip");
    expect(out.items[0]).toMatchObject({ backTitle: "Qué revisamos", backText: "Potencia y peajes", backButtonUrl: "/contacto" });
    expect(out.items[1].backButtonUrl).toBe("");
  });
  it("el HTML para buscadores incluye el reverso solo en ese diseño", () => {
    const block = createBlock("cards", { variant: "flip", items: [{ ...newCard("Luz"), backTitle: "Reverso visible" }] });
    expect(blocksToHtml([block as PageBlock])).toContain("Reverso visible");
    expect(blocksToHtml([{ ...block, data: { ...block.data, variant: "standard" } } as PageBlock])).not.toContain("Reverso visible");
  });
});

describe("mapa", () => {
  it("admite Google Maps, Google My Maps y OpenStreetMap, también pegando el código de inserción", () => {
    expect(safeMapEmbed(MYMAPS)).toEqual({ src: MYMAPS, provider: "google" });
    expect(safeMapEmbed(`<iframe src="${MYMAPS.replace("&", "&amp;")}" width="640" height="680"></iframe>`)?.src).toBe(MYMAPS);
    expect(safeMapEmbed("https://www.google.com/maps/d/u/0/viewer?mid=1Pa_vNzVtz5VNOmLfkwJFKdCCrJ4fhx0")?.src).toContain("/maps/d/embed?mid=");
    expect(safeMapEmbed("https://www.google.com/maps/embed?pb=!1m18!2d-3.6!3d37.1")?.provider).toBe("google");
    expect(safeMapEmbed("https://www.openstreetmap.org/export/embed.html?bbox=-3.7,37.1,-3.5,37.2")?.provider).toBe("osm");
  });
  it.each([
    "http://www.google.com/maps/d/embed?mid=1Pa_vNzVtz5VNOmLfkwJFKdCCrJ4fhx0",
    "https://www.google.com.example.com/maps/embed?pb=x",
    "https://user@www.google.com/maps/embed?pb=x",
    "https://www.google.com/search?q=maps",
    "https://example.com/maps/embed?pb=x",
    "javascript:alert(1)",
    '<iframe src="https://example.com/x"></iframe>',
  ])("rechaza %s", (url) => {
    expect(safeMapEmbed(url)).toBeNull();
    expect(data("map", { source: "custom", embedUrl: url }).embedUrl).toBe("");
  });
  it("«Abrir mapa» solo lleva a un proveedor admitido", () => {
    expect(safeMapLink("https://maps.app.goo.gl/abc123")).toBe("https://maps.app.goo.gl/abc123");
    expect(safeMapLink("https://example.com/mapa")).toBe("");
    expect(data("map", { linkUrl: "https://example.com/mapa" }).linkUrl).toBe("");
  });
  it("resuelve el mapa propio y la sede, con su enlace", () => {
    const base = { locationSlug: "", embedUrl: "", address: "", linkUrl: "" };
    const locations = [{ slug: "sin", name: "Sin ubicación" }, { slug: "granada", name: "Granada", address: "C/ Ejemplo 1, Granada" }];
    expect(resolveMap({ ...base, source: "custom", embedUrl: MYMAPS }, [])?.link).toContain("/maps/d/viewer?mid=");
    expect(resolveMap({ ...base, source: "sede" }, locations)).toMatchObject({ name: "Granada", provider: "google" });
    expect(resolveMap({ ...base, source: "sede", locationSlug: "no-existe" }, locations)).toBeNull();
    expect(resolveMap({ ...base, source: "custom" }, locations)).toBeNull();
  });
});

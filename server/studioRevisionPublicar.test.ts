/**
 * Elephant Studio: revisión antes de publicar. Avisa de lo que se queda por descuido y calla en una página terminada.
 */
import { describe, expect, it } from "vitest";
import { createBlock, type PageBlock } from "../shared/pageBlocks";
import { prePublishIssues } from "../shared/studio/prePublish";

const messages = (...blocks: PageBlock[]) => prePublishIssues(blocks).map((i) => i.message.replace(/\{(\w+)\}/g, (_, k) => String(i.params?.[k] ?? "")));
const make = (type: Parameters<typeof createBlock>[0], data: Record<string, unknown>, id = "b1") => ({ ...createBlock(type, data as never), id }) as PageBlock;

describe("revisión antes de publicar", () => {
  it("foto sin elegir, botón sin destino y destino que ya no existe", () => {
    expect(messages(make("image", { url: "" }))[0]).toContain("no está elegida");
    expect(messages(make("button", { label: "Reservar", url: "" }))).toContain("El botón «Reservar» no tiene destino.");
    expect(messages(make("button", { label: "Ir", url: "#bloque-nada" }))[0]).toContain("sección que ya no está");
    expect(messages(make("button", { label: "Ver", url: "#modal-nada" }))[0]).toContain("ventana que ya no está");
    expect(messages(make("button", { label: "Ir", url: "#bloque-f1" }), make("contact_form", {}, "f1"))).toEqual([]);
  });

  it("audio: avisa si no hay ninguno que se oiga o si uno no es https", () => {
    const episode = (audioUrl: string) => ({ title: "Capítulo 1", text: "", audioUrl });
    expect(messages(make("podcast", { episodes: [episode("")] }))[0]).toContain("Ningún episodio");
    expect(messages(make("podcast", { episodes: [episode("https://example.com/a.mp3"), episode("http://example.com/b.mp3")] }))).toEqual(["El episodio 2 no tiene una dirección de audio válida (tiene que empezar por https://)."]);
    expect(messages(make("podcast", { episodes: [episode("https://example.com/a.mp3")] }))).toEqual([]);
  });

  it("señala los textos de ejemplo, también dentro de una sección, y no los textos propios", () => {
    expect(messages(createBlock("testimonials")).some((m) => m.includes("Escribe aquí la opinión"))).toBe(true);
    const section = createBlock("section");
    (section.data as { columns: Array<{ blocks: PageBlock[] }> }).columns[0].blocks = [createBlock("text")];
    expect(messages(section)[0]).toContain("texto de ejemplo");
    expect(messages(make("heading", { title: "Preguntas frecuentes", subtitle: "" }), createBlock("contact_form"))).toEqual([]);
  });
});

describe("vigencia programada incoherente (ST-19)", () => {
  const withSchedule = (showFrom: string, showUntil: string) => {
    const b = make("image", { url: "/x.png", alt: "Imagen de prueba" });
    return { ...b, style: { ...(b.style ?? {}), showFrom, showUntil } } as PageBlock;
  };
  it("«Desde» posterior a «Hasta» es un error que bloquea", () => {
    const issues = prePublishIssues([withSchedule("2026-12-20", "2026-12-10")]);
    expect(issues).toHaveLength(1);
    expect(issues[0].blocking).toBe(true);
  });
  it("mismo día, orden correcto o un solo límite no molestan", () => {
    expect(prePublishIssues([withSchedule("2026-12-10", "2026-12-10")])).toEqual([]);
    expect(prePublishIssues([withSchedule("2026-12-10", "2026-12-20")])).toEqual([]);
    expect(prePublishIssues([withSchedule("", "2026-12-20")])).toEqual([]);
    expect(prePublishIssues([withSchedule("2026-12-10", "")])).toEqual([]);
  });
});

describe("anclas duplicadas (ST-20)", () => {
  const anchored = (id: string, anchor: string) => {
    const b = make("image", { url: "/x.png", alt: "Imagen de prueba" }, id);
    return { ...b, style: { ...(b.style ?? {}), anchor } } as PageBlock;
  };
  it("la segunda ancla repetida es un error bloqueante; las distintas no", () => {
    const issues = prePublishIssues([anchored("a", "precios"), anchored("b", "precios"), anchored("c", "faq")]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ blockId: "b", blocking: true });
    expect(prePublishIssues([anchored("a", "precios"), anchored("b", "faq")])).toEqual([]);
  });
});

describe("oculto en todos los dispositivos (ST-21)", () => {
  it("avisa, sin bloquear", () => {
    const b = make("image", { url: "/x.png", alt: "Imagen de prueba" });
    const hidden = { ...b, style: { ...(b.style ?? {}), hideOn: ["mobile", "tablet", "desktop"] } } as PageBlock;
    const issues = prePublishIssues([hidden]);
    expect(issues).toHaveLength(1);
    expect(issues[0].blocking).toBeUndefined();
    expect(prePublishIssues([{ ...b, style: { ...(b.style ?? {}), hideOn: ["mobile"] } } as PageBlock])).toEqual([]);
  });
});

describe("imágenes sin descripción (CAP-19)", () => {
  const msg = (...blocks: PageBlock[]) => messages(...blocks);
  it("avisa (sin bloquear) de una imagen sin texto alternativo y calla con alt o con «decorativa»", () => {
    const issues = prePublishIssues([make("image", { url: "/x.png", alt: "" })]);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain("no tiene descripción");
    expect(issues[0].blocking).toBeUndefined();
    expect(msg(make("image", { url: "/x.png", alt: "Una foto" }))).toEqual([]);
    expect(msg(make("image", { url: "/x.png", alt: "", decorative: "on" }))).toEqual([]);
    expect(msg(make("image", { url: "", alt: "" }))[0]).toContain("no está elegida");
  });
  it("cuenta las de una galería, también dentro de una sección, y no los vídeos", () => {
    const gallery = make("gallery", { images: [{ url: "/a.png", alt: "" }, { url: "/b.png", alt: "B" }, { url: "/c.png", alt: "" }] });
    expect(msg(gallery)).toEqual(["2 imágenes no tienen descripción (texto alternativo): los lectores de pantalla y los buscadores no sabrán qué muestran."]);
    const section = createBlock("section");
    (section.data as { columns: Array<{ blocks: PageBlock[] }> }).columns[0].blocks = [make("image", { url: "/x.png", alt: "" }, "dentro")];
    expect(prePublishIssues([section]).some((i) => i.blockId === "dentro" && i.message.includes("no tiene descripción"))).toBe(true);
    const carousel = make("carousel", { images: [{ kind: "video", url: "", alt: "", videoUrl: "https://youtu.be/abc" }] });
    expect(msg(carousel).some((m) => m.includes("descripción"))).toBe(false);
  });
});

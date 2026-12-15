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

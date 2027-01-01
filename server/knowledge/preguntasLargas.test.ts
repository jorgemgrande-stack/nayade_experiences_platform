/** Preguntas largas, como las que redacta un asistente de voz: la ficha que responde no puede caerse por el relleno. */
import { describe, expect, it } from "vitest";
import { retrieveKnowledge, type KnowledgeEntry } from "../../shared/knowledge";

const entry = (id: string, title: string, answer: string, tags: string[] = []): KnowledgeEntry => ({
  id, kind: "faq", title, question: null, answer, content: null, category: null, lang: null, tags, level: "commercial",
  channels: ["voice"], channelMode: "selected", status: "published", origin: "manual", source: "manual", sourceRef: null, url: null, priority: 0,
  validFrom: null, validUntil: null, updatedAt: 1, hash: id, version: 1, conflictKey: null, manualOverride: false, dynamic: false,
});

const clinica = entry("k:1", "Solución para un centro médico y clínica", "Organiza citas online, bonos y recordatorios.", ["clínica dental", "agenda"]);
const hotel = entry("k:2", "Big Elephant para hoteles", "Big Elephant incluye reservas directas para tu hotel.");
const find = (q: string) => retrieveKnowledge([clinica, hotel], q, { channel: "voice" }).hits.map((h) => h.entry.id);

describe("cobertura en preguntas largas", () => {
  it("encuentra la ficha aunque la mayoría de las palabras sean de relleno", () => {
    expect(find("¿Cómo gestiona Big Elephant las citas, el calendario y la administración de una clínica dental y qué plan lo incluye?")).toContain("k:1");
  });
  it("la marca no basta para traer una ficha de otro tema", () => {
    expect(find("¿Cómo gestiona Big Elephant las citas, el calendario y la administración de una clínica dental y qué plan lo incluye?")).not.toContain("k:2");
  });
  it("una pregunta corta sigue exigiendo la mitad de sus términos", () => {
    expect(find("clínica dental")).toContain("k:1");
    expect(find("programa contabilidad dental avanzada")).toEqual([]);
  });
});

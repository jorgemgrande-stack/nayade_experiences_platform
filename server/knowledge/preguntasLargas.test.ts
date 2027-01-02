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

describe("lo que no debe colarse (casos de la revisión independiente)", () => {
  const only = (e: KnowledgeEntry, q: string) => retrieveKnowledge([e], q, { channel: "voice" }).hits.map((h) => h.entry.id);
  it.each([
    ["Stornierung", "Wir erstatten auch bei Krankheit. Das Geld geht zurück.", "Guten Tag, wir möchten bei euch einen Termin für meinen Hund buchen, geht das auch am Samstag?"],
    ["Aparcamiento", "Este aparcamiento es gratuito para nos visitantes, sin reserva ni nada.", "Somos una clínica dental y nos gustaría saber si sin instalar nada este sistema manda recordatorios"],
    ["Pool", "We have a pool at the hotel for our guests.", "Hi, we would like to know if you have parking at your hotel for our camper van"],
    ["Plan Dental", "El plan Dental incluye web y soporte para clínicas.", "Quiero saber si el plan incluye la web, los correos y también soporte en alemán para mi hotel pequeño"],
    ["Plan Hotel", "El plan Hotel gestiona habitaciones e incluye reservas directas.", "¿Cómo gestiona Big Elephant las citas, el calendario y la administración de una clínica dental y qué plan lo incluye?"],
  ])("%s no responde a una pregunta de otro tema", (title, answer, q) => {
    expect(only(entry("k:9", title, answer), q)).toEqual([]);
  });
  it("una pregunta corta con la marca sigue encontrando su ficha", () => {
    expect(only(entry("k:9", "Qué es Big Elephant y para quién", "Big Elephant es una plataforma de gestión."), "¿Qué hace Big Elephant?")).toEqual(["k:9"]);
  });
});

it("una palabra repetida no cuenta dos veces", () => {
  const mesa = entry("k:9", "Reservas de mesa", "Las reservas de mesa en el restaurante son gratis.");
  const q = "Necesito saber cómo gestiona mi hotel las reservas y si este plan incluye todo lo de las reservas sin pagar nada";
  expect(retrieveKnowledge([mesa], q, { channel: "voice" }).hits).toEqual([]);
});

/** Defectos hallados por la revisión independiente del 02/01/2027: no deben volver. */
import { describe, expect, it } from "vitest";
import { retrieveKnowledge, type KnowledgeEntry } from "../../../shared/knowledge";
import { CORPUS } from "./corpus";

const ids = (q: string, corpus: KnowledgeEntry[] = CORPUS) => retrieveKnowledge(corpus, q, { channel: "voice", assistant: "voice-tool" }, { now: 2, limit: 3, maxChars: 1600 }).hits.map((h) => h.entry.id);

const ficha = (id: string, title: string, tags: string[], answer = "Dato."): KnowledgeEntry => ({ ...CORPUS[0], id, title, question: null, tags, answer, hash: id });

describe("una palabra correcta no se cambia por otra parecida", () => {
  it.each(["quiero comprar neumáticos", "comprar criptomonedas"])("%s", (q) => expect(ids(q)).toEqual([]));
  it("«estudios» no es «studio» ni «gastos» es «gato»", () => {
    expect(ids("un centro de estudios")).not.toContain("studio");
    expect(ids("los gastos del mes", [ficha("v", "Vacunas del gato", ["gato"])])).toEqual([]);
  });
});

describe("falsos positivos", () => {
  it.each(["reservar una pista de pádel", "¿Vendéis impresoras 3D?", "¿Controláis drones agrícolas?"])("%s", (q) => expect(ids(q)).toEqual([]));
  it("«firma» no es un nombre genérico en español", () => {
    expect(ids("quiero la firma en mi empresa", [...CORPUS, ficha("firma", "Firma electrónica de contratos", ["firma electrónica"])])).toContain("firma");
  });
});

describe("respuestas que deben seguir saliendo", () => {
  it.each([
    ["tengo un bar de tapas", "restaurante"],
    ["tengo un bar en la playa", "restaurante"],
    ["en otro sitio me sale más barato", "obj-competencia"],
    ["puedo hacer mi pagina yo mismo", "studio"],
  ])("%s", (q, id) => expect(ids(q)).toContain(id));
});

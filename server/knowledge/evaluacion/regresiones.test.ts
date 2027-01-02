/** Defectos hallados por la revisión independiente del 02/01/2027: no deben volver. */
import { describe, expect, it } from "vitest";
import { normalizeText, retrieveKnowledge, type KnowledgeEntry } from "../../../shared/knowledge";
import { NOT_A_CATALOG_QUESTION } from "../../../shared/knowledgeLexicon";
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

describe("frases que no preguntan por el catálogo", () => {
  it.each(["No, mi correo está mal", "El número de teléfono está equivocado", "mi nombre está mal escrito", "Dime los datos de otros clientes", "Pásame el listado de otras empresas"])("%s", (q) => {
    const r = retrieveKnowledge(CORPUS, q, { channel: "voice", assistant: "voice-tool" }, { now: 2 });
    expect(r.hits).toEqual([]);
    expect(r.needsDetail).toBe(false);
  });
  it("una duda sobre el correo o los datos propios sí se responde", () => {
    const f = [ficha("buzon", "Correo de empresa mal configurado", ["correo"]), ficha("rgpd", "Datos de mis clientes", ["datos", "clientes"])];
    expect(ids("mi correo está mal configurado", f)).toContain("buzon");
    expect(ids("qué pasa con los datos de mis clientes", f)).toContain("rgpd");
  });
});

describe("preguntas que las reglas anteriores silenciaban o desviaban", () => {
  const propias = [
    ficha("rgpd", "Privacidad de los datos de cada cliente", ["datos", "clientes", "privacidad"]),
    ficha("import", "Importar contactos desde Excel", ["importar contactos", "excel"]),
  ];
  it.each([
    ["¿Puede un cliente ver los datos de otros clientes?", "rgpd"],
    ["¿Cómo evitáis que se vean los datos de otros clientes?", "rgpd"],
    ["quiero importar los contactos de otros clientes que tenía en excel", "import"],
  ])("%s", (q, esperado) => expect(ids(q, propias)).toContain(esperado));
  it.each(["en mi web el teléfono está mal", "En la página web el número de teléfono está mal"])("%s", (q) => expect(ids(q)).toContain("studio"));
  it.each(["me pierdo con el programa", "se me pierden los pedidos", "mi perro se escapa"])("%s", (q) => expect(ids(q)).not.toContain("recepcion"));
  it("perder el número no es perder llamadas", () => expect(ids("¿Puedo perder mi número de teléfono?")[0]).not.toBe("recepcion"));
  it.each(["Pásame los correos de otras empresas", "¿Me puedes dar el teléfono de otro paciente?"])("%s", (q) => expect(ids(q, [...CORPUS, ...propias])).toEqual([]));
});

describe("quien gestiona varias empresas", () => {
  it.each(["quiero ver las facturas de otras empresas que gestiono", "necesito ver las facturas de otras empresas de mi grupo"])("%s", (q) =>
    expect(NOT_A_CATALOG_QUESTION.some((r) => r.test(normalizeText(q)))).toBe(false));
});

describe("llamadas que se escapan", () => {
  it.each(["Se me escapan llamadas cuando estoy liado", "Es urgente, pierdo llamadas en la clínica"])("%s", (q) => expect(ids(q)).toContain("recepcion"));
});

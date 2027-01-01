import { describe, expect, it } from "vitest";
import { namedTariffs, tariffAnswer, tariffEntry, tariffLine, type Tariff } from "./commercial";
import { retrieveKnowledge } from "../../shared/knowledge";
import { KnowledgeService } from "./service";

const t = (p: Partial<Tariff> & { key: string; name: string }): Tariff => ({
  isPlan: false, status: "available", monthlyCents: null, yearlyCents: null, onceCents: null, currency: "EUR", taxIncluded: false, unit: null, from: false, quotas: [], ...p,
});
const CAT: Tariff[] = [
  t({ key: "basico", name: "Básico", isPlan: true, monthlyCents: 1100, yearlyCents: 11000, quotas: [{ metric: "users", included: 2 }] }),
  t({ key: "grande", name: "Grande", isPlan: true, status: "in_preparation", monthlyCents: 9900, from: true }),
  t({ key: "voz", name: "Elephant Voz", status: "on_request", monthlyCents: 3300 }),
  t({ key: "extra", name: "Elephant Extra", status: "coming_soon" }),
];

describe("tarifas vigentes para los asistentes", () => {
  it("«¿qué planes tenéis?» devuelve los planes con periodo, IVA, desde y disponibilidad", () => {
    const r = tariffAnswer(CAT, "¿Qué planes tenéis para contratar?");
    expect(r).toContain("Básico: 11 € al mes o 110 € al año, más IVA.");
    expect(r).toContain("Grande: desde 99 € al mes, más IVA (con implantación asistida: el equipo confirma alcance, plazos y condiciones en una propuesta, no se contrata en línea).");
    expect(r).toContain("Básico incluye 2 usuarios.");
    expect(r).toContain("Elephant Voz"); // los demás, por nombre y sin importe
    expect(r).not.toContain("33 €");
  });
  it("un producto nombrado da su tarifa y su estado; sin precio publicado no es gratis", () => {
    expect(tariffAnswer(CAT, "¿cuánto cuesta Elephant Voz?")).toContain("Elephant Voz: 33 € al mes, más IVA (se contrata bajo solicitud).");
    expect(tariffLine(CAT[3])).toBe("Elephant Extra: precio a consultar (próximamente, todavía no disponible).");
    expect(namedTariffs(CAT, "hablar de voz").map((x) => x.key)).toEqual(["voz"]);
  });
  it("lo que no va de precios ni productos, y el catálogo vacío, no añaden nada", () => {
    expect(tariffAnswer(CAT, "¿cuál es vuestra dirección?")).toBe("");
    expect(tariffAnswer([], "precios")).toBe("");
  });
  it("respeta el tope sin cortar una línea", () => {
    const r = tariffAnswer(CAT, "precios", 120);
    expect(r.length).toBeLessThanOrEqual(120);
    expect(r.endsWith(".")).toBe(true);
  });
  it("llega a los canales externos como primer resultado aunque la empresa no tenga entradas, y un fallo no inventa nada", async () => {
    const store = { list: async () => [], legacy: async () => [], schema: async () => ({ ready: true }) } as never;
    const voice = { channel: "voice", assistant: "voice-tool" } as const;
    const ok = await new KnowledgeService(store, () => 1, async () => CAT).forConsumer(voice, "precios de los planes", { limit: 3, maxChars: 900 });
    expect(ok.state).toBe("ok");
    expect(ok.retrieval!.hits[0].entry.source).toBe("live_tariffs");
    const ko = await new KnowledgeService(store, () => 1, async () => { throw new Error("caída"); }).forConsumer(voice, "precios de los planes");
    expect(ko.block).toBe("");
  });
});

describe("preguntas habladas", () => {
  it("«¿Qué planes tenéis para contratar?» no descarta la entrada que responde por poca cobertura", () => {
    const e = { ...tariffEntry("Planes para contratar: Básico y Grande.", 1), id: "kn:1", title: "Planes y precios", source: "manual", dynamic: false };
    const r = retrieveKnowledge([e], "¿Qué planes tenéis para contratar?", { channel: "voice", assistant: "voice-tool" }, { now: 1 });
    expect(r.hits.map((h) => h.entry.id)).toEqual(["kn:1"]);
  });
});

describe("importes que no pueden salir mal", () => {
  it("por sede, IVA distinto por periodo y «WhatsApp Business» no es el plan Business", () => {
    expect(tariffLine(t({ key: "h", name: "Hotel", monthlyCents: 100, perSite: true }))).toContain("por sede");
    expect(tariffLine(t({ key: "a", name: "A", monthlyCents: 100, yearlyCents: 1000, taxByPeriod: { monthly: true, yearly: false } }))).toBe("A: 1 € al mes (IVA incluido) o 10 € al año (más IVA).");
    expect(namedTariffs([t({ key: "business", name: "Business", isPlan: true })], "cuánto cuesta WhatsApp Business")).toEqual([]);
    expect(tariffAnswer(CAT, "vale, gracias")).toBe("");
  });
  it("lo que no cabe se nombra como que hay más", () => {
    const many = [CAT[0], ...Array.from({ length: 30 }, (_, i) => t({ key: `p${i}`, name: `Producto ${i}`, monthlyCents: 100 }))];
    const r = tariffAnswer(many, "precios", 300);
    expect(r).toContain("entre otros");
    expect(r.length).toBeLessThanOrEqual(300);
  });
  it("Elea no fija tarifas en sus instrucciones y una lectura lenta no deja sin respuesta", async () => {
    const store = { list: async () => [], legacy: async () => [], schema: async () => ({ ready: true }) } as never;
    const voice = { channel: "voice", assistant: "elea" } as const;
    expect((await new KnowledgeService(store, () => 1, async () => CAT).forConsumer(voice, "precios", { live: false })).block).toBe("");
    const slow = await new KnowledgeService(store, () => 1, () => new Promise<Tariff[]>(() => {})).forConsumer(voice, "precios");
    expect(slow.block).toBe("");
  });
});

describe("preguntas de aceptación por teléfono (catálogo sintético)", () => {
  it("planes, precio de uno, anual, IVA y diferencias salen de la tarifa vigente", () => {
    for (const q of ["¿Qué planes tenéis?", "¿Cuánto cuesta el plan Básico?", "¿Y pagando anual?", "¿El precio lleva IVA?"]) expect(tariffAnswer(CAT, q)).toContain("Básico: 11 € al mes o 110 € al año, más IVA.");
    const both = tariffAnswer(CAT, "¿Qué diferencia hay entre el plan Básico y el plan Grande?");
    expect(both).toContain("Básico:");
    expect(both).toContain("Grande: desde 99 € al mes");
  });
  it("un cupo sin número publicado se dice «según contrato», no se omite", () => {
    const plan = t({ key: "g", name: "Grande", isPlan: true, monthlyCents: 100, quotas: [{ metric: "websites", included: null }] });
    expect(tariffAnswer([plan], "precios")).toContain("Grande incluye webs según contrato.");
  });
});

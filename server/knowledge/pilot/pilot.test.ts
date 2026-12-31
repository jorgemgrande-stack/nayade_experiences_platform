import { describe, expect, it } from "vitest";
import { ACCEPTANCE_QUESTIONS, analyzeDifferences, runAcceptance, type AuthorizedCatalog } from "./pilot";

/** DATOS DE PRUEBA: no son constantes del producto; el catálogo real lo autoriza Dirección. */
const TEST_CATALOG: AuthorizedCatalog = {
  products: [
    { key: "voice", name: "Voice", formerNames: ["Elephant Phone", "Elephant Voice IA"], priceNet: 39, currency: "EUR", period: "month" },
    { key: "reception_ai", name: "Reception AI", priceNet: 49, currency: "EUR", period: "month" },
    { key: "whatsapp_ai", name: "WhatsApp AI", formerNames: ["WhatsApp IA"], priceNet: 29, currency: "EUR", period: "month" },
    { key: "connect", name: "Connect", priceNet: 99, currency: "EUR", period: "month" },
  ],
};

/** Texto de Elea anterior al 31/12: fija el comportamiento del analizador ante denominaciones antiguas y precios remitidos. */
const ELEA_KNOWLEDGE = `
Big Elephant es una plataforma SaaS multiempresa para gestionar un negocio: web, clientes, ventas, comunicaciones y operaciones, en un solo sitio.
Familias de producto:
- Elephant Core: la base de la plataforma (administración, reservas, ventas, facturación y cobros de la empresa). Incluye la gestión de reservas y la facturación, también para alojamientos y hoteles.
- Elephant Studio: constructor de páginas web y contenidos, integrado con el resto de la plataforma.
- Elephant CRM: gestión de clientes, oportunidades comerciales y seguimiento.
- Elephant Connect: comunicaciones con el cliente. Incluye Elephant Phone (telefonía y centralita), WhatsApp Business con WhatsApp IA (un asistente de IA que ayuda a atender y responder los mensajes) y Elephant Voice IA (atención telefónica con asistentes de IA, como yo).
- Elephant Net: red de conexiones entre empresas de la plataforma.
- Soluciones sectoriales: configuraciones adaptadas a cada tipo de negocio.
Implantación y migración: la implantación se acompaña desde Big Elephant; sobre cómo se migran los datos desde otro proveedor, en concreto, lo explica el equipo en una demostración.
Cómo se contrata: se puede solicitar una demostración con el equipo comercial. Los planes, precios, costes mensuales y periodos de prueba concretos los confirma el equipo comercial: tú no los das ni los estimas.
Estado de las funciones: Voice y Phone pueden estar en fase piloto; no prometas disponibilidad que no te hayan confirmado.
`.trim();

describe("informe de diferencias con el conocimiento histórico de Elea", () => {
  const rep = analyzeDifferences(ELEA_KNOWLEDGE, TEST_CATALOG);
  it("detecta las denominaciones antiguas y las separa por categoría", () => {
    const terms = rep.findings.map((f) => f.term);
    expect(terms).toContain("Elephant Phone");
    expect(terms).toContain("WhatsApp IA");
    expect(terms).toContain("Elephant Voice IA");
    expect(terms).toContain("Elephant Net");
    expect(rep.findings.find((f) => f.term === "Elephant Phone")!.category).toBe("historical_name");
    expect(rep.findings.find((f) => f.term === "WhatsApp IA")!.category).toBe("obsolete_commercial_reference");
    expect(rep.findings.find((f) => f.term === "Elephant Voice IA")!.category).toBe("obsolete_commercial_reference");
  });
  it("no solapa «Voice IA» dentro de «Elephant Voice IA»", () => {
    expect(rep.findings.filter((f) => /voice ia/i.test(f.term))).toHaveLength(1);
  });
  it("propone el nombre autorizado solo si el catálogo lo declara; lo demás queda para decisión", () => {
    expect(rep.findings.find((f) => f.term === "Elephant Phone")).toMatchObject({ replacementKey: "voice", authorizedName: "Voice" });
    expect(rep.findings.find((f) => f.term === "WhatsApp IA")).toMatchObject({ replacementKey: "whatsapp_ai", authorizedName: "WhatsApp AI" });
    expect(rep.findings.find((f) => f.term === "Elephant Net")).toMatchObject({ replacementKey: null, authorizedName: null });
    expect(rep.summary.needsDecision).toBeGreaterThanOrEqual(1);
  });
  it("lista lo que el texto histórico no cubre y lo que no está en el catálogo", () => {
    expect(rep.missingFromKnowledge).toEqual(expect.arrayContaining(["Reception AI"]));
    expect(rep.unverifiedNames).toEqual(expect.arrayContaining(["Elephant Core", "Elephant Studio", "Elephant CRM"]));
  });
  it("señala que el texto remite los precios mientras el catálogo los trae", () => {
    expect(rep.priceDifferences.map((d) => d.kind)).toContain("knowledge_defers_prices_catalog_has_them");
  });
  it("no modifica el texto de entrada y es determinista", () => {
    const before = ELEA_KNOWLEDGE.slice();
    expect(analyzeDifferences(ELEA_KNOWLEDGE, TEST_CATALOG)).toEqual(rep);
    expect(ELEA_KNOWLEDGE).toBe(before);
  });
  it("detecta nombres técnicos y precios discordantes en un texto sintético", () => {
    const r = analyzeDifferences("Usa elephant_phone y whatsapp_ia.\nVoice cuesta 45 € al mes.", TEST_CATALOG);
    expect(r.summary.byCategory.technical_name).toBe(2);
    expect(r.priceDifferences.some((d) => d.kind === "price_in_text_differs")).toBe(true);
  });
});

describe("10 preguntas de aceptación", () => {
  it("son 10", () => expect(ACCEPTANCE_QUESTIONS).toHaveLength(10));
  const a = runAcceptance(ELEA_KNOWLEDGE, TEST_CATALOG);
  it("cada pregunta indica recuperación y lo que falta; sin hechos verificados no se da por fiable lo que no consta", () => {
    expect(a.rows).toHaveLength(10);
    const byId = Object.fromEntries(a.rows.map((r) => [r.id, r]));
    expect(byId.q1.verdict).toBe("reliable");
    expect(byId.q2.verdict).toBe("reliable");
    // Hallazgo medido: los 4 precios SÍ constan en el catálogo, pero la recuperación léxica no los encuentra con «cuánto cuesta cada módulo»
    // (vocabulario distinto: cuesta/módulo vs precio/mes). Lo mismo con «demostración» (un solo término en el cuerpo no alcanza la puntuación mínima).
    expect(byId.q5.missing).toEqual([]);
    expect(byId.q5.retrievalGap).toBe(true);
    expect(byId.q5.verdict).not.toBe("reliable");
    expect(byId.q8.retrievalGap).toBe(true);
    for (const id of ["q3", "q4", "q6", "q7", "q9", "q10"]) {
      expect(byId[id].verdict).not.toBe("reliable");
      expect(byId[id].missing.length).toBeGreaterThan(0);
    }
    expect(byId.q3.retrieval.hits.some((h) => h.source === "catalog_authorized")).toBe(true);
  });
  it("con hechos verificados aportados, ya no falta información; lo que quede es un hueco de recuperación, no de datos", () => {
    const facts = { voice_vs_reception: "x", whatsapp_ai_independent: "x", own_number: "x", migration: "x", no_answer_policy: "x" };
    const cat = { products: TEST_CATALOG.products.map((p) => (p.key === "connect" ? { ...p, includes: ["Voice", "Reception AI", "WhatsApp AI"] } : p)) };
    const r = runAcceptance(ELEA_KNOWLEDGE, cat, facts);
    expect(r.rows.every((x) => x.missing.length === 0)).toBe(true);
    expect(r.rows.filter((x) => x.verdict !== "reliable").every((x) => x.retrievalGap)).toBe(true);
  });
  it("sin catálogo, el precio no se contesta", () => {
    const r = runAcceptance(ELEA_KNOWLEDGE, { products: [] });
    expect(r.rows.find((x) => x.id === "q5")!.verdict).not.toBe("reliable");
  });
});

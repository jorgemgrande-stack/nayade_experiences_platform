import { describe, it, expect } from "vitest";
import { includedCards } from "../shared/subscriptionCards";

const item = (key: string, name: string) => ({ key, name, tagline: `Frase de ${name}`, description: null });
const plans = [item("essential", "Essential"), item("business", "Business")];
const catalog = [item("connect-whatsapp-ai", "Elephant WhatsApp AI"), item("connect-campaigns", "Elephant Campaigns")];

describe("fichas de «Incluido en tu cuota»", () => {
  it("plan y servicios de la propuesta aceptada, como Quantum, sin repetir lo que además figura como contratado", () => {
    const cards = includedCards({ planName: "Business", included: ["Business", "Elephant WhatsApp AI", "Elephant Campaigns"], plans, catalog, owned: [catalog[1]] });
    expect(cards.map((c) => [c.kind, c.name, c.key])).toEqual([
      ["plan", "Business", null],
      ["service", "Elephant WhatsApp AI", "connect-whatsapp-ai"],
      ["service", "Elephant Campaigns", "connect-campaigns"],
    ]);
    expect(cards[0].text).toBe("Frase de Business");
  });

  it("un paquete no contratado no aparece por tener uno de sus componentes; si el contrato lo nombra, sí", () => {
    const bundle = { ...item("bundle-communications", "Paquete Communications"), family: "connect_bundle" };
    const d = { planName: "Business", included: ["Business", "Elephant WhatsApp AI"], plans, catalog: [...catalog, bundle], owned: [bundle, catalog[0]] };
    expect(includedCards(d).map((c) => c.name)).toEqual(["Business", "Elephant WhatsApp AI"]);
    expect(includedCards({ ...d, included: ["Paquete Communications"] }).map((c) => c.name)).toContain("Paquete Communications");
  });

  it("sin catálogo de planes, el plan de la empresa sigue siendo la ficha del plan", () => {
    expect(includedCards({ planName: "Essential", included: [], plans: [], catalog: [], owned: [] })).toEqual([{ kind: "plan", name: "Essential", text: null, key: null }]);
  });

  it("sin contrato: el plan de las licencias y lo contratado en el marketplace; un solo plan, el del contrato", () => {
    expect(includedCards({ planName: "Essential", included: [], plans, catalog, owned: [catalog[0]] }).map((c) => c.name)).toEqual(["Essential", "Elephant WhatsApp AI"]);
    expect(includedCards({ planName: "Essential", included: ["Business"], plans, catalog, owned: [] }).map((c) => c.name)).toEqual(["Business"]);
    expect(includedCards({ planName: null, included: ["Servicio a medida"], plans, catalog, owned: [] })).toEqual([{ kind: "service", name: "Servicio a medida", text: null, key: null }]);
  });
});

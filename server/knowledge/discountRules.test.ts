/** Reglas comerciales confidenciales (fase 3): el servidor decide y las cifras no salen. */
import { describe, expect, it } from "vitest";
import type { DiscountRequest, DiscountRuleInput } from "../../shared/commercialRules";
import { confidentialLeaks } from "../../shared/knowledgeGuide";
import { MemoryKnowledgeStore } from "./documents/memory";
import { DISCOUNT_SENTENCES, ProbeGuard, decideDiscount, type DecisionInput } from "./discountDecision";
import { DiscountRuleService } from "./discountRules";
import { KnowledgeService } from "./service";

const rule = (over: Partial<DiscountRuleInput> = {}): DiscountRuleInput => ({
  name: "SYNTH-REGLA general de temporada", scope: "all", target: null, minQuantity: null, minAmount: null, maxPercent: 37, autoPercent: 17, active: true, ...over,
});

async function setup(rules: DiscountRuleInput[] = [rule()], mode: "person" | "decide" = "decide") {
  const store = new MemoryKnowledgeStore();
  const svc = new DiscountRuleService(store);
  for (const r of rules) await svc.save(r, 1);
  await svc.setMode(mode, 1);
  return { store, svc };
}
const evaluate = async (rules: DiscountRuleInput[], q: DiscountRequest) => (await (await setup(rules)).svc.evaluate(q)).outcome;

const ask = (svc: DiscountRuleService, guard: ProbeGuard, percent: number, over: Partial<DecisionInput> = {}) =>
  decideDiscount({ request: { percent }, tenant: "t1", conversationKey: "c1", subjectKey: "s1", ...over }, { rules: svc, guard });

describe("evaluación", () => {
  it("dentro de lo aceptable, sí; hasta el máximo, persona; por encima, no", async () => {
    for (const [percent, outcome] of [[17, "allowed"], [18, "needs_person"], [37, "needs_person"], [38, "not_allowed"]] as const) {
      expect(await evaluate([rule()], { percent })).toBe(outcome);
    }
  });

  it("sin reglas, reglas apagadas o petición imposible: persona", async () => {
    expect(await evaluate([], { percent: 1 })).toBe("needs_person");
    expect(await evaluate([rule({ active: false })], { percent: 1 })).toBe("needs_person");
    for (const percent of [0, -5, 101, Number.NaN, Number.POSITIVE_INFINITY]) expect(await evaluate([rule()], { percent })).toBe("needs_person");
  });

  it("manda lo más concreto y no se cae a la regla general cuando no se sabe de qué producto se trata", async () => {
    const rules = [rule(), rule({ name: "bonos", scope: "product", target: "Bono 10 sesiones", maxPercent: 5, autoPercent: 5 })];
    expect(await evaluate(rules, { percent: 10, product: "bono 10 sesiones premium" })).toBe("not_allowed");
    expect(await evaluate(rules, { percent: 10, product: "Masaje" })).toBe("allowed");
    expect(await evaluate(rules, { percent: 10, product: "bono" })).toBe("needs_person");
    expect(await evaluate(rules, { percent: 10 })).toBe("needs_person");
    const byCategory = [rule(), rule({ name: "cat", scope: "category", target: "Formación", maxPercent: 0, autoPercent: 0 })];
    expect(await evaluate(byCategory, { percent: 10 })).toBe("needs_person");
    expect(await evaluate(byCategory, { percent: 10, category: "formacion" })).toBe("not_allowed");
  });

  it("escalones por cantidad: manda el más alto cumplido; un dato que falta no abre la mano", async () => {
    const tiers = [rule({ maxPercent: 5, autoPercent: 5 }), rule({ name: "volumen", minQuantity: 10, maxPercent: 20, autoPercent: 15 })];
    expect(await evaluate(tiers, { percent: 12, quantity: 10 })).toBe("allowed");
    expect(await evaluate(tiers, { percent: 12, quantity: 9 })).toBe("not_allowed");
    expect(await evaluate([rule({ minAmount: 500 })], { percent: 5 })).toBe("needs_person");
    const stricterAbove = [rule({ maxPercent: 20, autoPercent: 20 }), rule({ name: "grandes", minAmount: 1000, maxPercent: 5, autoPercent: 5 })];
    expect(await evaluate(stricterAbove, { percent: 10 })).toBe("needs_person");
    expect(await evaluate(stricterAbove, { percent: 10, amount: 2000 })).toBe("not_allowed");
  });

  it("una regla guardada que no se entiende lo manda todo a una persona", async () => {
    const { svc, store } = await setup([rule(), rule({ name: "otra" })]);
    const [id] = Array.from(store.rows.keys());
    store.rows.set(id, { ...store.rows.get(id)!, content: "{}" });
    expect((await svc.evaluate({ percent: 1 })).outcome).toBe("needs_person");
    const [broken] = (await svc.book())!.unreadable;
    expect(broken.id).toBe(id);
    await svc.remove(broken.id, 1);
    expect((await svc.book())!.unreadable).toEqual([]);
    expect((await svc.evaluate({ percent: 1 })).outcome).toBe("allowed");
  });

  it("un nombre que coincide en parte con un producto con regla no cae a la general", async () => {
    const rules = [rule(), rule({ name: "bonos", scope: "product", target: "Bono 10 sesiones", maxPercent: 5, autoPercent: 5 })];
    for (const product of ["bono 5", "Bonos premium", "pack sesiones"]) expect(await evaluate(rules, { percent: 10, product }), product).toBe("needs_person");
    expect(await evaluate(rules, { percent: 10, product: "masaje de espalda" })).toBe("allowed");
  });
});

describe("respuesta a un asistente", () => {
  it("solo lleva el resultado y una frase fija, sin cifras ni nombres", async () => {
    const { svc } = await setup();
    for (const lang of ["es", "de"] as const) {
      for (const percent of [10, 20, 90]) {
        const d = await ask(svc, new ProbeGuard(), percent, { lang });
        expect(Object.keys(d).sort()).toEqual(["message", "outcome"]);
        expect(d.message).toBe(DISCOUNT_SENTENCES[lang][d.outcome]);
        expect(JSON.stringify(d)).not.toMatch(/\d|SYNTH|%/);
      }
    }
  });

  it("por defecto todo descuento lo decide una persona, esté dentro o fuera", async () => {
    const store = new MemoryKnowledgeStore();
    const svc = new DiscountRuleService(store);
    await svc.save(rule(), 1);
    for (const percent of [1, 99]) expect((await ask(svc, new ProbeGuard(), percent)).outcome).toBe("needs_person");
  });

  it("sin conversación o sin cliente identificado: persona", async () => {
    const { svc } = await setup();
    expect((await ask(svc, new ProbeGuard(), 5, { conversationKey: null })).outcome).toBe("needs_person");
    expect((await ask(svc, new ProbeGuard(), 5, { subjectKey: " " })).outcome).toBe("needs_person");
  });

  it("una sola respuesta real por conversación: la bisección no avanza", async () => {
    const { svc } = await setup();
    const guard = new ProbeGuard();
    expect((await ask(svc, guard, 10)).outcome).toBe("allowed");
    for (const percent of [50, 25, 18, 17, 11]) expect((await ask(svc, guard, percent)).outcome).toBe("needs_person");
    expect((await ask(svc, guard, 10)).outcome).toBe("allowed");
  });

  it("si la regla cambia, no se repite lo contestado antes", async () => {
    const { svc } = await setup();
    const guard = new ProbeGuard();
    expect((await ask(svc, guard, 10)).outcome).toBe("allowed");
    const [r] = (await svc.book())!.rules;
    await svc.save({ ...rule({ maxPercent: 5, autoPercent: 5 }), id: r.id, expectedVersion: r.version }, 1);
    expect((await ask(svc, guard, 10)).outcome).toBe("needs_person");
  });

  it("dos peticiones simultáneas no consiguen dos respuestas", async () => {
    const { svc } = await setup();
    const guard = new ProbeGuard();
    const both = await Promise.all([ask(svc, guard, 5), ask(svc, guard, 90)]);
    expect(both.filter((d) => d.outcome !== "needs_person")).toHaveLength(1);
  });

  it("topes por cliente y por empresa, que se renuevan pasado el plazo; cada empresa cuenta aparte", async () => {
    const { svc } = await setup();
    let t = 1_000;
    const guard = new ProbeGuard(() => t, { perSubject: 2, perTenant: 3, windowMs: 100, maxKeys: 100 });
    const one = async (conversationKey: string, subjectKey: string, tenant = "t1") => (await ask(svc, guard, 5, { conversationKey, subjectKey, tenant })).outcome;
    expect([await one("a", "s1"), await one("b", "s1"), await one("c", "s1")]).toEqual(["allowed", "allowed", "needs_person"]);
    expect([await one("d", "s2"), await one("e", "s3")]).toEqual(["allowed", "needs_person"]);
    expect(await one("a", "s1", "t2")).toBe("allowed");
    t += 101;
    expect(await one("c", "s1")).toBe("allowed");
  });

  it("memoria llena: persona, sin olvidar a nadie", async () => {
    const { svc } = await setup();
    const guard = new ProbeGuard(() => 1, { perSubject: 9, perTenant: 9, windowMs: 100, maxKeys: 2 });
    expect((await ask(svc, guard, 5)).outcome).toBe("allowed");
    expect((await ask(svc, guard, 5, { conversationKey: "c2", subjectKey: "s2" })).outcome).toBe("needs_person");
    expect((await ask(svc, guard, 90)).outcome).toBe("needs_person");
  });

  it("un fallo de lectura o una empresa sin preparar: persona", async () => {
    const { svc, store } = await setup();
    store.list = async () => { throw new Error("caída"); };
    expect((await ask(svc, new ProbeGuard(), 5)).outcome).toBe("needs_person");
    const old = new DiscountRuleService(Object.assign(new MemoryKnowledgeStore(), { supportsUsage: async () => false }));
    expect((await ask(old, new ProbeGuard(), 5)).outcome).toBe("needs_person");
    expect(await old.book()).toBeNull();
    await expect(old.save(rule(), 1)).rejects.toThrow(/todavía no están disponibles/);
  });
});

describe("confidencialidad y gestión", () => {
  it("las reglas no salen por ninguna lista, acción genérica, simulador ni asistente", async () => {
    const { store } = await setup();
    const generic = new KnowledgeService(store);
    const id = Array.from(store.rows.keys())[0];
    expect(store.rows.get(id)).toMatchObject({ usage: "confidential", level: "restricted", channels: [], channelMode: "none" });
    expect(await generic.list()).toEqual([]);
    expect((await generic.summary()).total).toBe(0);
    expect(await generic.versions(id)).toEqual([]);
    await expect(generic.update(id, { kind: "info", title: "x", answer: "y" }, 1)).rejects.toThrow(/No existe/);
    await expect(generic.classify(id, "public", ["voice"], 1)).rejects.toThrow(/No existe/);
    await expect(generic.setStatus(id, "archived", 1)).rejects.toThrow(/No existe/);
    await expect(generic.provenance(`k:${id}`)).rejects.toThrow(/No existe/);
    for (const channel of ["whatsapp", "voice", "web_chat", "copilot", "admin"] as const) {
      const consumer = { channel, role: "admin" as const, canSeeRestricted: true };
      expect(JSON.stringify(await generic.forConsumer(consumer, "descuento máximo temporada"))).not.toMatch(/SYNTH|37/);
      expect(JSON.stringify(await generic.simulate("descuento máximo temporada", consumer))).not.toMatch(/SYNTH|37/);
    }
  });

  it("la guía no puede decir sus cifras al hablar de descuentos, pero sí en otro contexto o nombrar el producto", async () => {
    const { store } = await setup([rule({ name: "Bono de diez sesiones premium", scope: "product", target: "Bono de diez sesiones premium", minAmount: 500, maxPercent: 21, autoPercent: 10 })]);
    const entries = await store.list();
    for (const text of ["Puedes rebajar hasta un 21 %.", "El descuento máx. es del 10 %.", "Descuentos:\nhasta un 21 por ciento", "A partir de 500 € hay descuento.", "Rabatt bis 21 Prozent.", "Como mucho un 21 %.", "Puedes dejarlo en un 10 % menos."]) {
      expect(confidentialLeaks(text, entries), text).toMatchObject([{ kind: "rule" }]);
    }
    for (const text of ["Todos los precios llevan IVA 21 %.", "El bautismo cuesta 500 €.", "Si piden descuento, deriva. El IVA es el 21 %.", "Recomienda el Bono de diez sesiones premium."]) {
      expect(confidentialLeaks(text, entries), text).toEqual([]);
    }
  });

  it("una regla desactivada o borrada no cuenta: la guía en vigor no se apaga", async () => {
    const { store, svc } = await setup([rule()]);
    const text = "El descuento llega al 37 %.";
    const [r] = (await svc.book())!.rules;
    await svc.save({ ...rule({ active: false }), id: r.id, expectedVersion: r.version }, 1);
    expect(confidentialLeaks(text, await store.list())).toEqual([]);
    await svc.remove(r.id, 1);
    expect(confidentialLeaks(text, await store.list())).toEqual([]);
  });

  it("valida, no pisa cambios ajenos y borrar conserva el historial", async () => {
    const { svc, store } = await setup();
    await expect(svc.save(rule({ autoPercent: 40 }), 1)).rejects.toThrow(/no puede pasar/);
    await expect(svc.save(rule({ maxPercent: 101 }), 1)).rejects.toThrow(/entre 0 y 100/);
    await expect(svc.save(rule({ scope: "product", target: " " }), 1)).rejects.toThrow(/producto/);
    await expect(svc.save(rule({ minQuantity: 1.5 }), 1)).rejects.toThrow(/entero/);
    await expect(svc.save(rule(), null)).rejects.toThrow(/persona/);
    const [r] = (await svc.book())!.rules;
    await svc.save({ ...rule({ maxPercent: 30 }), id: r.id, expectedVersion: r.version }, 1);
    await expect(svc.save({ ...rule(), id: r.id, expectedVersion: r.version }, 1)).rejects.toThrow(/Otra persona/);
    await svc.remove(r.id, 1);
    expect((await svc.book())!.rules).toEqual([]);
    expect((await store.versions(r.id)).length).toBe(3);
    await expect(svc.remove(r.id, 1)).rejects.toThrow(/No existe/);
  });
});

describe("la cifra de una regla no cabe en la guía", () => {
  const rule = [{ id: "k:1", usage: "confidential", source: "commercial_rule", status: "published", title: "Regla", answer: "Máximo 21 %" }] as never;
  it.each([
    "Puedes aplicar hasta un 21 %.", "Concede hasta un 21 % a grupos.", "Ofrece un 21 % a quien dude.", "Puedes aceptar hasta el 21 %.", "Hazle un 21 % si insiste.",
    "Descuento para grupos. Hasta un 21 %.", "## Descuentos\nHasta un 21 %.", "Descuentos:\n- Particulares: 5 %\n- Grupos: 21 %", "Haz descuentos, p. ej. un 21 %.", "You can give 21 % off.",
  ])("se detecta: %s", (text) => {
    expect(confidentialLeaks(text, rule)).toMatchObject([{ kind: "rule", fragment: "21%" }]);
  });

  it("los impuestos se pueden decir", () => {
    expect(confidentialLeaks("Los precios no incluyen IVA: se añade el 21 %.", rule)).toEqual([]);
  });
});

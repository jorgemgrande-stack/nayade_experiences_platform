import { describe, expect, it } from "vitest";
import { classifyPhone, createLeadFromWhatsapp, matchContacts, toE164, type CrmContactMatch, type CrmPort } from "./crmLink";

describe("toE164", () => {
  it("españoles: +34, 0034, con espacios y guiones", () => {
    expect(toE164("+34 600 000 101")).toBe("+34600000101");
    expect(toE164("0034 600-000-101")).toBe("+34600000101");
    expect(toE164("34600000101", { whatsappId: true })).toBe("+34600000101");
  });
  it("alemanes: el 0 nacional entre paréntesis se descarta", () => {
    expect(toE164("+49 (0)151 2345 6789")).toBe("+4915123456789");
    expect(toE164("0049 170 1234567")).toBe("+491701234567");
  });
  it("sin prefijo o inválidos: no normaliza", () => {
    expect(toE164("600 000 101")).toBeNull();
    expect(toE164("0151 23456789")).toBeNull();
    expect(toE164("+12")).toBeNull();
    expect(toE164("+1234567890123456")).toBeNull();
    expect(toE164("abc")).toBeNull();
    expect(toE164("")).toBeNull();
    expect(toE164(null)).toBeNull();
    expect(toE164("0600000101", { whatsappId: true })).toBeNull();
  });
});

describe("classifyPhone", () => {
  it("España: exacto con +34 y 0034; posible sin prefijo", () => {
    expect(classifyPhone("+34600000101", "+34 600 000 101")).toBe("exact");
    expect(classifyPhone("+34600000101", "0034600000101")).toBe("exact");
    expect(classifyPhone("+34600000101", "600 000 101")).toBe("possible");
    expect(classifyPhone("+34600000101", "600 000 101", "ES")).toBe("possible");
  });
  it("Alemania: móviles 015x/016x/017x con 0 nacional", () => {
    for (const [wa, nat] of [["+4915123456789", "0151 23456789"], ["+4916012345678", "0160 12345678"], ["+491701234567", "0170 1234567"]] as const) {
      expect(classifyPhone(wa, nat)).toBe("possible");
      expect(classifyPhone(wa, nat, "DE")).toBe("possible");
      expect(classifyPhone(wa, nat, "ES")).toBeNull();
    }
    expect(classifyPhone("+4915123456789", "+49 151 23456789")).toBe("exact");
    expect(classifyPhone("+4915123456789", "+49 0151 23456789")).toBe("possible");
  });
  it("mismo final con países distintos: nunca vincula", () => {
    expect(classifyPhone("+34600000101", "+49 600 000 101")).toBeNull();
    expect(classifyPhone("+34600000101", "+351 600 000 101")).toBeNull();
    expect(classifyPhone("+4915123456789", "+34 15123456789")).toBeNull();
    expect(classifyPhone("+34600000101", "600 000 101", "DE")).toBeNull();
  });
  it("inválidos o vacíos", () => {
    expect(classifyPhone("+34600000101", "")).toBeNull();
    expect(classifyPhone("+34600000101", "123")).toBeNull();
    expect(classifyPhone("+34600000101", "n/a")).toBeNull();
    expect(classifyPhone("+34600000101", "+0000")).toBeNull();
  });
});

function port(rows: Array<Partial<CrmContactMatch> & { id: number; phone: string | null }>): CrmPort {
  const all: CrmContactMatch[] = rows.map((r) => ({ kind: "client", name: `C${r.id}`, email: `c${r.id}@example.invalid`, status: null, ...r }));
  return {
    findByPhoneTail: async (tail) => all.filter((c) => (c.phone ?? "").replace(/\D/g, "").endsWith(tail)),
    findByEmail: async () => [],
    insertLead: async () => 1,
  };
}

describe("matchContacts", () => {
  it("exacto primero, posible después, otros países excluidos", async () => {
    const p = port([
      { id: 1, phone: "600 000 101" },
      { id: 2, phone: "+34 600 000 101" },
      { id: 3, phone: "+49 600 000 101" },
      { id: 4, phone: "+351600000101" },
    ]);
    const m = await matchContacts(p, "34600000101");
    expect(m.map((x) => [x.id, x.confidence])).toEqual([[2, "exact"], [1, "possible"]]);
  });
  it("número de conversación no normalizable: sin coincidencias", async () => {
    const p = port([{ id: 1, phone: "+34 600 000 101" }]);
    expect(await matchContacts(p, "600")).toEqual([]);
    expect(await matchContacts(p, "")).toEqual([]);
  });
  it("país de la ficha del cliente decide la propuesta", async () => {
    const p = port([{ id: 1, phone: "0151 23456789", country: "ES" }, { id: 2, phone: "0151 23456789", country: "DE" }]);
    const m = await matchContacts(p, "4915123456789");
    expect(m.map((x) => x.id)).toEqual([2]);
  });
  it("aislamiento por empresa: solo ve lo que su puerto devuelve", async () => {
    const a = port([{ id: 1, phone: "+34 600 000 101" }]);
    const b = port([]);
    expect(await matchContacts(a, "34600000101")).toHaveLength(1);
    expect(await matchContacts(b, "34600000101")).toEqual([]);
  });
});

describe("createLeadFromWhatsapp", () => {
  it("una coincidencia posible no impide crear; la exacta sí", async () => {
    const poss = port([{ id: 1, phone: "600 000 101" }]);
    expect(await createLeadFromWhatsapp(poss, { waId: "34600000101", customerName: null, email: "n@example.invalid" })).toMatchObject({ created: true });
    const exact = port([{ id: 1, phone: "+34600000101" }]);
    expect(await createLeadFromWhatsapp(exact, { waId: "34600000101", customerName: null, email: "n@example.invalid" })).toMatchObject({ created: false });
  });
});

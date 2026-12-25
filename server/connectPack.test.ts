/**
 * Elephant Connect (pack integral de comunicaciones): reglas económicas, recomendaciones y contenido de la ficha.
 * Los importes salen del catálogo en céntimos; ningún texto lleva una tarifa escrita.
 */
import { describe, expect, it } from "vitest";
import { COMMS_CONTENT, COMMS_KEYS, PACK_GRANTS, PACK_KEY, RECEPTION_KEY, VOICE_KEY, WHATSAPP_KEY, applyCommsContent, localizeCommsItem, type CommsProductFields } from "../shared/connectComms";
import { PACK_UI, formatCents, packAdvice, packModuleStatus, packOverallStatus, packAdviceText, packEconomics, type PackPrices } from "../shared/connectPack";

/** Intl separa la cifra del símbolo con un espacio duro: se compara con espacios normales. */
const sp = (x: string | null) => (x ?? "").replace(/\u00a0/g, " ");
const STD: PackPrices = { [VOICE_KEY]: 3900, [RECEPTION_KEY]: 4900, [WHATSAPP_KEY]: 2900, pack: 9900 };

describe("comparativa económica del pack", () => {
  it("suma los tres, resta la cuota del pack y anualiza con doce mensualidades", () => {
    expect(packEconomics(STD)).toEqual({ separateCents: 11700, packCents: 9900, monthlySavingCents: 1800, annualSavingCents: 21600, hasSaving: true });
  });
  it("sigue las tarifas del catálogo: si cambian, cambia el ahorro; sin ahorro no se anuncia", () => {
    expect(packEconomics({ ...STD, pack: 11700 })).toMatchObject({ hasSaving: false, monthlySavingCents: 0, annualSavingCents: 0 });
    expect(packEconomics({ ...STD, pack: 12000 })).toMatchObject({ hasSaving: false, annualSavingCents: 0 });
    expect(packEconomics({ ...STD, [VOICE_KEY]: 4900 })).toMatchObject({ monthlySavingCents: 2800, annualSavingCents: 33600 });
  });
  it("sin algún precio no inventa nada", () => {
    expect(packEconomics({ ...STD, pack: null })).toBeNull();
    expect(packEconomics({ ...STD, [WHATSAPP_KEY]: null })).toBeNull();
  });
});

describe("recomendaciones según los módulos que ya tiene la empresa (tarifas estándar y seguras)", () => {
  const delta = (owned: Parameters<typeof packAdvice>[0]) => packAdvice(owned, STD, { certain: true }).deltaCents;
  it("las diferencias reales con precios estándar", () => {
    expect(delta([WHATSAPP_KEY])).toBe(7000);
    expect(delta([VOICE_KEY])).toBe(6000);
    expect(delta([RECEPTION_KEY])).toBe(5000);
    expect(delta([VOICE_KEY, WHATSAPP_KEY])).toBe(3100);
    expect(delta([RECEPTION_KEY, WHATSAPP_KEY])).toBe(2100);
    expect(delta([VOICE_KEY, RECEPTION_KEY])).toBe(1100);
    const all = packAdvice([VOICE_KEY, RECEPTION_KEY, WHATSAPP_KEY], STD, { certain: true });
    expect(all).toMatchObject({ mode: "delta", deltaCents: -1800, monthlySavingCents: 1800, missing: [] });
  });
  it("si no es seguro cómo paga la empresa (descuentos, cortesías, tarifas propias…), solo la comparación estándar", () => {
    const a = packAdvice([WHATSAPP_KEY], STD);
    expect(a).toMatchObject({ mode: "standard", deltaCents: null });
    expect(sp(packAdviceText(a, STD, "es"))).toMatch(/tarifas estándar.*suman 117 €.*cuesta 99 €/);
    expect(sp(packAdviceText(a, STD, "es"))).not.toMatch(/más al mes/);
  });
  it("con el pack ya contratado no se recomienda contratarlo", () => {
    expect(packAdvice([VOICE_KEY], STD, { ownsPack: true, certain: true }).mode).toBe("owns_pack");
    expect(packAdviceText(packAdvice([], STD, { ownsPack: true }), STD, "es")).toBeNull();
  });
  it("sin tarifas completas del catálogo no hay recomendación", () => {
    expect(packAdvice([VOICE_KEY], { ...STD, pack: null }, { certain: true }).mode).toBe("none");
  });
  it("redacta la diferencia sin presentarla como cobro y en los dos idiomas", () => {
    const a = packAdvice([VOICE_KEY, WHATSAPP_KEY], STD, { certain: true });
    expect(sp(packAdviceText(a, STD, "es"))).toBe("A tarifas estándar, Elephant Connect costaría 31 € más al mes y añadiría Elephant Reception AI.");
    expect(packAdviceText(a, STD, "de")).toContain("31");
    expect(PACK_UI.adviceNotImmediate).toMatch(/No es un cobro inmediato/);
    expect(sp(formatCents(9900, "es"))).toBe("99 €");
    expect(sp(formatCents(9950, "es"))).toBe("99,50 €");
  });
});

describe("estados del pack en Mi espacio", () => {
  it("cada módulo con su estado; uno pendiente no hace que los demás dejen de estar operativos", () => {
    expect(["active", "pending_setup", "activating", "incident", "on_request"].map(packModuleStatus)).toEqual(["operative", "pending_setup", "contracted", "incident", "not_held"]);
    expect(packOverallStatus(["active", "active", "active"])).toBe("operative");
    expect(packOverallStatus(["active", "pending_setup", "active"])).toBe("partial");
    expect(packOverallStatus(["pending_setup", "pending_setup", "pending_setup"])).toBe("pending_setup");
    expect(packOverallStatus(["activating", "activating", "activating"])).toBe("contracted");
    expect(packOverallStatus(["active", "incident", "active"])).toBe("incident");
  });
});

describe("contenido de la ficha del pack", () => {
  const base = (): CommsProductFields => ({
    tagline: null, description: null, includes: [], requirements: [], forWho: null, thirdPartyCosts: null,
    sheet: { headline: null, valueProposition: null, longDescription: null, problem: null, benefits: [], excludes: [], integrations: [], coreIntegration: [], terms: { commitment: null, cancellation: null, activation: null }, faq: [], related: [], howItWorks: [], layout: { blocks: [], accentColor: null, heroStyle: null } },
  });
  const pack = applyCommsContent(PACK_KEY, base());
  it("titular, destacado y segundo mensaje aprobados", () => {
    expect(pack.sheet.headline).toBe("Tu centralita, tu recepcionista virtual y tu WhatsApp empresarial. Todo conectado.");
    expect(pack.sheet.valueProposition).toContain("Tres soluciones. Una única suscripción.");
    expect(pack.sheet.valueProposition).toContain("Atiende a tus clientes. Organiza a tu equipo. Aprovecha la inteligencia artificial.");
  });
  it("16 preguntas frecuentes como mínimo y cinco casos de uso conjunto", () => {
    expect(pack.sheet.faq.length).toBeGreaterThanOrEqual(16);
    expect(pack.sheet.howItWorks).toHaveLength(5);
    expect(pack.sheet.layout.blocks.map((b) => b.id)).not.toContain("howItWorks");
  });
  it("no escribe tarifas ni promete lo que no existe", () => {
    const all = JSON.stringify(pack);
    expect(all).not.toMatch(/\d+\s?(€|euros)/i);
    expect(all).not.toMatch(/omnicanal|memoria compartida entre canales(?! o)|ilimitad|gratuit[ao]s? (conversaciones|minutos)/i);
    // lo que niega, lo niega: no hay cronología unificada ni llamadas nativas
    expect(pack.sheet.excludes.join(" ")).toMatch(/cronología única/);
    expect(all).not.toMatch(/\b(phone|voice-ai|reception-ai|whatsapp-ai)\b/);
  });
  it("en alemán se traduce todo (nada queda en español)", () => {
    const de = localizeCommsItem({ ...pack, key: PACK_KEY }, "de");
    for (const s of [de.tagline, de.sheet.headline, de.sheet.valueProposition, ...de.sheet.faq.flatMap((f) => [f.q, f.a]), ...de.sheet.howItWorks.flatMap((s) => [s.title, s.text])]) expect(s).not.toMatch(/\b(Elephant Connect reúne|tu |Tres soluciones)\b/);
    expect(de.sheet.faq).toHaveLength(pack.sheet.faq.length);
  });
  it("el pack concede los tres módulos y no el voice-ai histórico", () => {
    expect([...PACK_GRANTS]).toEqual(["phone", "reception-ai", "whatsapp-ai"]);
    expect(COMMS_KEYS).toHaveLength(3);
    expect(COMMS_CONTENT[VOICE_KEY].includes.join(" ")).not.toMatch(/voice-ai/);
  });
});

/**
 * Familia Comunicaciones (Elephant Voice, Elephant Reception AI y Elephant WhatsApp AI), decisión de Dirección del 25/12/2026.
 * Datos sintéticos; nada de proveedores, cobros ni licencias reales.
 */
import { describe, expect, it } from "vitest";
import { AI_INCLUDED_CREDITS } from "../shared/aiCredits";
import { buildConnectCatalog, type ChannelCatalogItem } from "./connectMarketplace";
import type { CapabilityGrant } from "./_core/capabilities/model";
import {
  COMMS_CONTENT,
  COMMS_IDENTITY,
  COMMS_KEYS,
  COMMS_RECOMMENDATIONS,
  PHONE_ALIAS_KEY,
  RECEPTION_KEY,
  VOICE_KEY,
  WHATSAPP_KEY,
  applyCommsContent,
  commsText,
  complementAction,
  complementPair,
  localizeCommsItem,
  type CommsKey,
} from "../shared/connectComms";

const NOW = Date.UTC(2026, 11, 25, 12);
const eur = (n: number) => ({ amountCents: n * 100, currency: "EUR", taxIncluded: false, unit: null });
const item = (key: string, name: string, cap: string, monthly: number): ChannelCatalogItem =>
  ({ key, name, family: "connect", kind: "module", metric: null, step: null, commercialStatus: "on_request", capabilities: [cap], monthly: eur(monthly), purchasable: false, card: null }) as unknown as ChannelCatalogItem;
const CATALOG = {
  items: [
    item(VOICE_KEY, "Elephant Voice", "voice-ai", 39),
    item(RECEPTION_KEY, "Elephant Reception AI", "reception-ai", 49),
    item(WHATSAPP_KEY, "Elephant WhatsApp AI", "whatsapp-ai", 29),
    item(PHONE_ALIAS_KEY, "Elephant Phone", "phone", 0),
  ],
};
const grant = (capabilityId: string, status: CapabilityGrant["status"] = "active"): CapabilityGrant => ({ tenantId: "t1", capabilityId, siteId: "", status, validUntil: null, source: "operator", updatedAt: NOW, updatedBy: "test" });
const stateOf = (grants: CapabilityGrant[]) => {
  const out = buildConnectCatalog(CATALOG as never, grants, NOW, "business", () => "/x", { enforcing: true });
  return Object.fromEntries(out.map((i) => [i.key, i.state]));
};

describe("las ocho combinaciones comerciales: cada producto depende solo de su propia licencia", () => {
  const caps: Record<CommsKey, string> = { [VOICE_KEY]: "voice-ai", [RECEPTION_KEY]: "reception-ai", [WHATSAPP_KEY]: "whatsapp-ai" };
  for (let mask = 0; mask < 8; mask++) {
    const held = COMMS_KEYS.filter((_, i) => mask & (1 << i));
    it(`licencias: ${held.join(" + ") || "ninguna"}`, () => {
      const s = stateOf(held.map((k) => grant(caps[k])));
      for (const k of COMMS_KEYS) {
        if (held.includes(k)) expect(s[k], k).toBe("active");
        else expect(s[k], `${k} no se activa por tener otro`).not.toBe("active");
      }
    });
  }
  it("la licencia de telefonía (phone, el nombre interno de Elephant Phone) cuenta como Elephant Voice y no activa los otros dos", () => {
    const s = stateOf([grant("phone")]);
    expect(s[VOICE_KEY]).toBe("active");
    expect(s[RECEPTION_KEY]).not.toBe("active");
    expect(s[WHATSAPP_KEY]).not.toBe("active");
  });
  it("suspendida, cancelada y pendiente de configurar se leen por producto, sin contagiar a los demás", () => {
    expect(stateOf([grant("whatsapp-ai", "suspended"), grant("reception-ai")])[RECEPTION_KEY]).toBe("active");
    expect(stateOf([grant("whatsapp-ai", "suspended")])[WHATSAPP_KEY]).toBe("incident");
    expect(stateOf([grant("reception-ai", "cancelled")])[RECEPTION_KEY]).not.toBe("active");
    expect(stateOf([grant("voice-ai", "pending_setup"), grant("whatsapp-ai")])).toMatchObject({ [VOICE_KEY]: "pending_setup", [WHATSAPP_KEY]: "active" });
  });
  it("Elephant Phone ya no es un producto aparte del escaparate", () => {
    const keys = buildConnectCatalog(CATALOG as never, [], NOW, "business", () => null, { enforcing: true }).map((i) => i.key);
    expect(keys).not.toContain(PHONE_ALIAS_KEY);
  });
  it("«Abrir módulo» de Elephant Voice lleva a la centralita, no a las llamadas de IA", () => {
    const v = buildConnectCatalog(CATALOG as never, [grant("voice-ai")], NOW, "business", () => "/admin/atencion-comercial/agente-ia", { enforcing: true }).find((i) => i.key === VOICE_KEY)!;
    expect(v.openPath).toBe("/admin/atencion-comercial/centralita");
  });
});

describe("las fichas: textos de la fuente de verdad sin tocar precio, estado ni licencias", () => {
  const built = (k: string) => buildConnectCatalog(CATALOG as never, [], NOW, "business", () => null, { enforcing: true }).find((i) => i.key === k)!;
  it("precio, estado y capacidades siguen siendo los del catálogo", () => {
    for (const [k, cents, cap] of [[VOICE_KEY, 3900, "voice-ai"], [RECEPTION_KEY, 4900, "reception-ai"], [WHATSAPP_KEY, 2900, "whatsapp-ai"]] as const) {
      const i = built(k);
      expect(i.monthly?.amountCents, k).toBe(cents);
      expect(i.capabilities).toEqual([cap]);
      expect(i.sheet.headline).toBe(COMMS_CONTENT[k].headline);
    }
  });
  it("applyCommsContent no toca productos ajenos a la familia", () => {
    const other = { tagline: "x", sheet: { related: ["a"], terms: {}, layout: {} } };
    expect(applyCommsContent("connect-people", other as never)).toBe(other);
  });
  it("ninguna ficha repite el importe en el texto (los precios salen del catálogo)", () => {
    for (const k of COMMS_KEYS) expect(JSON.stringify(COMMS_CONTENT[k]), k).not.toMatch(/\b(29|39|49)\s?(€|euros|EUR)|3,40/);
    // La cifra de créditos incluidos sale de la fuente de verdad del Core, nunca escrita a mano: la ficha de WhatsApp la cita y no exige tener Elephant IA
    const wa = JSON.stringify(COMMS_CONTENT[WHATSAPP_KEY]);
    expect(wa).toContain(String(AI_INCLUDED_CREDITS));
    expect(wa).not.toMatch(/es obligatorio contratar Elephant IA|necesitas tener Elephant IA|tener Elephant IA activada/i);
  });
  it("sin promesas absolutas ni valores internos de Big Elephant", () => {
    // Las exclusiones («Minutos ilimitados: …») dicen lo que NO se incluye: solo se vigila lo que se promete
    const todo = JSON.stringify(Object.values(COMMS_CONTENT).map(({ excludes: _e, ...rest }) => rest));
    expect(todo).not.toMatch(/ilimitad|garantiz|siempre disponible|ninguna llamada|sin llamadas perdidas|Netelip|0,07|\+34 919/i);
  });
  it("Elephant Voice es la centralita: no incluye IA ni exige Vapi", () => {
    const c = COMMS_CONTENT[VOICE_KEY];
    expect(`${c.headline} ${c.valueProposition} ${c.longDescription} ${c.includes.join(" ")} ${c.requirements.join(" ")}`).not.toMatch(/Vapi/);
    expect(c.includes.join(" ")).not.toMatch(/inteligencia artificial|IA\b/);
    expect(c.excludes.join(" ")).toMatch(/Elephant Reception AI/);
  });
  it("Reception AI es independiente de Voice y de WhatsApp AI, y distingue cuota y consumo", () => {
    const c = COMMS_CONTENT[RECEPTION_KEY];
    expect(c.longDescription).toMatch(/no necesitas Elephant Voice/);
    expect(c.thirdPartyCosts).toMatch(/Vapi/);
    expect(c.faq[0].a).toMatch(/independiente/);
    expect(c.excludes.join(" ")).toMatch(/Minutos ilimitados/);
  });
  it("WhatsApp AI explica modos, créditos de IA frente a tarifas de Meta, y no depende de los otros dos", () => {
    const c = COMMS_CONTENT[WHATSAPP_KEY];
    const faq = c.faq.map((f) => `${f.q} ${f.a}`).join(" ");
    expect(faq).toMatch(/apagada, sugerencias/);
    expect(faq).toMatch(/créditos/);
    expect(faq).toMatch(/Meta factura/);
    expect(c.faq.at(-1)?.a).toMatch(/independiente de Elephant Voice y de Elephant Reception AI/);
    expect(c.longDescription).toMatch(/No necesitas Elephant Voice ni Elephant Reception AI/);
    expect(c.includes.join(" ")).not.toMatch(/Conectar con Meta/);
  });
  it("cada ficha responde con 9-10 preguntas y todas tienen alemán", () => {
    for (const k of COMMS_KEYS) {
      const c = COMMS_CONTENT[k];
      expect(c.faq.length).toBeGreaterThanOrEqual(9);
      const de = localizeCommsItem(built(k) as never, "de") as typeof c extends never ? never : { sheet: { faq: Array<{ q: string; a: string }> }; tagline: string };
      for (let i = 0; i < c.faq.length; i++) {
        expect(de.sheet.faq[i].q, `${k} q${i}`).not.toBe(c.faq[i].q);
        expect(de.sheet.faq[i].a, `${k} a${i}`).not.toBe(c.faq[i].a);
      }
      expect(de.tagline).not.toBe(c.tagline);
    }
  });
  it("alemán de los textos de venta cruzada", () => {
    expect(commsText("Atiende a tus clientes por teléfono y por WhatsApp.", "de")).toMatch(/Telefon/);
    expect(commsText("Texto sin traducción", "de")).toBe("Texto sin traducción");
    expect(commsText("Texto sin traducción", "es")).toBe("Texto sin traducción");
  });
});

describe("Reception AI: identidad y modelo de contratación (Dirección 26/12)", () => {
  const R = COMMS_CONTENT[RECEPTION_KEY];
  const walk = (v: unknown, loc: "es" | "de"): string => (typeof v === "string" ? commsText(v, loc) : Array.isArray(v) ? v.map((x) => walk(x, loc)).join(" | ") : v && typeof v === "object" ? Object.values(v).map((x) => walk(x, loc)).join(" | ") : "");
  const texts = (c: typeof R) => walk(c, "es") + " | " + walk(c, "de");
  it("Elea no es nombre predeterminado ni alias de búsqueda de Reception AI", () => {
    expect(texts(R)).not.toMatch(/Elea/);
    expect(COMMS_IDENTITY[RECEPTION_KEY].internalNames.join("|")).not.toMatch(/Elea/i);
  });
  it("explica quién factura qué, el acompañamiento y la cuenta propia de Vapi, sin minutos incluidos", () => {
    const es = walk(R, "es");
    expect(es).toMatch(/Big Elephant comercializa y factura la licencia/);
    expect(es).toMatch(/cuenta propia de Vapi/);
    expect(es).toMatch(/Vapi factura directamente/);
    expect(es).toMatch(/no incluye minutos/);
    expect(es).toMatch(/acompañ/);
  });
  it("no anuncia modalidad managed, reseller, facturación centralizada ni aprovisionamiento automático", () => {
    expect(texts(R)).not.toMatch(/reseller|managed|subcuenta|facturación centralizada|aprovisionamiento automático|minutos incluidos en la licencia/i);
  });
  it("la versión alemana lleva las mismas afirmaciones", () => {
    const de = walk(R, "de");
    expect(de).toMatch(/Big Elephant vertreibt und berechnet die Lizenz/);
    expect(de).toMatch(/eigenes Vapi-Konto/);
    expect(de).toMatch(/keine Gesprächsminuten/);
  });
});

describe("módulos complementarios", () => {
  it("cada ficha recomienda a los otros dos, con la principal primero", () => {
    expect(COMMS_RECOMMENDATIONS[VOICE_KEY]).toEqual([RECEPTION_KEY, WHATSAPP_KEY]);
    expect(COMMS_RECOMMENDATIONS[RECEPTION_KEY]).toEqual([VOICE_KEY, WHATSAPP_KEY]);
    expect(COMMS_RECOMMENDATIONS[WHATSAPP_KEY]).toEqual([VOICE_KEY, RECEPTION_KEY]);
  });
  it("la combinación es la misma desde cualquiera de los dos productos y solo Voice+Reception tiene pantalla de integración", () => {
    expect(complementPair(VOICE_KEY, RECEPTION_KEY)).toBe(complementPair(RECEPTION_KEY, VOICE_KEY));
    expect(complementPair(VOICE_KEY, RECEPTION_KEY)?.integrationPath).toBeTruthy();
    expect(complementPair(VOICE_KEY, WHATSAPP_KEY)?.integrationPath).toBeUndefined();
    expect(complementPair(RECEPTION_KEY, WHATSAPP_KEY)?.integrationPath).toBeUndefined();
    // No se promete omnicanal, memoria compartida ni sincronización
    expect(JSON.stringify([complementPair(VOICE_KEY, WHATSAPP_KEY), complementPair(RECEPTION_KEY, WHATSAPP_KEY)])).not.toMatch(/omnicanal|memoria compartida|sincroniz/i);
  });
  it("el botón depende del estado real y solo navega (nunca contrata)", () => {
    const a = (state: string, openPath: string | null = null) => complementAction({ key: RECEPTION_KEY, state, openPath });
    expect(a("available")).toMatchObject({ status: "not_contracted", label: "Descubrir módulo", href: "/admin/ampliar/connect-reception-ai" });
    expect(a("on_request").label).toBe("Descubrir módulo");
    expect(a("coming_soon").label).toBe("Descubrir módulo");
    expect(a("active", "/admin/atencion-comercial/recepcionista")).toMatchObject({ status: "contracted", label: "Abrir módulo", href: "/admin/atencion-comercial/recepcionista" });
    expect(a("pending_setup")).toMatchObject({ status: "pending_setup", label: "Completar configuración", href: COMMS_IDENTITY[RECEPTION_KEY].setupPath });
    // Un producto que ya tiene o que se está activando no se ofrece contratar otra vez
    for (const s of ["active", "pending_setup", "activating", "incident"]) expect(a(s).label, s).not.toBe("Descubrir módulo");
    // Enlaces relativos al propio panel: ningún dominio fijo
    for (const s of ["available", "active", "pending_setup", "activating", "incident"]) expect(a(s).href ?? "").not.toMatch(/^https?:/);
  });
  it("identidad: tres productos, capacidades y rutas distintas", () => {
    const caps = COMMS_KEYS.flatMap((k) => COMMS_IDENTITY[k].grants);
    expect(new Set(caps).size).toBe(3);
    expect(COMMS_IDENTITY[VOICE_KEY].internalNames).toContain("Elephant Phone");
    expect(COMMS_IDENTITY[RECEPTION_KEY].alsoOpenedBy).toContain("voice-ai");
    expect(COMMS_KEYS.map((k) => COMMS_IDENTITY[k].route)).toEqual(["/admin/ampliar/connect-voice", "/admin/ampliar/connect-reception-ai", "/admin/ampliar/connect-whatsapp-ai"]);
  });
});

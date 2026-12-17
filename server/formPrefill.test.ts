/**
 * CAP-07 — precarga de formularios desde la URL: lista de parámetros permitidos. Solo lectura de una cadena de consulta con datos
 * ficticios; no hay formulario, red ni envío. Los enlaces de ejemplo reproducen los patrones de la web actual (inventario 16/12).
 */
import { describe, it, expect } from "vitest";
import { readPrefill, PREFILL_FORBIDDEN, type PrefillSpec } from "../shared/formPrefill";

const spec: PrefillSpec = {
  selects: {
    sector: ["Alojamiento", "Restauración", "Escuela de esquí o alquiler de material", "Otro"],
    plan: ["essential", "business", "enterprise"],
    periodo: ["month", "year"],
  },
  catalog: new Set(["connect-ai", "connect-voice", "hotel-net-complete", "life-net", "connect-pack-ai", "connect-pack-finance"]),
  names: { "connect-ai": "Elephant IA", "hotel-net-complete": "Hotel Net completo", "life-net": "Life Net" },
  reasons: { proposal: "Solicitud de propuesta", assisted_contract: "Contratación con implantación asistida" },
};

describe("precarga por URL (CAP-07): enlaces reales de la web actual", () => {
  it("/contacto?tipo=extension&ext=connect-ai&motivo=proposal (74 enlaces)", () => {
    const r = readPrefill("?tipo=extension&ext=connect-ai&motivo=proposal", spec);
    expect(r.context).toMatchObject({ kind: "extension", ext: "connect-ai" });
    expect(r.message).toBe("Solicitud de propuesta: Elephant IA\n");
    expect(r.ignored).toEqual([]);
  });
  it("/contacto?tipo=modulo&modulo=hotel-net-complete&motivo=assisted_contract (22)", () => {
    const r = readPrefill("tipo=modulo&modulo=hotel-net-complete&motivo=assisted_contract", spec);
    expect(r.context).toMatchObject({ kind: "modulo", modulo: "hotel-net-complete" });
    expect(r.message).toBe("Contratación con implantación asistida: Hotel Net completo\n");
  });
  it("/contacto?tipo=modulo&modulo=life-net&aviso=1 (4): frase de aviso", () => {
    expect(readPrefill("?tipo=modulo&modulo=life-net&aviso=1", spec).message).toBe("Quiero que me aviséis cuando esté disponible: Life Net\n");
  });
  it("/contacto?asunto=Entorno dedicado (4): texto libre al mensaje", () => {
    expect(readPrefill("?asunto=Entorno%20dedicado", spec).message).toBe("Me interesa: Entorno dedicado\n");
  });
  it("/configurador?plan=essential&items=connect-pack-ai,connect-pack-finance (58) y /prueba-gratuita?plan=essential (11)", () => {
    const r = readPrefill("?plan=essential&items=connect-pack-ai,connect-pack-finance", spec);
    expect(r.values).toEqual({ plan: "essential" });
    expect(r.context.items).toEqual(["connect-pack-ai", "connect-pack-finance"]);
    expect(readPrefill("?plan=essential", spec).values.plan).toBe("essential");
  });
  it("/contratacion?plan=enterprise&motivo=proposal (7) y ?solicitud=presupuesto (1)", () => {
    expect(readPrefill("?plan=enterprise&motivo=proposal", spec).values.plan).toBe("enterprise");
    const q = readPrefill("?solicitud=presupuesto", spec);
    expect(q.context.quote).toBe(true);
    expect(q.message).toBe("Solicito un presupuesto para esta configuración. ");
  });
});

describe("precarga por URL: lo que NO se acepta", () => {
  it("datos personales, consentimientos, trampa y claves desconocidas se ignoran y se listan; los utm no son precarga", () => {
    const qs = new URLSearchParams({ email: "ficticio@example.test", nombre: "Persona Ficticia", telefono: "600000000", empresa: "Ficticia SL", privacidad: "1", comerciales: "1", website: "x", token: "t", raro: "1", utm_source: "boletin" });
    const r = readPrefill(qs, spec);
    expect(r.values).toEqual({});
    expect(r.message).toBeUndefined();
    expect(r.ignored.sort()).toEqual(["comerciales", "email", "empresa", "nombre", "privacidad", "raro", "telefono", "token", "website"]);
    for (const k of ["email", "nombre", "telefono", "empresa", "privacidad", "comerciales", "website", "token"]) expect(PREFILL_FORBIDDEN as readonly string[]).toContain(k);
  });
  it("valores fuera de la lista cerrada se descartan: plan, periodo, sector, tipo, claves del catálogo, motivo", () => {
    const r = readPrefill("?plan=gratis&periodo=semana&sector=Minería&tipo=otro&ext=no-existe&modulo=../x&motivo=hack&items=zzz,connect-ai", spec);
    expect(r.values).toEqual({});
    expect(r.context).toEqual({ items: ["connect-ai"] });
    expect(r.ignored.sort()).toEqual(["ext", "modulo", "motivo", "periodo", "plan", "sector", "tipo"]);
  });
  it("motivo no cuela claves heredadas del objeto (__proto__, constructor, toString)", () => {
    for (const m of ["__proto__", "constructor", "toString", "hasOwnProperty"]) expect(readPrefill(`?motivo=${m}&asunto=x`, spec).message).toBe("Me interesa: x\n");
  });
  it("asunto: etiquetas y saltos de línea fuera, 120 caracteres como máximo; solo texto", () => {
    const r = readPrefill("?asunto=" + encodeURIComponent("<img src=x onerror=alert(1)>Entorno\r\n dedicado " + "z".repeat(200)), spec);
    expect(r.message).not.toMatch(/[<>\r]/);
    expect(r.message!.length).toBeLessThanOrEqual("Me interesa: ".length + 120 + 1);
    expect(r.message!.startsWith("Me interesa: Entorno dedicado")).toBe(true);
    expect(readPrefill("?asunto=%3Cb%3E%3C%2Fb%3E", spec).ignored).toContain("asunto");
  });
  it("sector: sin mayúsculas ni tildes y por prefijo; plan exacto", () => {
    expect(readPrefill("?sector=restauracion", spec).values.sector).toBe("Restauración");
    expect(readPrefill("?sector=escuela%20de%20esqui", spec).values.sector).toBe("Escuela de esquí o alquiler de material");
    expect(readPrefill("?plan=ESSENTIAL", spec).values.plan).toBe("essential");
    expect(readPrefill("?plan=ess", spec).values.plan).toBeUndefined();
  });
  it("cantidades: enteros dentro de rango; negativos, decimales y notación científica se descartan", () => {
    expect(readPrefill("?usuarios=25&sedes=3&almacenamiento=500", spec).context).toMatchObject({ users: 25, sites: 3, storageGb: 500 });
    const r = readPrefill("?usuarios=-1&sedes=2.5&almacenamiento=1e9", spec);
    expect(r.context).toEqual({ items: [] });
    expect(r.ignored.sort()).toEqual(["almacenamiento", "sedes", "usuarios"]);
  });
  it("items: sin duplicados y máximo 20", () => {
    const big = new Set(Array.from({ length: 30 }, (_, i) => `k${i}`));
    expect(readPrefill("?items=" + Array.from(big).join(","), { catalog: big }).context.items).toHaveLength(20);
    expect(readPrefill("?items=connect-ai,connect-ai", spec).context.items).toEqual(["connect-ai"]);
  });
  it("con el mensaje ya escrito no se compone ninguno", () => {
    expect(readPrefill("?asunto=Hola", { ...spec, messageEmpty: false }).message).toBeUndefined();
  });
  it("sin parámetros o sin configuración no precarga nada ni falla", () => {
    expect(readPrefill("", spec)).toEqual({ values: {}, context: { items: [] }, ignored: [] });
    expect(readPrefill("?plan=essential").values).toEqual({});
  });
});

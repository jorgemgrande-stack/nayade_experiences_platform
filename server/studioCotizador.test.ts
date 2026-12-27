/**
 * CAP-09 · bloque «Cotizador» de Studio: normalización de las opciones, estado de la URL, importes, fuente de datos del cliente
 * y garantías de la vista (sin colores fijos ni `truncate`, sin importes escritos). Catálogo SINTÉTICO.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { BLOCK_TYPES, createBlock } from "../shared/pageBlocks";
import { moduleDef } from "../shared/studio/modules";
import { blocksToHtml, normalizeBlocks } from "./_core/pageBlocks";
import { QUOTE_DEFAULT_NOTICE, formatQuoteMoney, formatQuoteTaxRate, mergeQuoteSearch, normalizeDefaultPlan, normalizeVisibleKeys } from "../shared/studio/quoteBlock";
import { parseQuoteState } from "../shared/studio/quoteUrlState";
import { computeQuote } from "../shared/studio/quoteEngine";
import { projectQuoteCatalog } from "./dataSources/quoteCatalogProjection";
import { synthSite } from "./dataSources/quoteCatalog.fixture";
import { fetchQuoteCatalog } from "../client/src/lib/quoteCatalogSource";

const one = (data: Record<string, unknown>) => normalizeBlocks([{ id: "q1", type: "quote", data }])[0] as any;
const read = (rel: string) => fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8").replace(/\r\n/g, "\n");

describe("bloque quote: registro y normalización", () => {
  it("está registrado, con módulo y valores de serie, y sobrevive a guardar y volver a guardar", () => {
    expect(BLOCK_TYPES).toContain("quote");
    expect(moduleDef("quote")).toBeTruthy();
    const saved = one(createBlock("quote").data as Record<string, unknown>);
    expect(saved.data).toMatchObject({ defaultPlan: "essential", visibleKeys: "", notice: QUOTE_DEFAULT_NOTICE, requestLabel: "Solicitar presupuesto", contractLabel: "Contratar" });
    expect(one(saved.data).data).toEqual(saved.data);
    expect(blocksToHtml([saved])).toContain("Nada se contrata automáticamente");
  });
  it("bordes: claves no válidas fuera, sin repetidos, tope de 100, mensaje fijo nunca vacío", () => {
    expect(normalizeVisibleKeys("Hotel-Net-PMS, hotel-net-pms\n mal$clave ; connect-tax")).toBe("hotel-net-pms\nconnect-tax");
    expect(normalizeVisibleKeys(42)).toBe("");
    expect(normalizeVisibleKeys(Array.from({ length: 150 }, (_, i) => `k${i}`).join("\n")).split("\n")).toHaveLength(100);
    expect(normalizeDefaultPlan("../x")).toBe("");
    expect(normalizeDefaultPlan(" Business ")).toBe("business");
    const d = one({ defaultPlan: "<script>", visibleKeys: "a b <b>", notice: "   ", requestLabel: "", contractLabel: "  " }).data;
    expect(d).toMatchObject({ defaultPlan: "", visibleKeys: "a\nb", notice: QUOTE_DEFAULT_NOTICE, requestLabel: "Solicitar presupuesto", contractLabel: "Contratar" });
  });
  it("el texto editado se conserva y no se interpreta como HTML", () => {
    const saved = one({ notice: "<img src=x onerror=alert(1)> Confirmamos por escrito" });
    expect(blocksToHtml([saved])).not.toContain("<img src=x");
  });
});

describe("estado en la dirección", () => {
  it("conserva los demás parámetros, sustituye los propios y se puede volver a leer", () => {
    const s = mergeQuoteSearch("?utm_source=a&plan=old&items=x", { plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 3 }], users: 20 });
    const q = new URLSearchParams(s);
    expect(q.get("utm_source")).toBe("a");
    expect(q.get("plan")).toBe("business");
    expect(parseQuoteState(s).input).toEqual({ plan: "business", interval: "year", items: [{ key: "hotel-net-pms", quantity: 3 }], users: 20 });
  });
  it("lo que no se entiende se descarta en lugar de interpretarse a medias", () => {
    const r = parseQuoteState("?plan=%3Cx%3E&interval=semana&users=-5&items=BAD!!,ok:0,fine:2");
    expect(r.input).toEqual({ plan: "essential", interval: "month", items: [{ key: "fine", quantity: 2 }] });
    expect(r.ignored).toEqual(expect.arrayContaining(["plan", "interval", "users", "items"]));
  });
});

describe("importes", () => {
  it("sin importe o sin moneda no se inventa nada", () => {
    expect(formatQuoteMoney(null, "EUR")).toBeNull();
    expect(formatQuoteMoney(2900, null)).toBeNull();
    expect(formatQuoteMoney(2900, "euro")).toBeNull();
    expect(formatQuoteMoney(Number.NaN, "EUR")).toBeNull();
    expect(formatQuoteMoney(2900, "EUR", "es")?.replace(/\s/g, " ")).toBe("29,00 €");
    expect(formatQuoteTaxRate(2100, "es")).toBe("21 %");
  });
});

describe("fuente de datos del navegador", () => {
  const site = projectQuoteCatalog(synthSite());
  const res = (body: unknown, ok = true) => (async () => ({ ok, json: async () => body }) as Response) as unknown as typeof fetch;
  it("catálogo válido: lista y la cotización coincide con la del motor", async () => {
    const s = await fetchQuoteCatalog(res({ state: "available", version: site.version, items: site.items }));
    expect(s.status).toBe("ready");
    if (s.status === "ready") expect(computeQuote(s.catalog, { plan: "essential", interval: "month" }).totals?.monthlyCents).toBe(2900);
  });
  it.each([
    ["unavailable", { state: "unavailable" }, true], ["forma rara", { state: "available", version: "", items: [] }, true], ["error HTTP", { state: "available" }, false], ["nulo", null, true],
  ])("%s: no disponible", async (_n, body, ok) => {
    expect((await fetchQuoteCatalog(res(body, ok))).status).toBe("unavailable");
  });
  it("red caída o tiempo agotado: no disponible; la petición va sin credenciales ni caché", async () => {
    expect((await fetchQuoteCatalog((async () => { throw new Error("red"); }) as unknown as typeof fetch)).status).toBe("unavailable");
    let init: RequestInit | undefined;
    const slow = (async (_u: unknown, i?: RequestInit) => { init = i; return new Promise((_ok, no) => i?.signal?.addEventListener("abort", () => no(new Error("abort")))); }) as unknown as typeof fetch;
    expect((await fetchQuoteCatalog(slow, 20)).status).toBe("unavailable");
    expect(init).toMatchObject({ credentials: "omit", cache: "no-store" });
  });
});

describe("la vista no escribe importes ni usa colores fijos", () => {
  const src = read("client/src/components/site/QuoteCalculator.tsx");
  it("sin `truncate`, sin colores fijos y sin importes literales", () => {
    expect(src).not.toMatch(/\btruncate\b/);
    expect(src).not.toMatch(/\b(?:bg|text|border|ring)-(?:red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose)-\d{2,3}\b|-\[#[0-9a-fA-F]{3,8}\]/);
    expect(src).not.toMatch(/\d+[.,]\d{2}\s?€/);
    expect(src).toContain("aria-live=\"polite\"");
  });
  it("la ruta de contratación solo sale del motor y no hay envíos ni mutaciones", () => {
    expect(src).not.toMatch(/\/contratacion/);
    expect(src).not.toMatch(/trpc|fetch\(|method:\s*"POST"/);
  });
});

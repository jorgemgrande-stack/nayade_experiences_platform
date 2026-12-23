/**
 * Bloque «Aportación voluntaria» del Studio y sus utilidades de importe: está registrado y editable, nace con los textos de
 * la dirección, no preselecciona ningún importe y no permite pagar sin validar en servidor.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createBlock, BLOCK_TYPES } from "../shared/pageBlocks";
import { moduleDef, LIBRARY_ELEMENTS } from "../shared/studio/modules";
import { normalizeBlocks } from "./_core/pageBlocks";
import { formatAmount, parseAmountToCents, parseSuggestedAmounts } from "../shared/contributionAmounts";
import { PUBLIC_TRPC_ROUTES } from "./authGuard";

describe("bloque contribution", () => {
  it("está registrado como módulo, con todos los textos editables, y aparece en la biblioteca", () => {
    expect(BLOCK_TYPES).toContain("contribution");
    const def = moduleDef("contribution")!;
    for (const k of ["title", "subtitle", "body", "signature", "imageUrl", "ctaLabel", "amounts", "otherLabel", "nameLabel", "emailLabel", "messageLabel", "payLabel", "note", "cancelledMessage", "errorMessage", "unavailableMessage"]) {
      expect(def.fields.some((f) => f.key === k), k).toBe(true);
    }
    expect(LIBRARY_ELEMENTS.some((c) => c.types.includes("contribution"))).toBe(true);
  });
  it("nace con textos neutros y reutilizables (sin ninguna referencia personal ni de cliente), los importes 20/50/100/150 y sin importe elegido", () => {
    const d = createBlock("contribution").data as Record<string, string>;
    expect(d.title).toBe("Gracias por tu apoyo");
    expect(JSON.stringify(d)).not.toMatch(/indira|quantum|soul ?rise|corazón/i);
    expect(d.imageUrl).toBe("");
    expect(d.ctaLabel).toBe("Quiero realizar una aportación");
    expect(d.payLabel).toBe("Aportar {amount}");
    expect(parseSuggestedAmounts(d.amounts)).toEqual([2000, 5000, 10000, 15000]);
    expect(d.note).not.toMatch(/benéfic|deducib|desgrav/i);
  });
  it("el contenido sobrevive al saneado del servidor (no se descarta el tipo)", () => {
    const b = normalizeBlocks([createBlock("contribution")]);
    expect(b).toHaveLength(1);
    expect(b[0].type).toBe("contribution");
    expect((b[0].data as { title: string }).title).toBe("Gracias por tu apoyo");
  });
  it("el formulario no preselecciona ningún importe, valida y usa el pago alojado de Stripe vía tRPC", () => {
    const src = readFileSync("client/src/components/site/ContributionForm.tsx", "utf8");
    expect(src).toContain("useState<number | null>(null)");
    expect(src).toContain("trpc.public.contributionStart.useMutation()");
    expect(src).not.toMatch(/\bfetch\(/);
    expect(src).toContain("if (preview || busy) return;");
  });
  it("las dos rutas públicas están en la lista de rutas sin sesión", () => {
    expect(PUBLIC_TRPC_ROUTES.has("public.contributionStart")).toBe(true);
    expect(PUBLIC_TRPC_ROUTES.has("public.contributionAvailable")).toBe(true);
  });
});

describe("importes de las aportaciones", () => {
  it("entiende «75», «12,50», «12.5», «1.250,5» y «1,250.00»; rechaza texto y más de dos decimales", () => {
    expect(parseAmountToCents("75")).toBe(7500);
    expect(parseAmountToCents("12,50")).toBe(1250);
    expect(parseAmountToCents("12.5")).toBe(1250);
    expect(parseAmountToCents("1.250,5")).toBe(125050);
    expect(parseAmountToCents("1,250.00")).toBe(125000);
    expect(parseAmountToCents("75 €")).toBe(7500);
    for (const bad of ["", "abc", "12,345", "-5", "1e3", "--"]) expect(parseAmountToCents(bad), bad).toBeNull();
  });
  it("la fotografía tiene punto focal editable y no activa la cabecera transparente", () => {
    const def = moduleDef("contribution")!;
    expect(def.fields.some((f) => f.key === "focusX")).toBe(true);
    expect(def.fields.some((f) => f.key === "focusY")).toBe(true);
    const view = readFileSync(new URL("../client/src/components/site/PageBlocksView.tsx", import.meta.url), "utf8");
    const i = view.indexOf("function ContributionBlock");
    const body = view.slice(i, view.indexOf("function NewsletterBlock"));
    expect(body).toContain("data-solid-header");
    expect(body).toContain("objectPosition");
  });
  it("importes españoles y alemanes: lo ambiguo se rechaza y nada se interpreta distinto en el navegador y en el servidor", () => {
    const ok: Array<[string, number]> = [["75", 7500], ["75 €", 7500], ["12,50", 1250], ["12.5", 1250], ["12,5", 1250], ["1.250", 125000], ["1.250,50", 125050], ["1,250.50", 125050], ["0,50", 50]];
    for (const [raw, cents] of ok) expect(parseAmountToCents(raw), raw).toBe(cents);
    for (const bad of ["12,345", "1,250", "1.234,567", "1,23,4", "1.2.3", "12,", ",5", "1 2 3 4,5,6", "9,99,", "1e3", "٣٠"]) expect(parseAmountToCents(bad), bad).toBeNull();
    // Ida y vuelta: lo que se muestra en el botón («75 €» / «75 €») es exactamente lo que se envía (céntimos enteros)
    for (const [, cents] of ok) {
      expect(parseAmountToCents(formatAmount(cents, "es"))).toBe(cents);
      expect(parseAmountToCents(formatAmount(cents, "de"))).toBe(cents);
    }
    // El servidor NO interpreta texto: solo recibe céntimos enteros dentro de los límites, y vuelve a validar
    const router = readFileSync("server/routers/contributions.ts", "utf8");
    expect(router).toContain("amountCents: z.number().int().min(CONTRIBUTION_MIN_CENTS).max(CONTRIBUTION_MAX_CENTS)");
    expect(readFileSync("server/paymentsConnect/contributionApi.ts", "utf8")).toContain("Number.isInteger(input.amountCents)");
    // El formulario muestra y envía el mismo valor
    const form = readFileSync("client/src/components/site/ContributionForm.tsx", "utf8");
    expect(form).toContain("formatAmount(cents!, lang)");
    expect(form).toContain("amountCents: cents!");
  });
  it("da formato en alemán y en español", () => {
    expect(formatAmount(7500, "es").replace(/\s/g, " ")).toBe("75 €");
    expect(formatAmount(7550, "de").replace(/\s/g, " ")).toBe("75,50 €");
  });
});

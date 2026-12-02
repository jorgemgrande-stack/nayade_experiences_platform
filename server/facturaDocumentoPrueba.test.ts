/**
 * Marca «DOCUMENTO DE PRUEBA · SIN VALIDEZ FISCAL» en las facturas de la empresa (fila 83 de la auditoría): con la
 * facturación en modo de pruebas (entorno que no es production, o cobro con la conexión de pruebas de Stripe Connect)
 * el HTML y el PDF (que sale de ese HTML) llevan banda, marca de agua y nota al pie; en modo real nada cambia.
 * Numeración e importes idénticos en ambos casos. Sin base de datos.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

/** Consultas del `pool` legado: por defecto ninguna fila; `checkoutHit` simula un cobro de prueba de Stripe Connect. */
const state = { checkoutHit: false, queries: [] as string[] };
vi.mock("./_core/legacyDb", () => ({
  legacyPool: () => ({
    query: async (sql: string) => {
      state.queries.push(sql);
      return [sql.includes("payment_checkouts") && state.checkoutHit ? [{ hit: 1 }] : []];
    },
  }),
  legacyDb: () => ({ select: () => ({ from: () => ({ where: async () => [{ key: "legalCompanyName", value: "Talleres Prueba SL" }, { key: "legalCompanyCif", value: "B12345674" }] }) }) }),
}));

const { buildInvoiceHtml, isTestDocument, toIssuerSnapshot } = await import("./invoiceHtml");
const { TEST_DOCUMENT_LEGEND, testBillingEnvironment } = await import("./documents/testDocument");

const LEGEND = "DOCUMENTO DE PRUEBA · SIN VALIDEZ FISCAL";
const snap = toIssuerSnapshot({ name: "Talleres Prueba SL", cif: "B12345674", address: "Calle Nueva 1", city: "Madrid", zip: "28001", province: "", email: "", phone: "", iban: "" });
const invoice = {
  invoiceNumber: "FAC-2026-0001",
  clientName: "Cliente TEST Certificación",
  clientEmail: "certificacion.test@example.com",
  itemsJson: [{ description: "TEST · Certificación Stripe (no real)", quantity: 1, unitPrice: 1, total: 1, taxRate: 21 }],
  subtotal: "0.83",
  taxRate: "21",
  taxAmount: "0.17",
  total: "1.00",
  taxBreakdown: [{ rate: 21, base: 0.83, amount: 0.17 }],
  issuedAt: new Date("2026-11-26T10:00:00Z"),
  issuerSnapshot: snap,
  invoiceType: "factura" as const,
};
const AMOUNTS = ["FAC-2026-0001", "0,83 €", "0,17 €", "1,00 €", "Base imponible IVA 21%"];

afterEach(() => {
  vi.unstubAllEnvs();
  state.checkoutHit = false;
  state.queries = [];
});

describe("¿facturación en modo de pruebas?", () => {
  it("entorno: cualquier despliegue que no es production; sin la variable (local, CI) no", () => {
    expect(testBillingEnvironment({ RAILWAY_ENVIRONMENT_NAME: "live" })).toBe(true);
    expect(testBillingEnvironment({ RAILWAY_ENVIRONMENT_NAME: "Production" })).toBe(false);
    expect(testBillingEnvironment({ RAILWAY_ENVIRONMENT_NAME: "" })).toBe(false);
    expect(testBillingEnvironment({})).toBe(false);
    expect(TEST_DOCUMENT_LEGEND).toBe(LEGEND);
  });

  it("documento: lo indicado manda; si no, el entorno; si no, un cobro con la conexión de pruebas de Stripe Connect", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    expect(await isTestDocument({ invoiceNumber: "FAC-1", testDocument: true })).toBe(true);
    expect(await isTestDocument({ invoiceNumber: "FAC-1", testDocument: false })).toBe(false);
    expect(await isTestDocument({ invoiceNumber: "FAC-1" })).toBe(false);
    state.checkoutHit = true;
    expect(await isTestDocument({ invoiceNumber: "FAC-1" })).toBe(true);
    expect(state.queries.find((q) => q.includes("payment_checkouts"))).toMatch(/c\.mode = 'test' AND c\.status = 'paid'/);
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "live");
    state.checkoutHit = false;
    expect(await isTestDocument({ invoiceNumber: "FAC-1" })).toBe(true);
  });

  it("sin tabla de cobros (instalación sin Stripe Connect) o sin poder leerla: no es de prueba", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    vi.doMock("./_core/legacyDb", () => ({ legacyPool: () => ({}), legacyDb: () => ({}) }));
    expect(await isTestDocument({ invoiceNumber: "FAC-1" })).toBe(false);
  });
});

describe("marca de prueba en la factura de la empresa", () => {
  it("modo real (production): sin ninguna marca, numeración e importes de siempre", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    const html = await buildInvoiceHtml(invoice);
    expect(html).not.toContain("DOCUMENTO DE PRUEBA");
    expect(html).not.toContain("test-band");
    expect(html).not.toContain("test-watermark");
    for (const s of AMOUNTS) expect(html).toContain(s);
  });

  it("entorno de pruebas (live): banda bajo la cabecera, marca de agua en cada página y nota al pie; lo demás igual", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "live");
    const html = await buildInvoiceHtml(invoice);
    expect(html).toContain(`<div class="test-band">${LEGEND}</div>`);
    expect(html).toContain(`<div class="test-watermark" aria-hidden="true">${LEGEND}</div>`);
    expect(html).toMatch(/\.test-watermark \{ position: fixed;/);
    expect(html).toContain("print-color-adjust: exact");
    expect(html).toMatch(/<p class="test-note">DOCUMENTO DE PRUEBA · SIN VALIDEZ FISCAL\. Emitido con la facturación en modo de pruebas/);
    // La banda va justo después de la cabecera del documento (número y fecha)
    expect(html.indexOf('class="doc-type-band"')).toBeLessThan(html.indexOf('class="test-band"'));
    expect(html.indexOf('class="test-band"')).toBeLessThan(html.indexOf('class="body-content"'));
    for (const s of AMOUNTS) expect(html).toContain(s);
    // Quitando la marca, el documento es el mismo que en modo real
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    const real = await buildInvoiceHtml(invoice);
    const stripped = html
      .replace(/ {2}body \{ -webkit-print-color-adjust[\s\S]*?\.test-note \{[^\n]*\n/, "")
      .replace(/ {2}<div class="test-watermark"[^\n]*\n/, "")
      .replace(/ {2}<div class="test-band"[^\n]*\n/, "")
      .replace(/\n {4}<p class="test-note">[^\n]*/, "");
    expect(stripped).toBe(real);
  });

  it("cobro con la conexión de pruebas de Stripe Connect: marcada también en production", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    state.checkoutHit = true;
    expect(await buildInvoiceHtml(invoice)).toContain(`<div class="test-band">${LEGEND}</div>`);
  });

  it("también en la presentación de antes (factura sin copia del emisor) y en la rectificativa", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "live");
    const legacy = await buildInvoiceHtml({ ...invoice, issuerSnapshot: null, issuedAt: new Date("2026-01-10T10:00:00Z") });
    expect(legacy).toContain(`<div class="test-band">${LEGEND}</div>`);
    const credit = await buildInvoiceHtml({ ...invoice, invoiceNumber: "ABO-2026-0001", invoiceType: "abono", creditNoteReason: "Anulación", rectifies: { invoiceNumber: "FAC-2026-0001", issuedAt: "2026-11-26T10:00:00Z" } });
    expect(credit).toContain("Factura rectificativa");
    expect(credit).toContain(`<div class="test-band">${LEGEND}</div>`);
  });

  it("indicado al pintar: `testDocument` manda sobre el entorno", async () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "live");
    expect(await buildInvoiceHtml({ ...invoice, testDocument: false })).not.toContain("DOCUMENTO DE PRUEBA");
    vi.stubEnv("RAILWAY_ENVIRONMENT_NAME", "production");
    expect(await buildInvoiceHtml({ ...invoice, testDocument: true })).toContain("DOCUMENTO DE PRUEBA");
  });
});

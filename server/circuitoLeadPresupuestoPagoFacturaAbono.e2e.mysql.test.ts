/**
 * Recorrido comercial completo lead → presupuesto → pago → factura → abono con la aplicación REAL sobre MySQL
 * (opt-in, REGISTRY_TEST_DATABASE_URL), por la misma API tRPC/HTTP que usa el panel. Es la prueba de integración
 * que sustituye al E2E de navegador (fila 6 del registro de cumplimiento): corre en la suite MySQL en serie del CI
 * (`vitest run mysql`) sin navegador, sin servidor extra y sin trabajos nuevos.
 *
 * Datos 100 % sintéticos (dominios .example, empresas sintéticas nuevas A y B creadas y borradas por el banco de
 * pruebas). Ninguna llamada a pasarelas reales: Redsys en entorno de PRUEBAS y la notificación del pago se firma
 * aquí con la clave sintética (3DES + HMAC-SHA256, igual que la pasarela); el correo va al doble del banco.
 *
 *   1. lead         formulario público de contacto → oportunidad «nuevo» en el CRM de A (B no la ve)
 *   2. presupuesto  el agente convierte el lead (IVA mixto + descuento) → borrador, lead «en_proceso»; envío → enlace
 *   3. pago         el cliente paga por el enlace (importe de la pasarela = total) → notificación firmada
 *                   → presupuesto «aceptado» con fecha de pago; notificación repetida: sin duplicar
 *   4. factura      una sola factura por lo cobrado, IVA por tipo que cuadra, vinculada al presupuesto y al cliente
 *   5. abono        parcial por línea y después el resto: importes negativos, correlativos, sin pasar de lo cobrado;
 *                   la factura queda «abonada»; un tercer abono se rechaza
 *   6. aislamiento  la empresa B no ve el lead, el presupuesto ni la factura
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:ci_only@127.0.0.1:3306/registry_test \
 *     pnpm vitest run server/circuitoLeadPresupuestoPagoFacturaAbono.e2e.mysql.test.ts
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "node:crypto";
import { startEssentialApp, data, errCode, type EssentialApp, type Res } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
vi.setConfig({ testTimeout: 60_000 });
const KEY_A = crypto.randomBytes(24).toString("base64");
const TAG = Date.now().toString(36);
const EMAIL = `cliente.${TAG}@circuito-lpfa.example`;

/** Notificación de la pasarela firmada como lo haría Redsys (3DES del pedido + HMAC-SHA256). */
function signed(key: string, d: Record<string, string>) {
  const params = Buffer.from(JSON.stringify(d)).toString("base64");
  const k = Buffer.from(key, "base64").subarray(0, 24);
  const padded = Buffer.alloc(Math.ceil(Buffer.byteLength(d.Ds_Order) / 8) * 8, 0);
  Buffer.from(d.Ds_Order).copy(padded);
  const c = crypto.createCipheriv("des-ede3-cbc", k, Buffer.alloc(8, 0));
  c.setAutoPadding(false);
  const derived = Buffer.concat([c.update(padded), c.final()]);
  const sig = crypto.createHmac("sha256", derived).update(params).digest("base64");
  return new URLSearchParams({ Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: sig }).toString();
}

async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 150));
    v = await fn();
  }
  return v;
}

const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);
const r2 = (n: number) => Math.round(n * 100) / 100;

describe.skipIf(!URL_)("lead → presupuesto → pago → factura → abono (aplicación real, empresa sintética)", () => {
  let ess: EssentialApp;
  let admA = "";
  let agA = "";
  let agB = "";
  let leadId = 0;
  let quoteId = 0;
  let token = "";
  let order = "";
  let invoiceId = 0;
  let invoiceNumber = "";
  const creditNotes: Array<{ id: number; number: string }> = [];

  const ok = (r: Res, what: string) => {
    if (r.status !== 200) throw new Error(`${what}: HTTP ${r.status} ${r.text.slice(0, 500)}`);
    return data(r);
  };
  const notify = (amount: number) =>
    ess.call("a", "POST", "/api/redsys/notification", {
      raw: signed(KEY_A, { Ds_Order: order, Ds_Response: "0000", Ds_Amount: String(amount), Ds_AuthorisationCode: "123456" }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "lpfa");
    admA = await ess.login("a", "admin");
    agA = await ess.login("a", "agente");
    agB = await ess.login("b", "agente");
    await ess.markPaid("a");
    ok(await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY_A } }, admA), "pasarela de pruebas");
  }, 300_000);

  afterAll(async () => {
    await ess?.close();
  });

  it("1. lead: el formulario público de contacto crea la oportunidad en el CRM de A y B no la ve", async () => {
    ok(await ess.m("a", "public.submitLead", { name: "Cliente Circuito", email: EMAIL, phone: "600000010", message: "Asunto: Presupuesto\n\nNecesito un presupuesto", source: "web_contacto" }), "contacto");
    const list = ok(await ess.q("a", "crm.leads.list", { search: EMAIL }, agA), "oportunidades");
    const lead = list.rows.find((l: { email: string }) => l.email === EMAIL);
    expect(lead).toBeTruthy();
    leadId = Number(lead.id);
    const [row] = await ess.sql("a", "SELECT status, email FROM leads WHERE id = ?", [leadId]);
    expect([row.status, row.email]).toEqual(["nuevo", EMAIL]);
    expect(ok(await ess.q("b", "crm.leads.list", { search: EMAIL }, agB), "oportunidades B").rows.some((l: { email: string }) => l.email === EMAIL)).toBe(false);
  });

  it("2. presupuesto: se convierte el lead (IVA mixto con descuento) en borrador y se envía", async () => {
    // 121 € al 21 % + 110 € al 10 %, descuento 23,10 € → total 207,90 € (líneas con IVA incluido)
    const items = [
      { description: "Servicio general", quantity: 1, unitPrice: 121, total: 121, taxRate: 21 },
      { description: "Servicio reducido", quantity: 2, unitPrice: 55, total: 110, taxRate: 10 },
    ];
    const conv = ok(await ess.m("a", "crm.leads.convertToQuote", { leadId, title: "Presupuesto circuito", items, subtotal: 0, discount: 23.1, taxRate: 21, total: 207.9 }, agA), "convertir en presupuesto");
    expect(conv.success).toBe(true);
    quoteId = Number(conv.quoteId);
    const [q] = await ess.sql("a", "SELECT leadId, status, total, discount, paidAt FROM quotes WHERE id = ?", [quoteId]);
    expect([Number(q.leadId), q.status, Number(q.total), Number(q.discount), q.paidAt]).toEqual([leadId, "borrador", 207.9, 23.1, null]);
    expect((await ess.sql("a", "SELECT status FROM leads WHERE id = ?", [leadId]))[0].status).toBe("en_proceso");

    const sent = ok(await ess.m("a", "crm.quotes.send", { id: quoteId, origin: `https://${ess.host("a")}` }, agA), "enviar");
    token = String(sent.token ?? String(sent.acceptUrl).split("/").pop());
    expect(token.length).toBeGreaterThan(10);
    expect((await ess.sql("a", "SELECT status FROM quotes WHERE id = ?", [quoteId]))[0].status).toBe("enviado");
    // El cliente abre el enlace; otra empresa no lo resuelve
    expect(ok(await ess.q("a", "crm.quotes.getByToken", { token }), "ver presupuesto")).toMatchObject({ id: quoteId, isPaid: false });
    expect(errCode(await ess.q("b", "crm.quotes.getByToken", { token }))).toBe("NOT_FOUND");
  });

  it("3. pago: la pasarela cobra el total y la notificación firmada acepta el presupuesto (repetirla no duplica)", async () => {
    const pay = ok(await ess.m("a", "crm.quotes.payWithToken", { token, origin: `https://${ess.host("a")}` }), "pagar");
    expect(pay.redsysForm?.url ?? pay.url).toContain("sis-t.redsys.es"); // entorno de PRUEBAS
    const params = JSON.parse(Buffer.from(pay.redsysForm?.Ds_MerchantParameters ?? pay.redsysForm?.params?.Ds_MerchantParameters, "base64").toString());
    order = String(params.DS_MERCHANT_ORDER ?? params.Ds_Merchant_Order);
    expect(Number(params.DS_MERCHANT_AMOUNT ?? params.Ds_Merchant_Amount)).toBe(20790);
    // Una notificación con firma ajena se ignora: nada cambia
    const bad = await ess.call("a", "POST", "/api/redsys/notification", {
      raw: signed(crypto.randomBytes(24).toString("base64"), { Ds_Order: order, Ds_Response: "0000", Ds_Amount: "20790", Ds_AuthorisationCode: "123456" }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(bad.text).not.toBe("OK");
    expect((await ess.sql("a", "SELECT paidAt FROM quotes WHERE id = ?", [quoteId]))[0].paidAt).toBeNull();

    expect((await notify(20790)).text).toBe("OK");
    const [q] = await waitFor(() => ess.sql("a", "SELECT status, paidAt, invoiceNumber FROM quotes WHERE id = ?", [quoteId]), (r) => !!r[0]?.invoiceNumber);
    expect(q.status).toBe("aceptado");
    expect(q.paidAt).not.toBeNull();
    await notify(20790);
    expect(Number((await ess.sql("a", "SELECT COUNT(*) AS n FROM invoices WHERE quoteId = ?", [quoteId]))[0].n)).toBe(1);
    // El enlace ya pagado no se puede volver a cobrar
    expect(errCode(await ess.m("a", "crm.quotes.payWithToken", { token, origin: `https://${ess.host("a")}` }))).toBe("BAD_REQUEST");
  });

  it("4. factura: una sola, por lo cobrado, con el IVA por tipo cuadrado y ligada al presupuesto", async () => {
    const rows = await ess.sql("a", "SELECT id, invoiceNumber, invoiceType, status, subtotal, discount, taxAmount, taxBreakdown, total FROM invoices WHERE quoteId = ?", [quoteId]);
    expect(rows.length).toBe(1);
    const inv = rows[0];
    invoiceId = Number(inv.id);
    invoiceNumber = inv.invoiceNumber;
    expect(inv.invoiceType).toBe("factura");
    expect(invoiceNumber).toMatch(/^FAC-/);
    expect([Number(inv.subtotal), Number(inv.taxAmount), Number(inv.total), Number(inv.discount)]).toEqual([180, 27.9, 207.9, 23.1]);
    const bd = json(inv.taxBreakdown) as Array<{ rate: number; base: number; amount: number }>;
    expect(bd).toEqual([{ rate: 21, base: 90, amount: 18.9 }, { rate: 10, base: 90, amount: 9 }]);
    expect(r2(bd.reduce((s, b) => s + b.base + b.amount, 0))).toBe(207.9);
    // El presupuesto muestra su factura y el listado del CRM la incluye
    expect(ok(await ess.q("a", "crm.quotes.getByToken", { token }), "presupuesto pagado")).toMatchObject({ isPaid: true, invoiceNumber });
    const listed = ok(await ess.q("a", "crm.invoices.listAll", {}, agA), "facturas");
    expect(listed.total).toBe(1);
    const prev = await ess.call("a", "GET", `/api/invoices/preview?n=${encodeURIComponent(invoiceNumber)}`, { cookie: agA });
    expect(prev.status).toBe(200);
    expect(prev.text).toContain(invoiceNumber);
    expect(prev.text).toContain("207,90 €");
  });

  it("5. abono: parcial por línea y luego el resto; nunca más de lo cobrado; la factura queda abonada", async () => {
    const first = ok(await ess.m("a", "crm.invoices.createCreditNote", { invoiceId, reason: "Devolución del servicio reducido", lines: [{ itemIndex: 1 }] }, agA), "abono parcial");
    creditNotes.push({ id: Number(first.creditNoteId), number: String(first.creditNoteNumber) });
    const [a1] = await ess.sql("a", "SELECT invoiceType, total, creditNoteForId, taxBreakdown FROM invoices WHERE id = ?", [creditNotes[0].id]);
    expect([a1.invoiceType, Number(a1.total), Number(a1.creditNoteForId)]).toEqual(["abono", -99, invoiceId]);
    expect(json(a1.taxBreakdown)).toEqual([{ rate: 10, base: -90, amount: -9 }]);
    expect((await ess.sql("a", "SELECT status FROM invoices WHERE id = ?", [invoiceId]))[0].status).not.toBe("abonada");

    const rest = ok(await ess.m("a", "crm.invoices.createCreditNote", { invoiceId, reason: "Resto de la factura" }, agA), "abono del resto");
    creditNotes.push({ id: Number(rest.creditNoteId), number: String(rest.creditNoteNumber) });
    const [a2] = await ess.sql("a", "SELECT total, taxBreakdown FROM invoices WHERE id = ?", [creditNotes[1].id]);
    expect(Number(a2.total)).toBe(-108.9);
    expect(json(a2.taxBreakdown)).toEqual([{ rate: 21, base: -90, amount: -18.9 }]);
    // Numeración de abonos distinta y correlativa; suma exacta de lo facturado; factura original intacta salvo su estado
    expect(creditNotes[0].number).toMatch(/^ABO-/);
    expect(creditNotes[1].number).not.toBe(creditNotes[0].number);
    expect(Number((await ess.sql("a", "SELECT COALESCE(SUM(ABS(total)), 0) AS s FROM invoices WHERE creditNoteForId = ? AND invoiceType = 'abono'", [invoiceId]))[0].s)).toBe(207.9);
    const [orig] = await ess.sql("a", "SELECT status, total, invoiceNumber FROM invoices WHERE id = ?", [invoiceId]);
    expect([orig.status, Number(orig.total), orig.invoiceNumber]).toEqual(["abonada", 207.9, invoiceNumber]);
    // Una factura ya abonada del todo no admite otro abono
    const third = await ess.m("a", "crm.invoices.createCreditNote", { invoiceId, reason: "Intento de abono duplicado" }, agA);
    expect(third.status).not.toBe(200);
    expect(Number((await ess.sql("a", "SELECT COUNT(*) AS n FROM invoices WHERE creditNoteForId = ?", [invoiceId]))[0].n)).toBe(2);
  });

  it("6. aislamiento: la empresa B no ve el lead, el presupuesto ni la factura de A", async () => {
    expect(errCode(await ess.q("b", "crm.quotes.get", { id: quoteId }, agB))).toBe("NOT_FOUND");
    expect(Number((await ess.sql("b", "SELECT COUNT(*) AS n FROM invoices"))[0].n)).toBe(0);
    expect(Number((await ess.sql("b", "SELECT COUNT(*) AS n FROM leads WHERE email = ?", [EMAIL]))[0].n)).toBe(0);
    expect(ok(await ess.q("b", "crm.invoices.listAll", {}, agB), "facturas B").total).toBe(0);
  });
});

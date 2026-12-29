/**
 * Recuperación de pagos: efectos posteriores al cobro (libro de efectos) con la aplicación REAL sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL). Pasarela simulada (avisos firmados aquí), proveedor de correo falso y ninguna salida de red.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, type Co, type EssentialApp } from "./essentialApp.testkit";
import { splitStatements } from "../scripts/db/migrationLib";
import { LEASE_MS } from "./paymentRecovery/common";

const mode = vi.hoisted(() => ({ shop: false }));
vi.mock("./shopOrdersDb", async (original) => ({ ...(await original<typeof import("./shopOrdersDb")>()), isGenericShopOrder: async (rows: Array<{ quoteId?: number | null }>) => mode.shop && rows.every((r) => !r.quoteId) }));

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const KEY = Buffer.alloc(24, 7).toString("base64");
vi.setConfig({ testTimeout: 90_000 });

function sign(params: string, order: string): string {
  const block = Buffer.alloc(Math.ceil(order.length / 8) * 8, 0);
  Buffer.from(order, "utf8").copy(block);
  const cipher = crypto.createCipheriv("des-ede3-cbc", Buffer.from(KEY, "base64"), Buffer.alloc(8, 0));
  cipher.setAutoPadding(false);
  const derived = Buffer.concat([cipher.update(block), cipher.final()]);
  return crypto.createHmac("sha256", derived).update(params).digest("base64");
}

function notice(order: string, amount: number, auth = "111111") {
  const params = Buffer.from(JSON.stringify({
    Ds_Date: "28%2F12%2F2026", Ds_Hour: "10%3A00", Ds_Order: order, Ds_Amount: String(amount), Ds_Currency: "978",
    Ds_MerchantCode: "999008881", Ds_Terminal: "001", Ds_Response: "0000", Ds_TransactionType: "0", Ds_AuthorisationCode: auth,
  })).toString("base64");
  return { Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: sign(params, order) };
}

describe.skipIf(!URL_)("efectos posteriores al cobro (aplicación real, MySQL real)", () => {
  let ess: EssentialApp;
  let admin = "";
  let product = 0;
  let buyer = 0;
  const outbound: string[] = [];

  const post = (body: ReturnType<typeof notice>, co: Co = "a") =>
    ess.call(co, "POST", "/api/redsys/notification", { raw: new URLSearchParams(body).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const newOrder = async () => {
    const i = ++buyer;
    const email = `c${i}@comprador.example`;
    const r = await ess.m("a", "reservations.cartCheckout", { customerName: `Compradora ${i}`, customerEmail: email, customerPhone: "600 111 222", origin: `https://${ess.host("a")}`, items: [{ productId: product, bookingDate: "", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, total: data(r).totalAmountCents as number, email };
  };
  const q = (sql: string, args: unknown[] = []) => ess.sql("a", sql, args);
  const one = async (sql: string, args: unknown[] = []) => Number((await q(sql, args))[0].n);
  const effects = (subject: string) => q("SELECT effect_key, kind, status, last_error FROM post_payment_effects WHERE subject_id = ? ORDER BY id", [subject]);
  const mailsTo = (email: string) => ess.mails.filter((m) => m.to.some((t) => t.email === email));
  const reservation = async (mo: string) => (await q("SELECT id, status, invoiceId, amount_paid, confirmation_email_sent_at AS sentAt FROM reservations WHERE merchant_order = ?", [mo]))[0];
  const counts = async (mo: string) => {
    const r = await reservation(mo);
    return {
      invoices: await one("SELECT COUNT(*) AS n FROM invoices WHERE reservationId = ?", [r.id]),
      bookings: await one("SELECT COUNT(*) AS n FROM bookings WHERE reservationId = ?", [r.id]),
      transactions: await one("SELECT COUNT(*) AS n FROM transactions WHERE reservationId_tx = ?", [r.id]),
    };
  };
  const settled = async (subject: string) => {
    for (let i = 0; i < 300; i++) {
      const rows = await effects(subject);
      const notices = await q("SELECT status FROM payment_notifications WHERE merchant_order = ?", [subject]);
      if (rows.length && rows.every((r) => !["pending", "running"].includes(r.status)) && notices.every((r) => r.status !== "processing")) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`sin terminar: ${JSON.stringify(await effects(subject))}`);
  };
  /**
   * Espera a que no quede nadie trabajando. El aviso responde antes de terminar en segundo plano: adelantar el reloj
   * entonces robaría una reserva VIVA (en real no ocurre, el latido la renueva) y el efecto quedaría a la espera.
   */
  const idle = (subject: string) =>
    vi.waitFor(async () => {
      expect((await effects(subject)).filter((r) => r.status === "running")).toEqual([]);
      expect(await q("SELECT id FROM payment_notifications WHERE merchant_order = ? AND status = 'processing'", [subject])).toEqual([]);
    }, { timeout: 15_000 });
  const inTenant = async <T>(fn: () => Promise<T>, co: Co = "a") => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    return withTenantDb(ess.ids[co], fn);
  };
  const sweep = async (ahead = 0, co: Co = "a") => {
    const { runRecoverySweep } = await import("./paymentRecovery/sweepJob");
    const routes = await import("./redsysRoutes");
    return inTenant(() => runRecoverySweep({ processor: { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending }, now: () => Date.now() + ahead, batch: 100 }), co);
  };
  /** El proceso marca pagado y anota los efectos, y muere antes de ejecutar ninguno. */
  const payAndDie = async (mo: string, total: number) => {
    const { markPaidWithEffects } = await import("./paymentRecovery/handlers/orderPlan");
    const raw = JSON.stringify({ Ds_Order: mo, Ds_AuthorisationCode: "111111" });
    expect(await inTenant(() => markPaidWithEffects(mo, raw, "0000", total))).toBe(1);
  };
  const asRoot = async (sql: string) => {
    const [{ db }] = await q("SELECT DATABASE() AS db");
    const c = await mysql.createConnection({ uri: URL_!, database: db });
    try {
      await c.query(sql);
    } finally {
      await c.end();
    }
  };
  const failing = async (trigger: string, fn: () => Promise<void>) => {
    await asRoot(`CREATE TRIGGER fallo_provocado ${trigger} SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado por la prueba'; END IF; END`);
    try {
      await fn();
    } finally {
      await asRoot("DROP TRIGGER IF EXISTS fallo_provocado");
    }
  };

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "payfx");
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      outbound.push(String(input instanceof URL ? input.href : typeof input === "string" ? input : input.url));
      return real(input, init);
    }) as typeof fetch;
    admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "products.createCategory", { slug: "ropa", name: "Ropa" }, admin)).status).toBe(200);
    expect((await ess.m("a", "products.createLocation", { slug: "tienda", name: "Tienda" }, admin)).status).toBe(200);
    const [c] = await q("SELECT id FROM categories LIMIT 1");
    const [l] = await q("SELECT id FROM locations LIMIT 1");
    expect((await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "24.20", productType: "own" }, admin)).status).toBe(200);
    product = (await q("SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, admin)).status).toBe(200);
    const sql = fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8");
    for (const stmt of splitStatements(sql)) await asRoot(stmt);
  }, 300_000);
  afterAll(async () => {
    delete process.env.PAYMENT_RECOVERY_TENANTS;
    await ess?.close();
  });

  // Un fallo en el pedido de tienda no debe convertir en tienda los casos siguientes
  afterEach(() => {
    mode.shop = false;
  });

  let oldOrder = { mo: "", total: 0, email: "" };

  it("apagado: nada se anota; al encender, el aviso repetido de un cobro anterior no envía nada", async () => {
    oldOrder = await newOrder();
    await post(notice(oldOrder.mo, oldOrder.total));
    await vi.waitFor(async () => expect((await reservation(oldOrder.mo)).invoiceId).toBeTruthy(), { timeout: 10_000 });
    await vi.waitFor(() => expect(mailsTo(oldOrder.email).length).toBe(1), { timeout: 10_000 });
    process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
    await post(notice(oldOrder.mo, oldOrder.total));
    await new Promise((r) => setTimeout(r, 1500));
    await sweep(LEASE_MS);
    expect(await effects(oldOrder.mo)).toEqual([]);
    expect(mailsTo(oldOrder.email).length).toBe(1);
  });

  it("reserva directa: cada efecto una sola vez", async () => {
    const o = await newOrder();
    await post(notice(o.mo, o.total));
    const rows = await settled(o.mo);
    expect(rows.filter((r) => !["done", "skipped"].includes(r.status))).toEqual([]);
    expect(await counts(o.mo)).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
    expect(await one("SELECT COUNT(*) AS n FROM clients WHERE email = ?", [o.email])).toBe(1);
    expect(mailsTo(o.email).length).toBe(1);
    expect((await reservation(o.mo)).sentAt).toBeTruthy();
  });

  for (const shop of [false, true]) {
    it(`${shop ? "pedido de tienda" : "reserva directa"}: muerte tras el cobro y tras cada paso; dos barridos y el aviso a la vez`, async () => {
      mode.shop = shop;
      const o = await newOrder();
      await payAndDie(o.mo, o.total);
      expect(await counts(o.mo)).toEqual({ invoices: 0, bookings: 0, transactions: 0 });
      expect(mailsTo(o.email).length).toBe(0);
      await Promise.all([sweep(), sweep(), post(notice(o.mo, o.total))]);
      await idle(o.mo);
      await sweep(LEASE_MS);
      await settled(o.mo);
      const done = await counts(o.mo);
      expect(done).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
      expect(mailsTo(o.email).length).toBe(1);
      const invoice = (await reservation(o.mo)).invoiceId;
      // Trabajo hecho y marca `done` perdida, en TODOS los efectos: repetirlos no duplica nada
      await q("UPDATE post_payment_effects SET status = 'pending', next_attempt_at = 0, attempts = 1 WHERE subject_id = ? AND kind <> 'order_ghl' AND kind <> 'owner_resv'", [o.mo]);
      await q("UPDATE reservations SET confirmation_email_sent_at = NULL WHERE merchant_order = ?", [o.mo]);
      await sweep(LEASE_MS);
      await settled(o.mo);
      expect(await counts(o.mo)).toEqual(done);
      expect((await reservation(o.mo)).invoiceId).toBe(invoice);
      expect(mailsTo(o.email).length).toBe(1);
      expect(await one("SELECT COUNT(*) AS n FROM clients WHERE email = ?", [o.email])).toBe(1);
    });
  }

  it("corte antes de confirmar la transacción del dinero: ni pagado ni efectos; el reintento lo completa", async () => {
    const o = await newOrder();
    await failing("BEFORE INSERT ON post_payment_effects FOR EACH ROW BEGIN IF NEW.kind = 'mail_resv_customer' THEN", async () => {
      await post(notice(o.mo, o.total));
      await new Promise((r) => setTimeout(r, 1500));
      expect((await reservation(o.mo)).status).toBe("pending_payment");
      expect(await effects(o.mo)).toEqual([]);
    });
    await sweep(LEASE_MS);
    await settled(o.mo);
    expect((await reservation(o.mo)).status).toBe("paid");
    expect(await counts(o.mo)).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
    expect(mailsTo(o.email).length).toBe(1);
  });

  it("corte antes de cada apunte: queda pendiente y se completa sin duplicar", async () => {
    const triggers = [
      "BEFORE INSERT ON clients FOR EACH ROW BEGIN IF 1 = 1 THEN",
      "BEFORE INSERT ON bookings FOR EACH ROW BEGIN IF 1 = 1 THEN",
      "BEFORE INSERT ON transactions FOR EACH ROW BEGIN IF 1 = 1 THEN",
      "BEFORE INSERT ON invoices FOR EACH ROW BEGIN IF 1 = 1 THEN",
    ];
    for (const trigger of triggers) {
      const o = await newOrder();
      await failing(trigger, async () => {
        await post(notice(o.mo, o.total));
        await new Promise((r) => setTimeout(r, 1500));
      });
      await sweep(60 * 60_000);
      await sweep(2 * 60 * 60_000);
      await settled(o.mo);
      expect(await counts(o.mo), trigger).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
      expect(mailsTo(o.email).length, trigger).toBe(1);
    }
  });

  it("reserva anulada o fecha pasada antes de enviar: no se confirma y queda visible", async () => {
    const a = await newOrder();
    await payAndDie(a.mo, a.total);
    await q("UPDATE reservations SET status = 'cancelled', status_reservation = 'ANULADA' WHERE merchant_order = ?", [a.mo]);
    await sweep();
    expect(mailsTo(a.email).length).toBe(0);
    expect((await effects(a.mo)).find((e) => e.kind === "mail_resv_customer")).toMatchObject({ status: "skipped", last_error: expect.stringMatching(/bloqueado: reserva anulada/) });

    const b = await newOrder();
    await payAndDie(b.mo, b.total);
    await q("UPDATE reservations SET booking_date = '2020-01-01' WHERE merchant_order = ?", [b.mo]);
    await sweep();
    expect(mailsTo(b.email).length).toBe(0);
    expect((await effects(b.mo)).find((e) => e.kind === "mail_resv_customer")?.last_error).toMatch(/fecha del servicio pasada/);
  });

  it("fuera de las 72 h: no se envía y queda como fallido", async () => {
    const o = await newOrder();
    await payAndDie(o.mo, o.total);
    await sweep(73 * 60 * 60_000);
    expect(mailsTo(o.email).length).toBe(0);
    expect((await effects(o.mo)).find((e) => e.kind === "mail_resv_customer")).toMatchObject({ status: "failed", last_error: "fuera de plazo" });
    // Lo que no es correo no caduca
    expect(await counts(o.mo)).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
  });

  it("otra empresa no ve ni ejecuta los efectos", async () => {
    const o = await newOrder();
    await payAndDie(o.mo, o.total);
    expect((await sweep(LEASE_MS, "b")).skipped).toBe("apagado");
    expect((await effects(o.mo)).every((e) => e.status === "pending")).toBe(true);
    await sweep();
  });

  it("presupuesto por Redsys: factura única, correo una vez y un segundo cobro real queda como incidencia", async () => {
    const agent = await ess.login("a", "agente");
    const r = data(await ess.m("a", "crm.quotes.createDirect", { clientName: "Lucía Presupuesto", clientEmail: "lucia@comprador.example", title: "Proyecto", items: [{ description: "Proyecto", quantity: 1, unitPrice: 121, total: 121, taxRate: 21 }], subtotal: 100, taxRate: 21, total: 121, sendNow: false }, agent));
    const quoteId = Number(r.quoteId);
    const sent = data(await ess.m("a", "crm.quotes.send", { id: quoteId, origin: `https://${ess.host("a")}` }, agent));
    const token = sent.token ?? String(sent.acceptUrl).split("/").pop();
    const pay = data(await ess.m("a", "crm.quotes.payWithToken", { token, origin: `https://${ess.host("a")}` }));
    const mo = pay.merchantOrder as string;
    mailsTo("lucia@comprador.example").length;
    const before = mailsTo("lucia@comprador.example").length;
    // Presupuesto SIN fecha de servicio: la reserva lleva de relleno el día (UTC) en que se creó, que puede ser «ayer»
    // en Madrid. No es un servicio vencido y la confirmación tiene que salir.
    await q("UPDATE reservations SET booking_date = '2020-01-01' WHERE merchant_order = ?", [mo]);
    await post(notice(mo, pay.amountCents));
    await settled(mo);
    await vi.waitFor(async () => expect((await effects(String(quoteId))).every((e) => e.status === "done" || e.status === "skipped")).toBe(true), { timeout: 10_000 });
    expect(await one("SELECT COUNT(*) AS n FROM invoices WHERE quoteId = ?", [quoteId])).toBe(1);
    expect(mailsTo("lucia@comprador.example").length).toBe(before + 1);
    // Reenvío del mismo cobro: nada nuevo ni incidencia
    await post(notice(mo, pay.amountCents));
    await new Promise((x) => setTimeout(x, 1000));
    expect((await effects(mo)).filter((e) => e.kind === "double_charge")).toEqual([]);
    // Otro pedido del mismo presupuesto, cobrado aparte
    await q(`INSERT INTO reservations (product_id, product_name, booking_date, people, amount_total, amount_paid, status, customer_name, customer_email, merchant_order, quote_id, quoteSource, created_at, updated_at)
      SELECT product_id, product_name, booking_date, people, amount_total, 0, 'pending_payment', customer_name, customer_email, 'DOBLE0001', quote_id, quoteSource, created_at, updated_at FROM reservations WHERE merchant_order = ?`, [mo]);
    await post(notice("DOBLE0001", pay.amountCents, "999999"));
    await vi.waitFor(async () => expect((await effects("DOBLE0001")).find((e) => e.kind === "double_charge")).toMatchObject({ status: "failed", last_error: expect.stringMatching(/segundo cobro/) }), { timeout: 10_000 });
    expect(await one("SELECT COUNT(*) AS n FROM invoices WHERE quoteId = ?", [quoteId])).toBe(1);
    expect(mailsTo("lucia@comprador.example").length).toBe(before + 1);
  });

  it("presupuesto por Stripe cortado tras el cobro: PDF de la MISMA factura, correos y apuntes una vez", async () => {
    const agent = await ess.login("a", "agente");
    const r = data(await ess.m("a", "crm.quotes.createDirect", { clientName: "Marta Stripe", clientEmail: "marta@comprador.example", title: "Curso", items: [{ description: "Curso", quantity: 1, unitPrice: 121, total: 121, taxRate: 21 }], subtotal: 100, taxRate: 21, total: 121, sendNow: false }, agent));
    const quoteId = Number(r.quoteId);
    const { realQuotePort } = await import("./paymentsConnect/quotePort");
    // Cada efecto falla al primer intento (no se puede escribir la reserva operativa)
    await failing("BEFORE INSERT ON bookings FOR EACH ROW BEGIN IF 1 = 1 THEN", async () => {
      await inTenant(() => realQuotePort().markPaid(quoteId, "cs_prueba_1"));
    });
    const [inv] = await q("SELECT id, invoiceNumber, total FROM invoices WHERE quoteId = ?", [quoteId]);
    await sweep(60 * 60_000);
    const rows = await effects(String(quoteId));
    expect(rows.filter((e) => !["done", "skipped"].includes(e.status))).toEqual([]);
    expect(await q("SELECT id, invoiceNumber, total FROM invoices WHERE quoteId = ?", [quoteId])).toEqual([inv]);
    expect((await q("SELECT pdfUrl FROM invoices WHERE id = ?", [inv.id]))[0].pdfUrl).toBeTruthy();
    expect(mailsTo("marta@comprador.example").length).toBe(1);
    expect(await one("SELECT COUNT(*) AS n FROM bookings WHERE quoteId = ?", [quoteId])).toBe(1);
    // PDF pendiente: se rehace sobre la factura ya emitida
    await q("UPDATE invoices SET pdfUrl = NULL, pdfKey = NULL WHERE id = ?", [inv.id]);
    await q("UPDATE post_payment_effects SET status = 'pending', next_attempt_at = 0 WHERE effect_key = ?", [`quote:${quoteId}:invoice_pdf`]);
    await sweep(LEASE_MS);
    expect((await q("SELECT pdfUrl FROM invoices WHERE id = ?", [inv.id]))[0].pdfUrl).toBeTruthy();
    expect(await q("SELECT id, invoiceNumber, total FROM invoices WHERE quoteId = ?", [quoteId])).toEqual([inv]);
    expect(mailsTo("marta@comprador.example").length).toBe(1);
    // Otra sesión de Stripe sobre el mismo presupuesto: segundo cargo
    await inTenant(() => realQuotePort().markPaid(quoteId, "cs_prueba_2"));
    expect((await effects(String(quoteId))).filter((e) => e.kind === "double_charge")).toHaveLength(1);
    expect(await one("SELECT COUNT(*) AS n FROM invoices WHERE quoteId = ?", [quoteId])).toBe(1);
  });

  it("plan de cuotas: parciales sin incidencia, una factura y correos del libro", async () => {
    const agent = await ess.login("a", "agente");
    const r = data(await ess.m("a", "crm.quotes.createDirect", { clientName: "Inés Cuotas", clientEmail: "ines@comprador.example", title: "Plan", items: [{ description: "Plan", quantity: 1, unitPrice: 100, total: 100, taxRate: 21 }], subtotal: 82.64, taxRate: 21, total: 100, sendNow: false }, agent));
    const quoteId = Number(r.quoteId);
    const due = (m: number) => new Date(Date.now() + m * 30 * 86_400_000).toISOString().slice(0, 10);
    expect((await ess.m("a", "crm.paymentPlans.upsert", { quoteId, installments: [1, 2].map((n) => ({ installmentNumber: n, amountCents: 5000, dueDate: due(n), isRequiredForConfirmation: n === 1 })) }, agent)).status).toBe(200);
    const sent = data(await ess.m("a", "crm.quotes.send", { id: quoteId, origin: `https://${ess.host("a")}` }, agent));
    const token = sent.token ?? String(sent.acceptUrl).split("/").pop();
    const before = mailsTo("ines@comprador.example").length;
    for (const n of [1, 2]) {
      const pay = data(await ess.m("a", "crm.quotes.payWithToken", { token, origin: `https://${ess.host("a")}` }));
      await post(notice(pay.merchantOrder, pay.amountCents, `44444${n}`));
      await settled(pay.merchantOrder);
      await sweep(LEASE_MS);
      expect((await effects(pay.merchantOrder)).filter((e) => e.kind === "double_charge")).toEqual([]);
    }
    expect((await effects(String(quoteId))).filter((e) => !["done", "skipped"].includes(e.status))).toEqual([]);
    expect(await one("SELECT COUNT(*) AS n FROM invoices WHERE quoteId = ?", [quoteId])).toBe(1);
    // Confirmación del plan y factura final
    expect(mailsTo("ines@comprador.example").length).toBe(before + 2);
  });

  it("resultado de envío desconocido (la red falla): pendiente y visible, sin segundo correo a ciegas", async () => {
    const o = await newOrder();
    await payAndDie(o.mo, o.total);
    const working = globalThis.fetch;
    let attempts = 0;
    globalThis.fetch = (async (input: any, init?: any) => {
      if (String(input?.url ?? input).startsWith("https://api.brevo.com/")) {
        attempts++;
        throw new Error("conexión cortada");
      }
      return working(input, init);
    }) as typeof fetch;
    try {
      await sweep();
      await sweep(60 * 60_000);
    } finally {
      globalThis.fetch = working;
    }
    const mail = (await effects(o.mo)).find((e) => e.kind === "mail_resv_customer")!;
    expect(mail.status).not.toBe("done");
    expect(mail.last_error).toBeTruthy();
    expect((await reservation(o.mo)).sentAt).toBeNull();
    await sweep(3 * 60 * 60_000);
    await sweep(9 * 60 * 60_000);
    expect(await one("SELECT COUNT(*) AS n FROM mail_outbox WHERE idempotency_key = ?", [`pe:order:${o.mo}:mail:customer`])).toBe(1);
    expect(mailsTo(o.email).length).toBeLessThanOrEqual(1);
    process.stdout.write(`INTENTOS ${attempts} ${JSON.stringify((await effects(o.mo)).find((e) => e.kind === "mail_resv_customer"))} ${JSON.stringify(await q("SELECT status, reason, attempts FROM mail_outbox WHERE idempotency_key = ?", [`pe:order:${o.mo}:mail:customer`]))}\n`);
  });

  it("anulado por abandono y después cobrado: se reactiva con sus efectos anotados; anulado por una persona, ninguno", async () => {
    const { appendLog, cancelEntry, CANCEL_AUTO_ABANDONED, CANCEL_BY_PERSON } = await import("./paymentRevival");
    const { reservations } = await import("../drizzle/schema");
    const { eq } = await import("drizzle-orm");
    const cancel = (mo: string, action: string) => inTenant(async () => {
      const { getDb } = await import("./db");
      await (await getDb())!.update(reservations).set({ status: "cancelled", changesLog: appendLog(cancelEntry(action, "Sistema")) } as any).where(eq(reservations.merchantOrder, mo));
    });
    const a = await newOrder();
    await cancel(a.mo, CANCEL_AUTO_ABANDONED);
    await post(notice(a.mo, a.total));
    await settled(a.mo);
    expect((await reservation(a.mo)).status).toBe("paid");
    expect(await counts(a.mo)).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
    expect(mailsTo(a.email).length).toBe(1);
    // Segundo cargo real sobre el mismo pedido: incidencia en la reserva, sin efectos nuevos
    await post(notice(a.mo, a.total, "222222"));
    await vi.waitFor(async () => expect(JSON.stringify((await q("SELECT changes_log FROM reservations WHERE merchant_order = ?", [a.mo]))[0].changes_log)).toContain("cobro_duplicado"), { timeout: 10_000 });
    expect(await counts(a.mo)).toEqual({ invoices: 1, bookings: 1, transactions: 1 });
    expect(mailsTo(a.email).length).toBe(1);

    const b = await newOrder();
    await cancel(b.mo, CANCEL_BY_PERSON);
    await post(notice(b.mo, b.total));
    await new Promise((x) => setTimeout(x, 1500));
    await sweep(LEASE_MS);
    expect((await reservation(b.mo)).status).toBe("cancelled");
    expect(await effects(b.mo)).toEqual([]);
    expect(mailsTo(b.email).length).toBe(0);
  });

  it("ningún proceso automático cobra: ni una llamada de salida ni código de cobro en el libro", async () => {
    await sweep(24 * 60 * 60_000);
    expect(outbound.filter((u) => !u.startsWith("https://api.brevo.com/") && !/^https?:\/\/(127\.0\.0\.1|localhost)/.test(u))).toEqual([]);
    const dir = path.resolve(__dirname, "paymentRecovery");
    const files = [...fs.readdirSync(dir), ...fs.readdirSync(path.join(dir, "handlers")).map((f) => `handlers/${f}`)].filter((f) => f.endsWith(".ts"));
    for (const f of [...files.map((f) => path.join(dir, f)), path.resolve(__dirname, "onlinePaymentEffects.ts")]) {
      expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/buildRedsysForm|from ["']stripe["']|paymentsConnect\/(gateway|service|checkout)|stripe\/|checkout\.sessions|paymentIntents|refunds\.create/);
    }
  });
});

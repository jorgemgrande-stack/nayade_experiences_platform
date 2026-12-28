/**
 * Recuperación de pagos: lo que antes se perdía si el proceso moría (pago DENEGADO, registro de actividad, avisos al
 * propietario, GoHighLevel), con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL). Avisos firmados aquí,
 * proveedor de correo falso y GoHighLevel simulado: ninguna salida de red real.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";
import { splitStatements } from "../scripts/db/migrationLib";
import { LEASE_MS } from "./paymentRecovery/common";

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

function notice(order: string, amount: number, auth = "111111", response = "0000") {
  const params = Buffer.from(JSON.stringify({
    Ds_Date: "28%2F12%2F2026", Ds_Hour: "10%3A00", Ds_Order: order, Ds_Amount: String(amount), Ds_Currency: "978",
    Ds_MerchantCode: "999008881", Ds_Terminal: "001", Ds_Response: response, Ds_TransactionType: "0", Ds_AuthorisationCode: auth,
  })).toString("base64");
  return { Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: sign(params, order) };
}

describe.skipIf(!URL_)("efectos de cobros denegados, actividad, avisos y GoHighLevel (MySQL real)", () => {
  let ess: EssentialApp;
  let product = 0;
  let buyer = 0;
  const owner = "avisos@empresa.example";
  const ghlCalls: string[] = [];
  let labFetch: typeof fetch; // el del banco de pruebas: proveedor de correo falso y salida de red bloqueada

  const q = (sql: string, args: unknown[] = []) => ess.sql("a", sql, args);
  const one = async (sql: string, args: unknown[] = []) => Number((await q(sql, args))[0].n);
  const post = (mo: string, total: number, response = "0000") =>
    ess.call("a", "POST", "/api/redsys/notification", { raw: new URLSearchParams(notice(mo, total, "111111", response)).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const newOrder = async () => {
    const i = ++buyer;
    const email = `c${i}@comprador.example`;
    const r = await ess.m("a", "reservations.cartCheckout", { customerName: `Compradora ${i}`, customerEmail: email, customerPhone: "600 111 222", origin: `https://${ess.host("a")}`, items: [{ productId: product, bookingDate: "", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, total: data(r).totalAmountCents as number, email };
  };
  const effects = (subject: string) => q("SELECT effect_key, kind, status, last_error FROM post_payment_effects WHERE subject_id = ? ORDER BY id", [subject]);
  const mailsTo = (email: string) => ess.mails.filter((m) => m.to.some((t) => t.email === email));
  const ownerMails = (mo: string) => mailsTo(owner).filter((m) => m.htmlContent.includes(mo)).length;
  const reservation = async (mo: string) => (await q("SELECT id, status FROM reservations WHERE merchant_order = ?", [mo]))[0];
  const activity = async (mo: string, action: string) =>
    one("SELECT COUNT(*) AS n FROM crm_activity_log WHERE entityType = 'reservation' AND entityId = ? AND action = ?", [(await reservation(mo)).id, action]);
  const leads = (mo: string) => one("SELECT COUNT(*) AS n FROM leads WHERE source = 'venta_perdida' AND message LIKE ?", [`%${mo}%`]);
  const settled = async (subject: string) => {
    for (let i = 0; i < 300; i++) {
      const rows = await effects(subject);
      const notices = await q("SELECT status FROM payment_notifications WHERE merchant_order = ?", [subject]);
      if (rows.length && rows.every((r) => !["pending", "running"].includes(r.status)) && notices.every((r) => r.status !== "processing")) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`sin terminar: ${JSON.stringify(await effects(subject))}`);
  };
  const inTenant = async <T>(fn: () => Promise<T>) => {
    const { withTenantDb } = await import("./_core/dbRegistry");
    return withTenantDb(ess.ids.a, fn);
  };
  const sweep = async (ahead = 0) => {
    const { runRecoverySweep } = await import("./paymentRecovery/sweepJob");
    const routes = await import("./redsysRoutes");
    return inTenant(() => runRecoverySweep({ processor: { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending, applyRestaurant: routes.applyRestaurantResult }, now: () => Date.now() + ahead, batch: 100 }));
  };
  /** El proceso marca el pago denegado, anota los efectos y muere antes de ejecutar ninguno. */
  const denyAndDie = async (mo: string) => {
    const { markFailedWithEffects } = await import("./paymentRecovery/handlers/failed");
    expect(await inTenant(() => markFailedWithEffects(mo, JSON.stringify({ Ds_Order: mo }), "0190", false))).toBe(1);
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

  beforeAll(async () => {
    process.env.PAYMENT_RECOVERY_MIN_AGE_MS = "0";
    ess = await startEssentialApp(URL_!, "payfail");
    labFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input instanceof URL ? input.href : typeof input === "string" ? input : input.url);
      if (/leadconnectorhq|gohighlevel|msgsndr/.test(url)) {
        ghlCalls.push(`${init?.method ?? "GET"} ${url}`);
        return new Response("fallo simulado", { status: 500 });
      }
      return labFetch(input, init);
    }) as typeof fetch;
    const admin = await ess.login("a", "admin");
    await ess.markPaid("a");
    expect((await ess.m("a", "products.createCategory", { slug: "ropa", name: "Ropa" }, admin)).status).toBe(200);
    expect((await ess.m("a", "products.createLocation", { slug: "tienda", name: "Tienda" }, admin)).status).toBe(200);
    const [c] = await q("SELECT id FROM categories LIMIT 1");
    const [l] = await q("SELECT id FROM locations LIMIT 1");
    expect((await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "24.20", productType: "own" }, admin)).status).toBe(200);
    product = (await q("SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, admin)).status).toBe(200);
    for (const stmt of splitStatements(fs.readFileSync(path.resolve(__dirname, "../db/migrations/0119_payment_recovery.sql"), "utf8"))) await asRoot(stmt);
    process.env.NOTIFY_EMAIL = owner;
  }, 300_000);
  afterAll(async () => {
    if (labFetch) globalThis.fetch = labFetch;
    delete process.env.PAYMENT_RECOVERY_TENANTS;
    delete process.env.NOTIFY_EMAIL;
    await ess?.close();
  });

  it("apagado: un pago denegado se trata como siempre y no se anota nada", async () => {
    const o = await newOrder();
    await post(o.mo, o.total, "0190");
        await vi.waitFor(async () => expect(mailsTo(o.email)).toHaveLength(1), { timeout: 15_000 });
    await vi.waitFor(async () => expect(await activity(o.mo, "redsys_payment_failed")).toBe(1), { timeout: 15_000 });
    expect(await effects(o.mo)).toEqual([]);
    expect(await leads(o.mo)).toBe(1);
  });

  const once = async (o: { mo: string; email: string }, ownerNotices = 1) => {
    expect((await reservation(o.mo)).status).toBe("failed");
    expect(await leads(o.mo)).toBe(1);
    expect(await activity(o.mo, "redsys_payment_failed")).toBe(1);
    expect(mailsTo(o.email)).toHaveLength(1);
    expect(ownerMails(o.mo)).toBe(ownerNotices);
  };

  it("encendido: cada efecto del pago denegado una vez, aunque el aviso se repita y haya dos barridos", async () => {
    process.env.PAYMENT_RECOVERY_TENANTS = ess.ids.a;
    const o = await newOrder();
    await post(o.mo, o.total, "0190");
    const rows = await settled(o.mo);
    expect(rows.map((r) => [r.kind, r.status])).toEqual([["fail_holds", "done"], ["fail_lead", "done"], ["fail_activity", "done"], ["fail_mail_shop", "done"]]);
    await post(o.mo, o.total, "0190");
    await Promise.all([sweep(LEASE_MS), sweep(LEASE_MS)]);
    await once(o, 0);
  });

  it("muere tras anotar: el barrido lo completa; con la marca «hecho» perdida no se duplica el lead, el aviso ni el correo", async () => {
    const o = await newOrder();
    await denyAndDie(o.mo);
    expect(mailsTo(o.email)).toHaveLength(0);
    expect(await leads(o.mo)).toBe(0);
    await Promise.all([sweep(), sweep()]);
    await sweep(LEASE_MS);
    await settled(o.mo);
    await once(o);
    await q("UPDATE post_payment_effects SET status = 'pending', next_attempt_at = 0, attempts = 1 WHERE subject_id = ? AND kind IN ('fail_holds','fail_lead','fail_owner','fail_mail')", [o.mo]);
    await sweep(LEASE_MS);
    await settled(o.mo);
    await once(o);
  });

  it("corte antes de confirmar: ni fallido ni efectos; el barrido del aviso lo completa", async () => {
    const o = await newOrder();
    await asRoot("CREATE TRIGGER fallo_provocado BEFORE INSERT ON post_payment_effects FOR EACH ROW BEGIN IF NEW.kind = 'fail_mail_shop' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'fallo provocado'; END IF; END");
    try {
      await post(o.mo, o.total, "0190");
      await new Promise((r) => setTimeout(r, 1500));
      expect((await reservation(o.mo)).status).toBe("pending_payment");
      expect(await effects(o.mo)).toEqual([]);
    } finally {
      await asRoot("DROP TRIGGER IF EXISTS fallo_provocado");
    }
    await sweep(LEASE_MS);
    await settled(o.mo);
    await once(o, 0);
  });

  it("aviso retomado pasadas 72 h desde que se recibió: el fallo queda registrado pero no sale ningún correo", async () => {
    const o = await newOrder();
    const { mailCutoff } = await import("./paymentRecovery/common");
    await mailCutoff.run(Date.now() - 1, () => denyAndDie(o.mo));
    await sweep();
    await settled(o.mo);
    expect(mailsTo(o.email)).toHaveLength(0);
    // Al propietario no le llega el aviso atrasado (sí las alertas de efectos fuera de plazo)
    const subjects = mailsTo(owner).filter((m: any) => m.htmlContent.includes(o.mo)).map((m: any) => String(m.subject));
    expect(subjects.filter((x) => x.includes("Pago fallido"))).toEqual([]);
    expect(await leads(o.mo)).toBe(1);
  });

  it("si el pedido termina cobrado, no se avisa de un fallo que ya no lo es", async () => {
    const o = await newOrder();
    await denyAndDie(o.mo);
    await q("UPDATE reservations SET status = 'paid' WHERE merchant_order = ?", [o.mo]);
    await sweep();
    // El apunte de actividad se conserva: la denegación ocurrió
    expect((await settled(o.mo)).filter((r) => r.status !== "skipped").map((r) => r.kind)).toEqual(["fail_activity"]);
    expect(mailsTo(o.email)).toHaveLength(0);
    expect(await leads(o.mo)).toBe(0);
  });

  it("cobro autorizado: la actividad queda una vez aunque el proceso muera antes de anotarla", async () => {
    const o = await newOrder();
    const { markPaidWithEffects } = await import("./paymentRecovery/handlers/orderPlan");
    expect(await inTenant(() => markPaidWithEffects(o.mo, JSON.stringify({ Ds_Order: o.mo }), "0000", o.total))).toBe(1);
    expect(await activity(o.mo, "redsys_payment_confirmed")).toBe(0);
    await sweep();
    await post(o.mo, o.total);
    await sweep(LEASE_MS);
    await settled(o.mo);
    expect(await activity(o.mo, "redsys_payment_confirmed")).toBe(1);
    expect(mailsTo(o.email)).toHaveLength(1);
  });

  it("GoHighLevel sin confirmar: queda desconocido, visible y no se repite solo", async () => {
    for (const [key, value] of [["site_ghl_api_key", "clave-de-laboratorio"], ["site_ghl_location_id", "local-de-laboratorio"]]) {
      await q("INSERT INTO system_settings (`key`, value, label) VALUES (?, ?, 'laboratorio') ON DUPLICATE KEY UPDATE value = VALUES(value)", [key, value]);
    }
    const o = await newOrder();
    ghlCalls.length = 0;
    await post(o.mo, o.total);
    const rows = await settled(o.mo);
    const ghl = rows.find((r) => r.kind === "order_ghl")!;
    expect(ghl).toMatchObject({ status: "unknown", last_error: expect.stringMatching(/GoHighLevel/) });
    const calls = ghlCalls.length;
    expect(calls).toBeGreaterThan(0);
    await post(o.mo, o.total);
    await sweep(60 * 60_000);
    await sweep(24 * 60 * 60_000);
    expect(ghlCalls.length).toBe(calls);
  });

  it("restaurante: un depósito denegado deja un solo apunte, también con el aviso repetido y el proceso muerto", async () => {
    const mo = "RESTKO000001";
    await q("INSERT INTO restaurant_bookings (restaurantId, shiftId, locator, date, time, guests, guestName, guestEmail, depositAmount, status, paymentStatus, merchantOrder) VALUES (1, 1, 'L-KO', '2030-01-01', '14:00', 2, 'Comensal', 'x@comprador.example', '10.00', 'pending_payment', 'pending', ?)", [mo]);
    const [b] = await q("SELECT id FROM restaurant_bookings WHERE merchantOrder = ?", [mo]);
    const { markRestaurantFailedWithEffects } = await import("./paymentRecovery/handlers/restaurant");
    expect(await inTenant(() => markRestaurantFailedWithEffects(b.id, mo, "0190"))).toBe(1);
    const send = () => ess.call("a", "POST", "/api/redsys/restaurant-notification", { raw: new URLSearchParams(notice(mo, 1000, "111111", "0190")).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } });
    await send();
    await send();
    await sweep(LEASE_MS);
    await settled(mo);
    expect(await one("SELECT COUNT(*) AS n FROM restaurant_booking_logs WHERE bookingId = ? AND action = 'payment_failed'", [b.id])).toBe(1);
    expect(await one("SELECT COUNT(*) AS n FROM crm_activity_log WHERE entityId = ? AND action = 'redsys_restaurant_payment_failed'", [b.id])).toBe(1);
  });
});

/**
 * Idioma de la operación de extremo a extremo con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL).
 * Dos empresas con alemán, la misma clave de plantilla y el mismo slug de producto; pasarela Stripe SIMULADA y correo
 * falso (ninguna salida de red).
 *
 *  - A (como Quantum: principal alemán, español añadido) y B (principal español, alemán activado desde Studio).
 *  - Compra en alemán y en español: confirmación, bono adjunto, enlace de gestión, reenvío y recordatorio en el idioma
 *    del pedido aunque después cambie el idioma principal; idioma elegido por una persona del equipo, registrado.
 *  - Cada comprador recibe solo la marca, los textos, los archivos y los enlaces de su empresa.
 *  - Idioma sin textos de compra o no publicado, pedidos anteriores sin dato y reintentos.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { setVoucherRendererForTests } from "./orderDocuments";
import Stripe from "stripe";
import mysql from "mysql2/promise";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";
import { setConnectGatewayFactoryForTests } from "./paymentsConnect/runtime";
import { FakeConnectGateway } from "./paymentsConnect/testing";

// Se guarda el HTML de cada bono para comprobar su contenido (el navegador real se simula)
const pdfs: string[] = [];

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const SECRET = "whsec_" + "f".repeat(32);
const ACCT = { a: "acct_1IdiomasEmpresaA01", b: "acct_1IdiomasEmpresaB02" } as const;
type Co = "a" | "b";

async function waitFor<T>(fn: () => T | Promise<T>, ok: (v: T) => boolean = Boolean as never, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 200));
    v = await fn();
  }
  return v;
}

describe.skipIf(!URL_)("Idioma de la operación: compra, bono, reenvío y aislamiento entre empresas", () => {
  let ess: EssentialApp;
  let reg: mysql.Pool;
  const adm = { a: "", b: "" };
  const product = { a: 0, b: 0 };
  const brand = { a: "Empresa A Ejemplo SL", b: "Empresa B Ejemplo SL" };
  const gateways = { a: new FakeConnectGateway(ACCT.a), b: new FakeConnectGateway(ACCT.b) };
  let current: Co = "a";
  let n = 0;
  let evn = 0;

  const setting = (co: Co, key: string, value: string) => ess.sql(co, "INSERT INTO system_settings (`key`, value, label) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)", [key, value, key]);
  const entries = async (co: Co, mo: string) => {
    const [r] = await ess.sql(co, "SELECT changes_log AS l FROM reservations WHERE merchant_order = ? ORDER BY id LIMIT 1", [mo]);
    return ((typeof r.l === "string" ? JSON.parse(r.l) : r.l) ?? []) as Array<{ action: string; to?: string; reason?: string }>;
  };
  const storedLocale = async (co: Co, mo: string) => (await entries(co, mo)).filter((e) => e.action === "idioma_comprador").at(-1);
  const mailsFor = (mo: string, to: string) => ess.mails.filter((m: any) => m.subject.includes(mo) && m.to.some((t: any) => t.email === to));

  const moduleBefore: Record<string, any> = {};
  let moduleAfterActivate: any = null;

  async function buy(co: Co, locale: string | undefined): Promise<{ mo: string; email: string }> {
    current = co;
    const email = `comprador${++n}@comprador.example`;
    const r = await ess.m(co, "reservations.cartCheckout", { customerName: "Lena Beispiel", customerEmail: email, origin: `https://${ess.host(co)}`, provider: "stripe", locale, items: [{ productId: product[co], bookingDate: "2037-03-10", people: 1 }] });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    return { mo: data(r).merchantOrder as string, email };
  }

  async function pay(co: Co, mo: string) {
    const session = `cs_test_${gateways[co].sessions.length}`;
    const amount = gateways[co].sessions.at(-1)!.amountCents;
    const body = JSON.stringify({ id: `evt_idiomas_${++evn}`, type: "checkout.session.completed", livemode: false, account: ACCT[co], created: Math.floor(Date.now() / 1000), data: { object: { id: session, payment_status: "paid", amount_total: amount, currency: "eur", payment_intent: `pi_${co}_${evn}`, metadata: { tenant_id: ess.ids[co], merchant_order: mo } } } });
    const r = await ess.call(co, "POST", "/api/stripe/connect/webhook", { raw: body, headers: { "content-type": "application/json", "stripe-signature": Stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET }) } });
    expect(r.json, r.text).toMatchObject({ outcome: "applied" });
  }

  const linkIn = (html: string, path: string) => new URL(html.match(new RegExp(`href="(https?://[^"]*${path}[^"]*)"`))![1].replace(/&amp;/g, "&"));

  beforeAll(async () => {
    process.env.CONNECT_STRIPE_MODE = "test";
    process.env.CONNECT_STRIPE_API_KEY = "rk_test_" + "d".repeat(24);
    process.env.CONNECT_STRIPE_WEBHOOK_SECRET = SECRET;
    setConnectGatewayFactoryForTests(() => gateways[current]);
    ess = await startEssentialApp(URL_!, "idiomas");
    setVoucherRendererForTests(async (html) => {
      pdfs.push(html);
      return Buffer.from("%PDF-prueba", "utf8");
    });
    reg = mysql.createPool({ uri: process.env.REGISTRY_DATABASE_URL!, connectionLimit: 3 });
    const now = Date.now();
    for (const co of ["a", "b"] as const) {
      adm[co] = await ess.login(co, "admin");
      await ess.markPaid(co);
      await reg.query("INSERT INTO tenant_payment_accounts (account_id, tenant_id, provider, mode, claimed_at) VALUES (?, ?, 'stripe', 'test', ?)", [ACCT[co], ess.ids[co], now]);
      await ess.sql(co, "INSERT INTO payment_accounts (provider, mode, account_id, status, charges_enabled, payouts_enabled, details_submitted, online_enabled, connected_at, verified_at, updated_at) VALUES ('stripe','test',?,'verificada',1,1,1,1,?,?,?)", [ACCT[co], now, now, now]);
      await setting(co, "email_from_address", `hola@${co}.example`);
      expect((await ess.m(co, "products.createCategory", { slug: "cursos", name: "Cursos" }, adm[co])).status).toBe(200);
      expect((await ess.m(co, "products.createLocation", { slug: "casa", name: "Casa" }, adm[co])).status).toBe(200);
      const [c] = await ess.sql(co, "SELECT id FROM categories LIMIT 1");
      const [l] = await ess.sql(co, "SELECT id FROM locations LIMIT 1");
      expect((await ess.m(co, "products.create", { slug: "kurs", title: co === "a" ? "Atemkurs A" : "Curso de respiración B", categoryId: c.id, locationId: l.id, basePrice: "49.00", productType: "own" }, adm[co])).status).toBe(200);
      product[co] = (await ess.sql(co, "SELECT id FROM experiences WHERE slug = 'kurs'"))[0].id;
    }
    // A: principal alemán con español publicado (como Quantum). B: principal español y alemán activado desde Studio
    await ess.sql("a", "INSERT INTO site_locales (locale, is_default, status, sort_order) VALUES ('de', 1, 'validated', 0), ('es', 0, 'validated', 1)");
    // Módulo «Idiomas de la web»: A lo tiene activo por su configuración; B lo ve sin activar, lo activa y lo configura
    moduleBefore.a = data(await ess.q("a", "cms.i18nModule", undefined, adm.a));
    moduleBefore.b = data(await ess.q("b", "cms.i18nModule", undefined, adm.b));
    expect((await ess.m("b", "cms.i18nModuleActivate", undefined, adm.b)).status).toBe(200);
    moduleAfterActivate = data(await ess.q("b", "cms.i18nModule", undefined, adm.b));
    expect((await ess.m("b", "cms.i18nAddLocale", { locale: "de" }, adm.b)).status).toBe(200);
    expect((await ess.m("b", "cms.i18nSetLocaleValidated", { locale: "de", validated: true }, adm.b)).status).toBe(200);
    for (const [co, locale, title] of [["a", "es", "Curso de respiración A"], ["b", "de", "Atemkurs B"]] as const) {
      await ess.sql(co, "INSERT INTO content_translations (entity_type, entity_key, locale, fields, status) VALUES ('product', ?, ?, ?, 'validated')", [String(product[co]), locale, JSON.stringify({ title })]);
    }
    for (const co of ["a", "b"] as const) ess.refreshTenant(co);
  }, 300_000);

  afterAll(async () => {
    setConnectGatewayFactoryForTests(null);
    await reg?.end();
    await ess?.close();
  });

  it("módulo de idiomas: activo donde ya había idiomas, «Activar» en la otra empresa, con los límites de su plan", async () => {
    expect(moduleBefore.a).toMatchObject({ active: true, defaultLocale: "de", published: 2, maxLocales: 2, remaining: 0, limitSource: "plan" });
    expect(moduleBefore.b).toMatchObject({ active: false, published: 1, maxLocales: 2, remaining: 1 });
    expect(moduleAfterActivate).toMatchObject({ active: true, defaultLocale: "es", published: 1 });
    // Activar no cambia nada de la web: A conserva su principal y sus idiomas
    await ess.m("a", "cms.i18nModuleActivate", undefined, adm.a);
    const cfg = data(await ess.q("a", "cms.i18nConfig", undefined, adm.a));
    expect(cfg.defaultLocale).toBe("de");
    expect(cfg.locales.map((l: any) => `${l.locale}:${l.status}`)).toEqual(["de:validated", "es:validated"]);
    // Extensión o contrato: Big Elephant fija el total de una empresa
    await ess.grantQuotaException("a", "web.languages", 5);
    expect(data(await ess.q("a", "cms.i18nModule", undefined, adm.a))).toMatchObject({ maxLocales: 5, limitSource: "contract", remaining: 3 });
  }, 60_000);

  it("límite del plan en el servidor: Essential dos idiomas; con web multiidioma, tres", async () => {
    const add = () => ess.m("b", "cms.i18nAddLocale", { locale: "en" }, adm.b);
    expect(data(await ess.q("b", "cms.i18nPlan", undefined, adm.b))).toEqual({ maxLocales: 2 });
    const over = await add();
    expect(over.status, over.text).toBe(400);
    expect(over.text).toContain("2 idiomas");
    await ess.setCapability("b", "web-multilang", "active");
    expect((await add()).status).toBe(200);
    const ready = data(await ess.q("b", "cms.i18nPurchaseReadiness", { locale: "en" }, adm.b));
    expect(ready).toMatchObject({ ready: false, items: [{ area: "products" }] });
    expect((await ess.m("b", "cms.i18nRemoveLocale", { locale: "en" }, adm.b)).status).toBe(200);
  }, 60_000);

  it("compra en alemán en A y en B: cada comprador recibe confirmación, bono y enlaces de SU empresa", async () => {
    for (const co of ["a", "b"] as const) {
      const other = co === "a" ? "b" : "a";
      const { mo, email } = await buy(co, "de");
      expect(await storedLocale(co, mo)).toMatchObject({ to: "de", reason: "checkout" });
      await pay(co, mo);
      const [mail] = await waitFor(() => mailsFor(mo, email), (x) => x.length > 0);
      expect(mail.subject).toBe(`Bestellung bestätigt ${mo} · ${brand[co]}`);
      expect(mail.htmlContent).toContain('lang="de"');
      expect(mail.htmlContent).toContain(`Atemkurs ${co.toUpperCase()}`);
      expect(mail.htmlContent).toContain("Bestellung ansehen");
      expect(mail.htmlContent).not.toContain(brand[other]);
      expect(mail.htmlContent).not.toContain(ess.ids[other]);
      expect(mail.attachment.map((a: any) => a.name)).toEqual([`voucher-${mo}.pdf`]);
      expect(Buffer.from(mail.attachment[0].content, "base64").subarray(0, 4).toString()).toBe("%PDF");
      const voucher = pdfs.find((h) => h.includes(mo))!;
      expect(voucher).toContain('<html lang="de">');
      expect(voucher).toContain("Ausgestellt auf");
      expect(voucher).toContain(`Atemkurs ${co.toUpperCase()}`);
      expect(voucher).toContain(brand[co]);
      expect(voucher).not.toContain(brand[other]);
      expect(voucher).not.toContain(ess.ids[other]);

      const view = linkIn(mail.htmlContent, "/api/orders/view");
      expect(view.host).toContain(ess.ids[co]);
      const page = await ess.call(co, "GET", view.pathname + view.search);
      expect(page.status).toBe(200);
      expect(page.text).toContain("Voucher herunterladen");
      expect(page.text).toContain(brand[co]);
      expect(page.text).not.toContain(brand[other]);
      const pdf = await ess.call(co, "GET", `/api/orders/voucher${view.search}`);
      expect(pdf.status).toBe(200);
      expect(String(pdf.headers?.["content-disposition"])).toContain(`voucher-${mo}.pdf`);
      // La firma de una empresa no abre nada en la otra, y sin firma tampoco
      expect((await ess.call(other, "GET", view.pathname + view.search)).status).toBe(401);
      expect((await ess.call(co, "GET", `/api/orders/view?o=${mo}`)).status).toBe(401);
    }
  }, 120_000);

  it("reintentos simultáneos de la confirmación mientras se genera el bono: un solo correo", async () => {
    const { mo, email } = await buy("a", "de");
    await pay("a", mo);
    await waitFor(() => mailsFor(mo, email), (x) => x.length > 0);
    await ess.sql("a", "UPDATE reservations SET confirmation_email_sent_at = NULL WHERE merchant_order = ?", [mo]);
    const before = pdfs.filter((h) => h.includes(mo)).length;
    const { withTenantDb } = await import("./_core/dbRegistry");
    const { sendShopOrderConfirmation } = await import("./shopOrdersDb");
    await withTenantDb(ess.ids.a, () => Promise.all([1, 2, 3].map(() => sendShopOrderConfirmation(mo))));
    expect(pdfs.filter((h) => h.includes(mo)).length).toBe(before + 1);
  }, 60_000);

  it("si el bono no se puede generar, la confirmación sale igual en el idioma de la compra, con el enlace", async () => {
    setVoucherRendererForTests(async () => {
      throw new Error("Failed to launch the browser process");
    });
    try {
      const { mo, email } = await buy("a", "de");
      await pay("a", mo);
      const [mail] = await waitFor(() => mailsFor(mo, email), (x) => x.length > 0);
      expect(mail.subject).toContain("Bestellung bestätigt");
      expect(mail.attachment).toBeUndefined();
      expect(mail.htmlContent).toContain("/api/orders/view");
      expect(mail.htmlContent).not.toContain("als PDF im Anhang");
    } finally {
      setVoucherRendererForTests(async (html) => {
        pdfs.push(html);
        return Buffer.from("%PDF-prueba", "utf8");
      });
    }
  }, 60_000);

  it("compra en español en A: confirmación, bono y página en español con el nombre traducido", async () => {
    const { mo, email } = await buy("a", "es");
    await pay("a", mo);
    const [mail] = await waitFor(() => mailsFor(mo, email), (x) => x.length > 0);
    expect(mail.subject).toBe(`Pedido confirmado ${mo} · ${brand.a}`);
    expect(mail.htmlContent).toContain("Curso de respiración A");
    expect(mail.attachment.map((a: any) => a.name)).toEqual([`bono-${mo}.pdf`]);
    const view = linkIn(mail.htmlContent, "/api/orders/view");
    expect((await ess.call("a", "GET", view.pathname + view.search)).text).toContain("Descargar bono");
  }, 120_000);

  it("reenvío y recordatorio siguen en alemán aunque cambie el idioma principal; el elegido a mano queda registrado", async () => {
    const { mo, email } = await buy("a", "de");
    await pay("a", mo);
    await waitFor(() => mailsFor(mo, email), (x) => x.length === 1);
    await ess.sql("a", "UPDATE site_locales SET is_default = (locale = 'es')");
    const resend = (input: Record<string, unknown>) => ess.m("a", "reservations.resendOnlineOrderEmail", { merchantOrder: mo, ...input }, adm.a);
    try {
      // Primero desde la ficha de la reserva en el CRM: misma plantilla, mismo idioma del pedido
      const [row] = await ess.sql("a", "SELECT id FROM reservations WHERE merchant_order = ?", [mo]);
      const crm = await ess.m("a", "crm.reservations.resendConfirmation", { id: row.id }, adm.a);
      expect(crm.status, crm.text).toBe(200);
      expect(mailsFor(mo, email).at(-1)!.subject).toContain("Bestellung bestätigt");
      expect(mailsFor(mo, email)).toHaveLength(2);
      // El reenvío descarta duplicados por minuto de reloj (shopOrdersDb): el recordatorio y su reintento inmediato deben
      // caer en el mismo minuto. Si queda poco del actual, se espera al siguiente.
      const left = 60_000 - (Date.now() % 60_000);
      if (left < 25_000) await new Promise((r) => setTimeout(r, left + 200));
      for (const [kind, subject] of [["confirmation", "Bestellung bestätigt"], ["reminder", "Erinnerung an deine Bestellung"]] as const) {
        const r = await resend({ kind });
        expect(r.status, r.text).toBe(200);
        expect(data(r)).toMatchObject({ sent: true, locale: "de", orderLocale: "de", attached: true });
        expect(mailsFor(mo, email).at(-1)!.subject).toBe(`${subject} ${mo} · ${brand.a}`);
      }
      // Reintento inmediato del mismo envío: no sale un correo duplicado ni cambia el pedido
      const before = mailsFor(mo, email).length;
      expect(data(await resend({ kind: "reminder" }))).toMatchObject({ locale: "de" });
      expect(mailsFor(mo, email)).toHaveLength(before);
      expect(data(await resend({ locale: "es" }))).toMatchObject({ locale: "es", orderLocale: "de" });
      expect(mailsFor(mo, email).at(-1)!.subject).toContain("Pedido confirmado");
      expect(await storedLocale("a", mo)).toMatchObject({ to: "de" });
      const [act] = await ess.sql("a", "SELECT details FROM crm_activity_log WHERE action = 'email_resent' AND JSON_UNQUOTE(JSON_EXTRACT(details, '$.localeSource')) = 'operator'");
      expect(typeof act.details === "string" ? JSON.parse(act.details) : act.details).toMatchObject({ locale: "es", orderLocale: "de", merchantOrder: mo });
      expect((await resend({ locale: "fr" })).status).toBe(400);
      // Otra empresa no puede reenviar un pedido ajeno
      expect((await ess.m("b", "reservations.resendOnlineOrderEmail", { merchantOrder: mo }, adm.b)).status).toBe(400);
    } finally {
      await ess.sql("a", "UPDATE site_locales SET is_default = (locale = 'de')");
    }
  }, 120_000);

  it("idioma no publicado o sin textos de compra: principal de la empresa, y queda constancia", async () => {
    for (const asked of ["en", "fr", undefined]) {
      const { mo } = await buy("a", asked);
      expect(await storedLocale("a", mo)).toMatchObject({ to: "de", reason: "default" });
    }
    // «fr» publicado en la web sin textos de compra de la plataforma: tampoco habilita compras en francés
    await ess.sql("a", "INSERT INTO site_locales (locale, is_default, status, sort_order) VALUES ('fr', 0, 'validated', 2)");
    try {
      const { mo, email } = await buy("a", "fr");
      expect(await storedLocale("a", mo)).toMatchObject({ to: "de", reason: "default" });
      await pay("a", mo);
      const [mail] = await waitFor(() => mailsFor(mo, email), (x) => x.length > 0);
      expect(mail.subject).toContain("Bestellung bestätigt");
    } finally {
      await ess.sql("a", "DELETE FROM site_locales WHERE locale = 'fr'");
    }
  }, 120_000);

  it("pedido anterior sin idioma guardado: se usa el principal al reenviar y se deja constancia una sola vez", async () => {
    const { mo, email } = await buy("b", "de");
    await pay("b", mo);
    await waitFor(() => mailsFor(mo, email), (x) => x.length > 0);
    const rest = (await entries("b", mo)).filter((e) => e.action !== "idioma_comprador");
    await ess.sql("b", "UPDATE reservations SET changes_log = ? WHERE merchant_order = ?", [JSON.stringify(rest), mo]);
    for (let i = 0; i < 2; i++) expect(data(await ess.m("b", "reservations.resendOnlineOrderEmail", { merchantOrder: mo }, adm.b))).toMatchObject({ locale: "es" });
    const saved = (await entries("b", mo)).filter((e) => e.action === "idioma_comprador");
    expect(saved).toEqual([expect.objectContaining({ to: "es", reason: "default" })]);
    expect(mailsFor(mo, email).at(-1)!.subject).toContain("Pedido confirmado");
  }, 120_000);
});

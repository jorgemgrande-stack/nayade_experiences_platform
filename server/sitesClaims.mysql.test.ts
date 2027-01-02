/**
 * Descripción comercial de las varias sedes de Business, comprobada en ejecución sobre MySQL (opt-in,
 * REGISTRY_TEST_DATABASE_URL): cupo de sedes del catálogo real, información compartida entre sedes y de qué sede
 * descuentan existencias las ventas online y las reservas. Las sedes llegan por una fuente de prueba; el cupo se
 * calcula con el servicio del plano de control y el catálogo de la versión inicial.
 */
import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startEssentialApp, data, type EssentialApp } from "./essentialApp.testkit";
import { setSiteSourceForTests, type SiteSource } from "./sitesDb";
import { OrganizationService } from "./organization/service";
import { PRODUCTS } from "./catalog/elephantSourceV1";
import type { PanelSites } from "../shared/sites";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const KEY = crypto.randomBytes(24).toString("base64");

function signedNotification(d: Record<string, string>) {
  const params = Buffer.from(JSON.stringify(d)).toString("base64");
  const key = Buffer.from(KEY, "base64").subarray(0, 24);
  const padded = Buffer.alloc(Math.ceil(Buffer.byteLength(d.Ds_Order) / 8) * 8, 0);
  Buffer.from(d.Ds_Order).copy(padded);
  const c = crypto.createCipheriv("des-ede3-cbc", key, Buffer.alloc(8, 0));
  c.setAutoPadding(false);
  const derived = Buffer.concat([c.update(padded), c.final()]);
  const sig = crypto.createHmac("sha256", derived).update(params).digest("base64");
  return new URLSearchParams({ Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: sig }).toString();
}

it("cupo del catálogo: Business incluye 5 sedes contando la principal", async () => {
  const service = new OrganizationService({
    store: {} as never,
    subscriptions: {
      list: async () => [{ id: 1, tenantId: "t", status: "active" }] as never,
      items: async () => [{ family: "core_plan", productKey: "business", effectiveFrom: 0, effectiveTo: null, quantity: 1 }] as never,
    },
    catalog: async () => ({ products: PRODUCTS.map((p) => ({ key: p.key, inherits: p.draft.catalog.inherits, quotas: p.draft.catalog.quotas })) }) as never,
  });
  expect((await service.limits("t")).sites).toBe(5);
});

const site = (siteId: string, name: string, isPrimary: boolean) => ({ siteId, name, status: "active" as const, isPrimary, virtual: false, address: null, phone: null, email: null, createdAt: null });

describe.skipIf(!URL_)("Varias sedes: lo que se comparte y de dónde salen las existencias", () => {
  let ess: EssentialApp;
  let ad: string;
  let productId = 0;
  let item = 0;

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "sedesclaims");
    const panel: PanelSites = { sites: [site("principal", "Sede principal", true), site("norte", "Norte", false)], primarySiteId: "principal", limit: 5, used: 2, canAdd: true };
    const src: SiteSource = { list: async () => panel, create: async () => panel, update: async () => panel, archive: async () => panel, restore: async () => panel };
    setSiteSourceForTests(src);
    ad = await ess.login("a", "admin");
    await ess.m("a", "products.createCategory", { slug: "tienda", name: "Tienda" }, ad);
    await ess.m("a", "products.createLocation", { slug: "local", name: "Local" }, ad);
    const [c] = await ess.sql("a", "SELECT id FROM categories WHERE slug = 'tienda'");
    const [l] = await ess.sql("a", "SELECT id FROM locations LIMIT 1");
    await ess.m("a", "products.create", { slug: "camiseta", title: "Camiseta", categoryId: c.id, locationId: l.id, basePrice: "10.00", taxRate: "21" }, ad);
    productId = (await ess.sql("a", "SELECT id FROM experiences WHERE slug = 'camiseta'"))[0].id;
    await ess.sql("a", "UPDATE experiences SET isPresentialSale = 1 WHERE id = ?", [productId]);
    await ess.setCapability("a", "multi-site", "active");
    await ess.setCapability("a", "inventory-basic", "active");
    item = data(await ess.m("a", "inventory.track", { productId, variantId: 0, policy: "allow", minStock: 0 }, ad)).id;
    for (const siteId of ["principal", "norte"]) {
      expect((await ess.m("a", "inventory.receive", { itemId: item, siteId, quantity: 10, key: crypto.randomBytes(12).toString("hex") }, ad)).status).toBe(200);
    }
  }, 600_000);
  afterAll(async () => {
    setSiteSourceForTests(undefined);
    await ess?.close();
  });

  const stock = async () => {
    const rows = await ess.sql("a", "SELECT site_key, on_hand FROM inventory_levels WHERE item_id = ?", [item]);
    const of = (k: string) => Number(rows.find((r: any) => r.site_key === k)?.on_hand ?? 0);
    return [of(""), of("norte")];
  };

  it("ventas de dos sedes: mismo catálogo y precio, misma contabilidad y clientes, sin separar por sede", async () => {
    const sellAt = async (siteId?: string) => {
      const reg = data(await ess.m("a", "tpv.createRegister", { name: `Caja ${siteId ?? "principal"}`, ...(siteId ? { siteId } : {}) }, ad));
      const open = data(await ess.m("a", "tpv.openSession", { registerId: reg.id, openingAmount: 0 }, ad));
      const sale = await ess.m("a", "tpv.createSale", {
        sessionId: open.id,
        customerName: "Cliente Común", customerEmail: "comun@cliente-a.example",
        items: [{ productType: "experience", productId, productName: "Camiseta", quantity: 1, unitPrice: 10 }],
        payments: [{ method: "cash", amount: 10 }],
      }, ad);
      expect(sale.status).toBe(200);
      return data(sale).sale.id as number;
    };
    const ids = [await sellAt(), await sellAt("norte")];
    expect(await stock()).toEqual([9, 9]);
    const sales = await ess.sql("a", `SELECT site_id, reservationId FROM tpv_sales WHERE id IN (${ids.join(",")}) ORDER BY id`);
    expect(sales.map((s: any) => s.site_id)).toEqual([null, "norte"]);
    // Una sola ficha de cliente y un único libro de movimientos para las dos sedes
    expect((await ess.sql("a", "SELECT COUNT(*) AS n FROM clients WHERE email = 'comun@cliente-a.example'"))[0].n).toBeLessThanOrEqual(1);
    const ledger = await ess.sql("a", "SELECT COUNT(*) AS n FROM transactions");
    expect(ledger[0].n).toBeGreaterThanOrEqual(2);
    // Clientes, catálogo, precios, reservas, facturas y contabilidad no tienen columna de sede: son de la empresa
    const cols = await ess.sql("a", "SELECT DISTINCT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME IN ('site_id','siteId')");
    const withSite = new Set(cols.map((r: any) => r.t));
    const shared = ["clients", "experiences", "experience_variants", "pricing_rules", "reservations", "invoices", "transactions", "quotes", "leads"];
    const existing = await ess.sql("a", "SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()");
    expect(shared.filter((t) => !existing.some((r: any) => r.t === t))).toEqual([]);
    expect(shared.filter((t) => withSite.has(t))).toEqual([]);
    // Las reservas que generan las dos cajas conviven en el mismo listado de la empresa
    const resv = sales.map((s: any) => s.reservationId).filter(Boolean);
    expect(resv).toHaveLength(2);
  });

  it("venta online pagada: descuenta en la sede principal, no en las demás", async () => {
    expect((await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, ad)).status).toBe(200);
    const before = await stock();
    const r = await ess.m("a", "reservations.cartCheckout", { items: [{ productId, bookingDate: "2030-06-01", people: 2 }], customerName: "Cliente Web", customerEmail: "web@cliente-a.example", origin: `https://${ess.host("a")}` });
    expect(r.status).toBe(200);
    const merchantOrder = data(r).merchantOrder;
    const [res] = await ess.sql("a", "SELECT amount_total FROM reservations WHERE merchant_order = ?", [merchantOrder]);
    const n = await ess.call("a", "POST", "/api/redsys/notification", {
      raw: signedNotification({ Ds_Order: merchantOrder, Ds_Response: "0000", Ds_Amount: String(res.amount_total), Ds_AuthorisationCode: "123456" }),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(n.text).toBe("OK");
    let now = before;
    for (let i = 0; i < 60 && now[0] === before[0]; i++) {
      await new Promise((ok) => setTimeout(ok, 150));
      now = await stock();
    }
    expect(now).toEqual([before[0] - 2, before[1]]);
  });

  it("reserva dada de alta desde el panel: NO descuenta existencias", async () => {
    const before = await stock();
    const r = await ess.m("a", "crm.reservations.createManual", {
      customerName: "Cliente Teléfono", customerEmail: "telefono@cliente-a.example", productId, productName: "Camiseta",
      bookingDate: "2030-06-02", people: 2, amountTotal: 20, amountPaid: 20, channel: "TELEFONO", sendConfirmationEmail: false,
    }, ad);
    expect(r.status).toBe(200);
    await new Promise((ok) => setTimeout(ok, 1500));
    expect(await stock()).toEqual(before);
  });
});

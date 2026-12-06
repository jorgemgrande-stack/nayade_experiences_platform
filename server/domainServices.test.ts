/** «Correo profesional» y «Traer mi dominio» con respuestas simuladas: nada llega a un proveedor ni a un DNS reales. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, expect, it } from "vitest";
import { claveDePrueba } from "./mailTestKit.testkit";
import { authenticate, type Scope } from "./controlPlane/auth";
import { memoryMailAudit } from "./commerce/mailAdmin";
import { createDomainServicesRouter } from "./commerce/domainServicesApi";
import { domainTerms } from "./commerce/domainTerms";
import { createDomainServices, MemoryDomainServiceStore, apexOf, type DomainServicesDeps, type ServicesProvider } from "./commerce/domainServices";
import { domainServicesFromEnv } from "./commerce/domainServicesConfig";
import { DomainOrderError, MemoryDomainOrderStore } from "./commerce/domainOrders";
import { simulatedPayments } from "./commerce/domainPayments";
import { createDinahostingServices, parseMx, simulatedServices } from "./controlPlane/dinahostingServices";
import { mailboxPasswordProblem, type MxRecord } from "../shared/domainServices";
import { withVat, type Registrant } from "../shared/domainOrders";

const PERSON: Registrant = { holderType: "person", firstName: "Ana", lastName: "Prueba", idNumber: "12345678Z", email: "ana@example.test", phone: "+34.600000000", address: "Calle 1", city: "Madrid", province: "Madrid", postalCode: "28001", country: "ES" };
const client = { isAvailable: async (d: string) => d.startsWith("libre"), price: async () => 1400, legalForms: async () => [], accountDomains: async () => ["propio-externo.es"] };

function setup(over: Partial<ServicesProvider> = {}, o: { modes?: DomainServicesDeps["modes"]; mx?: MxRecord[]; ns?: string[] } = {}) {
  let now = Date.UTC(2026, 11, 5, 10);
  const sent: string[] = [];
  const base = simulatedServices(client);
  const provider: ServicesProvider = {
    ...base,
    buyMail: async (d) => (sent.push(`mail:${d}`), base.buyMail(d)),
    startTransfer: async (d, r, ns) => (sent.push(`transfer:${d}:${ns.join("+")}`), base.startTransfer(d, r, ns)),
    replaceMx: async (d) => void sent.push(`mx:${d}`),
    ...over,
  };
  const store = new MemoryDomainServiceStore();
  const orders = new MemoryDomainOrderStore();
  const alerts: string[] = [];
  const nameservers = { value: o.ns ?? ["ns1.actual.example", "ns2.actual.example"] };
  const deps: DomainServicesDeps = {
    modes: o.modes ?? { mail: "simulated", transfer: "simulated" },
    tenants: new Set(["*"]),
    mailPrice: { firstCents: 4000, renewCents: 4000 },
    transferPrices: { es: { firstCents: 1900, renewCents: 1900 }, com: { firstCents: 2400, renewCents: 2400 } },
    store,
    providers: { mail: provider, transfer: provider },
    payments: () => simulatedPayments(),
    dns: { nameservers: async () => nameservers.value, mx: async () => o.mx ?? [] },
    orders,
    verifiedDomains: async () => ["www.miempresa.es", "www.externo.es", "www.rechazo.es", "www.incierto.es", "www.pendiente.es", "tienda.otra.es"],
    tenantExists: async () => true,
    alert: async (s, reason) => void alerts.push(`${s.domain}:${reason}`),
    now: () => now,
  };
  const svc = createDomainServices(deps);
  const accept = (kind: "mail" | "transfer", net: number) => ({ locale: "es" as const, termsVersion: domainTerms(kind, "es", withVat(net), withVat(net)).version });
  const mail = (domain: string, orderKey = "clave-correo") => svc.createMail("t1", { orderKey, domain, expectedTotalCents: 4840, ...accept("mail", 4000), requestedBy: "user:1", returnUrl: null });
  const transfer = (domain: string, orderKey = "clave-trasl") => svc.createTransfer("t1", { orderKey, domain, expectedTotalCents: domain.endsWith(".es") ? 2299 : 2904, ...accept("transfer", domain.endsWith(".es") ? 1900 : 2400), registrant: PERSON, requestedBy: "user:1", returnUrl: null });
  return { svc, store, orders, sent, alerts, mail, transfer, nameservers, deps, later: (ms: number) => (now += ms) };
}
const code = (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof DomainOrderError ? e.code : String(e)));

describe("apagado por defecto", () => {
  it("sin modo o sin precio de venta, cada servicio queda apagado y no se puede pedir", async () => {
    const env = { CP_DOMAIN_SERVICES_TENANTS: "*", CP_DOMAIN_MAIL_MODE: "real", CP_DOMAIN_TRANSFER_MODE: "real" };
    const store = new MemoryDomainServiceStore();
    expect(domainServicesFromEnv({}, { client: client as never, store, stripeMode: "live" }).modes).toEqual({ mail: "off", transfer: "off" });
    const noPrice = domainServicesFromEnv(env, { client: client as never, store, stripeMode: "live" });
    expect(noPrice.reasons).toEqual({ mail: "no_sale_price", transfer: "no_sale_price" });
    expect(noPrice.providers).toEqual({ mail: null, transfer: null });
    const priced = { ...env, CP_DOMAIN_MAIL_PRICE: '{"first":4000,"renew":4000}' };
    expect(domainServicesFromEnv(priced, { client: client as never, store, stripeMode: "test" }).reasons.mail).toBe("stripe_not_live");
    expect(domainServicesFromEnv(priced, { client: client as never, store, stripeMode: "live" }).reasons.mail).toBe("autorenew_not_checked");
    const s = setup({}, { modes: { mail: "off", transfer: "off" } });
    expect(await code(s.mail("miempresa.es"))).toBe("not_enabled");
    expect(await code(s.transfer("otra.es"))).toBe("not_enabled");
    expect(await s.svc.state("t1")).toMatchObject({ mail: { enabled: false, price: null }, transfer: { enabled: false, prices: [] }, orders: [] });
  });
});

describe("aceptación de las condiciones", () => {
  it("se guarda la versión mostrada, su texto y el momento; con otra versión no hay pedido ni cobro", async () => {
    const s = setup();
    const q = await s.svc.mailQuote("t1", "miempresa.es");
    expect(q.terms.version).toMatch(/^mail-[0-9a-f]{16}$/);
    expect(q.terms.lines.join(" ")).toContain("48,40");
    const base = { domain: "miempresa.es", expectedTotalCents: 4840, locale: "es" as const, requestedBy: "user:1", returnUrl: null };
    expect(await code(s.svc.createMail("t1", { ...base, orderKey: "clave-vieja", termsVersion: "mail-0000000000000000" }))).toBe("terms_changed");
    expect(await s.store.list()).toEqual([]);
    const order = await s.svc.createMail("t1", { ...base, orderKey: "clave-buena", termsVersion: q.terms.version });
    expect(order.acceptance).toEqual({ ...q.terms, acceptedAt: Date.UTC(2026, 11, 5, 10) });
    expect((await s.store.get(order.id))!.acceptance).toEqual(order.acceptance);
    // Repetir el envío más tarde conserva la aceptación original
    s.later(60_000);
    expect((await s.svc.createMail("t1", { ...base, orderKey: "clave-buena", termsVersion: q.terms.version })).acceptance).toEqual(order.acceptance);
    // En alemán, otra versión y otro texto
    const german = await s.svc.mailQuote("t1", "miempresa.es", "de");
    expect(german.terms.version).not.toBe(q.terms.version);
    expect(german.terms.locale).toBe("de");
  });
});

describe("correo profesional", () => {
  it("solo para dominios comprados o conectados y verificados; muestra plan, precio y el correo que ya hay", async () => {
    const s = setup({}, { mx: [{ host: "@", value: "mx.otro.example", priority: 10 }] });
    expect(apexOf("www.miempresa.es")).toBe("miempresa.es");
    expect(apexOf("tienda.otra.es")).toBeNull();
    expect((await s.svc.state("t1")).mail.domains).toContain("miempresa.es");
    expect(await code(s.svc.mailQuote("t1", "ajeno.es"))).toBe("domain_not_verified");
    expect(await s.svc.mailQuote("t1", "miempresa.es")).toMatchObject({ mailboxes: 10, spaceGb: 50, first: { netCents: 4000, totalCents: 4840 }, currentMx: [{ value: "mx.otro.example" }] });
  });

  it("no se vende por debajo del coste del proveedor (alta 15 €, renovación 30 €)", async () => {
    const s = setup();
    s.deps.mailPrice!.renewCents = 2500;
    expect(await code(s.svc.mailQuote("t1", "miempresa.es"))).toBe("not_for_sale");
  });

  it("pagado → una sola orden; repetir envío, pago y revisiones no duplica nada", async () => {
    const s = setup();
    const a = await s.mail("miempresa.es");
    expect((await s.mail("miempresa.es")).id).toBe(a.id);
    expect(await code(s.mail("miempresa.es", "otra-clave-1"))).toBe("domain_taken");
    expect(s.sent).toEqual([]);
    expect((await s.svc.simulatePayment("t1", a.id)).status).toBe("active");
    await s.svc.refresh("t1", a.id);
    await s.svc.sweep();
    await s.svc.simulatePayment("t1", a.id);
    expect(s.sent).toEqual(["mail:miempresa.es"]);
    expect(s.store.rows[0]!.autorenewOffAt).not.toBeNull();
  });

  it("pago confirmado con alta pendiente: revisión, sin repetir la orden; se activa cuando figura en la cuenta", async () => {
    let exists: boolean | null = null;
    const s = setup({ mailExists: async () => exists });
    const a = await s.mail("pendiente.es");
    expect((await s.svc.simulatePayment("t1", a.id)).status).toBe("review");
    await s.svc.sweep();
    expect(s.sent).toEqual(["mail:pendiente.es"]);
    exists = true;
    await s.svc.sweep();
    expect(s.store.rows[0]!.status).toBe("active");
    expect(s.sent).toEqual(["mail:pendiente.es"]);
  });

  it("errores del proveedor: rechazo → devolución; sin respuesta clara → revisión; proceso interrumpido → no se reenvía", async () => {
    const s = setup();
    const r = await s.mail("rechazo.es", "clave-rechazo");
    expect((await s.svc.simulatePayment("t1", r.id)).status).toBe("refund_required");
    const u = setup({ buyMail: async () => { throw new Error("corte"); }, mailExists: async () => null });
    const o = await u.mail("incierto.es");
    expect((await u.svc.simulatePayment("t1", o.id)).status).toBe("review");
    expect(u.alerts).toContain("incierto.es:review");
    const k = setup();
    const p = await k.mail("miempresa.es");
    await k.store.update(p.id, 2, { status: "submitting", attemptedAt: Date.UTC(2026, 11, 5, 10) }, Date.UTC(2026, 11, 5, 10));
    k.later(3 * 60_000);
    await k.svc.sweep();
    expect(k.store.rows[0]!.status).toBe("review");
    expect(k.sent).toEqual([]);
    const down = setup({ mailPriceCents: async () => { throw new Error("caído"); } });
    expect(await code(down.svc.mailQuote("t1", "miempresa.es"))).toBe("provider_unavailable");
  });

  it("los MX solo cambian con confirmación de lo mostrado; fuera de Dinahosting se muestran y no se tocan", async () => {
    const s = setup();
    const a = await s.mail("miempresa.es");
    const active = await s.svc.simulatePayment("t1", a.id);
    expect(active.dns).toMatchObject({ state: "pending_confirmation", current: [{ value: "mx.otro-proveedor.example" }], next: [{ value: "mail.miempresa.es" }] });
    expect(s.sent.filter((x) => x.startsWith("mx:"))).toEqual([]);
    expect(await code(s.svc.applyDns("t1", a.id, [{ host: "@", value: "otro.example", priority: 10 }]))).toBe("dns_changed");
    expect((await s.svc.applyDns("t1", a.id, active.dns!.next)).dns!.state).toBe("applied");
    expect(s.sent.filter((x) => x.startsWith("mx:"))).toEqual(["mx:miempresa.es"]);
    const e = setup();
    const b = await e.mail("externo.es");
    const ext = await e.svc.simulatePayment("t1", b.id);
    expect(ext.dns!.state).toBe("manual");
    expect(await code(e.svc.applyDns("t1", b.id, ext.dns!.next))).toBe("dns_manual");
    expect(e.sent.filter((x) => x.startsWith("mx:"))).toEqual([]);
  });

  it("buzones: listar y crear con las reglas del proveedor, sin duplicar y hasta 10; otra empresa no los ve", async () => {
    const s = setup();
    const a = await s.mail("miempresa.es");
    expect(await code(s.svc.mailboxes("t1", a.id))).toBe("invalid_state");
    await s.svc.simulatePayment("t1", a.id);
    expect(await code(s.svc.createMailbox("t1", a.id, "info", "corta"))).toBe("invalid_password");
    expect(await s.svc.createMailbox("t1", a.id, "Info", "Clave_Segura9")).toEqual({ account: "info" });
    expect(await code(s.svc.createMailbox("t1", a.id, "info", "Clave_Segura9"))).toBe("mailbox_exists");
    for (let i = 1; i < 10; i++) await s.svc.createMailbox("t1", a.id, `buzon${"abcdefghij"[i]}`, "Clave_Segura9");
    expect(await code(s.svc.createMailbox("t1", a.id, "unomas", "Clave_Segura9"))).toBe("mailbox_limit");
    expect((await s.svc.mailboxes("t1", a.id)).mailboxes).toHaveLength(10);
    expect(await code(s.svc.mailboxes("otra", a.id))).toBe("not_found");
    expect(JSON.stringify(s.store.rows)).not.toContain("Clave_Segura9");
    expect([mailboxPasswordProblem("aaa12345", "info"), mailboxPasswordProblem("Abcd_123x", "info"), mailboxPasswordProblem("infoClave_9", "info")]).toEqual(["repeated", "digits", "contains_account"]);
  });
});

describe("traer mi dominio", () => {
  it("requisitos, coste y DNS actuales antes de pagar; .es por Red.es, el resto por correo", async () => {
    const s = setup();
    expect(await s.svc.transferQuote("t1", "otraempresa.es")).toMatchObject({ approval: "redes", first: { totalCents: 2299 }, renewal: { totalCents: 2299 }, nameservers: ["ns1.actual.example", "ns2.actual.example"] });
    expect((await s.svc.transferQuote("t1", "otraempresa.com")).approval).toBe("email");
    expect(await code(s.svc.transferQuote("t1", "libre-nombre.es"))).toBe("not_registered");
    expect(await code(s.svc.transferQuote("t1", "otraempresa.net"))).toBe("tld_not_for_sale");
    s.nameservers.value = [];
    expect(await code(s.svc.transferQuote("t1", "otraempresa.es"))).toBe("dns_unreadable");
  });

  it("pide el código, se aprueba y, activo, entra en renovaciones con la caducidad confirmada; el código no se guarda", async () => {
    const s = setup();
    const a = await s.transfer("autorizacion.es");
    const waiting = await s.svc.simulatePayment("t1", a.id);
    expect(waiting).toMatchObject({ status: "in_progress", transferState: "WAIT_AUTH" });
    expect(s.sent).toEqual(["transfer:autorizacion.es:ns1.actual.example+ns2.actual.example"]);
    const approving = await s.svc.sendAuthcode("t1", a.id, "SECRETO-XY9");
    expect(approving.transferState).toBe("WAIT_APROB");
    expect(s.orders.rows).toHaveLength(0);
    expect((await s.svc.refresh("t1", a.id)).status).toBe("active");
    await s.svc.sweep();
    expect(s.orders.rows).toHaveLength(1);
    expect(s.orders.rows[0]).toMatchObject({ domain: "autorizacion.es", status: "registered", renewalNetCents: 1900 });
    expect(s.orders.rows[0]!.expiresAt).toBe(s.store.rows[0]!.expiresAt);
    expect(s.sent).toHaveLength(1);
    expect(JSON.stringify([s.store.rows, s.orders.rows])).not.toContain("SECRETO-XY9");
    expect(await code(s.svc.sendAuthcode("t1", a.id, "SECRETO-XY9"))).toBe("invalid_state");
  });

  it("tras pagar, sin poder leer los DNS no se envía nada; se envía cuando se leen", async () => {
    const s = setup();
    const a = await s.transfer("otraempresa.es");
    s.nameservers.value = [];
    expect((await s.svc.simulatePayment("t1", a.id)).status).toBe("awaiting_payment");
    expect(s.sent).toEqual([]);
    s.nameservers.value = ["ns1.nuevo.example", "ns2.nuevo.example"];
    await s.svc.sweep();
    expect(s.sent).toEqual(["transfer:otraempresa.es:ns1.nuevo.example+ns2.nuevo.example"]);
  });

  it("rechazado → devolución; incierto → revisión y solo consulta; sin caducidad no se da por terminado", async () => {
    const rejected = setup();
    const a = await rejected.transfer("fallo.es");
    expect((await rejected.svc.simulatePayment("t1", a.id)).status).toBe("refund_required");
    const unsure = setup({ startTransfer: async () => "uncertain", transferState: async () => null });
    const b = await unsure.transfer("otraempresa.es");
    expect((await unsure.svc.simulatePayment("t1", b.id)).status).toBe("review");
    await unsure.svc.sweep();
    expect(unsure.store.rows[0]!.status).toBe("review");
    const noDate = setup({ transferState: async () => "ACTIVE", expiryOf: async () => null });
    const c = await noDate.transfer("otraempresa.es");
    expect((await noDate.svc.simulatePayment("t1", c.id)).status).toBe("in_progress");
    expect(noDate.orders.rows).toHaveLength(0);
  });

  it("un pedido sin pagar caduca sin enviar nada", async () => {
    const s = setup();
    await s.transfer("otraempresa.es");
    s.later(25 * 3_600_000);
    await s.svc.sweep();
    expect(s.store.rows[0]!.status).toBe("cancelled");
    expect(s.sent).toEqual([]);
  });
});

describe("dominios que ya están en la cuenta", () => {
  it("se bloquean antes del pago aunque no se compraran en Elephant; sin poder saberlo tampoco se ofrecen", async () => {
    const s = setup();
    expect(await code(s.svc.transferQuote("t1", "propio-externo.es"))).toBe("already_ours");
    expect(await code(s.transfer("propio-externo.es"))).toBe("already_ours");
    expect(s.store.rows).toEqual([]);
    const down = setup({ inAccount: async () => { throw new Error("caído"); } });
    expect(await code(down.transfer("otraempresa.es"))).toBe("provider_unavailable");
    expect(down.store.rows).toEqual([]);
  });
});

describe("proveedor real, con respuestas de mentira", () => {
  function provider(replies: Record<string, unknown>) {
    const calls: Record<string, string>[] = [];
    const fetch = (async (_u: string, init: { body: URLSearchParams }) => {
      const p = Object.fromEntries(init.body);
      calls.push(p);
      const r = replies[p.command!];
      if (r === "corte") throw new Error("red");
      return { status: 200, json: async () => r ?? { responseCode: 1000, data: null } };
    }) as unknown as typeof globalThis.fetch;
    return { calls, api: createDinahostingServices({ username: "u", password: "p", client: client as never, fetch }) };
  }

  it("correo: plan 10 a 12 meses; rechazo y corte se distinguen y no se reintenta", async () => {
    const s = provider({ Billing_Price_Hosting: { responseCode: 1000, data: 15 }, Billing_Buy_Hosting: { responseCode: 2306 } });
    expect(await s.api.mailPriceCents("create")).toBe(1500);
    expect(s.calls[0]).toMatchObject({ period: "12", hostingType: "10", serverOs: "LINUX" });
    expect(await s.api.buyMail("miempresa.es")).toBe("rejected");
    const cut = provider({ Billing_Buy_Hosting: "corte" });
    expect(await cut.api.buyMail("miempresa.es")).toBe("uncertain");
    expect(cut.calls).toHaveLength(1);
  });

  it("traslado: conserva los DNS, envía el código aparte y un estado raro es «desconocido»", async () => {
    const s = provider({ Domain_Transfer_GetStatus: { responseCode: 1000, data: "LO_QUE_SEA" } });
    await s.api.startTransfer("otraempresa.es", PERSON, ["ns1.actual.example", "ns2.actual.example"]);
    expect(s.calls[0]).toMatchObject({ command: "Billing_Transfer_Domain", "dnss[0]": "ns1.actual.example", "dnss[1]": "ns2.actual.example" });
    expect(JSON.stringify(s.calls[0])).not.toMatch(/authcode/i);
    expect(await s.api.transferState("otraempresa.es")).toBe("UNKNOWN");
    await s.api.sendAuthcode("otraempresa.es", "ABC-123");
    expect(s.calls.slice(-2).map((c) => c.command)).toEqual(["Domain_Transfer_SetAuthcode", "Domain_Transfer_Restart"]);
  });

  it("DNS: respuesta no reconocida no se toca; al cambiar, primero añade y solo borra MX", async () => {
    expect(parseMx([{ address: "mx.a.example", priority: 10 }])).toEqual([{ host: "@", value: "mx.a.example", priority: 10 }]);
    expect(parseMx([{ otra: "cosa" }])).toBeNull();
    expect(parseMx("ok")).toBeNull();
    const s = provider({});
    await s.api.replaceMx("miempresa.es", [{ host: "@", value: "viejo.example", priority: 10 }], [{ host: "@", value: "mail.miempresa.es", priority: 10 }]);
    expect(s.calls.map((c) => c.command)).toEqual(["Domain_Zone_AddTypeMX", "Domain_Zone_DeleteTypeMX"]);
    expect(s.calls.every((c) => /MX$/.test(c.command!))).toBe(true);
  });
});

describe("por HTTP", () => {
  it("exige commerce:domain-register y los errores no devuelven el código ni la contraseña", async () => {
    const s = setup();
    const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
    const BUYER = "token-sintetico-comprador", SEARCH = "token-sintetico-buscador";
    const app = express();
    app.use(express.json());
    app.use(authenticate([token(BUYER, ["commerce:domain-register"]), token(SEARCH, ["commerce:domain-search", "commerce:purchase", "commerce:support"])]));
    app.use("/commerce", createDomainServicesRouter(s.svc));
    const server = http.createServer(app).listen(0);
    const call = async (who: string, method: string, url: string, body?: unknown) => {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/commerce/tenants/t1-uno${url}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, text: await r.text() };
    };
    try {
      expect((await call(SEARCH, "GET", "/domain-services")).status).toBe(403);
      expect((await call(BUYER, "GET", "/domain-services")).status).toBe(200);
      const bad = await call(BUYER, "POST", "/domain-services/1/authcode", { code: "SECRETO-1234", otro: 1 });
      expect(bad.status).toBe(400);
      expect(bad.text).not.toContain("SECRETO-1234");
      const box = await call(BUYER, "POST", "/domain-services/9/mailboxes", { account: "info", password: "Clave_Segura9" });
      expect(box.status).toBe(404);
      expect(box.text).not.toContain("Clave_Segura9");
      expect((await call(BUYER, "POST", "/domain-services/1/dns", { confirm: false, records: [] })).status).toBe(400);
    } finally {
      server.close();
    }
  });
});

const NUEVA = claveDePrueba();

describe("gestión del correo por HTTP", () => {
  it("lecturas y operaciones llegan con sus datos; solo con el permiso y sin devolver contraseñas", async () => {
    const s = setup();
    const a = await s.mail("miempresa.es");
    await s.svc.simulatePayment("t1", a.id);
    const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
    const BUYER = "token-sintetico-comprador", SEARCH = "token-sintetico-buscador";
    const app = express();
    app.use(express.json());
    app.use(authenticate([token(BUYER, ["commerce:domain-register"]), token(SEARCH, ["commerce:domain-search"])]));
    app.use("/commerce", createDomainServicesRouter(createDomainServices({ ...s.deps, mailAudit: memoryMailAudit() })));
    const server = http.createServer(app).listen(0);
    const call = async (who: string, tenant: string, what: "view" | "action", body: unknown) => {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/commerce/tenants/${tenant}/domain-services/${a.id}/mail/${what}`, { method: "POST", headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, body: JSON.stringify(body) });
      return { status: r.status, text: await r.text() };
    };
    try {
      const create = { op: "box.create", params: { account: "info", password: NUEVA }, requestedBy: "user:1" };
      expect((await call(SEARCH, "t1", "action", create)).status).toBe(403);
      // La empresa «t1» del resto de pruebas es un identificador corto: aquí se usa tal cual lo valida la API
      expect((await call(BUYER, "otra-empresa", "action", create)).status).toBe(404);
      const made = await call(BUYER, "t1", "action", create);
      expect([made.status, made.text]).toEqual([200, '{"result":"applied"}']);
      const day = await call(BUYER, "t1", "view", { view: "backups", date: "2026-12-05 03:00:00" });
      expect(day.status).toBe(200);
      expect(JSON.parse(day.text).accounts).toEqual({ ok: true, value: ["info"] });
      expect((await call(BUYER, "t1", "view", { view: "backups", date: "ayer" })).status).toBe(400);
      const bad = await call(BUYER, "t1", "action", { ...create, params: { account: "info", password: NUEVA, hosting: "otro.es" } });
      expect(bad.status).toBe(400);
      expect(bad.text).not.toContain(NUEVA);
    } finally {
      server.close();
    }
  });
});

describe("gestión del correo contratado", () => {
  it("solo con el servicio activo y de la propia empresa; sin historial no se cambia nada", async () => {
    const s = setup();
    const a = await s.mail("miempresa.es");
    const create = { op: "box.create", params: { account: "info", password: NUEVA }, actor: "user:1" };
    // Pedido sin pagar: todavía no hay gestión
    expect(await code(s.svc.mailView("t1", a.id, "boxes"))).toBe("invalid_state");
    expect(await code(s.svc.mailAction("t1", a.id, create))).toBe("invalid_state");
    await s.svc.simulatePayment("t1", a.id);
    expect(await code(s.svc.mailView("otra", a.id, "boxes"))).toBe("not_found");
    expect(await code(s.svc.mailAction("otra", a.id, create))).toBe("not_found");
    // Sin la tabla del historial se puede mirar, pero no cambiar
    expect(await code(s.svc.mailAction("t1", a.id, create))).toBe("not_enabled");
    expect(await s.svc.mailView("t1", a.id, "boxes")).toMatchObject({ boxes: [], limit: 10 });

    const audited = createDomainServices({ ...s.deps, mailAudit: memoryMailAudit() });
    expect(await audited.mailAction("t1", a.id, create)).toEqual({ result: "applied" });
    expect(await audited.mailView("t1", a.id, "boxes")).toMatchObject({ boxes: [{ account: "info", disabled: false }] });
    expect(await audited.mailView("t1", a.id, "history")).toMatchObject({ events: [{ op: "box.create", target: "info@miempresa.es", result: "applied" }] });
  });
});

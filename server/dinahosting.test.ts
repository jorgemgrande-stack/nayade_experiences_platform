/**
 * Registrador de dominios (primera entrega), con respuestas SIMULADAS y sin credenciales reales: formato de la petición,
 * lectura estricta, clasificación del alta, comprobación del estado ante la duda, búsqueda y permisos.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { createDinahostingClient, dinahostingFromEnv, DinahostingError } from "./controlPlane/dinahostingClient";
import { classifyRegistration, resolveUncertain } from "./controlPlane/dinahostingOutcome";
import { createDomainSearch, createPanelDomainSearchRouter, createRegistrarOperatorRouter, checkRegistrar, SEARCH_LIMIT } from "./commerce/panelDomainSearch";
import { authenticate, hashToken, type Scope } from "./controlPlane/auth";
import { parseSearchTerm } from "../shared/domainSearch";
import { commerceClientFromEnv } from "./commerceClient";
import { createPanelDomainsRouter } from "./commerce/panelDomains";

type Sent = { url: string; init: RequestInit; params: Record<string, string> };

/** Proveedor simulado: responde según el comando y anota lo que se le envió. */
function fake(answer: (p: Record<string, string>) => unknown, sent: Sent[] = []) {
  const fetchFake = (async (url: string, init: RequestInit) => {
    const params = Object.fromEntries(init.body as URLSearchParams);
    sent.push({ url, init, params });
    const out = answer(params);
    if (out instanceof Error) throw out;
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200 });
  }) as unknown as typeof fetch;
  return { sent, client: createDinahostingClient({ username: "usuario-sintetico", password: "clave-sintetica", fetch: fetchFake }) };
}
const ok = (data: unknown) => ({ responseCode: 1000, data });
const normal = (p: Record<string, string>) => {
  if (p.command === "System_TestSimulation") return ok(p.SIMULATE === "true");
  if (p.command === "Domain_CheckForRegister") return ok(!p.domain!.startsWith("ocupado"));
  if (p.command === "Billing_Price_Domain") return ok(p.action === "create" ? 9.95 : "12.50");
  if (p.command === "Payment_Credit_GetTotal") return ok(120.5);
  if (p.command === "Payment_Credit_GetDetailed") return ok({ credit: 100, bonos: 20.5 });
  return { responseCode: 2201, errors: [{ code: 2201, message: "Authorization error." }] };
};

describe("cliente: formato de la petición y lectura de la respuesta", () => {
  it("POST de formulario con Basic en la cabecera; las credenciales nunca van en la URL ni en el cuerpo", async () => {
    const { client, sent } = fake(normal);
    expect(await client.isAvailable("miempresa.es")).toBe(true);
    const { url, init, params } = sent[0]!;
    expect(url).toBe("https://dinahosting.com/special/api.php");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("error");
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from("usuario-sintetico:clave-sintetica").toString("base64")}`);
    expect(params).toEqual({ command: "Domain_CheckForRegister", domain: "miempresa.es", responseType: "Json" });
  });

  it("tarifa con los parámetros documentados, en céntimos", async () => {
    const { client, sent } = fake(normal);
    expect(await client.price("es", "create")).toBe(995);
    expect(await client.price("es", "renew")).toBe(1250);
    expect(sent[0]!.params).toMatchObject({ tld: "es", period: "1", action: "create", currency: "EUR" });
  });

  it("System_TestSimulation: SIMULATE=true solo en la primera; se exige true con él y false sin él", async () => {
    const { client, sent } = fake(normal);
    expect(await client.testSimulation()).toEqual({ withFlag: true, withoutFlag: false, ok: true });
    expect(sent.map((s) => s.params.SIMULATE)).toEqual(["true", undefined]);
    expect((await fake(() => ok(false)).client.testSimulation()).ok).toBe(false);
  });

  it.each([
    ["red caída", () => new Error("ECONNRESET"), "transport"],
    ["HTTP 500", () => new Response("x", { status: 500 }), "http"],
    ["no es JSON", () => new Response("<html>", { status: 200 }), "invalid_response"],
    ["sin responseCode", () => ({ data: true }), "invalid_response"],
    ["disponibilidad que no es booleana", () => ok("true"), "invalid_response"],
    ["error del proveedor", () => ({ responseCode: 2200, errors: [{ code: 2200 }] }), "rejected"],
    ["éxito con un error dentro", () => ({ responseCode: 1000, data: true, errors: [{ code: "2400" }] }), "rejected"],
  ])("%s → error %s, sin la clave en el mensaje", async (_n, answer, kind) => {
    const e = (await fake(answer).client.isAvailable("a.es").catch((x: unknown) => x)) as DinahostingError;
    expect(e).toBeInstanceOf(DinahostingError);
    expect(e.kind).toBe(kind);
    expect(`${e.message} ${e.stack}`).not.toContain("clave-sintetica");
  });

  it("un errors vacío en una respuesta correcta no es un fallo; el saldo se lee en céntimos", async () => {
    expect(await fake(() => ({ responseCode: 1000, data: true, errors: [] })).client.isAvailable("a.es")).toBe(true);
    expect(await fake(normal).client.balance()).toEqual({ totalCents: 12050, creditCents: 10000, vouchersCents: 2050 });
  });

  it("sin secretos no hay registrador", () => {
    expect(dinahostingFromEnv({})).toBeNull();
    expect(dinahostingFromEnv({ CP_DINAHOSTING_API_USER: "u" })).toBeNull();
    expect(dinahostingFromEnv({ CP_DINAHOSTING_API_USER: "u:v", CP_DINAHOSTING_API_PASSWORD: "p" })).toBeNull();
    expect(dinahostingFromEnv({ CP_DINAHOSTING_API_USER: "u", CP_DINAHOSTING_API_PASSWORD: "p" })).not.toBeNull();
  });

  it("la compra no existe en esta entrega: ningún comando de compra, renovación ni modificación", async () => {
    const src = ["server/controlPlane/dinahostingClient.ts", "server/controlPlane/dinahostingOutcome.ts", "server/commerce/panelDomainSearch.ts", "scripts/railway/dinahosting-check.ts"]
      .map((f) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8"))
      .join("\n");
    expect(src).not.toMatch(/Billing_Buy|Billing_Renew|Billing_Transfer|Billing_Autorenew|Domain_Zone_|Domain_Contacts_Set|Domain_Dnss_Set/);
    const { client, sent } = fake(normal);
    await expect(client.send("Billing_Buy_Domain" as never)).rejects.toThrow("Comando no permitido");
    expect(sent).toHaveLength(0);
  });
});

describe("preparación del alta: éxito, pendiente, rechazo o incierto", () => {
  it.each([
    [1000, "success"], [1001, "pending"], [3608, "rejected"], [2105, "rejected"], [2200, "rejected"], [2306, "rejected"],
    [2302, "uncertain"], [2400, "uncertain"], [2500, "uncertain"], [2501, "uncertain"], [9999, "uncertain"],
  ])("código %i → %s", (code, outcome) => expect(classifyRegistration({ code })).toBe(outcome));

  it("sin respuesta, HTTP raro o respuesta ilegible → incierto, nunca rechazo", () => {
    for (const kind of ["transport", "http", "invalid_response"] as const) expect(classifyRegistration(new DinahostingError(kind, "x"))).toBe("uncertain");
    expect(classifyRegistration(new DinahostingError("rejected", "x", 3608))).toBe("rejected");
  });

  const state = (status: unknown, free: boolean) =>
    resolveUncertain(fake((p) => (p.command === "Domain_Status_Get" ? status : ok(free))).client, "miempresa.es");

  it("ante la duda se consulta primero el estado; solo «no es nuestro y sigue libre» permite proponer reintento", async () => {
    expect(await state(ok("clientTransferProhibited"), false)).toBe("in_account");
    expect(await state({ responseCode: 2201 }, true)).toBe("not_registered");
    expect(await state({ responseCode: 2303 }, false)).toBe("unknown");
    expect(await state({ responseCode: 2500 }, true)).toBe("unknown");
    expect(await state(new Error("sin red"), true)).toBe("unknown");
    const { client, sent } = fake((p) => (p.command === "Domain_Status_Get" ? { responseCode: 2201 } : ok(true)));
    await resolveUncertain(client, "miempresa.es");
    expect(sent.map((s) => s.params.command)).toEqual(["Domain_Status_Get", "Domain_CheckForRegister"]);
  });
});

describe("búsqueda del panel", () => {
  const svc = (answer = normal, now?: () => number) => {
    const f = fake(answer);
    return { ...f, search: createDomainSearch({ client: f.client, tenantExists: async (t) => t !== "t9-nadie", now }) };
  };

  it("lo que se escribe: nombre suelto → cuatro extensiones; dominio completo → solo esa; lo demás, rechazado", () => {
    expect((parseSearchTerm("MiEmpresa") as { domain: string }[]).map((d) => d.domain)).toEqual(["miempresa.es", "miempresa.com", "miempresa.net", "miempresa.org"]);
    expect(parseSearchTerm("https://www.miempresa.es/contacto")).toEqual([{ domain: "miempresa.es", tld: "es" }]);
    for (const bad of ["", "a b", "peña.es", "empresa.com.es", "empresa.dev", "-a.es", "ab--c.es", "a@b.es"]) expect(parseSearchTerm(bad), bad).toHaveProperty("error");
  });

  it("libre u ocupado y nada más: la empresa no recibe tarifas ni se consultan", async () => {
    const { search, sent } = svc();
    expect((await search.search("t1-uno", "miempresa.es")).body).toEqual({ search: { items: [{ domain: "miempresa.es", tld: "es", status: "available" }] } });
    expect((await search.search("t1-uno", "ocupado.es")).body).toEqual({ search: { items: [{ domain: "ocupado.es", tld: "es", status: "unavailable" }] } });
    expect(sent.map((s) => s.params.command)).toEqual(["Domain_CheckForRegister", "Domain_CheckForRegister"]);
  });

  it("proveedor caído: 503 con texto claro; fallo en una extensión: las demás se ven", async () => {
    expect((await svc(() => new Error("x")).search.search("t1-uno", "a.es")).status).toBe(503);
    const r = await svc((p) => (p.domain === "a.com" ? { responseCode: 2400 } : ok(true))).search.search("t1-uno", "a");
    expect(r.body).toMatchObject({ search: { items: [{ status: "available" }, { status: "error" }, { status: "available" }, { status: "available" }] } });
  });

  it("límite por empresa, empresa inexistente y sin credenciales", async () => {
    let t = 0;
    const { search } = svc(normal, () => t);
    for (let i = 0; i < SEARCH_LIMIT.perTenant; i++) expect((await search.search("t1-uno", "a.es")).status).toBe(200);
    expect((await search.search("t1-uno", "a.es")).status).toBe(429);
    expect((await search.search("t2-dos", "a.es")).status).toBe(200);
    t += SEARCH_LIMIT.windowMs;
    expect((await search.search("t1-uno", "a.es")).status).toBe(200);
    expect((await search.search("t9-nadie", "a.es")).status).toBe(404);
    const off = createDomainSearch({ client: null, tenantExists: async () => true });
    expect(off.enabled()).toBe(false);
    expect((await off.search("t1-uno", "a.es")).status).toBe(503);
  });

  it("la comprobación con credenciales para en la simulación si no responde como dice la documentación", async () => {
    const bad = fake(() => ok(false));
    expect(await checkRegistrar(bad.client, { domain: "a.es", tld: "es" })).toHaveProperty("stopped");
    expect(bad.sent.map((s) => s.params.command)).toEqual(["System_TestSimulation", "System_TestSimulation"]);
    expect(await checkRegistrar(fake(normal).client, { domain: "a.es", tld: "es" })).toMatchObject({ available: true, balance: { totalCents: 12050 } });
  });
});

describe("permisos: el saldo es solo del equipo operador", () => {
  const token = (id: string, scopes: Scope[]) => ({ id, sha256: crypto.createHash("sha256").update(id).digest("hex"), scopes });
  const CORE = "token-sintetico-del-core", OPERADOR = "token-sintetico-operador";
  const tokens = [token(CORE, ["commerce:support", "commerce:purchase"]), token(OPERADOR, ["margins:read"])];
  const client = fake(normal).client;
  const app = express();
  app.use(express.json());
  app.use(authenticate(tokens));
  app.use("/commerce", createPanelDomainSearchRouter(createDomainSearch({ client, tenantExists: async () => true })));
  app.use(createRegistrarOperatorRouter(client));
  const server = http.createServer(app).listen(0);
  afterAll(() => void server.close());
  const call = async (who: string, method: string, url: string, body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: r.status, text: await r.text() };
  };

  it("el Core busca para su empresa, pero no ve saldo ni comprobaciones; el operador sí", async () => {
    expect(hashToken(CORE)).toBe(tokens[0]!.sha256);
    const search = await call(CORE, "POST", "/commerce/tenants/t1-uno/domain-search", { term: "miempresa.es" });
    expect(search.status).toBe(200);
    expect(search.text).not.toMatch(/balance|totalCents|creditCents|price|Cents|vat/);
    expect((await call(CORE, "GET", "/domain-registrar/balance")).status).toBe(403);
    expect((await call(CORE, "GET", "/domain-registrar/check?domain=a.es")).status).toBe(403);
    expect((await call(OPERADOR, "GET", "/domain-registrar/balance")).text).toContain("12050");
    expect((await call(OPERADOR, "POST", "/commerce/tenants/t1-uno/domain-search", { term: "a.es" })).status).toBe(403);
  });
});

describe("cadena completa: canal del Core → plano de control (HTTP local, proveedor simulado)", () => {
  const TOKEN = "token-sintetico-del-core";
  const app = express();
  app.use(express.json());
  app.use("/cp/v1", authenticate([{ id: "core", sha256: hashToken(TOKEN), scopes: ["commerce:support"] }]));
  app.use("/cp/v1/commerce", createPanelDomainSearchRouter(createDomainSearch({ client: fake(normal).client, tenantExists: async () => true })));
  const server = http.createServer(app).listen(0);
  afterAll(() => void server.close());

  it("el cliente del Core obtiene el estado y la búsqueda, y recibe el error con su texto", async () => {
    const core = commerceClientFromEnv({ NODE_ENV: "test", CP_COMMERCE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, CP_COMMERCE_TOKEN: TOKEN })!;
    expect(await core.domainSearchStatus!("t1-uno")).toEqual({ enabled: true });
    expect(await core.domainSearch!("t1-uno", { term: "miempresa" })).toMatchObject({ items: [{ domain: "miempresa.es" }, { domain: "miempresa.com" }, { domain: "miempresa.net" }, { domain: "miempresa.org" }] });
    await expect(core.domainSearch!("t1-uno", { term: "empresa.dev" })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("solo se pueden buscar") });
  });
});

describe("permiso mínimo commerce:domain-search: abre la búsqueda y nada más", () => {
  const TOKEN = "token-sintetico-solo-busqueda";
  const app = express();
  app.use(express.json());
  app.use(authenticate([{ id: "core", sha256: hashToken(TOKEN), scopes: ["commerce:withdrawal", "commerce:domain-search"] }]));
  const unused = new Proxy({}, { get: () => () => Promise.reject(new Error("no debe llegar al servicio")) }) as never;
  app.use("/commerce", createPanelDomainSearchRouter(createDomainSearch({ client: fake(normal).client, tenantExists: async () => true })));
  app.use("/commerce", createPanelDomainsRouter(unused));
  app.use(createRegistrarOperatorRouter(fake(normal).client));
  const server = http.createServer(app).listen(0);
  afterAll(() => void server.close());
  const status = async (method: string, url: string, body?: unknown) =>
    (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) })).status;

  it("busca; no conecta, no desconecta, no ve dominios conectados, ni tarifas ni saldo", async () => {
    expect(await status("GET", "/commerce/tenants/t1-uno/domain-search")).toBe(200);
    expect(await status("POST", "/commerce/tenants/t1-uno/domain-search", { term: "a.es" })).toBe(200);
    expect(await status("GET", "/commerce/tenants/t1-uno/domains")).toBe(403);
    expect(await status("POST", "/commerce/tenants/t1-uno/domains", { domain: "www.a.es" })).toBe(403);
    expect(await status("POST", "/commerce/tenants/t1-uno/domains/www.a.es/disconnect", {})).toBe(403);
    expect(await status("GET", "/domain-registrar/balance")).toBe(403);
    expect(await status("GET", "/domain-registrar/check?domain=a.es")).toBe(403);
  });

  it("ningún otro fichero del plano de control acepta ese permiso", () => {
    const root = path.resolve(__dirname);
    const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /(?<!\.test)\.ts$/.test(e.name) ? [path.join(dir, e.name)] : []));
    const using = files(root).filter((f) => fs.readFileSync(f, "utf8").includes("commerce:domain-search")).map((f) => path.relative(root, f).replace(/\\/g, "/")).sort();
    expect(using).toEqual(["commerce/panelDomainSearch.ts", "controlPlane/auth.ts"]);
  }, 30_000);
});

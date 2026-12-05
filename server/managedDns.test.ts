/**
 * «Conectar a mi web» con DNS automático: registros en una zona de nuestra cuenta, correo intacto, aislamiento entre
 * empresas y activación solo con HTTPS. Registrador, DNS, proveedor y HTTPS simulados: no se toca nada real.
 */
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { TenantRegistryService, type Actor } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import { CustomDomainService, CustomDomainError } from "./controlPlane/customDomains";
import type { DomainProvider, ProviderDomainStatus } from "./controlPlane/domainProvider";
import { AUTHORITATIVE, autoDnsHosts, createDinahostingDns, type PublicRecords } from "./controlPlane/managedDns";
import { domainCheckValue } from "./_core/tenantRegistry/domainCheck";

const TARGET = "abc123.up.railway.app";
const OP: Actor = { type: "operator", id: "op" };

/** Una zona de mentira que se ve en el «DNS público» en cuanto se escribe. */
function zone(initial: { a?: Record<string, string[]>; cname?: Record<string, string[]>; txt?: Record<string, string[]> } = {}) {
  const a = new Map(Object.entries(initial.a ?? {}));
  const cname = new Map(Object.entries(initial.cname ?? {}));
  const txt = new Map(Object.entries(initial.txt ?? {}));
  const calls: Record<string, string>[] = [];
  const codes = new Map<string, number>();
  const ns = new Map<string, string[]>([["miempresa.es", ["ns.gestiondecuenta.com", "ns2.gestiondecuenta.com"]]]);
  const records: PublicRecords = { ns: async (z) => ns.get(z) ?? [], txt: async (n) => txt.get(n) ?? [], cname: async (n) => cname.get(n) ?? [], a: async (n) => a.get(n) ?? [], aaaa: async () => [] };
  const fetch = (async (_u: string, init: { body: URLSearchParams }) => {
    const p = Object.fromEntries(init.body);
    calls.push(p);
    const code = codes.get(p.command!) ?? 1000;
    const fqdn = `${p.hostname}.${p.domain}`;
    if (code === 1000) {
      if (p.command === "Domain_Zone_AddTypeTXT") txt.set(fqdn, [p.text!]);
      if (p.command === "Domain_Zone_AddTypeCname") cname.set(fqdn, [p.destinationHostname!]);
      if (p.command === "Domain_Zone_DeleteTypeCname") cname.delete(fqdn);
      if (p.command === "Domain_Zone_DeleteTypeA") a.delete(fqdn);
      if (p.command === "Domain_Zone_AddTypeA") a.set(fqdn, [p.ip!]);
    }
    return { status: 200, json: async () => ({ responseCode: code }) };
  }) as unknown as typeof globalThis.fetch;
  return { a, cname, txt, calls, codes, records, fetch, ns };
}

async function setup(z = zone()) {
  const store = new MemoryTenantRegistryStore();
  const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
  const registry = new TenantRegistryService(store, () => ring);
  for (const id of ["alfa", "beta"]) {
    await registry.createTenant({ id, displayName: id }, OP);
    await registry.setStatus(id, "active", OP);
  }
  let certificate: ProviderDomainStatus["certificate"] = "pending";
  const registered = new Set<string>();
  const view = (domain: string): ProviderDomainStatus => ({
    provider: "railway",
    registered: registered.has(domain),
    certificate,
    detail: "",
    records: registered.has(domain) ? [{ type: "CNAME", fqdn: domain, hostlabel: "www", zone: "x", value: TARGET, current: "", propagated: (z.cname.get(domain) ?? []).includes(TARGET), purpose: "traffic" }] : [],
    ownership: registered.has(domain) ? { host: "_railway-verify.www", value: "railway-verify=abc" } : undefined,
  });
  const provider: DomainProvider = { name: "railway", ensure: async (d) => (registered.add(d), view(d)), status: async (d) => view(d), remove: async (d) => void registered.delete(d) };
  let now = Date.UTC(2026, 11, 5);
  let https = false;
  const dnsLookup = {
    resolveTxt: async (h: string) => (z.txt.get(h) ?? []).map((x) => [x]),
    resolveCname: async (h: string) => z.cname.get(h) ?? [],
  };
  const managedDns = createDinahostingDns({ username: "u", password: "p", ownedZones: async (t) => (t === "alfa" ? ["miempresa.es"] : []), records: z.records, fetch: z.fetch });
  const svc = new CustomDomainService({
    reader: store,
    registry,
    provider,
    allowance: async () => ({ allowed: true, reason: null, max: 3 }),
    dns: dnsLookup,
    managedDns,
    probe: async (domain, expected) => (https && expected === domainCheckValue("alfa", domain) ? { ok: true, detail: "ok" } : { ok: false, detail: "El certificado HTTPS aún no es válido" }),
    now: () => now,
  });
  return { svc, z, managedDns, store, issue: () => (certificate = "issued"), serveHttps: () => (https = true), later: (ms: number) => (now += ms) };
}
const commands = (z: ReturnType<typeof zone>) => z.calls.map((c) => `${c.command}:${c.hostname}`);

describe("zona gestionada", () => {
  it("crea el TXT y los registros de Railway, no toca MX y solo queda conectado con HTTPS", async () => {
    const s = await setup();
    const added = await s.svc.add("alfa", "www.miempresa.es");
    expect(added.managedDns).toMatchObject({ state: "auto" });
    expect(commands(s.z)[0]).toBe("Domain_Zone_AddTypeTXT:_elephant-verify.www");
    const v = await s.svc.check("alfa", "www.miempresa.es");
    expect(commands(s.z)).toContain("Domain_Zone_AddTypeCname:www");
    expect(commands(s.z)).toContain("Domain_Zone_AddTypeTXT:_railway-verify.www");
    expect(v.stage).not.toBe("active");
    s.issue();
    expect((await s.svc.check("alfa", "www.miempresa.es")).stage).toBe("checking");
    s.serveHttps();
    expect((await s.svc.check("alfa", "www.miempresa.es")).stage).toBe("active");
    expect(s.z.calls.some((c) => /MX|SPF|Delete/.test(c.command!))).toBe(false);
    expect(s.z.calls.every((c) => c.domain === "miempresa.es" && c.hostname)).toBe(true);
    // Activo: ya no se escribe nada más
    const n = s.z.calls.length;
    s.later(3 * 3_600_000);
    await s.svc.check("alfa", "www.miempresa.es");
    expect(s.z.calls).toHaveLength(n);
  });

  it("las comprobaciones repetidas no vuelven a pedir lo ya pedido", async () => {
    const s = await setup();
    s.z.codes.set("Domain_Zone_AddTypeCname", 2400);
    await s.svc.add("alfa", "www.miempresa.es");
    for (let i = 0; i < 5; i++) await s.svc.check("alfa", "www.miempresa.es");
    expect(commands(s.z).filter((c) => c === "Domain_Zone_AddTypeCname:www")).toHaveLength(1);
    expect((await s.svc.check("alfa", "www.miempresa.es")).managedDns).toMatchObject({ state: "auto" });
    s.later(2 * 3_600_000);
    expect((await s.svc.check("alfa", "www.miempresa.es")).managedDns).toMatchObject({ state: "manual" });
  });

  it("con otra web en ese nombre no la pisa: pide confirmación y entonces sustituye solo A/CNAME", async () => {
    const s = await setup(zone({ a: { "www.miempresa.es": ["203.0.113.7"] } }));
    await s.svc.add("alfa", "www.miempresa.es");
    const v = await s.svc.check("alfa", "www.miempresa.es");
    expect(v.managedDns).toMatchObject({ state: "conflict", current: ["A 203.0.113.7"] });
    expect(commands(s.z).filter((c) => /Cname:www|DeleteTypeA/.test(c))).toEqual([]);
    await s.svc.replaceDns("alfa", "www.miempresa.es");
    expect(commands(s.z)).toEqual(expect.arrayContaining(["Domain_Zone_DeleteTypeA:www", "Domain_Zone_AddTypeCname:www"]));
    expect(s.z.calls.some((c) => /MX/.test(c.command!))).toBe(false);
    expect(s.z.cname.get("www.miempresa.es")).toEqual([TARGET]);
    await expect(s.svc.replaceDns("alfa", "www.miempresa.es")).rejects.toBeInstanceOf(CustomDomainError);
  });

  it("otra empresa no puede usar nuestra cuenta sobre un dominio que no es suyo", async () => {
    const s = await setup();
    const added = await s.svc.add("beta", "www.miempresa.es");
    expect(added.managedDns).toBeNull();
    await s.svc.check("beta", "www.miempresa.es");
    expect(s.z.calls).toEqual([]);
    expect(await s.managedDns.zoneFor("beta", "www.miempresa.es")).toBeNull();
    await expect(s.svc.replaceDns("beta", "www.miempresa.es")).rejects.toMatchObject({ code: "no_conflict" });
  });

  it("con los servidores de nombres en otro proveedor (o ilegibles) no se escribe: instrucciones manuales", async () => {
    const s = await setup();
    for (const servers of [["ns1.otro.example", "ns2.otro.example"], ["ns.gestiondecuenta.com", "ns1.otro.example"], [], ["ns.gestiondecuenta.com.atacante.example"]]) {
      s.z.ns.set("miempresa.es", servers);
      expect(await s.managedDns.zoneFor("alfa", "www.miempresa.es"), servers.join()).toBeNull();
    }
    expect((await s.svc.add("alfa", "www.miempresa.es")).managedDns).toBeNull();
    expect(s.z.calls).toEqual([]);
  });

  it("la raíz de la zona y los dominios externos se quedan en manual", async () => {
    const s = await setup();
    expect(await s.managedDns.zoneFor("alfa", "miempresa.es")).toBeNull();
    expect(await s.managedDns.zoneFor("alfa", "www.externo.es")).toBeNull();
    expect(await s.managedDns.apply("miempresa.es", { type: "CNAME", fqdn: "miempresa.es", value: TARGET })).toEqual({ result: "failed" });
    expect(await s.managedDns.apply("miempresa.es", { type: "TXT", fqdn: "_x.otra.es", value: "v" })).toEqual({ result: "failed" });
    expect(s.z.calls).toEqual([]);
  });

  it("sin poder leer el DNS no se actúa; un TXT propio antiguo se sustituye, uno ajeno no", async () => {
    const z = zone();
    const broken = createDinahostingDns({ username: "u", password: "p", ownedZones: async () => [], fetch: z.fetch, records: { ...z.records, cname: async () => { throw Object.assign(new Error("SERVFAIL"), { code: "SERVFAIL" }); } } });
    expect(await broken.apply("miempresa.es", { type: "CNAME", fqdn: "www.miempresa.es", value: TARGET })).toEqual({ result: "failed" });
    expect(z.calls).toEqual([]);
    const s = await setup();
    s.z.codes.set("Domain_Zone_AddTypeTXT", 2302);
    expect(await s.managedDns.apply("miempresa.es", { type: "TXT", fqdn: "@dummy.miempresa.es", value: "v" })).toEqual({ result: "failed" });
    expect(commands(s.z).filter((c) => c.startsWith("Domain_Zone_DeleteTypeTXT"))).toEqual([]);
    await s.managedDns.apply("miempresa.es", { type: "TXT", fqdn: "_elephant-verify.www.miempresa.es", value: "v2" });
    expect(commands(s.z)).toContain("Domain_Zone_DeleteTypeTXT:_elephant-verify.www");
  });
});

describe("límites del piloto", () => {
  it("solo los nombres autorizados; sin lista, ninguno", async () => {
    expect(autoDnsHosts(undefined)("www.miempresa.es")).toBe(false);
    expect(autoDnsHosts("*")("www.miempresa.es")).toBe(true);
    const z = zone();
    const dns = createDinahostingDns({ username: "u", password: "p", ownedZones: async () => ["miempresa.es"], allowedHost: autoDnsHosts(" WWW.miempresa.es "), records: z.records, fetch: z.fetch });
    expect(await dns.zoneFor("alfa", "www.miempresa.es")).toBe("miempresa.es");
    expect(await dns.zoneFor("alfa", "tienda.miempresa.es")).toBeNull();
  });

  it("si el CNAME no entra, se devuelve el A que había", async () => {
    const z = zone({ a: { "www.miempresa.es": ["203.0.113.7"] } });
    z.codes.set("Domain_Zone_AddTypeCname", 2400);
    const dns = createDinahostingDns({ username: "u", password: "p", ownedZones: async () => [], records: z.records, fetch: z.fetch });
    expect(await dns.replace("miempresa.es", { type: "CNAME", fqdn: "www.miempresa.es", value: TARGET })).toEqual({ result: "failed" });
    expect(commands(z)).toEqual(["Domain_Zone_DeleteTypeA:www", "Domain_Zone_AddTypeCname:www", "Domain_Zone_AddTypeA:www"]);
    expect(z.a.get("www.miempresa.es")).toEqual(["203.0.113.7"]);
  });
});

describe("registrador lento: la orden puede ejecutarse sin respuesta", () => {
  /** Ejecuta la orden indicada y después corta como si se agotara la espera. */
  const slow = (z: ReturnType<typeof zone>, command: string, zoneRecords: unknown[] = []) =>
    (async (u: string, init: { body: URLSearchParams }) => {
      if (init.body.get("command") === "Domain_Zone_GetAll") return { status: 200, json: async () => ({ responseCode: 1000, data: zoneRecords }) };
      const out = await z.fetch(u as never, init as never);
      if (init.body.get("command") === command) throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
      return out;
    }) as unknown as typeof globalThis.fetch;
  const dnsWith = (z: ReturnType<typeof zone>, fetch: typeof globalThis.fetch) => createDinahostingDns({ username: "u", password: "p", ownedZones: async () => [], records: z.records, fetch });
  const record = { type: "CNAME" as const, fqdn: "www.miempresa.es", value: TARGET };

  it("alta sin respuesta pero presente en la zona: creada", async () => {
    const z = zone();
    const txt = { type: "TXT" as const, fqdn: "_elephant-verify.www.miempresa.es", value: "v" };
    expect(await dnsWith(z, slow(z, "Domain_Zone_AddTypeTXT", [{ type: "TXT", hostname: "_elephant-verify.www", text: "v" }])).apply("miempresa.es", txt)).toEqual({ result: "created" });
  });

  it("borrado del A sin respuesta: se sigue; si el CNAME no entra, se devuelve el A", async () => {
    const z = zone({ a: { "www.miempresa.es": ["203.0.113.7"] } });
    z.codes.set("Domain_Zone_AddTypeCname", 2400);
    expect(await dnsWith(z, slow(z, "Domain_Zone_DeleteTypeA")).replace("miempresa.es", record)).toEqual({ result: "failed" });
    expect(z.a.get("www.miempresa.es")).toEqual(["203.0.113.7"]);
  });

  it("CNAME sin respuesta: si está en la zona no se restaura nada; si no, vuelve el A", async () => {
    const there = zone({ a: { "www.miempresa.es": ["203.0.113.7"] } });
    expect(await dnsWith(there, slow(there, "Domain_Zone_AddTypeCname", [{ type: "CNAME", hostname: "www", destinationHostname: `${TARGET}.` }])).replace("miempresa.es", record)).toEqual({ result: "created" });
    expect(commands(there)).not.toContain("Domain_Zone_AddTypeA:www");
    const gone = zone({ a: { "www.miempresa.es": ["203.0.113.7"] } });
    expect(await dnsWith(gone, slow(gone, "Domain_Zone_AddTypeCname")).replace("miempresa.es", record)).toEqual({ result: "failed" });
    expect(gone.a.get("www.miempresa.es")).toEqual(["203.0.113.7"]);
  });
});

describe("servidores de nombres propios", () => {
  it("solo los de Dinahosting: un nombre que solo se les parece no vale", () => {
    for (const ns of ["ns.gestiondecuenta.com", "ns4.gestiondecuenta.com.", "dns.dinahosting.com"]) expect(AUTHORITATIVE.test(ns), ns).toBe(true);
    for (const ns of ["ns.malgestiondecuenta.com", "ns.gestiondecuentaXcom", "ns.dinahosting.com.otro.net"]) expect(AUTHORITATIVE.test(ns), ns).toBe(false);
  });
});

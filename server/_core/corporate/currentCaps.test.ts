import { describe, it, expect, beforeEach } from "vitest";
import { effectiveSessionCaps, resetCurrentCapsCache, type CapsFetch } from "./currentCaps";
import type { CorporateCapability } from "../../internalTenants/capabilities";

const ENV = { CP_COMMERCE_URL: "http://127.0.0.1:4000", CP_COMMERCE_TOKEN: "tok", NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv;
const cookie = new Set<CorporateCapability>(["content.edit", "catalog.edit", "catalog.publish"]);
const reply = (status: number, body: unknown = {}): CapsFetch => async () => ({ status, json: async () => body });
const runV = (o: { fetchImpl: CapsFetch; now: number; issuedAtMs?: number; env?: NodeJS.ProcessEnv; caps?: Set<CorporateCapability> }) =>
  effectiveSessionCaps({ tenant: "propia", email: "Ana@Big.Example", cookieCaps: o.caps ?? cookie, issuedAtMs: o.issuedAtMs ?? 0, env: o.env ?? ENV, now: () => o.now, fetchImpl: o.fetchImpl });
const run = async (o: Parameters<typeof runV>[0]) => (await runV(o)).caps;
const sorted = (s: ReadonlySet<string>) => Array.from(s).sort();

describe("capacidades vigentes de la sesión corporativa", () => {
  beforeEach(() => resetCurrentCapsCache());

  it("la sesión usa cookie ∩ vigentes: retirar una capacidad la quita, y nunca se añade lo que la cookie no llevaba", async () => {
    const got = await run({ now: 1_000, fetchImpl: reply(200, { capabilities: ["content.edit", "catalog.edit", "studio.admin"] }) });
    expect(sorted(got)).toEqual(["catalog.edit", "content.edit"]);
  });
  it("404 (persona desactivada o empresa no interna): sin capacidades", async () => {
    expect(sorted(await run({ now: 1_000, fetchImpl: reply(404, { error: "not_found" }) }))).toEqual([]);
  });
  it("caché de 15 s: no consulta a cada petición y se renueva después", async () => {
    let calls = 0;
    const f: CapsFetch = async () => ({ status: 200, json: async () => ({ capabilities: ++calls === 1 ? ["catalog.edit", "catalog.publish"] : ["catalog.edit"] }) });
    expect(sorted(await run({ now: 1_000, fetchImpl: f }))).toEqual(["catalog.edit", "catalog.publish"]);
    expect(sorted(await run({ now: 10_000, fetchImpl: f }))).toEqual(["catalog.edit", "catalog.publish"]);
    expect(calls).toBe(1);
    expect(sorted(await run({ now: 20_000, fetchImpl: f }))).toEqual(["catalog.edit"]);
    expect(calls).toBe(2);
  });
  it("plano de control inaccesible: se mantiene lo último conocido (no reabre lo revocado) hasta 10 min", async () => {
    await run({ now: 1_000, fetchImpl: reply(200, { capabilities: ["catalog.edit"] }) });
    const down: CapsFetch = async () => { throw new Error("ECONNREFUSED"); };
    expect(sorted(await run({ now: 60_000, fetchImpl: down }))).toEqual(["catalog.edit"]);
    // pasados 10 min sin saber nada, con la cookie ya antigua: cerrado
    expect(sorted(await run({ now: 1_000 + 11 * 60_000, fetchImpl: down }))).toEqual([]);
  });
  it("verificado solo con respuesta fresca; última conocida o cookie reciente NO están verificadas", async () => {
    const down: CapsFetch = async () => { throw new Error("ECONNREFUSED"); };
    expect((await runV({ now: 1_000, fetchImpl: reply(200, { capabilities: ["catalog.edit"] }) })).verified).toBe(true);
    expect((await runV({ now: 10_000, fetchImpl: down })).verified).toBe(true); // caché dentro de los 15 s
    expect((await runV({ now: 60_000, fetchImpl: down })).verified).toBe(false); // última conocida
    resetCurrentCapsCache();
    expect((await runV({ now: 5 * 60_000, issuedAtMs: 4 * 60_000, fetchImpl: down })).verified).toBe(false); // cookie reciente
    expect((await runV({ now: 60 * 60_000, issuedAtMs: 0, fetchImpl: down })).verified).toBe(false);
    expect((await runV({ now: 70 * 60_000, fetchImpl: reply(404) })).verified).toBe(true); // desactivado: respuesta fresca, vacío
  });
  it("sin nada conocido: confía en la cookie solo si es reciente (margen de 10 min); si no, cerrado", async () => {
    const down: CapsFetch = async () => { throw new Error("timeout"); };
    expect(sorted(await run({ now: 5 * 60_000, issuedAtMs: 4 * 60_000, fetchImpl: down }))).toEqual(sorted(cookie));
    resetCurrentCapsCache();
    expect(sorted(await run({ now: 60 * 60_000, issuedAtMs: 0, fetchImpl: down }))).toEqual([]);
  });
  it("una respuesta de error (5xx, 401) o mal formada cuenta como inaccesible, nunca como permiso", async () => {
    expect(sorted(await run({ now: 60 * 60_000, issuedAtMs: 0, fetchImpl: reply(500) }))).toEqual([]);
    resetCurrentCapsCache();
    expect(sorted(await run({ now: 60 * 60_000, issuedAtMs: 0, fetchImpl: reply(200, { capabilities: "todas" }) }))).toEqual([]);
  });
  it("las capacidades desconocidas de la respuesta se ignoran", async () => {
    expect(sorted(await run({ now: 1_000, fetchImpl: reply(200, { capabilities: ["content.edit", "inventada.total"] }) }))).toEqual(["content.edit"]);
  });
  it("sin plano de control configurado (o con URL no segura) se mantiene el comportamiento anterior: solo la cookie", async () => {
    expect(sorted(await run({ now: 1_000, fetchImpl: reply(404), env: { NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv }))).toEqual(sorted(cookie));
    expect(sorted(await run({ now: 1_000, fetchImpl: reply(404), env: { CP_COMMERCE_URL: "http://evil.example", CP_COMMERCE_TOKEN: "t", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv }))).toEqual(sorted(cookie));
  });
  it("el correo se consulta normalizado y codificado", async () => {
    let url = "";
    await run({ now: 1_000, fetchImpl: async (u) => { url = u; return { status: 200, json: async () => ({ capabilities: [] }) }; } });
    expect(url).toBe("http://127.0.0.1:4000/cp/v1/commerce/tenants/propia/corporate-capabilities?email=ana%40big.example");
  });
});

describe("un fallo al leer las capacidades no deja fuera a nadie ni concede nada", () => {
  beforeEach(() => resetCurrentCapsCache());
  const failures: Array<[string, CapsFetch]> = [
    ["red caída", async () => { throw new Error("ECONNREFUSED"); }],
    ["tiempo agotado", async () => { throw new DOMException("aborted", "AbortError"); }],
    ["HTTP 500", reply(500)],
    ["HTTP 401", reply(401)],
    ["cuerpo mal formado", reply(200, { capabilities: "todas" })],
    ["JSON inválido", async () => ({ status: 200, json: async () => { throw new SyntaxError("json"); } })],
  ];
  it.each(failures)("%s: sesión reciente = lo que llevaba la cookie (sin dejar fuera), nunca más, y no verificado", async (_n, f) => {
    const r = await runV({ now: 5 * 60_000, issuedAtMs: 4 * 60_000, fetchImpl: f });
    expect(sorted(r.caps)).toEqual(sorted(cookie));
    expect(r.verified).toBe(false);
    // Con una cookie más pequeña tampoco se añade nada.
    resetCurrentCapsCache();
    const small = new Set<CorporateCapability>(["content.edit"]);
    expect(sorted((await runV({ now: 5 * 60_000, issuedAtMs: 4 * 60_000, fetchImpl: f, caps: small })).caps)).toEqual(["content.edit"]);
  });
  it.each(failures)("%s: sesión antigua sin nada conocido = sin capacidades (no se concede)", async (_n, f) => {
    const r = await runV({ now: 60 * 60_000, issuedAtMs: 0, fetchImpl: f });
    expect(sorted(r.caps)).toEqual([]);
    expect(r.verified).toBe(false);
  });
  it.each(failures)("%s: lo revocado antes sigue revocado y lo vigente sigue disponible (última respuesta conocida)", async (_n, f) => {
    await run({ now: 1_000, fetchImpl: reply(200, { capabilities: ["content.edit"] }) }); // catalog.* revocadas
    const r = await runV({ now: 60_000, fetchImpl: f });
    expect(sorted(r.caps)).toEqual(["content.edit"]);
    expect(r.verified).toBe(false);
  });
});

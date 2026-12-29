/** ES-049 F2: servidor OAuth (SDK oficial MCP) por empresa: apagado por defecto, DCR restringido, PKCE, consentimiento humano, rotación, aislamiento. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import { createHash, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { createMcpOauthRouter, consentHtml } from "./mcpOauthRoutes";
import { createMemoryOauthStore, sha256Hex } from "./mcpOauthStore";
import { DEFAULT_SETTINGS, type McpCompanySettings, type McpSettingsRepo } from "./mcpAgentConfig";
import { ACCESS_TTL_MS, StudioOAuthProvider, isAllowedRedirect, normalizeScopes, type ConsentSession } from "./mcpOauthProvider";
import { MCP_PATH } from "./studioAgentRoute";

const REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const b64u = (b: Buffer) => b.toString("base64url");
const pkce = () => { const verifier = b64u(randomBytes(32)); return { verifier, challenge: b64u(createHash("sha256").update(verifier).digest()) }; };

function settingsRepo(initial: Partial<McpCompanySettings> = {}): McpSettingsRepo & { map: Map<string, McpCompanySettings> } {
  const map = new Map<string, McpCompanySettings>();
  if (initial.oauthEnabled !== undefined || initial.adminToolsEnabled !== undefined) map.set("emp-a", { ...DEFAULT_SETTINGS("emp-a"), ...initial });
  return { map, get: async (c) => map.get(c) ?? null, upsert: async (c, p, by, now) => { const n = { ...(map.get(c) ?? DEFAULT_SETTINGS(c)), ...p, updatedBy: by, updatedAt: now } as McpCompanySettings; map.set(c, n); return n; } };
}

interface Harness { base: string; store: ReturnType<typeof createMemoryOauthStore>; settings: ReturnType<typeof settingsRepo>; setSession: (s: ConsentSession) => void; setNow: (n: number) => void; env: Record<string, string | undefined>; setCompany: (c: string) => void; close: () => Promise<void> }
async function start(opts: { enabled?: boolean; adminTools?: boolean } = {}): Promise<Harness> {
  const store = createMemoryOauthStore();
  const settings = settingsRepo({ oauthEnabled: opts.enabled ?? true, adminToolsEnabled: opts.adminTools ?? false });
  let session: ConsentSession = { status: "ok", user: { id: "7", name: "Ana Prueba", levels: { edit: true, publish: true, admin: true } } };
  let now = 1_800_000_000_000;
  let company = "emp-a";
  const env: Record<string, string | undefined> = { NODE_ENV: "test" };
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  app.use(createMcpOauthRouter({ store, settings, session: async () => session, companyId: () => company, env, now: () => now, rateLimit: false }));
  const server: Server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, store, settings, env, setSession: (s) => { session = s; }, setNow: (n) => { now = n; }, setCompany: (c) => { company = c; }, close: () => new Promise((r) => server.close(() => r())) };
}
const form = (o: Record<string, string | string[]>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x); return p; };

async function register(h: Harness, redirect = REDIRECT, extra: Record<string, unknown> = {}) {
  return fetch(`${h.base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [redirect], token_endpoint_auth_method: "none", client_name: "ChatGPT", ...extra }) });
}
async function authorizeUrl(h: Harness, clientId: string, challenge: string, over: Record<string, string> = {}) {
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: "S256", state: "st-1", resource: `${h.base}${MCP_PATH}`, scope: "studio:read studio:edit", ...over });
  return fetch(`${h.base}/oauth/authorize?${q}`, { redirect: "manual" });
}
const csrfFrom = (res: Response) => /mcp_consent_csrf=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? "";
const hidden = (html: string, name: string) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1] ?? "";

/** Recorre registro → authorize → decisión y devuelve el código. */
async function getCode(h: Harness, scopes: string[] = ["studio:read", "studio:edit"]) {
  const reg = (await (await register(h)).json()) as { client_id: string };
  const { verifier, challenge } = pkce();
  const page = await authorizeUrl(h, reg.client_id, challenge);
  const html = await page.text();
  const csrf = csrfFrom(page);
  const res = await fetch(`${h.base}/oauth/authorize/decision`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: `mcp_consent_csrf=${csrf}`, origin: h.base }, body: form({ client_id: hidden(html, "client_id"), redirect_uri: hidden(html, "redirect_uri"), code_challenge: hidden(html, "code_challenge"), resource: hidden(html, "resource"), state: hidden(html, "state"), csrf, decision: "allow", scope: scopes }) });
  const loc = new URL(res.headers.get("location") ?? "http://x/");
  return { clientId: reg.client_id, verifier, challenge, html, res, loc, code: loc.searchParams.get("code") ?? "" };
}
const tokenReq = (h: Harness, body: Record<string, string>) => fetch(`${h.base}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form(body) });

describe("apagado por defecto (404 en todo)", () => {
  const paths: Array<[string, string]> = [["GET", "/.well-known/oauth-protected-resource"], ["GET", `/.well-known/oauth-protected-resource${MCP_PATH}`], ["GET", "/.well-known/oauth-authorization-server"], ["GET", "/oauth/authorize"], ["POST", "/oauth/token"], ["POST", "/oauth/register"], ["POST", "/oauth/revoke"], ["POST", "/oauth/authorize/decision"]];
  it("sin interruptor de empresa: 404", async () => {
    const h = await start({ enabled: false });
    for (const [m, p] of paths) expect((await fetch(`${h.base}${p}`, { method: m })).status, `${m} ${p}`).toBe(404);
    await h.close();
  });
  it("sin fila de ajustes: 404; con la empresa encendida pero MCP_OAUTH_DISABLED: 404; empresa sin resolver: 404", async () => {
    const h = await start({ enabled: true });
    expect((await fetch(`${h.base}/.well-known/oauth-authorization-server`)).status).toBe(200);
    h.setCompany("emp-sin-fila");
    expect((await fetch(`${h.base}/.well-known/oauth-authorization-server`)).status).toBe(404);
    h.setCompany("unresolved");
    expect((await fetch(`${h.base}/.well-known/oauth-authorization-server`)).status).toBe(404);
    h.setCompany("emp-a");
    h.env.MCP_OAUTH_DISABLED = "1";
    for (const [m, p] of paths) expect((await fetch(`${h.base}${p}`, { method: m })).status, `${m} ${p}`).toBe(404);
    await h.close();
  });
});

describe("metadata", () => {
  it("por empresa: issuer = origen, S256, clientes públicos, iss, recurso exacto", async () => {
    const h = await start();
    const as = (await (await fetch(`${h.base}/.well-known/oauth-authorization-server`)).json()) as Record<string, unknown>;
    expect(as).toMatchObject({ issuer: h.base, authorization_endpoint: `${h.base}/oauth/authorize`, token_endpoint: `${h.base}/oauth/token`, registration_endpoint: `${h.base}/oauth/register`, revocation_endpoint: `${h.base}/oauth/revoke`, code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"], authorization_response_iss_parameter_supported: true });
    expect(as.scopes_supported).toEqual(["studio:read", "studio:edit", "studio:publish", "studio:admin"]);
    for (const p of ["/.well-known/oauth-protected-resource", `/.well-known/oauth-protected-resource${MCP_PATH}`]) {
      expect(await (await fetch(`${h.base}${p}`)).json()).toMatchObject({ resource: `${h.base}${MCP_PATH}`, authorization_servers: [h.base] });
    }
    await h.close();
  });
});

describe("registro dinámico restringido", () => {
  it("lista blanca de redirect: solo ChatGPT (fija y callback_id); localhost solo en test; nada de prefijos ni comodines", () => {
    expect(isAllowedRedirect(REDIRECT, {})).toBe(true);
    expect(isAllowedRedirect("https://chatgpt.com/connector/oauth/abc123_-XYZ", {})).toBe(true);
    for (const bad of ["https://chatgpt.com/connector/oauth/", "https://chatgpt.com/connector/oauth/a/b", "https://chatgpt.com/connector_platform_oauth_redirect/x", "https://chatgpt.com.evil.com/connector_platform_oauth_redirect", "https://evil.com/connector_platform_oauth_redirect", "http://chatgpt.com/connector_platform_oauth_redirect", "https://chatgpt.com/connector/oauth/abc?x=1", "http://localhost:3000/cb"]) expect(isAllowedRedirect(bad, {}), bad).toBe(false);
    expect(isAllowedRedirect("http://localhost:3000/cb", { NODE_ENV: "test" })).toBe(true);
    expect(isAllowedRedirect("http://localhost:3000/cb", { NODE_ENV: "production" })).toBe(false);
  });
  it("registra ChatGPT sin secreto; rechaza otras redirect, cliente confidencial, grants raros y el exceso", async () => {
    const h = await start();
    const ok = await register(h);
    expect(ok.status).toBe(201);
    const body = (await ok.json()) as Record<string, unknown>;
    expect(body.client_secret).toBeUndefined();
    expect(body.token_endpoint_auth_method).toBe("none");
    expect(h.store.clients).toHaveLength(1);
    expect(await (await register(h, "https://evil.example/cb")).json()).toMatchObject({ error: "invalid_client_metadata" });
    expect((await register(h, REDIRECT, { token_endpoint_auth_method: "client_secret_post" })).status).toBe(400);
    expect((await register(h, REDIRECT, { grant_types: ["client_credentials"] })).status).toBe(400);
    // sin método declarado: el SDK genera un secreto; el almacén lo descarta y el cliente queda público
    const sinMetodo = await fetch(`${h.base}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
    expect(sinMetodo.status).toBe(201);
    expect(JSON.stringify(h.store.clients)).not.toMatch(/secret/i);
    await h.close();
  });
});

describe("flujo completo authorization_code + PKCE S256", () => {
  it("consentimiento → código (iss, state) → tokens opacos solo con hash en BD → refresh rotatorio", async () => {
    const h = await start();
    const g = await getCode(h);
    expect(g.html).toContain("studio:edit");
    expect(g.html).not.toContain('value="studio:admin"');
    expect(g.html).toMatch(/value="studio:publish"(?![^>]*checked)/);
    expect(g.res.status).toBe(303);
    expect(g.loc.origin + g.loc.pathname).toBe(REDIRECT);
    expect(g.loc.searchParams.get("state")).toBe("st-1");
    expect(g.loc.searchParams.get("iss")).toBe(h.base);
    expect(g.code.length).toBeGreaterThan(40);
    expect(h.store.codes[0].codeHash).toBe(sha256Hex(g.code));
    expect(JSON.stringify(h.store.codes)).not.toContain(g.code);

    const bad = await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: "x".repeat(50), redirect_uri: REDIRECT, resource: `${h.base}${MCP_PATH}` });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "invalid_grant" });

    const ok = await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT, resource: `${h.base}${MCP_PATH}` });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    const t = (await ok.json()) as { access_token: string; refresh_token: string; token_type: string; expires_in: number; scope: string };
    expect(t).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "studio:read studio:edit" });
    const dump = JSON.stringify(h.store.tokens);
    expect(dump).not.toContain(t.access_token);
    expect(dump).not.toContain(t.refresh_token);
    expect(h.store.tokens.map((x) => x.kind).sort()).toEqual(["access", "refresh"]);
    expect(h.store.tokens.every((x) => x.companyId === "emp-a" && x.userId === "7" && x.resource === `${h.base}${MCP_PATH}`)).toBe(true);

    // refresh rotatorio
    const r1 = (await (await tokenReq(h, { grant_type: "refresh_token", client_id: g.clientId, refresh_token: t.refresh_token })).json()) as { access_token: string; refresh_token: string };
    expect(r1.refresh_token).not.toBe(t.refresh_token);
    const p = new StudioOAuthProvider({ companyId: "emp-a", store: h.store, resource: `${h.base}${MCP_PATH}`, authorizeRequest: async () => {}, now: () => 1_800_000_000_000, env: { NODE_ENV: "test" } });
    expect((await p.verifyAccessToken(r1.access_token)).scopes).toEqual(["studio:read", "studio:edit"]);
    // reutilizar el refresh viejo = robo: revoca TODA la familia
    const reuse = await tokenReq(h, { grant_type: "refresh_token", client_id: g.clientId, refresh_token: t.refresh_token });
    expect(reuse.status).toBe(400);
    await expect(p.verifyAccessToken(r1.access_token)).rejects.toThrow();
    expect((await tokenReq(h, { grant_type: "refresh_token", client_id: g.clientId, refresh_token: r1.refresh_token })).status).toBe(400);
    expect(h.store.tokens.some((x) => x.revokedReason === "reuse_detected")).toBe(true);

    // el código es de un solo uso (y reutilizarlo revoca lo emitido con él: ver «código ya canjeado»)
    const replay = await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT });
    expect(replay.status).toBe(400);
    await h.close();
  });

  it("el access caduca a 1 h, no se pueden ampliar scopes al refrescar y el tope absoluto del refresh es 90 días", async () => {
    const h = await start();
    const g = await getCode(h);
    const t = (await (await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT })).json()) as { access_token: string; refresh_token: string };
    const p = (now: number) => new StudioOAuthProvider({ companyId: "emp-a", store: h.store, resource: `${h.base}${MCP_PATH}`, authorizeRequest: async () => {}, now: () => now, env: { NODE_ENV: "test" } });
    const t0 = 1_800_000_000_000;
    await expect(p(t0 + ACCESS_TTL_MS - 1000).verifyAccessToken(t.access_token)).resolves.toBeTruthy();
    await expect(p(t0 + ACCESS_TTL_MS + 1000).verifyAccessToken(t.access_token)).rejects.toThrow();
    const ampliar = await tokenReq(h, { grant_type: "refresh_token", client_id: g.clientId, refresh_token: t.refresh_token, scope: "studio:read studio:publish" });
    expect(ampliar.status).toBe(400);
    expect(await ampliar.json()).toMatchObject({ error: "invalid_scope" });
    const reducir = await tokenReq(h, { grant_type: "refresh_token", client_id: g.clientId, refresh_token: t.refresh_token, scope: "studio:read" });
    expect((await reducir.json()) as { scope: string }).toMatchObject({ scope: "studio:read" });
    const refresh = h.store.tokens.filter((x) => x.kind === "refresh");
    expect(Math.max(...refresh.map((x) => x.expiresAt)) - t0).toBeLessThanOrEqual(30 * 86_400_000);
    await h.close();
  });

  it("revocación (RFC 7009): al revocar el refresh, el access deja de valer; token ajeno o inexistente = 200 sin efecto", async () => {
    const h = await start();
    const g = await getCode(h);
    const t = (await (await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT })).json()) as { access_token: string; refresh_token: string };
    expect((await fetch(`${h.base}/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ client_id: g.clientId, token: "no-existe" }) })).status).toBe(200);
    expect(h.store.tokens.every((x) => !x.revokedAt)).toBe(true);
    expect((await fetch(`${h.base}/oauth/revoke`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form({ client_id: g.clientId, token: t.refresh_token }) })).status).toBe(200);
    const p = new StudioOAuthProvider({ companyId: "emp-a", store: h.store, resource: `${h.base}${MCP_PATH}`, authorizeRequest: async () => {}, now: () => 1_800_000_000_000, env: {} });
    await expect(p.verifyAccessToken(t.access_token)).rejects.toThrow();
    await h.close();
  });
});

describe("autorización: validaciones y consentimiento humano", () => {
  it("errores sin redirigir si cliente o redirect no son válidos; con redirect válida, el error lleva state e iss", async () => {
    const h = await start();
    const reg = (await (await register(h)).json()) as { client_id: string };
    const { challenge } = pkce();
    expect((await authorizeUrl(h, "desconocido", challenge)).status).toBe(400);
    const otraRedirect = await authorizeUrl(h, reg.client_id, challenge, { redirect_uri: "https://evil.example/cb" });
    expect(otraRedirect.status).toBe(400);
    expect(otraRedirect.headers.get("location")).toBeNull();
    const casos: Array<Record<string, string>> = [{ resource: "https://otra-empresa.example/api/studio/agent/mcp" }, { code_challenge_method: "plain" }, { scope: "studio:root" }];
    for (const over of casos) {
      const r = await authorizeUrl(h, reg.client_id, challenge, over);
      if (over.code_challenge_method) { expect([302, 400]).toContain(r.status); continue; }
      expect(r.status, JSON.stringify(over)).toBe(302);
      const loc = new URL(r.headers.get("location")!);
      expect(loc.searchParams.get("error")).toBeTruthy();
      expect(loc.searchParams.get("state")).toBe("st-1");
      expect(loc.searchParams.get("iss")).toBe(h.base);
    }
    const sinPkce = await fetch(`${h.base}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: REDIRECT, resource: `${h.base}${MCP_PATH}` })}`, { redirect: "manual" });
    const loc = new URL(sinPkce.headers.get("location") ?? "http://x/");
    expect(loc.searchParams.get("error")).toBe("invalid_request");
    expect(loc.searchParams.get("iss")).toBe(h.base);
    await h.close();
  });

  it("sin sesión de Studio: va al login con retorno; con sesión sin permiso de edición: 403 sin consentimiento", async () => {
    const h = await start();
    const reg = (await (await register(h)).json()) as { client_id: string };
    h.setSession({ status: "none" });
    const r = await authorizeUrl(h, reg.client_id, pkce().challenge);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toMatch(/^\/login\?returnTo=%2Foauth%2Fauthorize%3F/);
    h.setSession({ status: "ok", user: { id: "8", name: "Sin permiso", levels: { edit: false, publish: false, admin: false } } });
    expect((await authorizeUrl(h, reg.client_id, pkce().challenge)).status).toBe(403);
    h.setSession({ status: "unavailable" });
    expect((await authorizeUrl(h, reg.client_id, pkce().challenge)).status).toBe(503);
    await h.close();
  });

  it("pantalla: publicar desmarcado, administrar solo si la empresa lo permite y la persona es admin, cabeceras anti-clickjacking", async () => {
    const h = await start({ adminTools: true });
    const reg = (await (await register(h)).json()) as { client_id: string };
    const r = await authorizeUrl(h, reg.client_id, pkce().challenge);
    const html = await r.text();
    expect(html).toMatch(/value="studio:admin"(?![^>]*checked)/);
    expect(html).toMatch(/value="studio:publish"(?![^>]*checked)/);
    expect(html).toMatch(/value="studio:edit" checked/);
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("content-security-policy")).toContain("form-action 'self' https://chatgpt.com");
    expect(r.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Strict/);
    expect(html).not.toMatch(/<script/i);
    h.setSession({ status: "ok", user: { id: "9", name: "Solo edita", levels: { edit: true, publish: false, admin: false } } });
    const solo = await (await authorizeUrl(h, reg.client_id, pkce().challenge)).text();
    expect(solo).not.toContain('value="studio:publish"');
    expect(solo).not.toContain('value="studio:admin"');
    await h.close();
  });

  it("la decisión exige CSRF (cookie + campo), Origin propio y sesión; deniega redirect manipulada", async () => {
    const h = await start();
    const reg = (await (await register(h)).json()) as { client_id: string };
    const { challenge } = pkce();
    const page = await authorizeUrl(h, reg.client_id, challenge);
    const csrf = csrfFrom(page);
    const base = { client_id: reg.client_id, redirect_uri: REDIRECT, code_challenge: challenge, resource: `${h.base}${MCP_PATH}`, state: "s", csrf, decision: "allow", scope: ["studio:read", "studio:edit"] };
    const post = (body: Record<string, string | string[]>, headers: Record<string, string> = {}) => fetch(`${h.base}/oauth/authorize/decision`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: `mcp_consent_csrf=${csrf}`, origin: h.base, ...headers }, body: form(body) });
    expect((await post(base, { cookie: "" })).status).toBe(403);
    expect((await post({ ...base, csrf: "otro" })).status).toBe(403);
    expect((await post(base, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(base, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ ...base, redirect_uri: "https://evil.example/cb" })).status).toBe(400);
    expect((await post({ ...base, resource: "https://otra.example/mcp" })).status).toBe(400);
    expect((await post({ ...base, code_challenge: "corto" })).status).toBe(400);
    expect((await post({ ...base, client_id: "otro" })).status).toBe(400);
    h.setSession({ status: "none" });
    expect((await post(base)).status).toBe(401);
    h.setSession({ status: "ok", user: { id: "7", name: "Ana", levels: { edit: true, publish: true, admin: true } } });
    const deny = await post({ ...base, decision: "deny" });
    expect(deny.status).toBe(303);
    expect(new URL(deny.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
    expect(new URL(deny.headers.get("location")!).searchParams.get("iss")).toBe(h.base);
    expect(h.store.codes).toHaveLength(0);
    await h.close();
  });

  it("scopes concedidos = marcados ∩ permisos actuales ∩ ajustes de empresa (no se escala por el formulario)", async () => {
    const h = await start({ adminTools: false });
    const g1 = await getCode(h, ["studio:read", "studio:edit", "studio:publish", "studio:admin"]);
    expect(h.store.codes.at(-1)!.scopes).toEqual(["studio:read", "studio:edit", "studio:publish"]);
    expect(g1.code).toBeTruthy();
    h.setSession({ status: "ok", user: { id: "9", name: "Edita", levels: { edit: true, publish: false, admin: false } } });
    await getCode(h, ["studio:edit", "studio:publish", "studio:admin"]);
    expect(h.store.codes.at(-1)!.scopes).toEqual(["studio:read", "studio:edit"]);
    await getCode(h, ["studio:read"]);
    expect(h.store.codes.at(-1)!.scopes).toEqual(["studio:read"]);
    await h.close();
  });

  it("el HTML escapa el nombre del cliente (sin inyección)", () => {
    const html = consentHtml({ lang: "es", clientName: '"><script>alert(1)</script>', site: "x.example", user: "<b>u</b>", scopes: [{ scope: "studio:read", checked: true, locked: true }], hidden: { state: '"><img src=x>' }, csrf: "c" });
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<img src=x>");
    expect(html).not.toContain("<b>u</b>");
  });
});

describe("aislamiento entre empresas", () => {
  it("cliente, código y token de A no sirven en B", async () => {
    const h = await start();
    const g = await getCode(h);
    const t = (await (await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT })).json()) as { access_token: string; refresh_token: string };
    // el mismo almacén (misma BD de prueba) pero otra empresa en la petición
    h.settings.map.set("emp-b", { ...DEFAULT_SETTINGS("emp-b"), oauthEnabled: true });
    h.setCompany("emp-b");
    expect((await authorizeUrl(h, g.clientId, pkce().challenge)).status).toBe(400); // cliente de A desconocido en B
    expect((await tokenReq(h, { grant_type: "refresh_token", client_id: g.clientId, refresh_token: t.refresh_token })).status).toBe(400);
    const pB = new StudioOAuthProvider({ companyId: "emp-b", store: h.store, resource: `${h.base}${MCP_PATH}`, authorizeRequest: async () => {}, env: {} });
    await expect(pB.verifyAccessToken(t.access_token)).rejects.toThrow();
    const pA = new StudioOAuthProvider({ companyId: "emp-a", store: h.store, resource: `${h.base}${MCP_PATH}`, authorizeRequest: async () => {}, env: {} });
    await expect(pA.verifyAccessToken(t.access_token)).resolves.toBeTruthy();
    await h.close();
  });
  it("un scope desconocido se rechaza (no se ignora)", () => {
    expect(() => normalizeScopes(["studio:read", "otra:cosa"])).toThrow();
    expect(normalizeScopes(undefined)).toEqual(["studio:read", "studio:edit"]);
  });
});
// ─── Cierre de la revisión de seguridad (ES-049) ────────────────────────────────────────────────────────────────

/** Lo que un navegador pone en `Origin` al enviar un formulario POST del propio sitio, según la Referrer-Policy de la página (Fetch §«Origin header»): con `no-referrer` es «null». */
const browserFormOrigin = (policy: string | null, pageOrigin: string): string => (policy === "no-referrer" ? "null" : pageOrigin);

describe("bloqueante 1: la decisión de consentimiento funciona con las cabeceras reales del navegador", () => {
  async function page(h: Harness) {
    const reg = (await (await register(h)).json()) as { client_id: string };
    const { challenge } = pkce();
    const res = await authorizeUrl(h, reg.client_id, challenge);
    return { res, html: await res.text(), csrf: csrfFrom(res), clientId: reg.client_id };
  }
  const post = (h: Harness, p: Awaited<ReturnType<typeof page>>, origin: string | null) => fetch(`${h.base}/oauth/authorize/decision`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", cookie: `mcp_consent_csrf=${p.csrf}`, ...(origin !== null ? { origin } : {}) }, body: form({ client_id: hidden(p.html, "client_id"), redirect_uri: hidden(p.html, "redirect_uri"), code_challenge: hidden(p.html, "code_challenge"), resource: hidden(p.html, "resource"), state: hidden(p.html, "state"), csrf: p.csrf, decision: "allow", scope: ["studio:read", "studio:edit"] }) });
  it("la Origin que enviaría el navegador (derivada de la Referrer-Policy de la página) es la del sitio y la decisión se acepta", async () => {
    const h = await start();
    const p = await page(h);
    const policy = p.res.headers.get("referrer-policy");
    expect(policy).not.toBe("no-referrer");
    const origin = browserFormOrigin(policy, h.base);
    expect(origin).toBe(h.base);
    const res = await post(h, p, origin);
    expect([302, 303]).toContain(res.status);
    expect(new URL(res.headers.get("location") ?? "http://x/").searchParams.get("code")).toBeTruthy();
    await h.close();
  });
  it("Origin «null» NO se acepta (ni «sin Origin» con fetch de otro sitio)", async () => {
    const h = await start();
    const p = await page(h);
    expect((await post(h, p, "null")).status).toBe(403);
    await h.close();
  });
  it("la pantalla muestra la redirect URI a la que volverá", async () => {
    const h = await start();
    const p = await page(h);
    expect(p.html).toContain(`<code>${REDIRECT}</code>`);
    await h.close();
  });
});

describe("bloqueante 7: el cupo de clientes no se agota con registros vacíos", () => {
  it("al llegar al tope se purgan los clientes sin uso ni conexión viva (y se rechaza solo si sigue lleno)", async () => {
    const h = await start();
    for (let i = 0; i < 50; i++) expect((await register(h)).status, `registro ${i}`).toBe(201);
    expect((await register(h)).status).toBe(400); // lleno y todos recientes: no se purga lo nuevo
    h.setNow(1_800_000_000_000 + 8 * 24 * 3_600_000);
    expect((await register(h)).status).toBe(201); // pasados 7 días sin uso: se retiran y hay hueco
    expect(h.store.clients.length).toBeLessThan(50);
    await h.close();
  });
  it("un cliente CON conexión viva no se purga", async () => {
    const h = await start();
    const g = await getCode(h);
    const t = await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT, resource: `${h.base}${MCP_PATH}` });
    expect(t.status).toBe(200);
    h.setNow(1_800_000_000_000 + 8 * 24 * 3_600_000 - 1);
    const n = await h.store.purgeIdleClients("emp-a", 1_800_000_000_000 + 9 * 24 * 3_600_000, 1_800_000_000_000 + 8 * 24 * 3_600_000 - 1);
    expect(n).toBe(0);
    expect(h.store.clients.some((c) => c.clientId === g.clientId)).toBe(true);
    await h.close();
  });
});

describe("bajo: un código ya canjeado que se reutiliza revoca los tokens emitidos con él", () => {
  it("segundo canje = 400 y los tokens del primero quedan revocados", async () => {
    const h = await start();
    const g = await getCode(h);
    const body = { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT, resource: `${h.base}${MCP_PATH}` };
    expect((await tokenReq(h, body)).status).toBe(200);
    expect(h.store.tokens.every((t) => t.revokedAt == null)).toBe(true);
    expect((await tokenReq(h, body)).status).toBe(400);
    expect(h.store.tokens.length).toBeGreaterThan(0);
    expect(h.store.tokens.every((t) => t.revokedAt != null && t.revokedReason === "code_reuse")).toBe(true);
    await h.close();
  });
});

describe("N1: la purga no rompe el tope de 90 días ni «cerrar sesiones» de una conexión viva", () => {
  const DAY = 86_400_000;
  const T0 = 1_800_000_000_000;
  async function conectar(h: Harness) {
    const g = await getCode(h);
    const t = (await (await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT })).json()) as { refresh_token: string };
    const prov = (now: number, sessionValid?: (u: string, s: number) => Promise<boolean>) => new StudioOAuthProvider({ companyId: "emp-a", store: h.store, resource: `${h.base}${MCP_PATH}`, authorizeRequest: async () => {}, now: () => now, env: { NODE_ENV: "test" }, sessionValid });
    let refresh = t.refresh_token;
    const client = { client_id: g.clientId, redirect_uris: [REDIRECT] } as never;
    // se mantiene viva con refrescos cada 29 días (sin pasar de los 30 de caducidad deslizante)
    for (const d of [29, 58, 87]) refresh = ((await prov(T0 + d * DAY).exchangeRefreshToken(client, refresh)) as { refresh_token: string }).refresh_token;
    return { prov, client, refresh };
  }

  it("tras purgar con la lógica real, el inicio de la familia se conserva y el tope de 90 días se sigue aplicando", async () => {
    const h = await start();
    const c = await conectar(h);
    const antes = h.store.tokens.length;
    await h.store.purge(T0 + 87 * DAY, 30 * DAY); // solo borra el código viejo; la familia está viva: ninguna fila de tokens (antes se borraban las primeras)
    expect(h.store.tokens.length).toBe(antes);
    expect(await h.store.familyStart("emp-a", h.store.tokens[0].familyId)).toBe(T0);
    const out = (await c.prov(T0 + 88 * DAY).exchangeRefreshToken(c.client, c.refresh)) as { refresh_token: string };
    const ultimo = h.store.tokens.filter((x) => x.kind === "refresh").sort((a, b) => b.id - a.id)[0];
    expect(ultimo.expiresAt).toBe(T0 + 90 * DAY); // tope absoluto, no 30 días más
    expect(out.refresh_token).toBeTruthy();
    await h.close();
  });

  it("la purga sí borra lo caducado de una familia muerta y los códigos viejos (no es un doble que no hace nada)", async () => {
    const h = await start();
    await getCode(h); // deja un código consumible/caducable
    const g = await getCode(h);
    await tokenReq(h, { grant_type: "authorization_code", client_id: g.clientId, code: g.code, code_verifier: g.verifier, redirect_uri: REDIRECT });
    expect(h.store.tokens.length).toBe(2);
    expect(h.store.codes.length).toBeGreaterThan(0);
    const n = await h.store.purge(T0 + 200 * DAY, 30 * DAY);
    expect(n).toBeGreaterThanOrEqual(2);
    expect(h.store.tokens.length).toBe(0);
    expect(h.store.codes.length).toBe(0);
    await h.close();
  });

  it("tras «cerrar sesiones» (y purgar) el refresh falla y la familia se revoca", async () => {
    const h = await start();
    const c = await conectar(h);
    const sessionsRevokedAt = T0 + 50 * DAY;
    const valid = async (_u: string, familyStart: number) => !(sessionsRevokedAt > familyStart);
    await h.store.purge(T0 + 87 * DAY, 30 * DAY);
    await expect(c.prov(T0 + 88 * DAY, valid).exchangeRefreshToken(c.client, c.refresh)).rejects.toThrow();
    expect(h.store.tokens.some((x) => x.revokedReason === "sessions_revoked")).toBe(true);
    await expect(c.prov(T0 + 88 * DAY, valid).exchangeRefreshToken(c.client, c.refresh)).rejects.toThrow();
    await h.close();
  });
});

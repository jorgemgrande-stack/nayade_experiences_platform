/**
 * ES-049 F2: rutas OAuth 2.1 de agentes de IA, POR EMPRESA (issuer = origen del sitio de la empresa, ya resuelto por el registro de tenants).
 *
 *   GET  /.well-known/oauth-protected-resource[/api/studio/agent/mcp]   metadata del recurso (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server                         metadata del servidor (RFC 8414)
 *   GET  /oauth/authorize          (SDK oficial) valida cliente/redirect/PKCE S256 → pantalla de consentimiento o login
 *   POST /oauth/authorize/decision  decisión humana: CSRF (cookie doble envío + Origin), sesión de Studio, revalidación completa
 *   POST /oauth/token              (SDK oficial) authorization_code + refresh_token rotatorio
 *   POST /oauth/register           (SDK oficial + lista blanca de redirect) DCR restringido
 *   POST /oauth/revoke             (SDK oficial) RFC 7009
 *
 * APAGADO por defecto: sin interruptor de empresa encendido, o con MCP_OAUTH_DISABLED, TODAS responden 404 (indistinguible de una ruta inexistente).
 * Protocolo (PKCE, parámetros, errores, límites de tasa) lo hace el SDK; aquí solo la política de la plataforma.
 * La pantalla de consentimiento es HTML de servidor sin JavaScript (CSP `default-src 'none'`, `frame-ancestors 'none'`): menor superficie que una página de la SPA.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { authorizationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { tokenHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/token.js";
import { clientRegistrationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/register.js";
import { revocationHandler } from "@modelcontextprotocol/sdk/server/auth/handlers/revoke.js";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthClientInformationFull } from "@modelcontextprotocol/sdk/shared/auth.js";
import { getTenantIdOrDefault } from "./_core/tenant";
import { opsLog } from "./_core/ops/log";
import { isMcpGloballyDisabled, isMcpOauthEnabled, sqlSettingsRepo, DEFAULT_SETTINGS, type McpSettingsRepo } from "./mcpAgentConfig";
import { CODE_TTL_MS, SCOPES, StudioOAuthProvider, normalizeScopes, type ConsentSession } from "./mcpOauthProvider";
import { newSecret, sha256Hex, sqlOauthStore, type McpOauthStore } from "./mcpOauthStore";
import { defaultSessionValid } from "./mcpBearerAuth";
import { defaultConsentSession } from "./mcpOauthSession";
import { MCP_RESOURCE_PATH as MCP_PATH, issuerFor, resourceFor, protectedResourceMetadataUrl } from "./mcpOauthUrls";

export interface McpOauthRouteDeps {
  store?: McpOauthStore;
  settings?: McpSettingsRepo;
  session?: (req: Request, res: Response) => Promise<ConsentSession>;
  companyId?: () => string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  /** Validez de la persona al refrescar (por defecto, con el almacén SQL, la de producción). */
  sessionValid?: (userId: string, familyStart: number) => Promise<boolean>;
  /** Límites de tasa del SDK (por defecto los suyos; las pruebas los desactivan). */
  rateLimit?: false;
}

const CSRF_COOKIE = "mcp_consent_csrf";
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43,128}$/;
const STATE_MAX = 512;

interface ReqCtx { companyId: string; issuer: string; resource: string }
const als = new AsyncLocalStorage<ReqCtx>();

export { issuerFor, resourceFor, protectedResourceMetadataUrl };

export function protectedResourceMetadata(issuer: string) {
  return { resource: resourceFor(issuer), authorization_servers: [issuer], scopes_supported: [...SCOPES], bearer_methods_supported: ["header"], resource_name: "Elephant Studio" };
}
export function authorizationServerMetadata(issuer: string) {
  return {
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [...SCOPES],
    // Verdadero porque `withIss` añade `iss` a TODA redirección de error de /oauth/authorize (y la decisión lo añade al éxito)
    authorization_response_iss_parameter_supported: true,
  };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));

// ─── Pantalla de consentimiento ──────────────────────────────────────────────────────────────────────────────────────
type Lang = "es" | "de";
const TXT = {
  es: { title: "Conectar un asistente de IA a Elephant Studio", intro: (c: string, site: string, who: string) => `El asistente «${c}» (no verificado) solicita acceso a Elephant Studio de ${site} con tu cuenta (${who}).`, perms: "Permisos que concedes", read: "Leer páginas y contenidos", edit: "Editar páginas (siempre como borrador)", publish: "Publicar cambios", admin: "Administración de Studio (cabecera, pie…)", note: "El asistente nunca podrá hacer más que tú: tus permisos actuales se comprueban en cada acción. Puedes revocar la conexión en cualquier momento.", allow: "Permitir", deny: "Denegar", denied: "Tu usuario no tiene permiso de edición en Elephant Studio." },
  de: { title: "KI-Assistent mit Elephant Studio verbinden", intro: (c: string, site: string, who: string) => `Der Assistent „${c}“ (nicht verifiziert) möchte mit Ihrem Konto (${who}) auf Elephant Studio von ${site} zugreifen.`, perms: "Berechtigungen, die Sie erteilen", read: "Seiten und Inhalte lesen", edit: "Seiten bearbeiten (immer als Entwurf)", publish: "Änderungen veröffentlichen", admin: "Studio-Administration (Kopf-, Fußbereich …)", note: "Der Assistent kann nie mehr tun als Sie: Ihre aktuellen Berechtigungen werden bei jeder Aktion geprüft. Sie können die Verbindung jederzeit widerrufen.", allow: "Erlauben", deny: "Ablehnen", denied: "Ihr Benutzer hat keine Bearbeitungsberechtigung in Elephant Studio." },
} as const;
const langOf = (req: Request): Lang => (/^\s*de\b/i.test(String(req.headers["accept-language"] ?? "")) ? "de" : "es");

export function consentHtml(a: { lang: Lang; clientName: string; site: string; user: string; scopes: Array<{ scope: string; checked: boolean; locked?: boolean }>; hidden: Record<string, string>; csrf: string }): string {
  const t = TXT[a.lang];
  const label: Record<string, string> = { "studio:read": t.read, "studio:edit": t.edit, "studio:publish": t.publish, "studio:admin": t.admin };
  const boxes = a.scopes.map((s) => `<label><input type="checkbox" name="scope" value="${esc(s.scope)}"${s.checked ? " checked" : ""}${s.locked ? " disabled" : ""}> ${esc(label[s.scope] ?? s.scope)}</label>${s.locked ? `<input type="hidden" name="scope" value="${esc(s.scope)}">` : ""}`).join("\n");
  const hidden = Object.entries(a.hidden).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join("\n");
  return `<!doctype html><html lang="${a.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(t.title)}</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f5f5f4;color:#1c1917}main{max-width:32rem;margin:3rem auto;background:#fff;padding:2rem;border-radius:.75rem;box-shadow:0 1px 3px rgba(0,0,0,.15)}h1{font-size:1.25rem}label{display:block;margin:.5rem 0}.n{font-size:.875rem;color:#57534e}.b{display:flex;gap:.75rem;margin-top:1.5rem}button{font:inherit;padding:.6rem 1.2rem;border-radius:.5rem;border:1px solid #1c1917;cursor:pointer}button[value=allow]{background:#1c1917;color:#fff}button:focus-visible{outline:3px solid #2563eb;outline-offset:2px}</style></head><body><main><h1>${esc(t.title)}</h1><p>${esc(t.intro(a.clientName, a.site, a.user))}</p><p class="n"><code>${esc(a.hidden.redirect_uri ?? "")}</code></p><form method="post" action="/oauth/authorize/decision"><fieldset style="border:0;padding:0"><legend><strong>${esc(t.perms)}</strong></legend>${boxes}</fieldset><p class="n">${esc(t.note)}</p>${hidden}<input type="hidden" name="csrf" value="${esc(a.csrf)}"><div class="b"><button type="submit" name="decision" value="allow">${esc(t.allow)}</button><button type="submit" name="decision" value="deny">${esc(t.deny)}</button></div></form></main></body></html>`;
}

function consentHeaders(res: Response, redirectOrigin: string | null): void {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  // «same-origin»: con «no-referrer» el navegador envía `Origin: null` en el POST del formulario y la decisión daría 403 (y NO se acepta Origin null)
  res.setHeader("Referrer-Policy", "same-origin");
  // form-action: tras el POST se redirige a la redirect URI del cliente (Chrome aplica form-action también a las redirecciones)
  res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'${redirectOrigin ? ` ${redirectOrigin}` : ""}`);
}

const cookieOf = (req: Request, name: string): string | undefined => {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
};
const safeEq = (a: string, b: string): boolean => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const asList = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Añade `iss` (RFC 9207) a toda redirección de error hacia el cliente desde /oauth/authorize. */
function withIss(issuer: string) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const original = res.redirect.bind(res) as (...a: unknown[]) => void;
    (res as unknown as { redirect: (...a: unknown[]) => void }).redirect = (...args: unknown[]) => {
      const loc = typeof args[0] === "number" ? String(args[1]) : String(args[0]);
      try {
        const u = new URL(loc);
        if (u.searchParams.has("error") && !u.searchParams.has("iss")) u.searchParams.set("iss", issuer);
        return typeof args[0] === "number" ? original(args[0], u.href) : original(u.href);
      } catch {
        return original(...args);
      }
    };
    next();
  };
}

export function createMcpOauthRouter(deps: McpOauthRouteDeps = {}): Router {
  const store = deps.store ?? sqlOauthStore;
  const settings = deps.settings ?? sqlSettingsRepo;
  const session = deps.session ?? defaultConsentSession;
  const companyIdOf = deps.companyId ?? getTenantIdOrDefault;
  const env = deps.env ?? process.env;
  const now = deps.now ?? (() => Date.now());
  const sessionValid = deps.sessionValid ?? (store === sqlOauthStore ? defaultSessionValid : undefined);

  const providerFor = (): StudioOAuthProvider => {
    const c = als.getStore();
    if (!c) throw new Error("contexto OAuth ausente");
    return new StudioOAuthProvider({ companyId: c.companyId, store, resource: c.resource, now, env, sessionValid, authorizeRequest: showConsent });
  };
  /** Proxy estable para los manejadores del SDK (que se crean una vez): delega en el proveedor de la empresa de la petición. */
  const clientsStore = { getClient: (id: string) => providerFor().clientsStore.getClient(id), registerClient: (i: never) => providerFor().clientsStore.registerClient!(i) };
  const sdkProvider: OAuthServerProvider = {
    clientsStore: clientsStore as never,
    authorize: (c, p, r) => providerFor().authorize(c, p, r),
    challengeForAuthorizationCode: (c, code) => providerFor().challengeForAuthorizationCode(c, code),
    exchangeAuthorizationCode: (c, code, v, ru, rs) => providerFor().exchangeAuthorizationCode(c, code, v, ru, rs),
    exchangeRefreshToken: (c, rt, sc, rs) => providerFor().exchangeRefreshToken(c, rt, sc, rs),
    verifyAccessToken: (t) => providerFor().verifyAccessToken(t),
    revokeToken: (c, r) => providerFor().revokeToken(c, r),
  };

  const limit = deps.rateLimit === false ? false : undefined;

  /** Puerta: 404 si apagado (global o empresa) o si no hay empresa resuelta; si no, fija el contexto de la petición. */
  const gate = async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = companyIdOf();
      if (isMcpGloballyDisabled(env) || companyId === "unresolved" || !(await isMcpOauthEnabled(companyId, settings, env))) return void res.status(404).type("text/plain").send("Not found");
      const issuer = issuerFor(req, env);
      als.run({ companyId, issuer, resource: resourceFor(issuer) }, () => next());
    } catch {
      res.status(404).type("text/plain").send("Not found");
    }
  };

  async function showConsent(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    const req = res.req as Request;
    const ctx = als.getStore()!;
    const s = await session(req, res);
    if (s.status === "unavailable") { res.status(503).type("text/plain").send("No se pudo comprobar la sesión. Reintenta."); return; }
    if (s.status === "none") { res.redirect(302, `/login?returnTo=${encodeURIComponent(req.originalUrl)}`); return; }
    const lang = langOf(req);
    const redirectOrigin = (() => { try { return new URL(params.redirectUri).origin; } catch { return null; } })();
    if (!s.user.levels.edit) {
      consentHeaders(res, null);
      res.status(403).type("html").send(`<!doctype html><meta charset="utf-8"><title>403</title><p>${esc(TXT[lang].denied)}</p>`);
      return;
    }
    const cfg = (await settings.get(ctx.companyId)) ?? DEFAULT_SETTINGS(ctx.companyId);
    const wanted = normalizeScopes(params.scopes);
    // Solo se ofrece lo que la persona posee hoy; publicar y administrar nacen SIEMPRE desmarcados
    const offer: Array<{ scope: string; checked: boolean; locked?: boolean }> = [{ scope: "studio:read", checked: true, locked: true }, { scope: "studio:edit", checked: wanted.includes("studio:edit") }];
    if (s.user.levels.publish) offer.push({ scope: "studio:publish", checked: false });
    if (s.user.levels.admin && cfg.adminToolsEnabled) offer.push({ scope: "studio:admin", checked: false });
    const csrf = randomBytes(24).toString("base64url");
    const secure = ctx.issuer.startsWith("https:") ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${CSRF_COOKIE}=${csrf}; Path=/oauth/authorize; HttpOnly; SameSite=Strict; Max-Age=900${secure}`);
    consentHeaders(res, redirectOrigin);
    const hidden: Record<string, string> = { client_id: client.client_id, redirect_uri: params.redirectUri, code_challenge: params.codeChallenge, resource: ctx.resource };
    if (params.state) hidden.state = params.state;
    res.status(200).type("html").send(consentHtml({ lang, clientName: client.client_name ?? "Asistente de IA", site: new URL(ctx.issuer).host, user: s.user.name, scopes: offer, hidden, csrf }));
  }

  const r = Router();

  // Metadata (pública, por empresa)
  const metadata = (build: (issuer: string) => object) => [gate, (req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "no-cache");
    res.json(build(als.getStore()!.issuer));
  }] as const;
  r.get("/.well-known/oauth-protected-resource", ...metadata(protectedResourceMetadata));
  r.get(`/.well-known/oauth-protected-resource${MCP_PATH}`, ...metadata(protectedResourceMetadata));
  r.get("/.well-known/oauth-authorization-server", ...metadata(authorizationServerMetadata));

  // Decisión de consentimiento (acción HUMANA; la IA no puede invocarla: exige sesión + cookie CSRF + Origin propio)
  r.post("/oauth/authorize/decision", gate, async (req: Request, res: Response) => {
    const ctx = als.getStore()!;
    res.setHeader("Cache-Control", "no-store");
    const fail = (status: number, msg: string) => void res.status(status).type("text/plain").send(msg);
    try {
      const origin = req.headers.origin as string | undefined;
      const site = req.headers["sec-fetch-site"] as string | undefined;
      if ((origin && origin !== ctx.issuer) || (site && site !== "same-origin")) return fail(403, "Origen no permitido.");
      const csrfCookie = cookieOf(req, CSRF_COOKIE);
      const csrfField = str(req.body?.csrf);
      if (!csrfCookie || !safeEq(csrfCookie, csrfField)) return fail(403, "Solicitud no válida (CSRF).");
      const s = await session(req, res);
      if (s.status === "unavailable") return fail(503, "No se pudo comprobar la sesión.");
      if (s.status === "none") return fail(401, "Sesión no iniciada.");
      // Revalidación COMPLETA (no se confía en los campos ocultos)
      const clientRow = await store.getClient(ctx.companyId, str(req.body?.client_id));
      if (!clientRow || clientRow.disabledAt) return fail(400, "Cliente no válido.");
      const redirectUri = str(req.body?.redirect_uri);
      if (!clientRow.redirectUris.includes(redirectUri)) return fail(400, "redirect_uri no registrada.");
      const challenge = str(req.body?.code_challenge);
      if (!PKCE_CHALLENGE.test(challenge)) return fail(400, "code_challenge no válido.");
      if (str(req.body?.resource) !== ctx.resource) return fail(400, "resource no válido.");
      const state = str(req.body?.state);
      if (state.length > STATE_MAX) return fail(400, "state demasiado largo.");
      const back = (params: Record<string, string>) => { const u = new URL(redirectUri); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); if (state) u.searchParams.set("state", state); u.searchParams.set("iss", ctx.issuer); return u.href; };
      if (str(req.body?.decision) !== "allow") {
        opsLog("info", "McpOauth", "consent_denied", { tenant: ctx.companyId, actor: s.user.id, client: clientRow.clientId });
        res.setHeader("Cache-Control", "no-store");
        return void res.redirect(303, back({ error: "access_denied" }));
      }
      // Scopes concedidos = pedidos ∩ lo que la persona puede hoy ∩ ajustes de empresa. Siempre read; edit exige permiso; publish/admin solo si se marcaron
      const cfg = (await settings.get(ctx.companyId)) ?? DEFAULT_SETTINGS(ctx.companyId);
      const picked = new Set(asList(req.body?.scope));
      const granted = new Set<string>(["studio:read"]);
      if (!s.user.levels.edit) return fail(403, "Sin permiso de edición.");
      if (picked.has("studio:edit")) granted.add("studio:edit");
      if (picked.has("studio:publish") && s.user.levels.publish) granted.add("studio:publish");
      if (picked.has("studio:admin") && s.user.levels.admin && cfg.adminToolsEnabled) granted.add("studio:admin");
      const scopes = SCOPES.filter((x) => granted.has(x));
      const code = newSecret();
      await store.insertCode({ codeHash: sha256Hex(code), companyId: ctx.companyId, userId: s.user.id, clientId: clientRow.clientId, redirectUri, codeChallenge: challenge, scopes: [...scopes], resource: ctx.resource, expiresAt: now() + CODE_TTL_MS, consumedAt: null });
      opsLog("info", "McpOauth", "consent_granted", { tenant: ctx.companyId, actor: s.user.id, client: clientRow.clientId, scopes: scopes.join(" ") });
      res.setHeader("Set-Cookie", `${CSRF_COOKIE}=; Path=/oauth/authorize; Max-Age=0`);
      return void res.redirect(303, back({ code }));
    } catch (e) {
      opsLog("error", "McpOauth", "decision_failed", { error: e instanceof Error ? e.name : "error" });
      return fail(500, "Error interno.");
    }
  });

  // Endpoints del SDK oficial, detrás de la puerta
  r.use("/oauth/authorize", gate, ((req: Request, res: Response, next: NextFunction) => withIss(als.getStore()!.issuer)(req, res, next)) as never, authorizationHandler({ provider: sdkProvider, rateLimit: limit }));
  r.use("/oauth/token", gate, tokenHandler({ provider: sdkProvider, rateLimit: limit }));
  r.use("/oauth/register", gate, clientRegistrationHandler({ clientsStore: sdkProvider.clientsStore as never, rateLimit: deps.rateLimit === false ? false : { windowMs: 3_600_000, max: 10 } }));
  r.use("/oauth/revoke", gate, revocationHandler({ provider: sdkProvider, rateLimit: limit }));
  return r;
}


/**
 * ES-049 F2: proveedor OAuth 2.1 de agentes de IA para UNA empresa, sobre los manejadores del SDK oficial de MCP
 * (`@modelcontextprotocol/sdk/server/auth`): el SDK valida protocolo (S256 obligatorio, parámetros, redirect exacta, errores RFC 6749,
 * límites de tasa); este fichero solo implementa la interfaz `OAuthServerProvider` contra nuestro almacén.
 *
 * Reglas:
 *  - Clientes públicos (`token_endpoint_auth_method: none`), sin secretos de cliente: nunca se guarda ni devuelve un secreto.
 *  - DCR restringido a la lista blanca de redirect (ver `isAllowedRedirect`).
 *  - Código de un solo uso (60 s) ligado a empresa, persona, cliente, redirect, challenge, scopes y recurso; canje atómico.
 *  - Access opaco de 1 h; refresh opaco rotatorio (30 días deslizantes, tope absoluto 90); reutilización de un refresh ya rotado
 *    revoca TODA la familia.
 *  - Solo hashes en BD; los valores en claro solo viajan en la respuesta del token y no se registran en ningún log.
 *  - El permiso efectivo NO se decide aquí: el token solo limita (scopes); lo vigente de la persona se recalcula en cada llamada (F3).
 */
import { randomUUID } from "node:crypto";
import type { Response } from "express";
import type { OAuthServerProvider, AuthorizationParams } from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type { OAuthRegisteredClientsStore } from "@modelcontextprotocol/sdk/server/auth/clients.js";
import type { OAuthClientInformationFull, OAuthTokenRevocationRequest, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidScopeError, InvalidTargetError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { CHATGPT_FIXED_REDIRECT } from "./mcpOauthUrls";
import { maybePurgeOauth, newFamilyId, newSecret, sha256Hex, type McpOauthStore, type TokenRow } from "./mcpOauthStore";

import { DEFAULT_SCOPES, SCOPES, type McpScope } from "./mcpOauthScopes";
export { DEFAULT_SCOPES, SCOPES, type McpScope };

export const CODE_TTL_MS = 60_000;
export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;
export const REFRESH_ABSOLUTE_MS = 90 * 24 * 60 * 60_000;
export const MAX_CLIENTS_PER_COMPANY = 50;
/** Un cliente registrado y sin conexión viva ni uso en este tiempo se purga antes de rechazar un registro nuevo. */
export const IDLE_CLIENT_MS = 7 * 24 * 3_600_000;

const CHATGPT_FIXED = CHATGPT_FIXED_REDIRECT;
const CHATGPT_CALLBACK = /^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]{4,128}$/;
const TEST_LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/[A-Za-z0-9._~\/-]*$/;

/**
 * Lista blanca de redirect URIs: SOLO las de ChatGPT (la fija y la de `callback_id`, con un identificador de caracteres seguros).
 * Sin comodines ni prefijos. `localhost` solo si NODE_ENV es «test». No depende de ningún parámetro de la petición.
 */
export function isAllowedRedirect(uri: string, env: Record<string, string | undefined> = process.env): boolean {
  if (typeof uri !== "string" || uri.length > 300) return false;
  if (uri === CHATGPT_FIXED || CHATGPT_CALLBACK.test(uri)) return true;
  return env.NODE_ENV === "test" && TEST_LOCAL.test(uri);
}

export const parseScopes = (raw: string | undefined | null): string[] => (raw ?? "").split(/\s+/).filter(Boolean);
/** Scopes pedidos válidos; sin petición = por defecto. Un scope desconocido es un error (no se ignora). */
export function normalizeScopes(requested: readonly string[] | undefined): McpScope[] {
  const list = requested && requested.length ? requested : DEFAULT_SCOPES;
  const out: McpScope[] = [];
  for (const s of list) {
    if (!(SCOPES as readonly string[]).includes(s)) throw new InvalidScopeError(`Scope no admitido: ${s.slice(0, 40)}`);
    if (!out.includes(s as McpScope)) out.push(s as McpScope);
  }
  return out;
}

/** Persona que ha iniciado sesión en Studio y lo que puede hacer hoy (lo decide el servidor, no el cliente). */
export interface ConsentUser { id: string; name: string; levels: { edit: boolean; publish: boolean; admin: boolean } }
export type ConsentSession = { status: "ok"; user: ConsentUser } | { status: "none" } | { status: "unavailable" };

export interface ProviderDeps {
  companyId: string;
  store: McpOauthStore;
  /** URL exacta del recurso MCP de ESTA empresa (`https://host/api/studio/agent/mcp`). */
  resource: string;
  /** Cómo se muestra la pantalla de consentimiento / se pide iniciar sesión (lo resuelve la capa HTTP). */
  authorizeRequest: (client: OAuthClientInformationFull, params: AuthorizationParams, res: Response) => Promise<void>;
  now?: () => number;
  env?: Record<string, string | undefined>;
  /**
   * Comprueba, al refrescar, que la persona sigue activa y que no «cerró sesiones» DESPUÉS de iniciarse la conexión (`familyStart`).
   * Sin esta función no se comprueba (pruebas con almacén en memoria); en producción la rellena la capa HTTP.
   */
  sessionValid?: (userId: string, familyStart: number) => Promise<boolean>;
}

const sameResource = (a: URL | string | undefined, b: string) => (a === undefined ? false : (typeof a === "string" ? a : a.href) === b || (typeof a !== "string" && a.href.replace(/\/$/, "") === b));

export function toClientInfo(c: { clientId: string; clientName: string | null; redirectUris: string[]; createdAt: number }): OAuthClientInformationFull {
  return { client_id: c.clientId, client_id_issued_at: Math.floor(c.createdAt / 1000), client_name: c.clientName ?? undefined, redirect_uris: c.redirectUris, token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] } as OAuthClientInformationFull;
}

export class StudioOAuthProvider implements OAuthServerProvider {
  readonly clientsStore: OAuthRegisteredClientsStore;
  private readonly now: () => number;
  constructor(private readonly d: ProviderDeps) {
    this.now = d.now ?? (() => Date.now());
    const { companyId, store } = d;
    const env = d.env ?? process.env;
    this.clientsStore = {
      getClient: async (id) => {
        const c = await store.getClient(companyId, id);
        return c && !c.disabledAt ? toClientInfo(c) : undefined;
      },
      registerClient: async (info) => {
        if (!info.redirect_uris?.length || info.redirect_uris.length > 5) throw new InvalidClientMetadataError("redirect_uris: entre 1 y 5");
        for (const u of info.redirect_uris) {
          if (!isAllowedRedirect(String(u), env)) throw new InvalidClientMetadataError("redirect_uri no permitida para este servidor");
        }
        const grants = info.grant_types ?? ["authorization_code", "refresh_token"];
        if (grants.some((g) => g !== "authorization_code" && g !== "refresh_token")) throw new InvalidClientMetadataError("grant_types no admitido");
        if ((info.response_types ?? ["code"]).some((r) => r !== "code")) throw new InvalidClientMetadataError("response_types no admitido");
        if (info.token_endpoint_auth_method && info.token_endpoint_auth_method !== "none") throw new InvalidClientMetadataError("Solo se admiten clientes públicos (token_endpoint_auth_method: none) con PKCE");
        const now = this.now();
        void maybePurgeOauth(store, now);
        if ((await store.countClients(companyId)) >= MAX_CLIENTS_PER_COMPANY) {
          // Antes de rechazar: los registros sin uso y sin conexión viva se retiran (un tercero no puede agotar el cupo con registros vacíos)
          await store.purgeIdleClients(companyId, now - IDLE_CLIENT_MS, now);
          if ((await store.countClients(companyId)) >= MAX_CLIENTS_PER_COMPANY) throw new InvalidClientMetadataError("Se alcanzó el máximo de clientes registrados para esta empresa");
        }
        const row = { companyId, clientId: randomUUID(), clientName: info.client_name ? String(info.client_name).slice(0, 120) : null, redirectUris: info.redirect_uris.map(String), registeredVia: "dcr", createdAt: now, lastUsedAt: null, disabledAt: null };
        await store.insertClient(row);
        return toClientInfo(row);
      },
    };
  }

  authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    // El recurso debe ser EXACTAMENTE el MCP de esta empresa (audiencia): un cliente no puede pedir un token para otro recurso
    if (!params.resource) return Promise.reject(new InvalidTargetError("Falta el parámetro resource"));
    if (!sameResource(params.resource, this.d.resource)) return Promise.reject(new InvalidTargetError("resource no corresponde a este servidor"));
    normalizeScopes(params.scopes);
    return this.d.authorizeRequest(client, params, res);
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, code: string): Promise<string> {
    const row = await this.d.store.peekCode(this.d.companyId, sha256Hex(code));
    // Un código YA canjeado que se vuelve a presentar es señal de interceptación: se revocan los tokens emitidos con él (RFC 6749 §4.1.2)
    if (row && row.clientId === client.client_id && row.consumedAt != null) await this.d.store.revokeIssuedSince(this.d.companyId, row.userId, row.clientId, row.consumedAt, "code_reuse", this.now());
    if (!row || row.clientId !== client.client_id || row.consumedAt != null || row.expiresAt <= this.now()) throw new InvalidGrantError("Código no válido, caducado o ya usado");
    return row.codeChallenge;
  }

  async exchangeAuthorizationCode(client: OAuthClientInformationFull, code: string, _verifier?: string, redirectUri?: string, resource?: URL): Promise<OAuthTokens> {
    const { store, companyId } = this.d;
    const now = this.now();
    const row = await store.consumeCode(companyId, sha256Hex(code), now);
    if (!row) {
      // Un código YA canjeado que se vuelve a presentar es señal de interceptación: se revocan los tokens emitidos con él
      const used = await store.peekCode(companyId, sha256Hex(code));
      if (used && used.consumedAt != null) await store.revokeIssuedSince(companyId, used.userId, used.clientId, used.consumedAt, "code_reuse", now);
      throw new InvalidGrantError("Código no válido, caducado o ya usado");
    }
    if (row.clientId !== client.client_id) throw new InvalidGrantError("El código pertenece a otro cliente");
    if (!redirectUri || redirectUri !== row.redirectUri) throw new InvalidGrantError("redirect_uri no coincide con la de la autorización");
    if (resource && !sameResource(resource, row.resource)) throw new InvalidTargetError("resource no coincide con el de la autorización");
    await store.touchClient(companyId, client.client_id, now);
    return this.issue({ userId: row.userId, clientId: row.clientId, scopes: row.scopes, resource: row.resource, familyId: newFamilyId(), familyStart: now }, now);
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string, scopes?: string[], resource?: URL): Promise<OAuthTokens> {
    const { store, companyId } = this.d;
    const now = this.now();
    const row = await store.findToken(companyId, sha256Hex(refreshToken));
    if (!row || row.kind !== "refresh" || row.clientId !== client.client_id) throw new InvalidGrantError("Refresh token no válido");
    if (row.revokedAt != null) {
      // Reutilización de un refresh ya rotado: señal de robo. Se revoca TODA la familia (también el access vivo).
      if (row.revokedReason === "rotated") await store.revokeFamily(companyId, row.familyId, "reuse_detected", now);
      throw new InvalidGrantError("Refresh token no válido");
    }
    if (row.expiresAt <= now) throw new InvalidGrantError("Refresh token caducado");
    if (resource && !sameResource(resource, row.resource)) throw new InvalidTargetError("resource no coincide");
    let granted = row.scopes;
    if (scopes && scopes.length) {
      const wanted = normalizeScopes(scopes);
      if (wanted.some((s) => !row.scopes.includes(s))) throw new InvalidScopeError("No se pueden ampliar los scopes concedidos");
      granted = wanted;
    }
    const start = (await store.familyStart(companyId, row.familyId)) ?? row.createdAt;
    if (this.d.sessionValid && !(await this.d.sessionValid(row.userId, start))) {
      await store.revokeFamily(companyId, row.familyId, "sessions_revoked", now);
      throw new InvalidGrantError("Refresh token no válido");
    }
    if (!(await store.rotateRefresh(companyId, row.id, now))) {
      // Carrera: otro canje ganó. Es reutilización.
      await store.revokeFamily(companyId, row.familyId, "reuse_detected", now);
      throw new InvalidGrantError("Refresh token no válido");
    }
    const out = await this.issue({ userId: row.userId, clientId: row.clientId, scopes: granted, resource: row.resource, familyId: row.familyId, familyStart: start, replaces: row.id }, now);
    await store.touchClient(companyId, client.client_id, now);
    return out;
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const now = this.now();
    const row = await this.d.store.findToken(this.d.companyId, sha256Hex(token));
    if (!row || row.kind !== "access" || row.revokedAt != null || row.expiresAt <= now) throw new InvalidTokenError("Token no válido o caducado");
    await this.d.store.touchToken(this.d.companyId, row.id, now);
    return { token, clientId: row.clientId, scopes: row.scopes, expiresAt: Math.floor(row.expiresAt / 1000), resource: new URL(row.resource), extra: { companyId: row.companyId, userId: row.userId, tokenId: row.id } };
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const { store, companyId } = this.d;
    const row = await store.findToken(companyId, sha256Hex(request.token));
    // RFC 7009: siempre 200, aunque el token no exista o sea de otro cliente (sin pistas)
    if (!row || row.clientId !== client.client_id) return;
    await store.revokeFamily(companyId, row.familyId, "revoked_by_client", this.now());
  }

  /** Crea access + refresh de una familia. El valor en claro solo vive en la respuesta. */
  private async issue(a: { userId: string; clientId: string; scopes: string[]; resource: string; familyId: string; familyStart: number; replaces?: number }, now: number): Promise<OAuthTokens> {
    const { store, companyId } = this.d;
    const access = newSecret();
    const refresh = newSecret();
    const base = { companyId, userId: a.userId, clientId: a.clientId, familyId: a.familyId, scopes: a.scopes, resource: a.resource, createdAt: now };
    await store.insertToken({ ...base, tokenHash: sha256Hex(access), kind: "access", expiresAt: now + ACCESS_TTL_MS });
    const refreshId = await store.insertToken({ ...base, tokenHash: sha256Hex(refresh), kind: "refresh", expiresAt: Math.min(now + REFRESH_TTL_MS, a.familyStart + REFRESH_ABSOLUTE_MS) });
    if (a.replaces) await store.setReplacedBy(companyId, a.replaces, refreshId);
    return { access_token: access, token_type: "Bearer", expires_in: Math.floor(ACCESS_TTL_MS / 1000), refresh_token: refresh, scope: a.scopes.join(" ") };
  }
}

export type { TokenRow };
export { InvalidRequestError };

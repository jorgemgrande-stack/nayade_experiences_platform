/**
 * Índice global de cuentas de telefonía (registro 0021, `tenant_provider_accounts`): a qué empresa pertenece cada usuario de
 * Zadarma y cada correo de titular.
 *
 * La vinculación de cada empresa vive en SU base de datos, así que ninguna restricción local impide que dos empresas guarden
 * la misma cuenta. El índice lo impone de forma global (clave primaria = referencia). Encontrar una cuenta por correo sirve
 * para localizarla, pero NO acredita que sea de esta empresa: solo cuenta quien ha reservado antes ese correo y ese usuario.
 *
 *  - ESCRIBE solo el plano de control. El Core pide la reserva con una petición firmada (mismo secreto compartido y patrón que
 *    el índice de cuentas de cobro, tipo de token propio). Falla cerrado: sin confirmación no se guarda ninguna credencial.
 *  - Dos altas simultáneas de la misma referencia: gana la primera inserción; la otra recibe «taken».
 */
import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Pool } from "mysql2/promise";

export const PROVIDER_CLAIM_PATH = "/cp/v1/internal/provider-accounts/claim";
export const DEFAULT_PROVIDER_CLAIM_URL = `http://controlplane.railway.internal:4100${PROVIDER_CLAIM_PATH}`;
const TYP = "es_provider_account_claim";
const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const PROVIDER_RE = /^[a-z][a-z0-9_]{1,15}$/;
const REF_RE = /^[A-Za-z0-9_.:-]{1,190}$/;

export type RefKind = "user" | "email";
export type ClaimResult = { ok: true; alreadyOwned: boolean } | { ok: false; reason: "taken" | "tenant_has_other" };

export interface ProviderAccountIndex {
  /** Reserva la referencia para la empresa. Idempotente para la misma empresa; rechaza otra dueña o otra referencia del mismo tipo. */
  claim(tenantId: string, provider: string, kind: RefKind, ref: string): Promise<ClaimResult>;
}

/** Huella del correo del titular: el registro central no guarda direcciones de correo. */
export const emailRef = (email: string): string => `h${crypto.createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 40)}`;

const dup = (e: unknown) => (e as { code?: string })?.code === "ER_DUP_ENTRY" || (e as { errno?: number })?.errno === 1062;

export class MysqlProviderAccountIndex implements ProviderAccountIndex {
  constructor(private readonly pool: Pick<Pool, "query">, private readonly now: () => number = Date.now) {}

  async claim(tenantId: string, provider: string, kind: RefKind, ref: string): Promise<ClaimResult> {
    if (!TENANT_RE.test(tenantId) || !PROVIDER_RE.test(provider) || !REF_RE.test(ref) || (kind !== "user" && kind !== "email")) throw new Error("claim inválida");
    try {
      await this.pool.query("INSERT INTO tenant_provider_accounts (provider, ref_kind, ref, tenant_id, claimed_at) VALUES (?, ?, ?, ?, ?)", [provider, kind, ref, tenantId, this.now()]);
      return { ok: true, alreadyOwned: false };
    } catch (e) {
      if (!dup(e)) throw e;
    }
    const [rows] = await this.pool.query("SELECT ref, tenant_id FROM tenant_provider_accounts WHERE provider = ? AND ref_kind = ? AND (ref = ? OR tenant_id = ?)", [provider, kind, ref, tenantId]);
    const list = rows as Array<{ ref: string; tenant_id: string }>;
    const byRef = list.find((r) => r.ref === ref);
    if (byRef) return byRef.tenant_id === tenantId ? { ok: true, alreadyOwned: true } : { ok: false, reason: "taken" };
    // Solo un usuario por empresa; los correos pueden ser varios (la clave primaria ya impide que dos empresas compartan uno).
    return { ok: false, reason: "tenant_has_other" };
  }
}

/** Mismo contrato en memoria: pruebas y recorrido simulado (un solo proceso compartido por todas las empresas simuladas). */
export class MemoryProviderAccountIndex implements ProviderAccountIndex {
  private byRef = new Map<string, string>();
  private byTenant = new Map<string, string>();
  async claim(tenantId: string, provider: string, kind: RefKind, ref: string): Promise<ClaimResult> {
    const k = `${provider}|${kind}|${ref}`;
    const t = `${tenantId}|${provider}|${kind}`;
    const owner = this.byRef.get(k);
    if (owner) return owner === tenantId ? { ok: true, alreadyOwned: true } : { ok: false, reason: "taken" };
    if (kind === "user" && this.byTenant.has(t)) return { ok: false, reason: "tenant_has_other" };
    this.byRef.set(k, tenantId);
    if (kind === "user") this.byTenant.set(t, ref);
    return { ok: true, alreadyOwned: false };
  }
}

// ─── Canal firmado Core → plano de control ────────────────────────────────────

export async function signProviderClaim(secret: string, c: { tid: string; provider: string; kind: RefKind; ref: string }): Promise<string> {
  return new SignJWT({ typ: TYP, tid: c.tid, prov: c.provider, kind: c.kind, ref: c.ref })
    .setProtectedHeader({ alg: "HS256" })
    .setJti(crypto.randomBytes(12).toString("hex"))
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(secret));
}

export interface ProviderClaimClaims { tid: string; provider: string; kind: RefKind; ref: string; jti: string; exp: number }

export async function verifyProviderClaim(token: string, secret: string): Promise<ProviderClaimClaims | null> {
  if (!secret || secret.length < 32 || !token || token.length > 2048) return null;
  try {
    const { payload: p } = await jwtVerify(token, new TextEncoder().encode(secret), { algorithms: ["HS256"] });
    // Un token de soporte, de cobro o de accesos NO vale como reserva: tipo propio obligatorio
    if (p.typ !== TYP || typeof p.jti !== "string" || typeof p.exp !== "number") return null;
    if (typeof p.tid !== "string" || !TENANT_RE.test(p.tid) || typeof p.prov !== "string" || !PROVIDER_RE.test(p.prov)) return null;
    if ((p.kind !== "user" && p.kind !== "email") || typeof p.ref !== "string" || !REF_RE.test(p.ref)) return null;
    return { tid: p.tid, provider: p.prov, kind: p.kind, ref: p.ref, jti: p.jti, exp: p.exp };
  } catch {
    return null;
  }
}

export class ProviderIndexUnavailable extends Error {
  constructor(message = "No se ha podido registrar la cuenta de telefonía en este momento") {
    super(message);
    this.name = "ProviderIndexUnavailable";
  }
}

/** Cliente del Core: pide la reserva al plano de control. Falla cerrado (error) si no puede confirmarla. */
export function httpProviderIndexClient(o: { url?: string; secret?: string; fetchImpl?: typeof fetch }): ProviderAccountIndex {
  return {
    async claim(tenantId, provider, kind, ref) {
      const secret = o.secret ?? "";
      if (secret.length < 32) throw new ProviderIndexUnavailable();
      const token = await signProviderClaim(secret, { tid: tenantId, provider, kind, ref });
      let res: Response;
      try {
        res = await (o.fetchImpl ?? fetch)(o.url ?? DEFAULT_PROVIDER_CLAIM_URL, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new ProviderIndexUnavailable();
      }
      if (res.status === 201 || res.status === 200) return { ok: true, alreadyOwned: res.status === 200 };
      if (res.status === 409) {
        const b = (await res.json().catch(() => ({}))) as { reason?: string };
        return { ok: false, reason: b.reason === "tenant_has_other" ? "tenant_has_other" : "taken" };
      }
      throw new ProviderIndexUnavailable();
    },
  };
}

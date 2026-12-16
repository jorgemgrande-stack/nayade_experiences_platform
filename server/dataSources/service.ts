/**
 * Servicio de concesiones: conceder, limitar, ampliar y revocar. Lo usa solo la administración central (la ruta que lo
 * monte exige permiso de operador); ninguna empresa puede concederse acceso. Valida todo y deja el rastro.
 */
import type { DataGrant, GrantLimits } from "./model";
import { GRANTEE_TYPES, type GranteeType } from "./model";
import type { DataGrantStore } from "./store";

export class DataGrantError extends Error {
  constructor(public readonly code: "invalid" | "duplicate" | "not_found" | "self_grant", message: string) {
    super(message);
  }
}

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,61}$/;
const KEY_RE = /^[a-z0-9][a-z0-9_.-]{0,58}$/;
const FIELD_RE = /^[A-Za-z][A-Za-z0-9_]{0,40}$/;

export function sanitizeLimits(raw: GrantLimits | undefined): GrantLimits {
  const out: GrantLimits = {};
  if (raw?.fields !== undefined) {
    if (!Array.isArray(raw.fields) || raw.fields.some((f) => typeof f !== "string" || !FIELD_RE.test(f))) throw new DataGrantError("invalid", "Los campos visibles no son válidos.");
    if (raw.fields.length) out.fields = Array.from(new Set(raw.fields));
  }
  if (raw?.maxItems !== undefined) {
    if (!Number.isInteger(raw.maxItems) || raw.maxItems < 1 || raw.maxItems > 500) throw new DataGrantError("invalid", "El máximo de elementos debe estar entre 1 y 500.");
    out.maxItems = raw.maxItems;
  }
  return out;
}

const cleanReason = (r: string | undefined) => {
  const v = (r ?? "").trim();
  if (v.length < 5) throw new DataGrantError("invalid", "Indica el motivo (mínimo 5 caracteres).");
  return v.slice(0, 300);
};

export class DataGrantService {
  constructor(private readonly store: DataGrantStore, private readonly now: () => number = Date.now) {}

  async grant(i: { actor: string; granteeType?: GranteeType; granteeId: string; ownerTenantId?: string | null; sourceKey: string; collection: string; limits?: GrantLimits; startsAt?: number; endsAt?: number | null; reason: string }): Promise<DataGrant> {
    const granteeType = i.granteeType ?? "tenant";
    if (!(GRANTEE_TYPES as readonly string[]).includes(granteeType)) throw new DataGrantError("invalid", "Tipo de destinatario no admitido.");
    if (!ID_RE.test(i.granteeId)) throw new DataGrantError("invalid", "Destinatario no válido.");
    if (!KEY_RE.test(i.sourceKey) || !(i.collection === "*" || KEY_RE.test(i.collection))) throw new DataGrantError("invalid", "Fuente o colección no válida.");
    const owner = i.ownerTenantId ?? null;
    if (owner !== null && !ID_RE.test(owner)) throw new DataGrantError("invalid", "Empresa propietaria no válida.");
    // Quien es dueño de la fuente no necesita concesión: evita concesiones circulares o una empresa que se «concede» lo propio
    if (owner !== null && owner === i.granteeId) throw new DataGrantError("self_grant", "La empresa propietaria no necesita una concesión.");
    const now = this.now();
    const startsAt = i.startsAt ?? now;
    const endsAt = i.endsAt ?? null;
    if (endsAt !== null && endsAt <= startsAt) throw new DataGrantError("invalid", "El vencimiento debe ser posterior al inicio.");
    const created = await this.store.create({ granteeType, granteeId: i.granteeId, ownerTenantId: owner, sourceKey: i.sourceKey, collection: i.collection, mode: "read", limits: sanitizeLimits(i.limits), startsAt, endsAt, reason: cleanReason(i.reason), createdBy: i.actor, createdAt: now });
    if (!created) throw new DataGrantError("duplicate", "Ya hay una concesión activa para ese destinatario, fuente y colección.");
    return created;
  }

  async limit(id: number, actor: string, limits: GrantLimits, reason: string): Promise<DataGrant> {
    const clean = sanitizeLimits(limits);
    const r = await this.store.update(id, { limits: clean }, { action: "limited", actor, reason: cleanReason(reason), detail: JSON.stringify(clean), at: this.now() });
    if (!r) throw new DataGrantError("not_found", "La concesión no existe o ya no está activa.");
    return r;
  }

  async extend(id: number, actor: string, endsAt: number | null, reason: string): Promise<DataGrant> {
    const g = await this.store.get(id);
    if (endsAt !== null && g && endsAt <= g.startsAt) throw new DataGrantError("invalid", "El vencimiento debe ser posterior al inicio.");
    const r = await this.store.update(id, { endsAt }, { action: "extended", actor, reason: cleanReason(reason), detail: JSON.stringify({ endsAt }), at: this.now() });
    if (!r) throw new DataGrantError("not_found", "La concesión no existe o ya no está activa.");
    return r;
  }

  async revoke(id: number, actor: string, reason: string): Promise<DataGrant> {
    const why = cleanReason(reason);
    const r = await this.store.update(id, { status: "revoked", closedReason: why }, { action: "revoked", actor, reason: why, detail: null, at: this.now() });
    if (!r) throw new DataGrantError("not_found", "La concesión no existe o ya no está activa.");
    return r;
  }
}

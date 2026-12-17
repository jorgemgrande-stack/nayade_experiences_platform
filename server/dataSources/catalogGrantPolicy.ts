/**
 * D2 — Política de concesión del catálogo de planes (BORRADOR, simulada; NO habilita accesos reales).
 * Traduce una petición del CRM central a una concesión de MÍNIMO PRIVILEGIO y rechaza todo lo demás. La escritura real sigue siendo
 * `DataGrantService` (motivo, vencimiento, auditoría y `self_grant` prohibido); esto solo fija QUÉ se puede pedir.
 *  - Una empresa y una colección (`tarifas` o `planes`), nunca `*`.
 *  - Solo campos públicos, nombrados; los reservados exigen aviso confirmado y motivo propio. Los internos, jamás.
 *  - `maxItems` ≤ 50; vencimiento OBLIGATORIO (≤ 400 días; por defecto 365). Quien concede es un operador del CRM (`crm:<usuario>`).
 */
import { PLAN_CATALOG_COLLECTIONS, PLAN_CATALOG_SOURCE_KEY } from "./planCatalogSource";
import type { GrantLimits } from "./model";

export const MAX_GRANT_DAYS = 400;
export const DEFAULT_GRANT_DAYS = 365;
export const MAX_GRANT_ITEMS = 50;
const DAY = 86_400_000;

export class GrantPolicyError extends Error {
  constructor(readonly code: "collection" | "fields" | "reserved_needs_ack" | "duration" | "actor" | "items", message: string) {
    super(message);
  }
}

export interface CrmGrantRequest {
  actor: string;
  granteeId: string;
  collection: string;
  /** Campos pedidos; vacío = los públicos de la colección. */
  fields?: string[];
  maxItems?: number;
  /** Duración en días; por defecto 365. */
  days?: number;
  reason: string;
  /** Confirmación del aviso para campos reservados. */
  reservedAck?: { confirmed: true; reason: string };
}

export function planCatalogGrant(req: CrmGrantRequest, now: number) {
  if (!/^crm:[a-z0-9._-]{2,40}$/i.test(req.actor)) throw new GrantPolicyError("actor", "La concesión debe pedirla un operador del CRM central.");
  const col = PLAN_CATALOG_COLLECTIONS.find((c) => c.key === req.collection);
  if (!col) throw new GrantPolicyError("collection", "Solo las colecciones «planes» o «tarifas»; nunca todas.");
  const publicFields = col.fields.filter((f) => f.public).map((f) => f.key);
  const fields = req.fields?.length ? Array.from(new Set(req.fields)) : publicFields;
  const known = new Set(col.fields.map((f) => f.key));
  if (fields.some((f) => !known.has(f))) throw new GrantPolicyError("fields", "Hay campos que la colección no tiene (los internos no existen en ella).");
  const reserved = fields.filter((f) => !publicFields.includes(f));
  if (reserved.length && (!req.reservedAck?.confirmed || (req.reservedAck.reason ?? "").trim().length < 5)) throw new GrantPolicyError("reserved_needs_ack", "Los campos reservados exigen confirmar el aviso y un motivo propio.");
  const days = req.days ?? DEFAULT_GRANT_DAYS;
  if (!Number.isInteger(days) || days < 1 || days > MAX_GRANT_DAYS) throw new GrantPolicyError("duration", `El vencimiento es obligatorio y como mucho de ${MAX_GRANT_DAYS} días.`);
  const maxItems = req.maxItems ?? MAX_GRANT_ITEMS;
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > MAX_GRANT_ITEMS) throw new GrantPolicyError("items", `Como mucho ${MAX_GRANT_ITEMS} elementos.`);
  const limits: GrantLimits = { fields, maxItems };
  const reason = reserved.length ? `${req.reason.trim()} · reservados (${reserved.join(", ")}): ${req.reservedAck!.reason.trim()}` : req.reason;
  return { actor: req.actor, granteeId: req.granteeId, sourceKey: PLAN_CATALOG_SOURCE_KEY, collection: req.collection, limits, startsAt: now, endsAt: now + days * DAY, reason };
}

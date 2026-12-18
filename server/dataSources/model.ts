/**
 * Fuentes de datos de Studio: contrato, concesiones y autorización (D0).
 *
 * Una fuente es código registrado en el servidor (nunca una URL libre del usuario) que expone colecciones de solo lectura.
 * Cada fuente declara quién puede leerla:
 *  - `own`: los datos propios de la empresa que la usa (p. ej. su tienda). No necesita concesión; el aislamiento es el contexto.
 *  - `granted`: datos de otra empresa o de la plataforma (p. ej. el catálogo central). Exige una concesión explícita de la
 *    administración central; ninguna empresa puede concederse acceso a sí misma.
 *
 * Preparado para crecer (grupos empresariales, distribuidores, franquicias): el destinatario de la concesión es un
 * `granteeType` + `granteeId`, y la fuente puede tener una empresa propietaria. Aquí NO hay comisiones, liquidaciones ni
 * operativa económica entre empresas.
 */

export const GRANTEE_TYPES = ["tenant"] as const;
/** Hoy solo empresas; el tipo existe para abrir grupos, distribuidores o canales sin migrar el modelo. */
export type GranteeType = (typeof GRANTEE_TYPES)[number];

export type GrantStatus = "active" | "revoked";
export type GrantAction = "granted" | "limited" | "extended" | "revoked";

/** Restricciones de una concesión (todo lo que no se indique, no se limita). */
export interface GrantLimits {
  /** Solo estos campos se devuelven (lista cerrada). Vacío o ausente: los que la fuente declare públicos. */
  fields?: string[];
  /** Máximo de elementos por consulta. */
  maxItems?: number;
}

export interface DataGrant {
  id: number;
  granteeType: GranteeType;
  granteeId: string;
  /** Empresa propietaria de la fuente; null = la plataforma. */
  ownerTenantId: string | null;
  sourceKey: string;
  /** «*» = todas las colecciones de la fuente. */
  collection: string;
  mode: "read";
  status: GrantStatus;
  limits: GrantLimits;
  startsAt: number;
  /** null = sin vencimiento. */
  endsAt: number | null;
  reason: string;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  closedReason: string | null;
}

export interface DataGrantEvent {
  grantId: number;
  action: GrantAction;
  actor: string;
  reason: string | null;
  detail: string | null;
  at: number;
}

export const isGrantActive = (g: DataGrant, now: number): boolean => g.status === "active" && g.startsAt <= now && (g.endsAt === null || g.endsAt > now);

export type FieldType = "text" | "number" | "money" | "boolean" | "list" | "date";
export interface SourceField {
  key: string;
  label: string;
  type: FieldType;
  /** Los campos no públicos solo se devuelven si una concesión los nombra. */
  public: boolean;
}
export interface SourceCollection {
  key: string;
  label: string;
  fields: SourceField[];
}

/** Quién consulta: la empresa del contexto de la petición, NUNCA un dato enviado por el navegador. */
export interface SourceContext {
  tenantId: string;
  /** Vista previa privada de borradores (solo si la fuente lo permite y el usuario tiene permiso). */
  draft: boolean;
}

export interface SourceQuery {
  keys?: string[];
  filter?: Record<string, string>;
  order?: string;
  limit?: number;
}

export type SourceItem = Record<string, unknown> & { key: string };

export interface DataSource {
  key: string;
  label: string;
  access: "own" | "granted";
  /** Si la fuente puede servir borradores comerciales (siempre solo en vista previa privada). */
  supportsDraft: boolean;
  collections: SourceCollection[];
  /** Identificador de versión de los datos (para caché y revalidación). */
  version(ctx: SourceContext): Promise<string>;
  list(ctx: SourceContext, collection: string, query: SourceQuery): Promise<SourceItem[]>;
  get(ctx: SourceContext, collection: string, itemKey: string): Promise<SourceItem | null>;
}

export type AccessDecision = { allowed: true; limits: GrantLimits; grantId: number | null } | { allowed: false; reason: "unknown_source" | "unknown_collection" | "no_grant" | "draft_not_supported" };

/**
 * Decisión de acceso, cerrada por defecto (fail-closed). Con varias concesiones vigentes se aplica la más permisiva solo
 * en la medida en que cada una lo declara: la unión de campos y el mayor máximo; si alguna no limita, no limita.
 */
export function decideAccess(source: DataSource | undefined, collection: string, tenantId: string, grants: readonly DataGrant[], now: number, draft = false): AccessDecision {
  if (!source) return { allowed: false, reason: "unknown_source" };
  if (!source.collections.some((c) => c.key === collection)) return { allowed: false, reason: "unknown_collection" };
  if (draft && !source.supportsDraft) return { allowed: false, reason: "draft_not_supported" };
  if (source.access === "own") return { allowed: true, limits: {}, grantId: null };
  const mine = grants.filter((g) => g.granteeType === "tenant" && g.granteeId === tenantId && g.sourceKey === source.key && g.mode === "read" && (g.collection === "*" || g.collection === collection) && isGrantActive(g, now));
  if (!mine.length) return { allowed: false, reason: "no_grant" };
  const limits: GrantLimits = {};
  if (mine.every((g) => g.limits.fields && g.limits.fields.length)) limits.fields = Array.from(new Set(mine.flatMap((g) => g.limits.fields ?? [])));
  if (mine.every((g) => typeof g.limits.maxItems === "number")) limits.maxItems = Math.max(...mine.map((g) => g.limits.maxItems as number));
  return { allowed: true, limits, grantId: mine[0].id };
}

/** Campos que se devuelven: los de la concesión que existan en la colección, o los públicos si no se limitó. */
export function visibleFields(collection: SourceCollection, limits: GrantLimits): string[] {
  if (limits.fields && limits.fields.length) return collection.fields.filter((f) => limits.fields!.includes(f.key)).map((f) => f.key);
  return collection.fields.filter((f) => f.public).map((f) => f.key);
}

export function projectItem(item: SourceItem, fields: readonly string[]): SourceItem {
  const out: SourceItem = { key: item.key };
  for (const f of fields) if (f in item) out[f] = item[f];
  return out;
}

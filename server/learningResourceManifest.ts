/**
 * Elephant Academy · manifiesto de recursos para la copia y la recuperación (elephant_academy/09-erm-metricas-respaldo.md B.2.3).
 *
 * La réplica de ficheros se indexa por objeto y no sabe a qué curso pertenece cada uno. El manifiesto lista cada fichero que
 * Academy usa (vigente, pendiente de publicar o sustituido), su huella y dónde se usa, y permite:
 *  - reconstruir «curso -> fichero» si solo se recuperan los ficheros, y
 *  - comprobar, contra el índice cifrado de la réplica, qué ficheros están de verdad copiados.
 *
 * SOLO LECTURA. Todavía no lo llama ningún trabajo de copia ni ninguna orden: no cambia nada en producción. Contiene nombres de
 * fichero y títulos de la empresa, así que solo se guarda cifrado (`sealAcademyManifest`, mismas claves que las copias).
 */
import { decryptBuffer, encryptBuffer, type Keyring } from "./_core/ops/backupCrypto";
import type { FilesIndex } from "./_core/ops/backupJob";

/** Consulta de solo lectura contra la base de la empresa. */
export type ManifestQuery = (sql: string) => Promise<Array<Record<string, unknown>>>;

export interface ManifestUse {
  courseSlug: string;
  modulePosition: number;
  lessonPosition: number;
  blockPosition: number;
}

export interface ManifestFile {
  objectId: string | null;
  /** Clave en el almacén de ficheros (la misma que indexa la réplica); null si el objeto no consta. */
  storageKey: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  mimeType: string | null;
  originalName: string | null;
}

export interface AcademyManifest {
  format: "elephant-academy-manifest";
  version: 1;
  tenantId: string;
  createdAt: string;
  resources: Array<ManifestFile & { resourceId: number; kind: string; status: string; uses: ManifestUse[] }>;
  history: Array<ManifestFile & { fileId: number; resourceId: number; status: string }>;
}

const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));
const fileOf = (r: Record<string, unknown>): ManifestFile => ({
  objectId: str(r.stored_object_id),
  storageKey: str(r.storage_key),
  sha256: str(r.sha256),
  sizeBytes: num(r.size_bytes),
  mimeType: str(r.mime_type),
  originalName: str(r.original_name),
});

export async function buildAcademyManifest(query: ManifestQuery, tenantId: string, now = Date.now()): Promise<AcademyManifest> {
  const resources = await query(`SELECT r.id, r.kind, r.status, r.original_name, r.mime_type, r.size_bytes, r.sha256, r.stored_object_id
    FROM learning_resources r ORDER BY r.id`);
  const uses = await query(`SELECT b.resource_id, c.slug, m.position AS module_position, l.position AS lesson_position, b.position AS block_position
    FROM learning_blocks b JOIN learning_lessons l ON l.id = b.lesson_id JOIN learning_modules m ON m.id = l.module_id JOIN learning_courses c ON c.id = m.course_id
    WHERE b.resource_id IS NOT NULL ORDER BY c.slug, m.position, l.position, b.position`);
  const history = await query(`SELECT f.id, f.resource_id, f.status, f.original_name, f.mime_type, f.size_bytes, f.sha256, f.stored_object_id
    FROM learning_resource_files f ORDER BY f.id`);
  // El cruce con stored_objects se hace aquí y no con un JOIN: en el esquema real las dos tablas no comparten cotejamiento
  const objects = await query("SELECT object_id, storage_key FROM stored_objects");
  const keys = new Map(objects.map((o) => [String(o.object_id), String(o.storage_key)]));
  const keyed = (r: Record<string, unknown>) => fileOf({ ...r, storage_key: r.stored_object_id == null ? null : (keys.get(String(r.stored_object_id)) ?? null) });
  return {
    format: "elephant-academy-manifest",
    version: 1,
    tenantId,
    createdAt: new Date(now).toISOString(),
    resources: resources.map((r) => ({
      resourceId: Number(r.id),
      kind: String(r.kind),
      status: String(r.status),
      ...keyed(r),
      uses: uses
        .filter((u) => Number(u.resource_id) === Number(r.id))
        .map((u) => ({ courseSlug: String(u.slug), modulePosition: Number(u.module_position), lessonPosition: Number(u.lesson_position), blockPosition: Number(u.block_position) })),
    })),
    history: history.map((f) => ({ fileId: Number(f.id), resourceId: Number(f.resource_id), status: String(f.status), ...keyed(f) })),
  };
}

export type ReplicaProblem = "sin_objeto" | "sin_copia" | "distinta";

export interface ReplicaCheck {
  /** Ficheros distintos (por objeto) que Academy referencia. */
  total: number;
  protected: number;
  problems: Array<{ objectId: string; resourceId: number; problem: ReplicaProblem; inUse: boolean }>;
}

/**
 * Ficheros de Academy frente al índice de la réplica: está protegido solo si la copia tiene la misma huella y el mismo tamaño.
 * `inUse`: es el fichero vigente de un recurso que algún bloque de curso muestra.
 */
export function checkManifestAgainstReplica(manifest: AcademyManifest, index: FilesIndex | null): ReplicaCheck {
  if (index && index.tenantId !== manifest.tenantId) throw new Error("El índice de la réplica es de otra empresa");
  const files = new Map<string, ManifestFile & { objectId: string; resourceId: number; inUse: boolean }>();
  for (const r of manifest.resources) if (r.objectId) files.set(r.objectId, { ...r, objectId: r.objectId, resourceId: r.resourceId, inUse: r.uses.length > 0 });
  for (const f of manifest.history) if (f.objectId && !files.has(f.objectId)) files.set(f.objectId, { ...f, objectId: f.objectId, resourceId: f.resourceId, inUse: false });
  const problems: ReplicaCheck["problems"] = [];
  for (const f of Array.from(files.values())) {
    const entry = f.storageKey ? index?.entries[f.storageKey] : undefined;
    const problem: ReplicaProblem | null = !f.storageKey ? "sin_objeto" : !entry ? "sin_copia" : entry.sha256 !== f.sha256 || entry.bytes !== f.sizeBytes ? "distinta" : null;
    if (problem) problems.push({ objectId: f.objectId, resourceId: f.resourceId, problem, inUse: f.inUse });
  }
  return { total: files.size, protected: files.size - problems.length, problems };
}

const aad = (tenantId: string) => `academy-manifest:${tenantId}`;

export function sealAcademyManifest(manifest: AcademyManifest, ring: Keyring): Buffer {
  return encryptBuffer(Buffer.from(JSON.stringify(manifest), "utf8"), ring, aad(manifest.tenantId));
}

export function openAcademyManifest(sealed: Buffer, ring: Keyring, tenantId: string): AcademyManifest {
  return JSON.parse(decryptBuffer(sealed, ring, aad(tenantId)).toString("utf8")) as AcademyManifest;
}

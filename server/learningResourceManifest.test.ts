/** Manifiesto de recursos de Academy frente al índice de la réplica (sin base de datos). */
import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { backupKeyringFromEnv } from "./_core/ops/backupCrypto";
import type { FilesIndex } from "./_core/ops/backupJob";
import { buildAcademyManifest, checkManifestAgainstReplica, openAcademyManifest, sealAcademyManifest } from "./learningResourceManifest";

const SHA = (c: string) => c.repeat(64);
const file = (id: number, obj: string | null, key: string | null, sha: string, extra: Record<string, unknown> = {}) => ({ id, original_name: `f${id}.pdf`, mime_type: "application/pdf", size_bytes: 10, sha256: sha, stored_object_id: obj, storage_key: key, ...extra });
const query = async (sql: string) => {
  if (sql.includes("FROM stored_objects")) return [["o-1", "t/a/o/1"], ["o-2", "t/a/o/2"], ["o-old", "t/a/o/old"]].map(([object_id, storage_key]) => ({ object_id, storage_key }));
  if (sql.includes("FROM learning_blocks")) return [{ resource_id: 1, slug: "curso", module_position: 1, lesson_position: 2, block_position: 3 }, { resource_id: 2, slug: "curso", module_position: 1, lesson_position: 2, block_position: 4 }];
  if (sql.includes("FROM learning_resource_files")) return [file(7, "o-old", "t/a/o/old", SHA("c"), { resource_id: 1, status: "replaced" }), file(8, "o-1", "t/a/o/1", SHA("a"), { resource_id: 1, status: "active" })];
  return [
    file(1, "o-1", "t/a/o/1", SHA("a"), { kind: "pdf", status: "verified" }),
    file(2, "o-2", "t/a/o/2", SHA("b"), { kind: "pdf", status: "verified" }),
    file(3, "o-3", null, SHA("d"), { kind: "pdf", status: "verified" }),
    file(4, null, null, SHA("e"), { kind: "pdf", status: "pending" }),
  ];
};
const entry = (sha256: string, bytes = 10) => ({ sha256, bytes, etag: null, object: "x", copiedAt: "2026-12-01T00:00:00.000Z" });
const index = (entries: FilesIndex["entries"], tenantId = "a"): FilesIndex => ({ format: "elephant-files-index", version: 1, tenantId, updatedAt: "2026-12-01T00:00:00.000Z", entries });

describe("manifiesto de recursos de Academy", () => {
  it("lista vigentes e historial con su huella y dónde se usan", async () => {
    const m = await buildAcademyManifest(query, "a", 0);
    expect(m).toMatchObject({ format: "elephant-academy-manifest", version: 1, tenantId: "a", createdAt: "1970-01-01T00:00:00.000Z" });
    expect(m.resources.map((r) => [r.resourceId, r.objectId, r.uses.length])).toEqual([[1, "o-1", 1], [2, "o-2", 1], [3, "o-3", 0], [4, null, 0]]);
    expect(m.resources[0].uses[0]).toEqual({ courseSlug: "curso", modulePosition: 1, lessonPosition: 2, blockPosition: 3 });
    expect(m.history.map((f) => [f.fileId, f.status])).toEqual([[7, "replaced"], [8, "active"]]);
  });

  it("solo cuenta como protegido lo que la réplica tiene con la misma huella y tamaño", async () => {
    const m = await buildAcademyManifest(query, "a", 0);
    const check = checkManifestAgainstReplica(m, index({ "t/a/o/1": entry(SHA("a")), "t/a/o/2": entry(SHA("f")) }));
    expect(check).toEqual({
      total: 4,
      protected: 1,
      problems: [
        { objectId: "o-2", resourceId: 2, problem: "distinta", inUse: true },
        { objectId: "o-3", resourceId: 3, problem: "sin_objeto", inUse: false },
        { objectId: "o-old", resourceId: 1, problem: "sin_copia", inUse: false },
      ],
    });
    expect(checkManifestAgainstReplica(m, index({ "t/a/o/1": entry(SHA("a"), 11) })).problems[0]).toMatchObject({ objectId: "o-1", problem: "distinta" });
    // Sin índice todavía: nada protegido
    expect(checkManifestAgainstReplica(m, null).protected).toBe(0);
    expect(() => checkManifestAgainstReplica(m, index({}, "b"))).toThrow(/otra empresa/);
  });

  it("se guarda cifrado y ligado a la empresa", async () => {
    const ring = backupKeyringFromEnv({ BACKUP_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, BACKUP_ACTIVE_KEY_ID: "k1" } as NodeJS.ProcessEnv);
    const m = await buildAcademyManifest(query, "a", 0);
    const sealed = sealAcademyManifest(m, ring);
    expect(sealed.toString("utf8")).not.toContain("f1.pdf");
    expect(openAcademyManifest(sealed, ring, "a")).toEqual(m);
    expect(() => openAcademyManifest(sealed, ring, "b")).toThrow();
  });
});

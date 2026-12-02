/**
 * Manifiesto de recursos de Academy sobre el esquema real (opt-in, REGISTRY_TEST_DATABASE_URL): las consultas valen contra las
 * tablas aprovisionadas, no mezclan empresas y no escriben nada. Datos sintéticos.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, type EssentialApp, type Co } from "./essentialApp.testkit";
import { buildAcademyManifest } from "./learningResourceManifest";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
vi.setConfig({ testTimeout: 90_000 });

describe.skipIf(!URL_)("manifiesto de recursos de Academy (MySQL real)", () => {
  let ess: EssentialApp;
  const objectId = "0123456789abcdefghjkmnpqrs";
  const query = (co: Co) => (q: string) => ess.sql<Record<string, unknown>>(co, q);

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "lmsmanif");
    const now = Date.now();
    const sql = (q: string, p: unknown[] = []) => ess.sql("a", q, p);
    const id = async () => Number((await sql("SELECT MAX(id) AS id FROM learning_resources"))[0].id);
    await sql("INSERT INTO stored_objects (object_id, storage_key, visibility, category, content_type, size_bytes, sha256, original_name, status, created_at, updated_at, confirmed_at) VALUES (?,?,'private','learning-content','application/pdf',5,?,'g.pdf','active',?,?,?)", [objectId, `t/${ess.ids.a}/o/learning-content/g.pdf`, "a".repeat(64), now, now, now]);
    await sql("INSERT INTO learning_resources (kind, original_name, mime_type, size_bytes, sha256, stored_object_id, status, created_at, updated_at) VALUES ('pdf','g.pdf','application/pdf',5,?,?,'verified',?,?)", ["a".repeat(64), objectId, now, now]);
    const resource = await id();
    await sql("INSERT INTO learning_courses (slug, title, language, status, created_at, updated_at) VALUES ('manif','Curso','de','draft',?,?)", [now, now]);
    await sql("INSERT INTO learning_modules (course_id, position, title, source_key, created_at, updated_at) VALUES ((SELECT id FROM learning_courses WHERE slug='manif'),1,'M','m',?,?)", [now, now]);
    await sql("INSERT INTO learning_lessons (module_id, position, title, source_key, created_at, updated_at) VALUES ((SELECT MAX(id) FROM learning_modules),2,'L','l',?,?)", [now, now]);
    await sql("INSERT INTO learning_blocks (lesson_id, position, kind, title, resource_id, source_key, created_at, updated_at) VALUES ((SELECT MAX(id) FROM learning_lessons),3,'pdf','Doc',?,'b',?,?)", [resource, now, now]);
    await sql("INSERT INTO learning_resource_files (resource_id, stored_object_id, sha256, size_bytes, mime_type, original_name, status, created_at) VALUES (?,?,?,5,'application/pdf','g.pdf','active',?)", [resource, objectId, "a".repeat(64), now]);
  }, 300_000);
  afterAll(async () => {
    await ess?.close();
  });

  it("recoge fichero, clave del almacén y uso; la otra empresa sale vacía; no escribe", async () => {
    const counts = () => ess.sql("a", "SELECT (SELECT COUNT(*) FROM learning_resources) AS r, (SELECT COUNT(*) FROM learning_resource_files) AS f, (SELECT MAX(updated_at) FROM stored_objects) AS u");
    const before = await counts();
    const a = await buildAcademyManifest(query("a"), ess.ids.a);
    expect(a.resources).toHaveLength(1);
    expect(a.resources[0]).toMatchObject({ objectId, storageKey: `t/${ess.ids.a}/o/learning-content/g.pdf`, sizeBytes: 5, status: "verified", uses: [{ courseSlug: "manif", modulePosition: 1, lessonPosition: 2, blockPosition: 3 }] });
    expect(a.history).toHaveLength(1);
    expect(await counts()).toEqual(before);
    const b = await buildAcademyManifest(query("b"), ess.ids.b);
    expect([b.resources, b.history]).toEqual([[], []]);
  });
});

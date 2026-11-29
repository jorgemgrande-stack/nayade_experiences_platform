/**
 * Elephant Academy · Fase 2B (permisos y seguridad), con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL).
 * Dos empresas SINTÉTICAS nuevas. Sin cobros, sin correos, sin ventas, sin tocar datos reales. No enciende LEARNING_LICENSE_ENFORCED.
 *
 * Matriz: roles (admin, agente, readonly, alumno, otra empresa, anónimo) × operaciones (lectura/escritura de administración,
 * subida de materiales, aula del alumno, recurso propio/ajeno) × licencia (sin capacidad, activa, solo lectura).
 */
import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
vi.setConfig({ testTimeout: 90_000 });

const pdf = (marker: string) => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n${marker}`, "latin1");
const multipart = (name: string, type: string, body: Buffer) => {
  const b = `----perm${crypto.randomBytes(6).toString("hex")}`;
  const head = `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`;
  const raw = Buffer.concat([Buffer.from(head), body, Buffer.from(`\r\n--${b}--\r\n`)]).toString("latin1");
  return { raw, headers: { "content-type": `multipart/form-data; boundary=${b}` } };
};

describe.skipIf(!URL_)("Academy 2B: permisos de escritura en servidor (matriz de roles)", () => {
  let ess: EssentialApp;
  let adm = "";
  let agt = "";
  let stu = "";
  let admB = "";
  let stuB = "";
  const k = { course: 0, mod: 0, lesson: 0, res: 0, block: 0 };
  const sql = (q: string, p: unknown[] = []) => ess.sql("a", q, p);
  const ins = async (q: string, p: unknown[], find: [string, unknown[]]) => { await sql(q, p); return Number((await sql(find[0], find[1]))[0].id); };
  const create = (cookie: string, co: "a" | "b" = "a", title = "Curso sintético") => ess.m(co, "learning.admin.authoring.createCourse", { title }, cookie);
  const upload = (cookie: string, co: "a" | "b" = "a", path = `/api/learning/upload/${k.res}`) => ess.call(co, "POST", path, { cookie, ...multipart("g.pdf", "application/pdf", pdf("X")) });

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "lmsperm");
    await ess.grantQuotaException("a", "learning_storage_gb", 25);
    adm = await ess.login("a", "admin");
    agt = await ess.login("a", "agente");
    stu = await ess.login("a", "user");
    admB = await ess.login("b", "admin");
    stuB = await ess.login("b", "user");
    const now = Date.now();
    k.course = await ins("INSERT INTO learning_courses (slug, title, language, status, created_at, updated_at) VALUES ('perm-curso','Curso permisos','de','published',?,?)", [now, now], ["SELECT id FROM learning_courses WHERE slug = 'perm-curso'", []]);
    k.mod = await ins("INSERT INTO learning_modules (course_id, position, title, source_key, created_at, updated_at) VALUES (?,?,?,?,?,?)", [k.course, 1, "Modul 1", "pm1", now, now], ["SELECT id FROM learning_modules WHERE source_key = 'pm1'", []]);
    k.lesson = await ins("INSERT INTO learning_lessons (module_id, position, title, source_key, created_at, updated_at) VALUES (?,?,?,?,?,?)", [k.mod, 1, "Lektion 1", "pl1", now, now], ["SELECT id FROM learning_lessons WHERE source_key = 'pl1'", []]);
    k.res = await ins("INSERT INTO learning_resources (kind, original_name, status, created_at, updated_at) VALUES ('pdf','guia.pdf','pending',?,?)", [now, now], ["SELECT id FROM learning_resources WHERE original_name = 'guia.pdf'", []]);
    k.block = await ins("INSERT INTO learning_blocks (lesson_id, position, kind, title, resource_id, source_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)", [k.lesson, 1, "pdf", "Guía", k.res, "pb1", now, now], ["SELECT id FROM learning_blocks WHERE source_key = 'pb1'", []]);
    expect((await upload(adm)).status).toBe(200);
    const sid = await ess.userId("a", "user");
    const g = await ess.m("a", "learning.admin.grant", { userId: sid, courseId: k.course, moduleIds: [k.mod], durationDays: 30, reason: "Alumna sintética de la prueba", nonce: `pm${Date.now()}abcd` }, adm);
    expect(g.status, JSON.stringify(g.json)).toBe(200);
  }, 300_000);

  afterAll(async () => { await ess?.close(); });

  it("sin licencia por capacidad (Quantum hoy): el administrador sigue escribiendo y subiendo", async () => {
    const r = await create(adm);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect((await upload(adm)).status).toBe(200);
    expect((await upload(adm, "a", `/api/learning/materials/${k.res}/stage`)).status).toBe(200);
  });

  it("agente, alumno y anónimo no administran: ni leen ni escriben, ni suben", async () => {
    for (const c of [agt, stu]) {
      expect(errCode(await create(c))).toBe("FORBIDDEN");
      expect(errCode(await ess.q("a", "learning.admin.rules", undefined, c))).toBe("FORBIDDEN");
      expect((await upload(c)).status).toBe(403);
      expect((await upload(c, "a", `/api/learning/materials/${k.res}/stage`)).status).toBe(403);
    }
    expect(errCode(await create(""))).toBe("UNAUTHORIZED");
    expect((await upload("")).status).toBe(401);
  });

  it("rol heredado readonly (un agente y el propio admin degradados): no administra, no escribe y no sube", async () => {
    const id = await ess.userId("a", "agente");
    await sql("UPDATE users SET role = 'readonly' WHERE id = ?", [id]);
    try {
      expect(errCode(await create(agt))).toBe("FORBIDDEN");
      expect((await upload(agt)).status).toBe(403);
      expect((await ess.m("a", "learning.admin.authoring.archiveCourse", { courseId: k.course, archive: false }, agt)).status).toBe(403);
    } finally {
      await sql("UPDATE users SET role = 'agente' WHERE id = ?", [id]);
    }
    const admId = await ess.userId("a", "admin");
    await sql("UPDATE users SET role = 'readonly' WHERE id = ?", [admId]);
    try {
      expect(errCode(await create(adm))).toBe("FORBIDDEN");
      expect((await upload(adm)).status).toBe(403);
      expect((await upload(adm, "a", `/api/learning/materials/${k.res}/stage`)).status).toBe(403);
    } finally {
      await sql("UPDATE users SET role = 'admin' WHERE id = ?", [admId]);
    }
    expect((await create(adm)).status).toBe(200); // restablecido
  });

  it("licencia por capacidad activa: el administrador escribe", async () => {
    await ess.setCapability("a", "learning", "active");
    try {
      expect((await create(adm)).status).toBe(200);
      expect((await upload(adm)).status).toBe(200);
    } finally {
      await ess.setCapability("a", "learning", null);
    }
  });

  it("licencia en SOLO LECTURA: el administrador lee pero no escribe (tRPC ni REST); el alumno sigue cursando", async () => {
    const before = Number((await sql("SELECT COUNT(*) AS n FROM learning_courses"))[0].n);
    const filesBefore = Number((await sql("SELECT COUNT(*) AS n FROM learning_resource_files"))[0].n);
    await ess.setCapability("a", "learning", "read_only");
    try {
      // lectura de administración: permitida
      expect((await ess.q("a", "learning.admin.rules", undefined, adm)).status).toBe(200);
      expect((await ess.q("a", "learning.admin.courses", undefined, adm)).status).toBe(200);
      // escritura de administración: FORBIDDEN
      expect(errCode(await create(adm))).toBe("FORBIDDEN");
      for (const [proc, input] of [
        ["learning.admin.authoring.addModule", { courseId: k.course, title: "No" }],
        ["learning.admin.authoring.archiveCourse", { courseId: k.course, archive: true }],
        ["learning.admin.setCourseStatus", { courseId: k.course, status: "archived" }],
        ["learning.admin.editor.publish", { courseId: k.course }],
        ["learning.admin.grant", { userId: 1, courseId: k.course, moduleIds: [k.mod], durationDays: 5, reason: "No debe crearse", nonce: "abcdefgh12345678" }],
        ["learning.admin.materials.discard", { resourceId: k.res }],
        ["learning.admin.sweep", {}],
      ] as const) {
        const r = await ess.m("a", proc, input, adm);
        expect(errCode(r), `${proc}: ${JSON.stringify(r.json)}`).toBe("FORBIDDEN");
      }
      expect((await upload(adm)).status).toBe(403);
      expect((await upload(adm, "a", `/api/learning/materials/${k.res}/stage`)).status).toBe(403);
      // el alumno matriculado conserva su aula y el recurso propio
      const mine = await ess.q("a", "learning.my.courses", undefined, stu);
      expect(mine.status, JSON.stringify(mine.json)).toBe(200);
      expect((await ess.q("a", "learning.my.course", { courseId: k.course }, stu)).status).toBe(200);
      expect((await ess.call("a", "GET", `/api/learning/resource/${k.res}`, { cookie: stu })).status).toBe(200);
      const prog = await ess.m("a", "learning.my.progress", { lessonId: k.lesson, completed: true }, stu);
      expect(prog.status, JSON.stringify(prog.json)).toBe(200);
    } finally {
      await ess.setCapability("a", "learning", null);
    }
    expect(Number((await sql("SELECT COUNT(*) AS n FROM learning_courses"))[0].n)).toBe(before);
    expect(Number((await sql("SELECT COUNT(*) AS n FROM learning_resource_files"))[0].n)).toBe(filesBefore);
  });

  it("aislamiento entre empresas: la solo lectura de A no afecta a B; sesiones y recursos no cruzan", async () => {
    await ess.setCapability("a", "learning", "read_only");
    try {
      expect((await create(admB, "b")).status).toBe(200); // B sin licencia por capacidad: sigue como hoy
      expect(errCode(await create(adm))).toBe("FORBIDDEN");
      // la sesión de A no vale en B (ni lectura, ni escritura, ni subida, ni recurso)
      expect([401, 403]).toContain((await ess.m("b", "learning.admin.authoring.createCourse", { title: "Cruce" }, adm)).status);
      expect([401, 403]).toContain((await ess.q("b", "learning.admin.rules", undefined, adm)).status);
      expect([401, 403]).toContain((await upload(adm, "b")).status);
      expect([401, 403, 404]).toContain((await ess.call("b", "GET", `/api/learning/resource/${k.res}`, { cookie: stu })).status);
      // el alumno de B no ve el curso de A y su aula está vacía
      expect(data(await ess.q("b", "learning.my.courses", undefined, stuB))).toEqual([]);
      expect((await ess.call("b", "GET", `/api/learning/resource/${k.res}`, { cookie: stuB })).status).not.toBe(200);
    } finally {
      await ess.setCapability("a", "learning", null);
    }
    expect(Number((await ess.sql("b", "SELECT COUNT(*) AS n FROM learning_courses WHERE title = 'Cruce'"))[0].n)).toBe(0);
  });

  it("un usuario no matriculado de la misma empresa no recibe el recurso (matrícula ajena)", async () => {
    const other = await ess.call("a", "GET", `/api/learning/resource/${k.res}`, { cookie: agt });
    expect(other.status).toBe(403); // el agente no está matriculado: sin acceso al recurso
  });
});

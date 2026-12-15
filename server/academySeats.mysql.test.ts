/**
 * Cupo de alumnos de Academy con la aplicación real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL): al llegar al
 * límite, quien tiene plaza la conserva, no se admiten más a mano y una compra ya pagada nunca se niega.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, errCode, type EssentialApp } from "./essentialApp.testkit";
import * as notification from "./adapters/notification";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
vi.setConfig({ testTimeout: 90_000, hookTimeout: 120_000 });
const DAY = 86_400_000;

describe.skipIf(!URL_)("Academy: cupo de alumnos aplicado por el Core", () => {
  let ess: EssentialApp;
  let adm = "";
  let course = 0;
  let mod = 0;
  const u = { s1: 0, s2: 0 };
  const sql = (q: string, p: unknown[] = []) => ess.sql("a", q, p);
  const ok = (r: { status: number; json: any }, what: string) => {
    expect(r.status, `${what}: ${JSON.stringify(r.json)}`).toBe(200);
    return data(r as any);
  };
  const enroll = (userId: number, nonce: string) => ess.m("a", "learning.admin.grant", { userId, courseId: course, moduleIds: [mod], durationDays: 30, reason: "Alta de prueba del cupo", nonce }, adm);
  const seats = async () => ok(await ess.q("a", "learning.admin.seats", undefined, adm), "cupo");

  beforeAll(async () => {
    ess = await startEssentialApp(URL_!, "seats");
    await ess.grantQuotaException("a", "learning_storage_gb", 10);
    adm = await ess.login("a", "admin");
    u.s1 = await ess.userId("a", "user");
    u.s2 = await ess.userId("a", "agente");
    const now = Date.now();
    await sql("INSERT INTO learning_courses (slug, title, language, status, created_at, updated_at) VALUES ('cupo','Cupo','es','published',?,?)", [now, now]);
    course = Number((await sql("SELECT id FROM learning_courses WHERE slug = 'cupo'"))[0].id);
    await sql("INSERT INTO learning_modules (course_id, position, title, source_key, created_at, updated_at) VALUES (?,1,'M1','m1',?,?)", [course, now, now]);
    mod = Number((await sql("SELECT id FROM learning_modules WHERE course_id = ?", [course]))[0].id);
  });
  afterAll(async () => {
    await ess?.close();
  });

  it("sin cupo contratado no hay límite; con cupo, el que sobra no entra y el que está se conserva", async () => {
    await ess.setCapability("a", "learning", "active");
    expect(await seats()).toMatchObject({ limit: null, used: 0 });
    // Marca de un cupo de 1 alumno con el mismo origen que la licencia
    await ess.setCapability("a", "learning-students-1", "active");
    expect(await seats()).toMatchObject({ limit: 1, used: 0 });
    ok(await enroll(u.s1, "alta-numero-uno"), "primer alumno");
    ok(await enroll(u.s1, "alta-numero-uno"), "repetir la misma alta no cuenta de nuevo");
    ok(await enroll(u.s1, "alta-otro-curso"), "quien ya tiene plaza admite más matrículas");
    expect(errCode(await enroll(u.s2, "alta-numero-dos"))).toBe("FORBIDDEN");
    expect(await seats()).toMatchObject({ limit: 1, used: 1 });
  });

  it("una vencida libera la plaza y prorrogarla vuelve a pedirla", async () => {
    const [e1] = await sql("SELECT id FROM learning_enrollments WHERE user_id = ? ORDER BY id LIMIT 1", [u.s1]);
    await sql("UPDATE learning_enrollments SET ends_at = ? WHERE user_id = ?", [Date.now() - 1000, u.s1]);
    ok(await enroll(u.s2, "alta-numero-dos"), "plaza libre");
    expect(errCode(await ess.m("a", "learning.admin.extend", { enrollmentId: e1.id, newEndsAt: Date.now() + DAY, reason: "Prórroga sin plaza libre" }, adm))).toBe("FORBIDDEN");
    await ess.setCapability("a", "learning-students-2", "active");
    ok(await ess.m("a", "learning.admin.extend", { enrollmentId: e1.id, newEndsAt: Date.now() + DAY, reason: "Con el cupo ampliado" }, adm), "ampliado");
    expect(await seats()).toMatchObject({ limit: 2, used: 2 });
  });

  it("una compra pagada con el cupo completo se concede y avisa al administrador una sola vez", async () => {
    const notice = vi.spyOn(notification, "notifyOwner").mockResolvedValue(true);
    const s3 = await ess.userId("a", "controler");
    ok(await ess.m("a", "learning.admin.saveRule", { experienceId: 7001, variantId: null, courseId: course, moduleIds: [mod], durationDays: 30, startMode: "on_grant", fixedStart: null, active: true }, adm), "regla");
    const buy = () => ess.m("a", "learning.admin.grantFromPayment", { userId: s3, experienceId: 7001, variantId: null, operation: { kind: "order", id: 9001 }, payment: { status: "paid", reference: "pi_cupo_1", amountCents: 1000 } }, adm);
    ok(await buy(), "compra pagada por encima del cupo");
    ok(await buy(), "repetida");
    expect(await seats()).toMatchObject({ limit: 2, used: 3 });
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0][0].title).toBe("Academy: cupo de alumnos superado");
    notice.mockRestore();
  });
});

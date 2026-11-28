/**
 * Academy · métricas de Resource Manager (#95) contra bases REALES de tres empresas (opt-in, REGISTRY_TEST_DATABASE_URL).
 * Datos sintéticos. A y B tienen Academy; C no (se le quitan las tablas de Academy, como una empresa anterior al módulo).
 * Solo lectura: no se envía ningún aviso ni se toca cobro.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import { startElephantStack, type ElephantStack } from "./elephantStack.testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const ACADEMY = ["academy.storage.bytes", "academy.delivery.bytes", "academy.students.active"];

describe.skipIf(!URL_)("Academy: métricas de Resource Manager (MySQL real, tres empresas)", () => {
  let s: ElephantStack;
  let A = "";
  let B = "";
  let C = "";
  const signUp = async (company: string, email: string) => {
    expect((await s.cp("POST", "/public/trial", { body: { email, companyName: company, termsAccepted: true, termsVersion: "2026-10-21", idempotencyKey: crypto.randomBytes(12).toString("hex") } })).status).toBe(202);
    let v = await s.cp("POST", "/public/trial/verify", { body: s.verificationLink(email) });
    // El alta puede quedar «aprovisionando» unos segundos: se repite la verificación (idempotente) hasta tener dominio
    for (let i = 0; i < 40 && !v.json.domain; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      v = await s.cp("POST", "/public/trial/verify", { body: s.verificationLink(email) });
    }
    if (!v.json.domain) throw new Error(`verificación: ${v.status} ${v.raw}`);
    const id = String(v.json.domain).split(".")[0];
    s.tenants.push(id);
    return id;
  };
  const metric = (r: any, id: string) => r.json.metrics.find((m: any) => m.id === id); // eslint-disable-line @typescript-eslint/no-explicit-any
  const get = (t: string) => s.cp("GET", `/tenants/${t}/metrics`, { token: s.adminToken });
  const now = Date.now();
  const obj = (n: number) => `ac${s.run}${n}`.slice(0, 26).padEnd(26, "0");

  beforeAll(async () => {
    s = await startElephantStack(URL_!, { label: "acm" });
    A = await signUp("Empresa Academy A", `a-${s.run}@academy-a.example`);
    B = await signUp("Empresa Academy B", `b-${s.run}@academy-b.example`);
    C = await signUp("Empresa Sin Academy C", `c-${s.run}@academy-c.example`);
    const a = await s.tenantConn(A);
    try {
      const st = (n: number, cat: string, size: number, status: string) => [obj(n), `k${n}`, "private", cat, "application/pdf", size, String(n).repeat(64).slice(0, 64), status, now, now];
      await a.query(
        "INSERT INTO stored_objects (object_id, storage_key, visibility, category, content_type, size_bytes, sha256, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?,?,?), (?,?,?,?,?,?,?,?,?,?)",
        [...st(1, "learning-content", 3000, "active"), ...st(2, "learning-content", 500, "pending"), ...st(3, "learning-content", 9999, "deleted"), ...st(4, "document", 7000, "active")],
      );
      await a.query("INSERT INTO learning_courses (slug, title, language, status, created_at, updated_at) VALUES ('acm','Curso','de','published',?,?)", [now, now]);
      const [[c]] = (await a.query("SELECT id FROM learning_courses WHERE slug = 'acm'")) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      const enr = (u: number, status: string, from: number, to: number | null) => [u, c.id, status, "admin", from, to, now, now, `idem-${s.run}-${u}`];
      // 1 y 2 vigentes; 2 repetido (misma persona, otra matrícula) no cuenta doble; 3 caducada; 4 revocada; 5 aún no empezada
      const rows = [enr(1, "active", now - 1e6, null), enr(2, "active", now - 1e6, now + 1e9), enr(3, "active", now - 2e6, now - 1e6), enr(4, "revoked", now - 1e6, null), enr(5, "active", now + 1e8, null)];
      for (const r of rows) await a.query("INSERT INTO learning_enrollments (user_id, course_id, status, source, starts_at, ends_at, created_at, updated_at, idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)", r);
      await a.query("INSERT INTO learning_enrollments (user_id, course_id, status, source, starts_at, ends_at, created_at, updated_at, idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)", enr(2, "active", now - 1e6, null).slice(0, 8).concat([`idem2-${s.run}`]));
    } finally {
      await a.end();
    }
    const b = await s.tenantConn(B);
    try {
      await b.query(
        "INSERT INTO stored_objects (object_id, storage_key, visibility, category, content_type, size_bytes, sha256, status, created_at, updated_at) VALUES (?, 'kb', 'private', 'learning-content', 'video/mp4', 42, ?, 'active', ?, ?)",
        [obj(9), "e".repeat(64), now, now],
      );
    } finally {
      await b.end();
    }
    // C: empresa «anterior a Academy»
    const c = await s.tenantConn(C);
    try {
      for (const t of ["learning_enrollment_modules", "learning_access_events", "learning_progress", "learning_enrollments"]) await c.query(`DROP TABLE IF EXISTS ${t}`);
    } finally {
      await c.end();
    }
  }, 600_000);
  afterAll(async () => {
    await s?.close();
  }, 120_000);

  it("A: almacenamiento del aula (solo vigente y de la categoría) y alumnos distintos con matrícula activa en ventana", async () => {
    const r = await get(A);
    expect(r.status).toBe(200);
    expect(metric(r, "academy.storage.bytes")).toMatchObject({ kind: "calculated", value: 3500 });
    expect(metric(r, "academy.students.active")).toMatchObject({ kind: "calculated", value: 2 });
    // sin base de medición el tráfico no se inventa
    expect(metric(r, "academy.delivery.bytes")).toMatchObject({ kind: "measured", value: null });
    // lo ya existente no cambia: el aula está dentro del almacenamiento total
    expect(metric(r, "storage.total.bytes").value).toBe(3500 + 7000);
  });

  it("aislamiento: B ve lo suyo y C (sin Academy) no muestra ninguna fila", async () => {
    const b = await get(B);
    expect(metric(b, "academy.storage.bytes").value).toBe(42);
    expect(metric(b, "academy.students.active").value).toBe(0);
    const c = await get(C);
    expect(c.status).toBe(200);
    for (const id of ACADEMY) expect(metric(c, id)).toBeUndefined();
  });

  it("idempotencia: leer varias veces da lo mismo y no cambia nada en la base", async () => {
    const one = await get(A);
    const two = await get(A);
    expect(two.json.metrics).toEqual(one.json.metrics);
    const a = await s.tenantConn(A);
    try {
      const [[n]] = (await a.query("SELECT COUNT(*) AS n FROM learning_enrollments")) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(Number(n.n)).toBe(6);
    } finally {
      await a.end();
    }
  });

  it("solo medición: ninguna cuota ni excepción nueva para los recursos de Academy y ningún aviso al cliente", async () => {
    const mailsBefore = s.trialOutbox.length;
    await get(A);
    await get(B);
    expect(s.trialOutbox.length).toBe(mailsBefore);
    const q = await s.cp("GET", `/tenants/${A}/quotas`, { token: s.adminToken });
    if (q.status === 200) expect(JSON.stringify(q.json)).not.toContain("academy.");
  });
});

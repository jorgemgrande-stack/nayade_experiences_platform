/**
 * Elephant Academy, capa A, paso R1 (elephant_academy/11-frontera-interna-academy.md §4.2): caracterización con la aplicación
 * real sobre MySQL (opt-in, REGISTRY_TEST_DATABASE_URL), dos empresas sintéticas. Solo fija lo que hay hoy; ningún cobro ni
 * correo real (proveedor falso, notificación de Redsys firmada en la prueba).
 *
 *  C2 forma de salida · C3 contrato de /api/learning/* · C4 columnas del Core que usa Academy · C5 conciliación ·
 *  C6 ganchos resilientes · C7 orden matrícula/factura · C11 aislamiento entre empresas · C12 caducidad al leer.
 *
 * Para regenerar las referencias tras un cambio APROBADO: ACADEMY_UPDATE_FIXTURES=1.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startEssentialApp, data, errCode, type Co, type EssentialApp } from "./essentialApp.testkit";
import { fingerprintOf, planHashOf } from "./_core/files/reconcile";
import { runWithTenant } from "./_core/tenant";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
vi.setConfig({ testTimeout: 120_000 });
const DAY = 86_400_000;
const KEY = crypto.randomBytes(24).toString("base64");
const TAG = Date.now().toString(36);
const FIXTURES = path.join(__dirname, "academy-fixtures");

/** Referencia versionada: con ACADEMY_UPDATE_FIXTURES se reescribe; si no, se compara. */
function matchFixture(name: string, actual: unknown) {
  const file = path.join(FIXTURES, name);
  if (process.env.ACADEMY_UPDATE_FIXTURES) {
    fs.mkdirSync(FIXTURES, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(actual, null, 1) + "\n");
  }
  expect(actual).toEqual(JSON.parse(fs.readFileSync(file, "utf8")));
}

/** Rutas de claves de una respuesta (los arrays, por su primer elemento): la forma, no los valores. */
function shape(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.length ? shape(value[0], `${prefix}[]`) : [`${prefix}[]`];
  if (value && typeof value === "object") return Object.keys(value).sort().flatMap((k) => shape((value as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
  return [prefix];
}

function signedNotification(d: Record<string, string>) {
  const params = Buffer.from(JSON.stringify(d)).toString("base64");
  const key = Buffer.from(KEY, "base64").subarray(0, 24);
  const padded = Buffer.alloc(Math.ceil(Buffer.byteLength(d.Ds_Order) / 8) * 8, 0);
  Buffer.from(d.Ds_Order).copy(padded);
  const c = crypto.createCipheriv("des-ede3-cbc", key, Buffer.alloc(8, 0));
  c.setAutoPadding(false);
  const derived = Buffer.concat([c.update(padded), c.final()]);
  const sig = crypto.createHmac("sha256", derived).update(params).digest("base64");
  return new URLSearchParams({ Ds_SignatureVersion: "HMAC_SHA256_V1", Ds_MerchantParameters: params, Ds_Signature: sig }).toString();
}
async function waitFor<T>(fn: () => Promise<T>, ok: (v: T) => boolean, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  let v = await fn();
  while (!ok(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 150));
    v = await fn();
  }
  return v;
}
const multipart = (name: string, type: string, body: Buffer) => {
  const bd = `----car${crypto.randomBytes(6).toString("hex")}`;
  const head = `--${bd}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`;
  const raw = Buffer.concat([Buffer.from(head), body, Buffer.from(`\r\n--${bd}--\r\n`)]).toString("latin1");
  return { raw, headers: { "content-type": `multipart/form-data; boundary=${bd}` } };
};
const PDF = () => Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n${crypto.randomBytes(8).toString("hex")}`, "latin1");

describe.skipIf(!URL_)("Academy R1: caracterización previa a la frontera (aplicación real, dos empresas)", () => {
  let ess: EssentialApp;
  let dir = "";
  const c = { adm: "", admB: "", stu: "", other: "" };
  const k = { course: 0, module: 0, lesson: 0, pdf: 0, pdfB: 0, product: 0, variant: 0, student: 0, size: 0 };
  const sql = (q: string, p: unknown[] = [], co: Co = "a") => ess.sql(co, q, p);
  const ok = (r: { status: number; json: any }, what: string) => {
    expect(r.status, `${what}: ${JSON.stringify(r.json)}`).toBe(200);
    return data(r as any);
  };
  const get = (url: string, cookie: string, co: Co = "a") => ess.call(co, "GET", url, { cookie });

  /** Curso publicado con un módulo, una lección y un bloque PDF (recurso pendiente). */
  const mkCourse = async (co: Co, slug: string, extraResources = 0) => {
    const now = Date.now();
    const id = async (q: string, p: unknown[]) => Number((await sql(q, p, co))[0].id);
    for (let i = 0; i < extraResources; i++) await sql("INSERT INTO learning_resources (kind, original_name, status, created_at, updated_at) VALUES ('pdf', 'relleno.pdf', 'pending', ?, ?)", [now, now], co);
    await sql("INSERT INTO learning_courses (slug, title, language, status, created_at, updated_at) VALUES (?,?,?,?,?,?)", [slug, "Curso", "de", "published", now, now], co);
    const course = await id("SELECT id FROM learning_courses WHERE slug = ?", [slug]);
    await sql("INSERT INTO learning_modules (course_id, position, title, source_key, created_at, updated_at) VALUES (?,1,'M1','m1',?,?)", [course, now, now], co);
    const module = await id("SELECT id FROM learning_modules WHERE course_id = ?", [course]);
    await sql("INSERT INTO learning_lessons (module_id, position, title, source_key, created_at, updated_at) VALUES (?,1,'L1','l1',?,?)", [module, now, now], co);
    const lesson = await id("SELECT id FROM learning_lessons WHERE module_id = ?", [module]);
    await sql("INSERT INTO learning_resources (kind, original_name, status, created_at, updated_at) VALUES ('pdf', ?, 'pending', ?, ?)", [`${slug}.pdf`, now, now], co);
    const resource = await id("SELECT id FROM learning_resources WHERE original_name = ?", [`${slug}.pdf`]);
    await sql("INSERT INTO learning_blocks (lesson_id, position, kind, title, resource_id, source_key, created_at, updated_at) VALUES (?,1,'pdf','Documento',?, 'b1', ?, ?)", [lesson, resource, now, now], co);
    return { course, module, lesson, resource };
  };

  const buy = async (email: string) =>
    ok(await ess.m("a", "reservations.createAndPay", { productId: k.product, bookingDate: "2030-06-01", people: 1, variantId: k.variant, customerName: "Alumna Prueba", customerEmail: email, origin: `https://${ess.host("a")}` }), "checkout").merchantOrder as string;
  const notify = (merchantOrder: string) =>
    ess.call("a", "POST", "/api/redsys/notification", { raw: signedNotification({ Ds_Order: merchantOrder, Ds_Response: "0000", Ds_Amount: "19900", Ds_AuthorisationCode: "123456" }), headers: { "content-type": "application/x-www-form-urlencoded" } });
  const enrollments = (email: string) => sql("SELECT le.id, le.status FROM learning_enrollments le JOIN users u ON u.id = le.user_id WHERE u.email = ? ORDER BY le.id", [email]);
  const orderLog = async (merchantOrder: string) => {
    const raw = (await sql("SELECT changes_log FROM reservations WHERE merchant_order = ?", [merchantOrder]))[0].changes_log;
    return (typeof raw === "string" ? JSON.parse(raw) : raw ?? []) as Array<Record<string, any>>;
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "academy-car-"));
    process.env.LOCAL_STORAGE_PATH = dir;
    process.env.STORAGE_OBJECTS = "on";
    for (const key of ["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_BUCKET", "STORAGE_PRIVATE_DELIVERY"]) delete process.env[key];
    (await import("./_core/files/backend")).resetBackendCache();
    (await import("./_core/files/service")).setFileServiceForTests(null);

    ess = await startEssentialApp(URL_!, "academycar");
    await ess.markPaid("a");
    await ess.grantQuotaException("a", "learning_storage_gb", 25);
    c.adm = await ess.login("a", "admin");
    c.admB = await ess.login("b", "admin");
    c.stu = await ess.login("a", "user");
    c.other = await ess.login("a", "agente");
    k.student = await ess.userId("a", "user");

    const a = await mkCourse("a", "curso-a");
    Object.assign(k, { course: a.course, module: a.module, lesson: a.lesson, pdf: a.resource });
    // En B, ids de recurso que no existen en A
    k.pdfB = (await mkCourse("b", "curso-b", 5)).resource;
    const body = PDF();
    k.size = body.length;
    const up = await ess.call("a", "POST", `/api/learning/upload/${k.pdf}`, { cookie: c.adm, ...multipart("a.pdf", "application/pdf", body) });
    expect(up.status, up.text).toBe(200);
    ok(await ess.m("a", "learning.admin.grant", { userId: k.student, courseId: k.course, moduleIds: [k.module], durationDays: 30, reason: "Alumno sintético", nonce: `n${TAG}abcdefgh` }, c.adm), "concesión");

    // Tienda con pedido pagado → matrícula (C6 y C7)
    ok(await ess.m("a", "integrations.save", { provider: "redsys", values: { environment: "test", merchantCode: "999008881", merchantTerminal: "1", merchantKey: KEY } }, c.adm), "redsys");
    ok(await ess.m("a", "products.createCategory", { slug: "formacion", name: "Formación" }, c.adm), "categoría");
    ok(await ess.m("a", "products.createLocation", { slug: "online", name: "Online" }, c.adm), "lugar");
    const cat = (await sql("SELECT id FROM categories LIMIT 1"))[0].id;
    const loc = (await sql("SELECT id FROM locations LIMIT 1"))[0].id;
    ok(await ess.m("a", "products.create", { productType: "own", categoryId: cat, locationId: loc, offerMode: "fixed", slug: `curso-${TAG}`, title: "Curso", basePrice: "199.00" }, c.adm), "producto");
    k.product = Number((await sql("SELECT id FROM experiences WHERE slug = ?", [`curso-${TAG}`]))[0].id);
    ok(await ess.m("a", "products.createVariant", { experienceId: k.product, name: "Online", priceModifier: "199.00", priceType: "fixed" }, c.adm), "variante");
    k.variant = Number((await sql("SELECT id FROM experience_variants WHERE experienceId = ?", [k.product]))[0].id);
    ok(await ess.m("a", "learning.admin.saveRule", { experienceId: k.product, variantId: k.variant, courseId: k.course, moduleIds: [k.module], durationDays: 90, startMode: "on_grant", fixedStart: null, active: true }, c.adm), "regla");
  }, 300_000);

  afterAll(async () => {
    await ess?.close();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("C3: entrega de un recurso, con sus cabeceras privadas y sus códigos", async () => {
    const privateHeaders = { "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" };
    const good = await get(`/api/learning/resource/${k.pdf}`, c.stu);
    expect(good.status, good.text).toBe(200);
    expect(good.headers).toMatchObject({ ...privateHeaders, "content-type": "application/pdf", "content-length": String(k.size) });
    // El nombre es el del recurso (inventario), no el del fichero subido
    expect(good.headers?.["content-disposition"]).toBe(`inline; filename="curso-a.pdf"; filename*=UTF-8''curso-a.pdf`);
    expect(String((await get(`/api/learning/resource/${k.pdf}?download=1`, c.stu)).headers?.["content-disposition"])).toMatch(/^attachment; /);

    const anon = await get(`/api/learning/resource/${k.pdf}`, "");
    expect(anon.status).toBe(401);
    expect(anon.headers?.["cache-control"]).toBe("no-store");
    expect(anon.headers?.["x-content-type-options"]).toBe("nosniff");
    expect((await get(`/api/learning/resource/${k.pdf}`, c.other)).status).toBe(403);
    expect((await get("/api/learning/resource/abc", c.stu)).status).toBe(404);
    expect((await get("/api/learning/resource/999999", c.stu)).status).toBe(404);
    expect((await get(`/api/learning/preview/resource/${k.pdf}`, c.stu)).status).toBe(403);
    expect((await get(`/api/learning/preview/resource/${k.pdf}`, "")).status).toBe(401);
    const preview = await get(`/api/learning/preview/resource/${k.pdf}`, c.adm);
    expect(preview.status).toBe(200);
    expect(preview.headers).toMatchObject(privateHeaders);
  });

  it("C3: subida solo de administración; la fase previa responde con un código estable", async () => {
    const file = multipart("x.pdf", "application/pdf", PDF());
    expect((await ess.call("a", "POST", `/api/learning/upload/${k.pdf}`, file)).status).toBe(401);
    expect((await ess.call("a", "POST", `/api/learning/upload/${k.pdf}`, { cookie: c.stu, ...file })).status).toBe(403);
    const wrong = await ess.call("a", "POST", `/api/learning/materials/${k.pdf}/stage`, { cookie: c.adm, ...multipart("x.png", "image/png", Buffer.from([0x89, 0x50, 0x4e, 0x47])) });
    expect([wrong.status, wrong.json?.problem]).toEqual([400, "WRONG_TYPE"]);
    // B no tiene concedida la cuota de formación (0 por defecto): 409 y nada almacenado
    const noQuota = await ess.call("b", "POST", `/api/learning/materials/${k.pdfB}/stage`, { cookie: c.admB, ...multipart("y.pdf", "application/pdf", PDF()) });
    expect(noQuota.status, noQuota.text).toBe(409);
    expect(noQuota.json?.ok).toBe(false);
    expect(Number((await sql("SELECT COUNT(*) AS n FROM stored_objects WHERE category = 'learning-content'", [], "b"))[0].n)).toBe(0);
  });

  it("C11: la sesión de un alumno de A no vale en B, ni A sirve lo que solo existe en B", async () => {
    expect((await get(`/api/learning/resource/${k.pdfB}`, c.stu, "b")).status).toBe(401);
    expect((await get(`/api/learning/resource/${k.pdf}`, c.stu, "b")).status).toBe(401);
    expect((await ess.q("b", "learning.my.courses", undefined, c.stu)).status).toBe(401);
    expect((await get(`/api/learning/resource/${k.pdfB}`, c.stu, "a")).status).toBe(404);
    expect((await get(`/api/learning/resource/${k.pdf}`, c.admB, "a")).status).toBe(401);
  });

  it("C2: forma de salida de las consultas principales", async () => {
    const q = async (proc: string, input: unknown, cookie: string) => shape(ok(await ess.q("a", proc, input, cookie), proc));
    matchFixture("trpc-salidas.json", {
      "my.courses": await q("learning.my.courses", undefined, c.stu),
      "my.course": await q("learning.my.course", { courseId: k.course }, c.stu),
      "my.lesson": await q("learning.my.lesson", { lessonId: k.lesson }, c.stu),
      "admin.rules": await q("learning.admin.rules", undefined, c.adm),
      "admin.enrollments": await q("learning.admin.enrollments", {}, c.adm),
      "admin.progress": await q("learning.admin.progress", { courseId: k.course }, c.adm),
      "admin.materials.list": await q("learning.admin.materials.list", undefined, c.adm),
    });
  });

  it("C4: las columnas del Core que Academy lee o escribe siguen existiendo con su tipo", async () => {
    const used: Record<string, string[]> = {
      reservations: ["id", "merchant_order", "status", "product_id", "variant_id", "changes_log", "customer_name", "customer_email", "quote_id", "amount_total", "amount_paid"],
      quotes: ["id", "quoteNumber", "status", "total", "paidAt", "leadId"],
      leads: ["id", "name", "email", "experienceId", "variant_id"],
      edition_enrollments: ["id", "edition_id", "client_id", "name", "email", "status", "variant_id", "quote_id"],
      product_editions: ["id", "experience_id"],
      users: ["id", "name", "email"],
      experiences: ["id", "title"],
      experience_variants: ["id", "experienceId", "name", "supplementGroup"],
      order_supplement_lines: ["id", "reservation_id", "merchant_order", "product_id", "variant_id", "supplement_group", "name", "total_cents", "status", "learning_enrollment_id", "refunded_at", "refund_reason"],
      supplement_variant_scope: ["supplement_variant_id", "programme_variant_id", "active"],
    };
    const rows = await sql("SELECT table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name IN (?)".replace("?", Object.keys(used).map(() => "?").join(",")), Object.keys(used));
    const types = new Map(rows.map((r: any) => [`${r.t}.${r.c}`, String(r.d)]));
    matchFixture(
      "columnas-core.json",
      Object.fromEntries(Object.entries(used).map(([t, cols]) => [t, Object.fromEntries(cols.map((col) => [col, types.get(`${t}.${col}`) ?? "AUSENTE"]))])),
    );
    expect([...types.keys()].length).toBeGreaterThan(0);
  });

  it("C5: la conciliación cuenta como usado lo que solo está en el historial de ficheros, y su huella es estable", async () => {
    const files = await import("./_core/files/service");
    const backend = (await import("./_core/files/backend")).backendFromEnv();
    const put = async () => {
      const objectId = files.newObjectId();
      const bytes = PDF();
      const key = `t/${ess.ids.a}/o/learning-content/2026/11/${objectId}.pdf`;
      await backend.put(key, bytes, "application/pdf");
      const at = Date.now() - 3 * DAY;
      const sha = crypto.createHash("sha256").update(bytes).digest("hex");
      await sql("INSERT INTO stored_objects (object_id, storage_key, visibility, category, content_type, size_bytes, sha256, original_name, status, created_at, updated_at, confirmed_at) VALUES (?,?,'private','learning-content','application/pdf',?,?,'c5.pdf','active',?,?,?)", [objectId, key, bytes.length, sha, at, at, at]);
      return { objectId, storageKey: key, sizeBytes: bytes.length, sha256: sha };
    };
    const history = await put();
    const orphan = await put();
    await sql("INSERT INTO learning_resource_files (resource_id, stored_object_id, sha256, size_bytes, mime_type, original_name, status, created_at) VALUES (?,?,?,?,'application/pdf','c5.pdf','replaced',?)", [k.pdf, history.objectId, history.sha256, history.sizeBytes, Date.now()]);
    const plan = async () => ok(await ess.q("a", "storage.reconcile", { checkProvider: true }, c.adm), "conciliación");
    const first = await plan();
    expect(first.orphans.map((o: any) => o.objectId)).toEqual([orphan.objectId]);
    expect(first.byCategory["learning-content"]).toMatchObject({ objects: 3, referenced: 2, orphans: 1, protected: 0 });
    expect(first.missing).toEqual([]);
    expect(first.planHash).toBe(planHashOf([fingerprintOf(orphan)]));
    expect((await plan()).planHash).toBe(first.planHash);
  });

  it("C7: la matrícula se concede ANTES de la factura (si la factura falla, la persona ya tiene acceso)", async () => {
    const email = `orden.${TAG}@academy.example`;
    const order = await buy(email);
    await sql("RENAME TABLE invoices TO invoices_apartada");
    try {
      await notify(order);
      const rows = await waitFor(() => enrollments(email), (r) => r.length > 0);
      expect(rows.map((r: any) => r.status)).toEqual(["active"]);
      expect((await sql("SELECT invoiceId FROM reservations WHERE merchant_order = ?", [order]))[0].invoiceId).toBeNull();
    } finally {
      await sql("RENAME TABLE invoices_apartada TO invoices");
    }
  });

  it("C6: la concesión no lanza aunque falle por dentro, y reembolso/disputa cambian el acceso y quedan en el pedido", async () => {
    const email = `incidencia.${TAG}@academy.example`;
    const order = await buy(email);
    await sql("RENAME TABLE learning_access_rules TO learning_access_rules_apartada");
    try {
      const r = ok(await ess.m("a", "learning.admin.grantForOrder", { merchantOrder: order }, c.adm), "concesión sin reglas legibles");
      expect(r.status).toBe("skipped");
    } finally {
      await sql("RENAME TABLE learning_access_rules_apartada TO learning_access_rules");
    }
    await notify(order);
    await waitFor(() => enrollments(email), (r) => r.length > 0);
    const { realShopPort } = await import("./paymentsConnect/shopPort");
    const incident = (kind: "dispute_opened" | "dispute_won" | "refund_full") =>
      runWithTenant(ess.ids.a, () => realShopPort().applyIncident(order, { kind, eventId: `evt_${kind}_${TAG}`, paymentIntent: "pi_prueba", currency: "eur", chargedCents: 19900, refundedCents: 19900, reason: null } as never));
    const state = async () => (await enrollments(email)).map((r: any) => r.status);
    await incident("dispute_opened");
    expect(await state()).toEqual(["suspended"]);
    await incident("dispute_won");
    expect(await state()).toEqual(["active"]);
    await incident("refund_full");
    await incident("refund_full"); // mismo hecho repetido
    expect(await state()).toEqual(["revoked"]);
    const marks = (await orderLog(order)).filter((e) => String(e.action).startsWith("stripe_"));
    expect(marks.map((e) => [e.action, e.learningChanged])).toEqual([["stripe_dispute_opened", 1], ["stripe_dispute_won", 1], ["stripe_refund_full", 1]]);
  });

  it("C12: una matrícula vencida se trata como caducada al leer aunque su fila siga «active»", async () => {
    await sql("UPDATE learning_enrollments SET ends_at = ? WHERE user_id = ? AND course_id = ?", [Date.now() - 1000, k.student, k.course]);
    expect((await get(`/api/learning/resource/${k.pdf}`, c.stu)).status).toBe(403);
    expect(errCode(await ess.q("a", "learning.my.lesson", { lessonId: k.lesson }, c.stu))).toBe("FORBIDDEN");
    expect(ok(await ess.q("a", "learning.my.courses", undefined, c.stu), "mis cursos").map((x: any) => x.status)).toEqual(["expired"]);
    expect((await sql("SELECT status FROM learning_enrollments WHERE user_id = ? AND course_id = ?", [k.student, k.course]))[0].status).toBe("active");
  });
});

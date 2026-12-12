/**
 * «Conectar mi cuenta» sobre el índice global REAL (MySQL, migración 0021 del registro) con Zadarma SIMULADO y almacenes en memoria
 * por empresa (opt-in, REGISTRY_TEST_DATABASE_URL). Demuestra: la carrera entre dos empresas por la misma cuenta la gana una sola,
 * un fallo entre la reserva y el guardado de claves se recupera sin duplicar la vinculación, el cambio de claves solo admite la misma
 * clave de API, y qué garantía NO ofrece el código actual (dos claves distintas de la misma cuenta se ven como dos cuentas).
 *
 *   REGISTRY_TEST_DATABASE_URL=mysql://root:root@127.0.0.1:33610/registro_test pnpm exec vitest run server/zadarma/connectAccount.mysql.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import path from "node:path";
import mysql from "mysql2/promise";
import { migrateRegistry } from "../_core/tenantRegistry/migrate";
import { MysqlProviderAccountIndex } from "./accountIndex";
import { ZadarmaError } from "./client";
import { keyRef, NumbersService } from "./numbers";
import { HOLDER, makeKit, makeWorld, orderOk } from "./testkit";

const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const run = crypto.randomBytes(3).toString("hex");
// Valores de prueba inequívocamente ficticios (patrón ci-only-placeholder de la lista de excepciones de gitleaks)
const key = (n: string) => `ci-only-placeholder-not-a-secret-key-${n}-${run}`;
const secret = (n: string) => `ci-only-placeholder-not-a-secret-s-${n}-${run}`;

describe.skipIf(!URL_)("«Conectar mi cuenta» con el índice global en MySQL real", () => {
  const dbName = `idx_conn_${crypto.randomBytes(3).toString("hex")}`;
  let admin: mysql.Pool;
  let pool: mysql.Pool;
  let tenantN = 0;
  const tenant = () => `conn-${run}-${++tenantN}`;

  beforeAll(async () => {
    admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 4 });
    await admin.query(`CREATE DATABASE ${dbName} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${dbName}`;
    pool = mysql.createPool({ uri: u.toString(), multipleStatements: true, connectionLimit: 30 });
    await migrateRegistry(pool, path.resolve(__dirname, "../../db/registry"), { dryRun: false });
  }, 120_000);
  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin?.end();
  });

  /** Una empresa: almacén y bóveda propios en memoria, Zadarma simulado y el índice REAL compartido por todas. */
  const company = (id = tenant()) => {
    const world = { ...makeWorld(), index: new MysqlProviderAccountIndex(pool) };
    const k = makeKit({ world, tenant: id, distributor: false });
    return { id, ...k, svc: new NumbersService(k.deps) };
  };
  const claims = async (id: string) => ((await pool.query("SELECT ref FROM tenant_provider_accounts WHERE tenant_id = ? AND provider = 'zadarma' AND ref_kind = 'user'", [id]))[0] as Array<{ ref: string }>).map((r) => r.ref);

  it("dos empresas vinculan a la vez la misma cuenta: solo una guarda credenciales y la otra queda sin cuenta ni claves", async () => {
    const k = key("carrera");
    const a = company();
    const b = company();
    const r = await Promise.allSettled([a.svc.connectExistingAccount({ userKey: k, userSecret: secret("a") }), b.svc.connectExistingAccount({ userKey: k, userSecret: secret("b") })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const rejected = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(String(rejected.reason?.message)).toMatch(/otra empresa/);
    const [winner, loser] = r[0].status === "fulfilled" ? [a, b] : [b, a];
    expect(winner.creds()).not.toBeNull();
    expect((await winner.store.account()).state).toBe("active");
    expect(loser.creds()).toBeNull();
    expect((await loser.store.account()).state).not.toBe("active");
    expect(await claims(loser.id)).toEqual([]);
    expect(await claims(winner.id)).toEqual([keyRef(k)]);
    // La referencia del registro es una huella: ni la clave ni el secreto se guardan
    const [all] = await pool.query("SELECT * FROM tenant_provider_accounts WHERE tenant_id = ?", [winner.id]);
    expect(JSON.stringify(all)).not.toContain(k);
  });

  it("20 empresas a la vez con la misma cuenta: exactamente una gana", async () => {
    const k = key("veinte");
    const cs = Array.from({ length: 20 }, () => company());
    const r = await Promise.allSettled(cs.map((c, i) => c.svc.connectExistingAccount({ userKey: k, userSecret: secret(`v${i}`) })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(cs.filter((c) => c.creds() !== null)).toHaveLength(1);
  });

  it("un fallo entre la reserva y el guardado de claves se recupera al repetir: una sola vinculación y el panel no engaña", async () => {
    const c = company();
    const k = key("fallo1");
    const original = c.deps.saveCredentials;
    let fail = true;
    c.deps.saveCredentials = async (...a) => { if (fail) { fail = false; throw new Error("bóveda no disponible"); } return original(...a); };
    await expect(c.svc.connectExistingAccount({ userKey: k, userSecret: secret("f1") })).rejects.toThrow(/bóveda/);
    // Tras el fallo: la cuenta queda reservada para esta empresa, pero el panel NO la da por activa y no hay claves
    expect((await c.svc.account()).state).not.toBe("active");
    expect(c.creds()).toBeNull();
    expect(await claims(c.id)).toEqual([keyRef(k)]);
    // Otra empresa sigue sin poder quedársela mientras tanto
    const other = company();
    await expect(other.svc.connectExistingAccount({ userKey: k, userSecret: secret("f1b") })).rejects.toThrow(/otra empresa/);
    // Repetir con la misma clave completa la vinculación sin duplicar la reserva
    expect((await c.svc.connectExistingAccount({ userKey: k, userSecret: secret("f1") })).state).toBe("active");
    expect(await claims(c.id)).toEqual([keyRef(k)]);
    expect((await c.svc.account()).state).toBe("active");
    expect(c.creds()?.userKey).toBe(k);
  });

  it("un fallo al marcar la cuenta como activa (claves ya guardadas) también se recupera al repetir", async () => {
    const c = company();
    const k = key("fallo2");
    const original = c.store.saveAccount.bind(c.store);
    let fail = true;
    c.store.saveAccount = async (p) => { if (fail) { fail = false; throw new Error("base no disponible"); } return original(p); };
    await expect(c.svc.connectExistingAccount({ userKey: k, userSecret: secret("f2") })).rejects.toThrow(/base/);
    expect((await c.svc.account()).state).not.toBe("active");
    expect((await c.svc.connectExistingAccount({ userKey: k, userSecret: secret("f2") })).state).toBe("active");
    expect(await claims(c.id)).toEqual([keyRef(k)]);
  });

  it("unas claves rechazadas por Zadarma no reservan nada: se puede corregir y volver a probar con otra clave", async () => {
    const c = company();
    const bad = key("mala");
    const orig = c.deps.apiWith;
    c.deps.apiWith = () => { throw new ZadarmaError("auth", "401"); };
    await expect(c.svc.connectExistingAccount({ userKey: bad, userSecret: secret("m") })).rejects.toThrow(/no acepta esas claves/);
    expect(await claims(c.id)).toEqual([]);
    c.deps.apiWith = orig;
    expect((await c.svc.connectExistingAccount({ userKey: key("buena"), userSecret: secret("g") })).state).toBe("active");
  });

  it("cambiar las claves: el mismo identificador de clave con otro secreto se acepta; otra clave de API se rechaza sin tocar lo guardado", async () => {
    const c = company();
    const k = key("rot");
    await c.svc.connectExistingAccount({ userKey: k, userSecret: secret("r1") });
    expect((await c.svc.replaceCredentials({ userKey: k, userSecret: secret("r2") })).state).toBe("active");
    expect(c.creds()?.userSecret).toBe(secret("r2"));
    await expect(c.svc.replaceCredentials({ userKey: key("otra"), userSecret: secret("r3") })).rejects.toThrow(/no se puede acreditar/);
    expect(c.creds()).toEqual({ userKey: k, userSecret: secret("r2") });
    expect(await claims(c.id)).toEqual([keyRef(k)]);
    // Sin cuenta conectada no hay nada que sustituir
    await expect(company().svc.replaceCredentials({ userKey: k, userSecret: secret("r4") })).rejects.toThrow(/conecta o activa/);
  });

  it("desconectar y reconectar: la cuenta deja de verse activa sin claves y conserva números, asignaciones y la reserva de titularidad", async () => {
    const c = company();
    const other = company();
    const k = key("desc");
    await c.svc.connectExistingAccount({ userKey: k, userSecret: secret("d1") });
    await orderOk(c, "3001", "34910000011", { module: "voice" });
    const n = (await c.svc.numbers())[0];
    await c.svc.assign(n.id, "whatsapp", null, 1);
    const before = (await c.svc.numbers())[0].assignments;

    // Desconexión: sin claves, estado «disconnected», nada de lo demás se toca
    await expect(c.svc.disconnectAccount("user:1")).resolves.toEqual({ state: "disconnected" });
    expect(c.creds()).toBeNull();
    expect((await c.store.account()).state).toBe("disconnected");
    expect(await claims(c.id)).toEqual([keyRef(k)]);
    const mid = await c.svc.numbers();
    expect(mid).toHaveLength(1);
    expect(mid[0].assignments).toEqual(before);
    // Idempotente, y desconectada ya no permite operar con Zadarma ni darse de alta de nuevo
    await expect(c.svc.disconnectAccount("user:1")).resolves.toEqual({ state: "disconnected" });
    await expect(c.svc.refreshBalance()).rejects.toThrow();
    await expect(c.svc.registerAccount(HOLDER)).rejects.toThrow(/desconectada/);
    await expect(c.svc.replaceCredentials({ userKey: k, userSecret: secret("d2") })).rejects.toThrow(/conecta o activa/);
    // La reserva sigue siendo suya: otra empresa no puede quedarse la cuenta mientras está desconectada
    await expect(other.svc.connectExistingAccount({ userKey: k, userSecret: secret("o1") })).rejects.toThrow(/otra empresa/);
    // Otra clave de API no se acepta como la misma cuenta
    await expect(c.svc.connectExistingAccount({ userKey: key("distinta"), userSecret: secret("d3") })).rejects.toThrow(/no se puede acreditar/);
    expect((await c.store.account()).state).toBe("disconnected");
    expect(c.creds()).toBeNull();

    // Reconexión con la misma clave: activa de nuevo, sin duplicar la vinculación y con números y asignaciones intactos
    await expect(c.svc.connectExistingAccount({ userKey: k, userSecret: secret("d4") })).resolves.toEqual({ state: "active" });
    expect(c.creds()).toEqual({ userKey: k, userSecret: secret("d4") });
    expect(await claims(c.id)).toEqual([keyRef(k)]);
    expect((await c.svc.numbers())[0].assignments).toEqual(before);
    // Una cuenta que no está conectada no se puede «desconectar»
    await expect(company().svc.disconnectAccount("user:1")).rejects.toThrow(/No hay una cuenta/);
  });

  it("si falla el borrado de claves al desconectar, la cuenta ya no se muestra activa y repetir la desconexión lo completa", async () => {
    const c = company();
    const k = key("desc-fallo");
    await c.svc.connectExistingAccount({ userKey: k, userSecret: secret("f1") });
    const ok = c.deps.clearCredentials;
    c.deps.clearCredentials = async () => { throw new Error("bóveda no disponible"); };
    await expect(c.svc.disconnectAccount("user:1")).rejects.toThrow(/bóveda/);
    expect((await c.store.account()).state).toBe("disconnected"); // nunca «activa» con claves a medias
    c.deps.clearCredentials = ok;
    await expect(c.svc.disconnectAccount("user:1")).resolves.toEqual({ state: "disconnected" });
    expect(c.creds()).toBeNull();
  });

  it("LIMITACIÓN CONOCIDA: dos claves distintas de la MISMA cuenta de Zadarma se ven como dos cuentas (sin id de cuenta estable no se puede evitar)", async () => {
    // Si Zadarma permite varias claves por cuenta, o la clave se regenera, el índice por huella de clave no lo detecta.
    // Esta prueba fija ese comportamiento para no darlo por resuelto: hace falta un identificador estable de la cuenta.
    const a = company();
    const b = company();
    await a.svc.connectExistingAccount({ userKey: key("misma-1"), userSecret: secret("x") });
    await expect(b.svc.connectExistingAccount({ userKey: key("misma-2"), userSecret: secret("y") })).resolves.toMatchObject({ state: "active" });
  });
});

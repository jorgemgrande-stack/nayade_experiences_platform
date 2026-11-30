/**
 * Reactivación y suspensión de un contrato negociado frente a cambios CONCURRENTES de un operador, con el registro de empresas REAL
 * (bloqueo optimista por versión: `expectedVersion` → `stale_version`): en memoria siempre, y con MySQL real desechable si hay
 * REGISTRY_TEST_DATABASE_URL (BD propia creada y borrada aquí; el CI bloqueante la tiene).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { MemoryTenantRegistryStore } from "./_core/tenantRegistry/memoryStore";
import { MysqlTenantRegistryStore } from "./_core/tenantRegistry/mysqlStore";
import { TenantRegistryService, type Actor } from "./_core/tenantRegistry/service";
import { keyringFromEnv } from "./_core/tenantRegistry/crypto";
import type { TenantRegistryStore } from "./_core/tenantRegistry/ports";
import { NEGOTIATED_END_ORIGIN, negotiatedTenantAccess } from "./commercialTerms/tenantAccess";

const OP: Actor = { type: "operator", id: "jorge" };
const URL_ = process.env.REGISTRY_TEST_DATABASE_URL;
const DB = "tenant_access_concurrency_test";

function suite(name: string, make: () => Promise<{ store: TenantRegistryStore; cleanup?: () => Promise<void> }>, skip = false) {
  describe.skipIf(skip)(name, () => {
    let store: TenantRegistryStore;
    let svc: TenantRegistryService;
    let cleanup: (() => Promise<void>) | undefined;
    let n = 0;
    beforeAll(async () => {
      ({ store, cleanup } = await make());
      const ring = keyringFromEnv({ REGISTRY_KEYS: `k1:${crypto.randomBytes(32).toString("base64")}`, REGISTRY_ACTIVE_KEY_ID: "k1" } as never);
      svc = new TenantRegistryService(store, () => ring);
    });
    afterAll(async () => cleanup?.());

    async function tenant(status: "active" | "suspended", reason?: string) {
      const id = `acme-${++n}`;
      await svc.createTenant({ id, displayName: "Acme ficticia" }, OP);
      await svc.setStatus(id, "trial", OP);
      await svc.setStatus(id, "active", OP);
      if (status === "suspended") await svc.setStatus(id, "suspended", { type: "system", id: "negotiated-billing" }, { reason: reason ?? NEGOTIATED_END_ORIGIN });
      return id;
    }
    /** El flujo con el registro real; \`concurrent\` simula un operador que escribe DESPUÉS de leer y ANTES de escribir. */
    const access = (concurrent?: (id: string) => Promise<void>) =>
      negotiatedTenantAccess({
        getTenant: (id) => store.getTenant(id) as never,
        setStatus: async (id, to, a, o) => {
          if (concurrent) await concurrent(id);
          return svc.setStatus(id, to, a, o);
        },
        enabled: async () => true,
      });

    it("sin concurrencia: el fin suspende con su origen y un cobro nuevo lo reactiva", async () => {
      const id = await tenant("active");
      const a = access();
      expect(await a.ended(id)).toBe("changed");
      expect(await store.getTenant(id)).toMatchObject({ status: "suspended", statusReason: NEGOTIATED_END_ORIGIN });
      expect(await a.ended(id)).toBe("already");
      expect(await a.reopened(id)).toBe("changed");
      expect(await store.getTenant(id)).toMatchObject({ status: "active" });
    });

    it("reactivación concurrente: un operador cambia el estado entre la lectura y la escritura → NO se pisa (stale_version)", async () => {
      const id = await tenant("suspended");
      const a = access(async (tid) => {
        // El operador suspende administrativamente (mismo estado, otro motivo) y sube la versión
        await svc.setStatus(tid, "grace", OP);
        await svc.setStatus(tid, "suspended", OP, { reason: "admin:impago-manual" });
      });
      expect(await a.reopened(id)).toBe("skipped");
      expect(await store.getTenant(id)).toMatchObject({ status: "suspended", statusReason: "admin:impago-manual" });
    });

    it("suspensión concurrente: un operador archiva entre la lectura y la escritura → el fin NO lo pisa", async () => {
      const id = await tenant("active");
      const a = access(async (tid) => {
        await svc.setStatus(tid, "archived", OP, { reason: "archivado por el operador" });
      });
      expect(await a.ended(id)).toBe("skipped");
      expect(await store.getTenant(id)).toMatchObject({ status: "archived" });
    });

    it("una suspensión administrativa previa (otro origen) ni se reactiva ni se altera", async () => {
      const id = await tenant("suspended", "admin:impago-manual");
      const a = access();
      expect(await a.reopened(id)).toBe("skipped");
      expect(await a.ended(id)).toBe("skipped");
      expect(await store.getTenant(id)).toMatchObject({ status: "suspended", statusReason: "admin:impago-manual" });
    });
  });
}

suite("transiciones de acceso con el registro REAL en memoria", async () => ({ store: new MemoryTenantRegistryStore() as unknown as TenantRegistryStore }));

suite(
  "transiciones de acceso con el registro REAL en MySQL desechable",
  async () => {
    const admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 2 });
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB} CHARACTER SET utf8mb4`);
    const u = new URL(URL_!);
    u.pathname = `/${DB}`;
    const pool = mysql.createPool({ uri: u.toString(), multipleStatements: true, connectionLimit: 5 });
    const sql = fs.readFileSync(path.resolve(__dirname, "../db/registry/0000_registry.sql"), "utf8").replace(/^--.*$/gm, "");
    for (const stmt of sql.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter(Boolean)) await pool.query(stmt);
    return {
      store: new MysqlTenantRegistryStore(pool) as unknown as TenantRegistryStore,
      cleanup: async () => {
        await pool.end();
        await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
        await admin.end();
      },
    };
  },
  !URL_,
);

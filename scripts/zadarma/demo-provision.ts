/**
 * Prepara en LOCAL una empresa de prueba (datos ficticios) para recorrer el panel de telefonía con Zadarma simulado:
 *   REGISTRY_DEMO_URL=mysql://root:root@127.0.0.1:33610/registro_demo pnpm exec tsx scripts/zadarma/demo-provision.ts
 * Crea el registro (migraciones reales), aprovisiona la empresa «demo» con su base, deja un operador con contraseña conocida y
 * abre las licencias voice-ai y whatsapp-ai. Después se arranca el servidor real con scripts/zadarma/demo-env.sh.
 * No toca Zadarma, Stripe ni Railway: nada sale a Internet.
 */
import crypto from "node:crypto";
import path from "node:path";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";

const URL_ = process.env.REGISTRY_DEMO_URL;
if (!URL_) { console.error("Falta REGISTRY_DEMO_URL"); process.exit(2); }
const TENANT = process.env.DEMO_TENANT ?? "demo";
const PASS = process.env.DEMO_PASSWORD ?? "ci-only-placeholder-not-a-secret-demo";
const ROOT = process.cwd();

async function main() {
  process.env.REGISTRY_DATABASE_URL = URL_;
  process.env.REGISTRY_KEYS = process.env.REGISTRY_KEYS ?? `k1:${crypto.randomBytes(32).toString("base64")}`;
  process.env.REGISTRY_ACTIVE_KEY_ID = "k1";
  process.env.TENANT_MODE = "multi";
  const u = new URL(URL_!);
  const admin = mysql.createPool({ uri: URL_!, multipleStatements: true, connectionLimit: 6 });
  const { migrateRegistry } = await import("../../server/_core/tenantRegistry/migrate");
  await migrateRegistry(admin, path.resolve(ROOT, "db/registry"), { dryRun: false });
  const { MysqlTenantRegistryStore } = await import("../../server/_core/tenantRegistry/mysqlStore");
  const { TenantRegistryService } = await import("../../server/_core/tenantRegistry/service");
  const { keyringFromEnv } = await import("../../server/_core/tenantRegistry/crypto");
  const { ProvisioningService } = await import("../../server/_core/provisioning/service");
  const prov = await import("../../server/_core/provisioning/mysqlAdapters");
  const { EntitlementAdmin } = await import("../../server/_core/modules/mysqlEntitlements");
  const { QuotaAdmin } = await import("../../server/_core/erm/mysqlQuotas");
  const store = new MysqlTenantRegistryStore(admin);
  const svc = new TenantRegistryService(store, () => keyringFromEnv(process.env));
  const p = new ProvisioningService({
    registry: svc, reader: store,
    databases: new prov.MysqlDatabaseProvisioner(admin, { host: u.hostname, port: Number(u.port || 3306) }),
    schema: new prov.MysqlSchemaApplier({ baselinePath: path.resolve(ROOT, "db/baseline/0000_baseline.sql"), migrationsDir: path.resolve(ROOT, "db/migrations") }),
    seeder: new prov.MysqlTenantSeeder(), entitlements: new EntitlementAdmin(admin), quotas: new QuotaAdmin(admin), store: new prov.MysqlProvisioningStore(admin),
  });
  const r = await p.run({ tenantId: TENANT, displayName: "Empresa de prueba", adminEmail: `operador@${TENANT}.example`, platformDomain: "elephantsource.es" }, { type: "operator", id: "demo" });
  console.log("aprovisionado:", r.status);
  // Solo en esta base local: el dominio de la empresa queda como <empresa>.elephantsource.es; el navegador entra por el proxy de scripts/zadarma/demo-proxy.cjs
  await admin.query("UPDATE tenant_domains SET domain = ? WHERE tenant_id = ?", [`${TENANT}.elephantsource.es`, TENANT]);
  const db = await mysql.createConnection({ uri: (await svc.getActiveDsn(TENANT))! });
  await db.query("UPDATE users SET passwordHash = ?, name = 'Operadora de prueba' WHERE email = ?", [await bcrypt.hash(PASS, 10), `operador@${TENANT}.example`]);
  await db.end();
  const { MysqlCapabilityStore } = await import("../../server/_core/capabilities/store");
  const caps = new MysqlCapabilityStore(admin);
  let n = 0;
  for (const cap of ["admin-panel", "voice-ai", "whatsapp-ai"]) await caps.apply(TENANT, [{ capabilityId: cap, siteId: "", status: "active" as never, validUntil: null, source: "operator" }], { actor: "operator:demo", reason: "prueba local", now: Date.now() + ++n });
  console.log(`listo: http://localhost:3002/login (proxy) · operador@${TENANT}.example · ${PASS}`);
  await admin.end();
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });

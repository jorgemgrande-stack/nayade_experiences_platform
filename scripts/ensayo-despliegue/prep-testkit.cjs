/**
 * Ensayo de despliegue (LOCAL, MySQL aislado). Genera, dentro de un worktree, una copia ADAPTADA del arnés
 * `server/elephantStack.testkit.ts` de ESA versión del código para poder reiniciar el «proceso» con otro código sobre
 * las MISMAS bases de datos, como hace un despliegue real:
 *   - nombres de base, claves de cifrado y puertos fijos por variables ENS_*;
 *   - con ENS_KEEP=1 no borra ni crea bases, no migra el registro ni el CRM y no siembra el catálogo (el esquema lo
 *     deciden las herramientas reales de migración, no el arnés);
 *   - close() no borra nada.
 * Uso: node prep-testkit.cjs <ruta-del-worktree>
 */
const fs = require("fs");
const path = require("path");
const wt = path.resolve(process.argv[2]);
const src = path.join(wt, "server", "elephantStack.testkit.ts");
let t = fs.readFileSync(src, "utf8").replace(/\r\n/g, "\n");
const rep = (from, to, all = false) => {
  if (!t.includes(from)) throw new Error("No encuentro en el arnés: " + from.slice(0, 80));
  t = all ? t.split(from).join(to) : t.replace(from, to);
};
const KEEP = "(process.env.ENS_KEEP === \"1\")";
rep('const run = crypto.randomBytes(3).toString("hex");', 'const run = process.env.ENS_RUN ?? crypto.randomBytes(3).toString("hex");');
rep('process.env.REGISTRY_KEYS = `k1:${crypto.randomBytes(32).toString("base64")}`;', 'process.env.REGISTRY_KEYS = process.env.ENS_REGISTRY_KEYS ?? `k1:${crypto.randomBytes(32).toString("base64")}`;');
rep('process.env.INTEGRATION_KEYS = `ik1:${crypto.randomBytes(32).toString("base64")}`;', 'process.env.INTEGRATION_KEYS = process.env.ENS_INTEGRATION_KEYS ?? `ik1:${crypto.randomBytes(32).toString("base64")}`;');
rep('process.env.JWT_SECRET = `jwt-secret-de-prueba-${run}-${crypto.randomBytes(12).toString("hex")}`;', 'process.env.JWT_SECRET = process.env.ENS_JWT ?? `jwt-secret-de-prueba-${run}-${crypto.randomBytes(12).toString("hex")}`;');
// Bases: sin borrar ni crear cuando se reutilizan
rep("  for (const db of [REG_DB, CRM_DB]) {\n    await admin.query(`DROP DATABASE IF EXISTS \\`${db}\\``);\n    await admin.query(`CREATE DATABASE \\`${db}\\` CHARACTER SET utf8mb4`);\n  }",
  "  if (!" + KEEP + ") for (const db of [REG_DB, CRM_DB]) {\n    await admin.query(`DROP DATABASE IF EXISTS \\`${db}\\``);\n    await admin.query(`CREATE DATABASE \\`${db}\\` CHARACTER SET utf8mb4`);\n  }");
rep('await migrateRegistry(regPool, path.resolve(__dirname, "../db/registry"), { dryRun: false });', 'if (!' + KEEP + ') await migrateRegistry(regPool, path.resolve(__dirname, "../db/registry"), { dryRun: false });');
rep('for (const s of ddl.split(/;\\s*(?:\\r?\\n|$)/).map((x) => x.trim()).filter(Boolean)) await crmPool.query(s);', 'if (!' + KEEP + ') for (const s of ddl.split(/;\\s*(?:\\r?\\n|$)/).map((x) => x.trim()).filter(Boolean)) await crmPool.query(s);');
rep('for (const mig of loadMigrations(path.resolve(__dirname, "../db/crm/migrations")).migrations) for (const s of splitStatements(mig.up)) await crmPool.query(s);', 'if (!' + KEEP + ') for (const mig of loadMigrations(path.resolve(__dirname, "../db/crm/migrations")).migrations) for (const s of splitStatements(mig.up)) await crmPool.query(s);');
const seedIdx = t.indexOf("await seedElephantSource(");
if (seedIdx < 0) throw new Error("sin seedElephantSource");
t = t.slice(0, seedIdx) + "if (!" + KEEP + ") " + t.slice(seedIdx);
rep('cpServer.listen(0, "127.0.0.1", r)', 'cpServer.listen(Number(process.env.ENS_CP_PORT ?? 0), "127.0.0.1", r)');
rep('appServer.listen(0, "127.0.0.1", r)', 'appServer.listen(Number(process.env.ENS_APP_PORT ?? 0), "127.0.0.1", r)');
rep("for (const t of tenants) await databases.dropDatabase(t).catch(() => undefined);", "if (process.env.ENS_NODROP !== \"1\") for (const t of tenants) await databases.dropDatabase(t).catch(() => undefined);");
rep("for (const db of [REG_DB, CRM_DB]) await admin.query(`DROP DATABASE IF EXISTS \\`${db}\\``).catch(() => undefined);", "if (process.env.ENS_NODROP !== \"1\") for (const db of [REG_DB, CRM_DB]) await admin.query(`DROP DATABASE IF EXISTS \\`${db}\\``).catch(() => undefined);");
// Telefonía (solo versiones que la traen): se monta igual que controlPlane/main.ts, decidido al arrancar según existan las tablas 0022/0023
if (fs.existsSync(path.join(wt, "server", "controlPlane", "telephonyStore.ts"))) {
  rep("    internalTenants,\n", "    internalTenants,\n    ...(await (async () => {\n      const { MysqlTelephonyStore } = await import(\"./controlPlane/telephonyStore\");\n      const ready = await regPool.query(\"SELECT 1 FROM telephony_audit LIMIT 0\").then(() => true, () => false);\n      const partner = ready && (await regPool.query(\"SELECT 1 FROM telephony_partner_program LIMIT 0\").then(() => true, () => false));\n      return ready ? { telephony: { store: new MysqlTelephonyStore(regPool), ring: partner ? () => ring : undefined } } : {};\n    })()),\n");
}
fs.writeFileSync(path.join(wt, "server", "elephantStack.ens.testkit.ts"), t);
console.log("arnés adaptado en " + wt);

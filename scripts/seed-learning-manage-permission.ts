// Siembra controlada del permiso `learning.manage` en rbac_permissions (ver server/learningManageSeed.ts).
// Por defecto SIMULA (solo lectura). Para escribir hace falta --apply Y SEED_CONFIRM=learning.manage.
// No asigna el permiso a ningún rol ni usuario. Si la base no tiene tablas rbac_* no hace nada.
//
// Uso: SEED_DATABASE_URL=mysql://... npx tsx scripts/seed-learning-manage-permission.ts [--apply]
import { applyLearningManageSeed, planLearningManageSeed } from "../server/learningManageSeed";

async function main() {
  const url = process.env.SEED_DATABASE_URL;
  if (!url) { console.error("ABORTADO: falta SEED_DATABASE_URL (la base de UNA empresa, explícita; no se usa DATABASE_URL)."); process.exit(1); }
  const apply = process.argv.includes("--apply");
  if (apply && process.env.SEED_CONFIRM !== "learning.manage") { console.error("ABORTADO: --apply exige SEED_CONFIRM=learning.manage."); process.exit(1); }
  const mysql = (await import("mysql2/promise")).default;
  const conn = await mysql.createConnection({ uri: url, connectTimeout: 10_000 });
  try {
    const db = { query: (s: string, p?: unknown[]) => conn.query(s, p) as Promise<[unknown, unknown?]> };
    console.log("Estado actual:", await planLearningManageSeed(db));
    if (apply) console.log("Resultado:", await applyLearningManageSeed(db));
    else console.log("Simulación: no se ha escrito nada.");
  } finally { await conn.end(); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });

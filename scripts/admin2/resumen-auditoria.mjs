// Resume los *.audit.json generados por e2e/admin2-audit.ts (VISUAL_AUDIT=1): una fila por pantalla y vista.
// Uso: node scripts/admin2/resumen-auditoria.mjs <carpeta> [--fail]   (--fail: código 1 si hay desborde horizontal o flotantes fuera de pantalla)
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2];
if (!dir) { console.error("Uso: node scripts/admin2/resumen-auditoria.mjs <carpeta> [--fail]"); process.exit(2); }
const rows = fs.readdirSync(dir).filter((f) => f.endsWith(".audit.json")).sort().map((f) => ({ f: f.replace(".audit.json", ""), ...JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) }));
const kinds = ["overflow-x", "text-small", "target-small", "contrast", "offscreen", "no-name"];
console.log(["pantalla", ...kinds].join("\t"));
let hard = 0;
for (const r of rows) {
  console.log([r.f, ...kinds.map((k) => r.counts[k])].join("\t"));
  hard += r.counts["overflow-x"] + r.counts["offscreen"];
}
console.log(`\n${rows.length} auditorías · bloqueantes (desborde de página + flotantes fuera de pantalla): ${hard}`);
if (process.argv.includes("--fail") && hard > 0) process.exit(1);

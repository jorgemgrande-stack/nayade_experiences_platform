/**
 * Piloto real de Zadarma, fase 1: consultas de SOLO LECTURA con la cuenta propia de Big Elephant.
 *
 *   pnpm exec tsx scripts/zadarma/pilot-readonly.ts [--env <archivo>] [--out <carpeta>]
 *
 * Las claves se leen de un archivo local FUERA de cualquier repositorio (por defecto ~/.big-elephant-secrets/zadarma-pilot.env, con
 * ZADARMA_PILOT_KEY y ZADARMA_PILOT_SECRET). No usa servidor, base de datos, bóveda ni empresa. Solo ejecuta las operaciones de
 * PILOT_READ_ALLOWLIST (server/zadarma/pilotReadOnly.ts); no compra, no recarga, no llama, no envía SMS, no modifica nada.
 * Ni la consola ni los archivos de salida contienen claves ni respuestas completas: solo la forma de cada respuesta y los
 * datos no sensibles que se contrastan con el panel (saldo, tarifa, recuentos).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PROVIDER_LIMITS, providerLimitsFromEnv } from "../../server/zadarma/protection";
import { runPilotReadOnly } from "../../server/zadarma/pilotReadOnly";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function readEnvFile(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !line.trim().startsWith("#")) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
  return out;
}

async function main() {
  const file = arg("--env") ?? path.join(os.homedir(), ".big-elephant-secrets", "zadarma-pilot.env");
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const rel = path.relative(repoRoot, path.resolve(file));
  if (!rel.startsWith("..") && !path.isAbsolute(rel)) {
    console.error("El archivo de claves está dentro del repositorio: muévelo fuera (por ejemplo a ~/.big-elephant-secrets/).");
    process.exit(2);
  }
  if (!fs.existsSync(file)) {
    console.error(`No existe el archivo de claves: ${file}`);
    process.exit(2);
  }
  const env = readEnvFile(file);
  const key = env.ZADARMA_PILOT_KEY ?? "";
  const secret = env.ZADARMA_PILOT_SECRET ?? "";
  if (!key || !secret) {
    console.error("Faltan ZADARMA_PILOT_KEY o ZADARMA_PILOT_SECRET en el archivo (están vacías). No se ha enviado nada.");
    process.exit(2);
  }
  const limits = { ...DEFAULT_PROVIDER_LIMITS, ...providerLimitsFromEnv({ ...process.env, ...env }) };
  console.log(`Límites aplicados: ${limits.perMinute}/min en general, ${limits.statisticsPerMinute}/min en estadísticas. Solo lectura.`);

  const report = await runPilotReadOnly({
    key,
    secret,
    limits,
    fetch: (url, init) => globalThis.fetch(url, init as RequestInit) as never,
  });

  const out = arg("--out") ?? path.resolve(repoRoot, "..", "entrega_zadarma_15-12", "fase1");
  fs.mkdirSync(out, { recursive: true });
  const stamp = report.startedAt.replace(/[:.]/g, "-");
  const file2 = path.join(out, `resultados-${stamp}.json`);
  fs.writeFileSync(file2, JSON.stringify(report, null, 2));
  for (const r of report.results) console.log(`${r.outcome.padEnd(9)} ${r.id.padEnd(18)} ${r.detail}`);
  console.log(`\nPeticiones enviadas: ${report.requestsSent}. Resultados (sin claves ni datos): ${file2}`);
}

main().catch((e) => {
  console.error(`Error: ${e instanceof Error ? e.message.replace(/[A-Za-z0-9_-]{24,}/g, "[oculto]") : "desconocido"}`);
  process.exit(1);
});

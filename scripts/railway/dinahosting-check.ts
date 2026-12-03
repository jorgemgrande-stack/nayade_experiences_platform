/**
 * Comprobación de solo lectura de la cuenta reseller, en el orden fijado: System_TestSimulation, disponibilidad,
 * tarifas y saldo. Lee CP_DINAHOSTING_API_USER y CP_DINAHOSTING_API_PASSWORD del entorno; no compra nada.
 *
 *   node --import tsx scripts/railway/dinahosting-check.ts ejemplo-prueba.es
 */
import { dinahostingFromEnv, DinahostingError } from "../../server/controlPlane/dinahostingClient";
import { checkRegistrar } from "../../server/commerce/panelDomainSearch";
import { parseSearchTerm } from "../../shared/domainSearch";

async function main() {
  const wanted = parseSearchTerm(process.argv[2] ?? "");
  if ("error" in wanted || wanted.length !== 1) throw new Error("Indica un dominio completo, por ejemplo ejemplo-prueba.es");
  const client = dinahostingFromEnv();
  if (!client) throw new Error("Faltan CP_DINAHOSTING_API_USER y CP_DINAHOSTING_API_PASSWORD en el entorno");
  console.log(JSON.stringify(await checkRegistrar(client, wanted[0]!), null, 2));
}

main().catch((e: unknown) => {
  console.error(e instanceof DinahostingError ? `${e.message} (${e.kind})` : (e as Error).message);
  process.exitCode = 1;
});

import {
  createDinahostingRegistrar,
  DinahostingError,
} from "../../server/controlPlane/dinahostingRegistrar";

async function main() {
  const [action, domain, extra] = process.argv.slice(2);
  if (
    !domain ||
    extra !== undefined ||
    (action !== "lookup" && action !== "simulate")
  ) {
    throw new DinahostingError(
      "Uso: dinahosting-pilot.ts <lookup|simulate> <dominio>"
    );
  }
  const registrar = createDinahostingRegistrar({
    username: process.env.CP_DINAHOSTING_API_USER ?? "",
    password: process.env.CP_DINAHOSTING_API_PASSWORD ?? "",
  });
  if (action === "lookup") {
    console.log(JSON.stringify(await registrar.lookup(domain)));
    return;
  }
  const paymentMethod = process.env.CP_DINAHOSTING_PAYMENT_METHOD;
  if (paymentMethod !== "saldo" && paymentMethod !== "bono") {
    throw new DinahostingError(
      "Configura CP_DINAHOSTING_PAYMENT_METHOD con saldo o bono."
    );
  }
  const result = await registrar.simulateRegistration(
    domain,
    {
      registrant: process.env.CP_DINAHOSTING_PILOT_REGISTRANT ?? "",
      admin: process.env.CP_DINAHOSTING_PILOT_ADMIN ?? "",
      tech: process.env.CP_DINAHOSTING_PILOT_TECH ?? "",
    },
    paymentMethod
  );
  console.log(JSON.stringify(result));
}

main().catch((error: unknown) => {
  console.error(
    error instanceof DinahostingError
      ? error.message
      : "Error inesperado en el piloto de Dinahosting."
  );
  process.exitCode = 1;
});

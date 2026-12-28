/**
 * Solo pruebas: proceso APARTE que hace de servidor en plena recuperación de pagos, para matarlo a mitad (despliegue,
 * reinicio). Hereda el entorno del banco de pruebas (registro y claves sintéticos). Sin salida de red.
 */
import express from "express";

const [phase, tenantId, body] = process.argv.slice(2);

globalThis.fetch = (async (input: unknown) => {
  if (String((input as { url?: string }).url ?? input).startsWith("https://api.brevo.com/")) return new Response('{"messageId":"prueba"}', { status: 201 });
  throw new Error("Salida de red bloqueada en pruebas");
}) as typeof fetch;

async function main() {
  const { installTenantResolution } = await import("./_core/tenantRegistry/install");
  installTenantResolution(express(), process.env);
  const { withTenantDb } = await import("./_core/dbRegistry");
  const routes = await import("./redsysRoutes");
  const processor = { apply: routes.applyPaymentResult, effectsPending: routes.paymentEffectsPending };
  const { warmConfigCache } = await import("./config");
  const { warmIntegrationCreds } = await import("./_core/credentials/runtime");
  const { warmTenantIdentity } = await import("./_core/tenantIdentity");
  await withTenantDb(tenantId, async () => {
    // Lo que el arranque real precarga antes de atender a la empresa (cuenta de cobro, ajustes, marca)
    await Promise.all([warmConfigCache(), warmIntegrationCreds(), warmTenantIdentity()]);
    if (phase === "sweep") {
      const { runRecoverySweep } = await import("./paymentRecovery/sweepJob");
      await runRecoverySweep({ processor, batch: 100 });
      return;
    }
    // "notice": lo mismo que la ruta de Redsys (guardar, contestar y procesar)
    const { receiveRedsysNotice } = await import("./paymentRecovery/inbox");
    const { validateRedsysNotification } = await import("./redsys");
    const parsed = JSON.parse(Buffer.from(body, "base64").toString("utf8"));
    const notice = await receiveRedsysNotice(parsed, validateRedsysNotification(parsed), { timeoutMs: 120_000 });
    if (notice.action === "process") await notice.process(processor);
  });
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);

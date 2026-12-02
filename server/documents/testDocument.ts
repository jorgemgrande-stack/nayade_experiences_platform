/**
 * Documentos de prueba: facturas (y abonos) emitidos cuando la facturación está en modo de pruebas llevan una marca
 * visible y permanente. Nada más cambia: ni la numeración, ni los importes, ni el cálculo fiscal.
 *
 * ¿Cuándo está la facturación en modo de pruebas?
 *  - Plano de control: el almacén de facturación propia (`MysqlInvoicingStore`) trabaja con `mode = "test"` (el mismo
 *    `invoicingMode` que expone /revenue/companies).
 *  - Aplicación de la empresa: el despliegue no es «production» (RAILWAY_ENVIRONMENT_NAME = live, …). Sin la variable
 *    (desarrollo local, CI) no se marca nada. Además, una factura cobrada con la conexión de PRUEBAS de Stripe Connect es
 *    un documento de prueba aunque el despliegue sea production (ver `invoiceHtml.ts`).
 */
export const TEST_DOCUMENT_LEGEND = "DOCUMENTO DE PRUEBA · SIN VALIDEZ FISCAL";

/** Explicación que acompaña a la leyenda en los documentos. */
export const TEST_DOCUMENT_NOTE = "Emitido con la facturación en modo de pruebas: no es un documento fiscal real y no debe contabilizarse ni entregarse como factura.";

/** ¿Corre esta aplicación en un entorno de pruebas (cualquier despliegue que no sea «production»)? */
export function testBillingEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const name = (env.RAILWAY_ENVIRONMENT_NAME ?? "").trim().toLowerCase();
  return name !== "" && name !== "production";
}

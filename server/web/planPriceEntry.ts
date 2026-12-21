/**
 * Ruta F — segundo punto de entrada del build (`dist/planPrice.js`, opción A del doc §7). Solo exporta cómo obtener las conexiones
 * de solo lectura; NO registra nada (el registro vive en el binario principal, que es quien monta la ruta: así no hay dos copias del
 * estado). El binario principal lo carga en tiempo de ejecución, con una ruta calculada y solo con `PLAN_PRICE_ROUTE=on`; el
 * análisis de empaquetado de Náyade no lo ve (`nayadeBundle.test.ts`). Está bajo `server/web/`, excluido de ese binario.
 */
export { planPriceConnectionsFromEnv } from "./planPriceConnections";

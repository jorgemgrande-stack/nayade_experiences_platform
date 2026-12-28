/**
 * Registro de los manejadores de cada efecto en el libro (`effectHandlers` del barrido). Importar este módulo basta.
 * Ningún manejador cobra, devuelve ni llama a una pasarela de pago.
 */
import { contributionHandlers } from "./contributions";
import { failedPaymentHandlers } from "./failed";
import { restaurantHandlers } from "./restaurant";
import { effectHandlers } from "../sweepJob";
import { orderHandlers } from "./orders";
import { quoteHandlers } from "./quotes";
import { recurringHandlers } from "./recurring";

Object.assign(effectHandlers, orderHandlers(), quoteHandlers(), recurringHandlers(), restaurantHandlers(), contributionHandlers(), failedPaymentHandlers());

export { effectHandlers };

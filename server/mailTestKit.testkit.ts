/** Claves de buzón generadas al ejecutar la prueba (cumplen las reglas del proveedor): ninguna queda en el repositorio. */
import { randomBytes } from "node:crypto";

// Letras de la «a» a la «w»: así el separador «x» nunca forma tres iguales seguidas
export const claveDePrueba = () => `Pr_${Array.from(randomBytes(10), (b) => String.fromCharCode(97 + (b % 23))).join("x")}`;

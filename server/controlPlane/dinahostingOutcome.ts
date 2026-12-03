/**
 * Preparación del alta (todavía no hay compra): cómo se clasifica la respuesta de un registro y qué se comprueba antes
 * de plantear un reintento. Un reintento a ciegas puede cobrar dos veces: el proveedor no documenta clave contra
 * duplicados y el alta no devuelve identificador.
 */
import { DinahostingError, type DinahostingClient } from "./dinahostingClient";

export type RegistrationOutcome = "success" | "pending" | "rejected" | "uncertain";

/**
 * Códigos que, según la documentación, significan que la orden NO se ejecutó. Quedan fuera a propósito: 2302 («ya
 * existe», que puede ser nuestro propio intento anterior), 2400, 2500 y 2501 (el proveedor no asegura el resultado).
 */
const NOT_EXECUTED: ReadonlySet<number> = new Set([2000, 2001, 2002, 2003, 2004, 2005, 2100, 2101, 2104, 2105, 2200, 2201, 2303, 2304, 2305, 2306, 2307, 2502, 2503, 3607, 3608, 3620, 3621]);

/** `reply`: lo que respondió el proveedor, o el error al pedirlo. Todo lo no reconocido es incierto. */
export function classifyRegistration(reply: { code: number } | DinahostingError): RegistrationOutcome {
  if (reply instanceof DinahostingError) return reply.kind === "rejected" && reply.code !== null && NOT_EXECUTED.has(reply.code) ? "rejected" : "uncertain";
  if (reply.code === 1000) return "success";
  if (reply.code === 1001) return "pending";
  return NOT_EXECUTED.has(reply.code) ? "rejected" : "uncertain";
}

/**
 * `in_account`: el dominio figura en nuestra cuenta (no reintentar). `not_registered`: no figura y sigue libre (se puede
 * PROPONER un reintento a una persona). `unknown`: no se puede saber (no reintentar).
 */
export type DomainState = "in_account" | "not_registered" | "unknown";

export async function resolveUncertain(client: Pick<DinahostingClient, "send" | "isAvailable">, domain: string): Promise<DomainState> {
  try {
    const status = await client.send("Domain_Status_Get", { domain });
    if (status.code === 1000) return "in_account";
    // Solo «no es tuyo» o «no existe» permiten mirar la disponibilidad; otro error no dice nada del dominio
    if (status.code !== 2201 && status.code !== 2303) return "unknown";
    // Libre = sin registrar y sin un alta en curso en Dinahosting (definición de Domain_CheckForRegister)
    return (await client.isAvailable(domain)) ? "not_registered" : "unknown";
  } catch {
    return "unknown";
  }
}

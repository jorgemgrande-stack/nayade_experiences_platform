/**
 * Registrador de los pedidos de dominio. El de verdad consulta con el cliente de solo lectura y da el alta con la orden
 * aparte; el simulado consulta lo mismo (disponibilidad y tarifas reales) pero NUNCA envía el alta.
 */
import type { DinahostingClient } from "../controlPlane/dinahostingClient";
import { resolveUncertain, type DomainState, type RegistrationOutcome } from "../controlPlane/dinahostingOutcome";
import type { Registrant } from "../../shared/domainOrders";
import type { OrderRegistrar } from "./domainOrders";

type Queries = Pick<DinahostingClient, "send" | "isAvailable" | "price" | "balance" | "legalForms">;

function queries(client: Queries) {
  return {
    isAvailable: (domain: string) => client.isAvailable(domain),
    price: (tld: Parameters<OrderRegistrar["price"]>[0], action: "create" | "renew") => client.price(tld, action),
    legalForms: () => client.legalForms(),
  };
}

export function realRegistrar(client: Queries, register: (domain: string, registrant: Registrant) => Promise<RegistrationOutcome>): OrderRegistrar {
  return {
    ...queries(client),
    balanceCents: async () => (await client.balance()).totalCents,
    register: (o) => register(o.domain, o.registrant),
    resolve: (domain) => resolveUncertain(client, domain),
  };
}

/**
 * Respuesta simulada según el nombre, para poder recorrer cada camino: «rechazo» → rechazado, «incierto» → sin
 * respuesta clara (la consulta posterior lo da por registrado), «pendiente» → en curso; el resto, registrado.
 */
export function simulatedOutcome(domain: string): RegistrationOutcome {
  const name = domain.split(".")[0] ?? "";
  if (name.includes("rechazo")) return "rejected";
  if (name.includes("incierto")) return "uncertain";
  if (name.includes("pendiente")) return "pending";
  return "success";
}

export function simulatedRegistrar(client: Queries): OrderRegistrar {
  return {
    ...queries(client),
    // El saldo real es 0: en simulación no se comprueba contra la cuenta
    balanceCents: async () => Number.MAX_SAFE_INTEGER,
    register: async (o) => simulatedOutcome(o.domain),
    resolve: async (domain): Promise<DomainState> => (simulatedOutcome(domain) === "uncertain" ? "in_account" : "unknown"),
  };
}

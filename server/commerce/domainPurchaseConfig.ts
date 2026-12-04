/**
 * Configuración de la compra de dominios. APAGADA salvo `CP_DOMAIN_PURCHASE_MODE=simulated|real`.
 *  - `CP_DOMAIN_PURCHASE_TENANTS`: empresas autorizadas, separadas por comas ("*" = todas). Obligatorio.
 *  - `CP_DOMAIN_SALE_PRICES`: precios de venta por extensión, en céntimos sin IVA. Sin precio no se vende.
 *  - `real` además exige Stripe en modo live: un alta de verdad nunca se paga con un cobro de pruebas.
 *  - `real` exige la tabla de renovaciones y `CP_DOMAIN_AUTORENEW_CHECKED=1`: alguien comprobó en Dinahosting que la
 *    autorrenovación queda desactivada (la renovación es manual y solo tras el pago).
 */
import type { DinahostingClient } from "../controlPlane/dinahostingClient";
import { createDinahostingAutorenew, type DomainAutorenew } from "../controlPlane/dinahostingAutorenew";
import { createDinahostingRegistration } from "../controlPlane/dinahostingRegistration";
import type { DomainPurchaseMode } from "../../shared/domainOrders";
import { parseSalePrices, type DomainOrderStore, type OrderRegistrar, type SalePrices } from "./domainOrders";
import { realRegistrar, simulatedRegistrar } from "./domainRegistrar";
import type { DomainRenewalStore } from "./domainRenewals";

export interface DomainPurchaseConfig {
  mode: DomainPurchaseMode;
  tenants: ReadonlySet<string>;
  prices: SalePrices;
  registrar: OrderRegistrar | null;
  store: DomainOrderStore | null;
  /** Renovaciones (CRM 0055); sin ellas no hay avisos ni cobro de renovación. */
  renewals?: DomainRenewalStore | null;
  /** Desactiva la autorrenovación tras cada alta real, también con las altas apagadas. */
  autorenew?: DomainAutorenew | null;
  /** Por qué está apagada, para el registro de arranque. */
  reason?: string;
}

export function domainPurchaseFromEnv(
  env: Record<string, string | undefined>,
  d: { client: DinahostingClient | null; store: DomainOrderStore | null; renewals?: DomainRenewalStore | null; stripeMode: "test" | "live" | null },
): DomainPurchaseConfig {
  const wanted = (env.CP_DOMAIN_PURCHASE_MODE ?? "").trim().toLowerCase();
  const tenants = new Set((env.CP_DOMAIN_PURCHASE_TENANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean));
  const prices = parseSalePrices(env.CP_DOMAIN_SALE_PRICES);
  const renewals = d.renewals ?? null;
  const user = env.CP_DINAHOSTING_API_USER?.trim();
  const password = env.CP_DINAHOSTING_API_PASSWORD;
  const autorenew = user && !user.includes(":") && password ? createDinahostingAutorenew({ username: user, password, log: (event, data) => console.log(JSON.stringify({ ctx: "Domains", event, ...data })) }) : null;
  const off = (reason: string): DomainPurchaseConfig => ({ mode: "off", tenants: new Set(), prices: {}, registrar: null, store: d.store, renewals, autorenew, reason });
  if (wanted !== "simulated" && wanted !== "real") return off("mode_off");
  if (!d.store) return off("migration_0054_missing");
  if (!d.client) return off("registrar_credentials_missing");
  if (!tenants.size) return off("no_tenants");
  if (!Object.keys(prices).length) return off("no_sale_prices");
  if (wanted === "simulated") return { mode: "simulated", tenants, prices, store: d.store, renewals, autorenew, registrar: simulatedRegistrar(d.client) };
  if (d.stripeMode !== "live") return off("stripe_not_live");
  if (!renewals) return off("migration_0055_missing");
  if (env.CP_DOMAIN_AUTORENEW_CHECKED?.trim() !== "1") return off("autorenew_not_checked");
  const register = createDinahostingRegistration({ username: env.CP_DINAHOSTING_API_USER!.trim(), password: env.CP_DINAHOSTING_API_PASSWORD! });
  return { mode: "real", tenants, prices, store: d.store, renewals, autorenew, registrar: realRegistrar(d.client, register) };
}

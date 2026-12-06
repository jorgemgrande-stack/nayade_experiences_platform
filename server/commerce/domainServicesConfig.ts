/**
 * Configuración de «Correo profesional» y «Traer mi dominio». Cada uno APAGADO salvo que tenga:
 *  - `CP_DOMAIN_MAIL_MODE` / `CP_DOMAIN_TRANSFER_MODE` = `simulated` o `real`;
 *  - su precio de venta (`CP_DOMAIN_MAIL_PRICE` {"first":N,"renew":N} · `CP_DOMAIN_TRANSFER_PRICES` como
 *    `CP_DOMAIN_SALE_PRICES`), en céntimos sin IVA;
 *  - `CP_DOMAIN_SERVICES_TENANTS` (empresas o "*").
 * `real` exige además Stripe en live y `CP_DOMAIN_AUTORENEW_CHECKED=1`.
 */
import type { DomainPurchaseMode } from "../../shared/domainOrders";
import type { DinahostingClient } from "../controlPlane/dinahostingClient";
import { createDinahostingServices, simulatedServices } from "../controlPlane/dinahostingServices";
import { parseSalePrices, type SalePrices } from "./domainOrders";
import type { DomainServiceStore, ServicesProvider } from "./domainServices";
import type { MailAuditStore } from "./mailAdmin";
import type { MailRenewalStore } from "./mailRenewals";

export interface DomainServicesConfig {
  modes: { mail: DomainPurchaseMode; transfer: DomainPurchaseMode };
  tenants: ReadonlySet<string>;
  mailPrice: { firstCents: number; renewCents: number } | null;
  transferPrices: SalePrices;
  providers: { mail: ServicesProvider | null; transfer: ServicesProvider | null };
  store: DomainServiceStore | null;
  /** Renovaciones del correo: no dependen de que las ventas estén abiertas. */
  renewals: MailRenewalStore | null;
  mailAudit: MailAuditStore | null;
  renewalProvider: (simulated: boolean) => ServicesProvider | null;
  /** Por qué está apagado cada uno, para el registro de arranque. */
  reasons: { mail: string | null; transfer: string | null };
}

function parseMailPrice(raw: string | undefined) {
  try {
    const x = JSON.parse(raw || "null") as { first?: unknown; renew?: unknown } | null;
    const ok = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 1_000_000;
    return x && ok(x.first) && ok(x.renew) ? { firstCents: x.first, renewCents: x.renew } : null;
  } catch {
    return null;
  }
}

export function domainServicesFromEnv(
  env: Record<string, string | undefined>,
  d: { client: DinahostingClient | null; store: DomainServiceStore | null; renewals?: MailRenewalStore | null; mailAudit?: MailAuditStore | null; stripeMode: "test" | "live" | null },
): DomainServicesConfig {
  const tenants = new Set((env.CP_DOMAIN_SERVICES_TENANTS ?? "").split(",").map((x) => x.trim()).filter(Boolean));
  const mailPrice = parseMailPrice(env.CP_DOMAIN_MAIL_PRICE);
  const transferPrices = parseSalePrices(env.CP_DOMAIN_TRANSFER_PRICES);
  const user = env.CP_DINAHOSTING_API_USER?.trim();
  const password = env.CP_DINAHOSTING_API_PASSWORD;

  function one(raw: string | undefined, hasPrice: boolean): { mode: DomainPurchaseMode; provider: ServicesProvider | null; reason: string | null } {
    const wanted = (raw ?? "").trim().toLowerCase();
    const off = (reason: string) => ({ mode: "off" as const, provider: null, reason });
    if (wanted !== "simulated" && wanted !== "real") return off("mode_off");
    if (!d.store) return off("migration_0056_missing");
    if (!d.client) return off("registrar_credentials_missing");
    if (!tenants.size) return off("no_tenants");
    if (!hasPrice) return off("no_sale_price");
    if (wanted === "simulated") return { mode: "simulated", provider: simulatedServices(d.client), reason: null };
    if (d.stripeMode !== "live") return off("stripe_not_live");
    if (env.CP_DOMAIN_AUTORENEW_CHECKED?.trim() !== "1") return off("autorenew_not_checked");
    if (!user || user.includes(":") || !password) return off("registrar_credentials_missing");
    return { mode: "real", provider: realProvider(), reason: null };
  }
  function realProvider(): ServicesProvider | null {
    return d.client && user && !user.includes(":") && password && d.stripeMode === "live" ? createDinahostingServices({ username: user, password, client: d.client, log: (event, data) => console.log(JSON.stringify({ ctx: "Domains", event, ...data })) }) : null;
  }
  // Lo ya contratado se renueva aunque las ventas estén apagadas
  const real = realProvider();
  const simulatedRenewals = d.client ? simulatedServices(d.client) : null;

  const mail = one(env.CP_DOMAIN_MAIL_MODE, !!mailPrice);
  const transfer = one(env.CP_DOMAIN_TRANSFER_MODE, Object.keys(transferPrices).length > 0);
  return { modes: { mail: mail.mode, transfer: transfer.mode }, tenants, mailPrice, transferPrices, providers: { mail: mail.provider, transfer: transfer.provider }, store: d.store, mailAudit: d.mailAudit ?? null, renewals: d.renewals ?? null, renewalProvider: (simulated) => (simulated ? simulatedRenewals : real), reasons: { mail: mail.reason, transfer: transfer.reason } };
}

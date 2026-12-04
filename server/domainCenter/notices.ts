/**
 * Avisos a Administración por el sistema de alertas existente (destinatario configurable, administracion@bigelephant.es
 * por defecto). Un hecho, un aviso: la clave del hecho es la idempotencia. Nada retroactivo: solo lo ocurrido desde
 * que se activaron (la marca se guarda la primera vez).
 */
import type { AlertFacts } from "../adminAlerts/catalog";
import type { CenterIncident, CenterItem } from "../../shared/domainCenter";
import type { CenterStateStore, DomainCenter } from "./service";
import { DAY_MS } from "./service";

export interface CenterNoticesDeps {
  center: Pick<DomainCenter, "build" | "balance">;
  state: CenterStateStore;
  raise: (alertId: string, facts: AlertFacts) => Promise<unknown>;
  now?: () => number;
}

const euros = (cents: number) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
const date = (ms: number) => new Date(ms).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" });
const LINK = "#/dominios";
const NOUN: Record<CenterItem["kind"], string> = { registration: "Registro de", transfer: "Traslado de", mail: "Correo de", connection: "Conexión de" };

export function createCenterNotices(d: CenterNoticesDeps) {
  const now = d.now ?? Date.now;
  const incidentFacts = (i: CenterIncident): AlertFacts => ({
    key: `domain-incident:${i.key}`,
    occurredAt: i.since,
    tenantId: i.tenantId,
    companyId: i.companyId,
    company: i.company,
    summary: `${i.title}${i.domain ? `: ${i.domain}` : ""}. ${i.action}`,
    status: { label: "Requiere atención", tone: "error" },
    amount: i.amountCents !== null ? { cents: i.amountCents, currency: "eur" } : null,
    reference: i.domain,
    details: [{ label: "Acción", value: i.action }, ...(i.dueAt ? [{ label: "Fecha límite", value: date(i.dueAt) }] : [])],
    link: `${LINK}/atencion`,
    intervention: true,
  });

  return {
    async run(): Promise<{ since: number; raised: number }> {
      let since = await d.state.get<number>("alerts_since");
      if (since === null) {
        since = now();
        await d.state.set("alerts_since", since, now());
      }
      const { items, incidents } = await d.center.build();
      let raised = 0;
      const send = async (id: string, facts: AlertFacts) => {
        await d.raise(id, facts);
        raised++;
      };
      for (const x of items) {
        if (x.simulated || x.kind === "connection" || !x.completedAt || x.completedAt < since || (x.status !== "registered" && x.status !== "active")) continue;
        await send("admin.domain_registered", { key: `domain-done:${x.key}`, occurredAt: x.completedAt, tenantId: x.tenantId, companyId: x.companyId, company: x.company, summary: `${NOUN[x.kind]} ${x.domain} confirmado por Dinahosting.`, status: { label: "Confirmado", tone: "success" }, amount: x.economy ? { cents: x.economy.chargedCents, currency: "eur" } : null, reference: x.domain, link: `${LINK}?buscar=${encodeURIComponent(x.domain)}` });
      }
      for (const i of incidents) {
        if (i.resolvedAt || i.reason === "low_balance" || i.since < since) continue;
        await send("admin.domain_attention", incidentFacts(i));
      }
      // Saldo: un aviso por cada vez que cruza el umbral hacia abajo
      const balance = await d.center.balance();
      const wasLow = (await d.state.get<boolean>("balance_was_low")) ?? false;
      if (balance.low && !wasLow && balance.totalCents !== null) {
        await send("admin.domain_balance_low", { key: `domain-balance:${balance.thresholdCents}:${balance.checkedAt}`, occurredAt: balance.checkedAt ?? now(), summary: `El saldo de Dinahosting (${euros(balance.totalCents)}) está por debajo del umbral (${euros(balance.thresholdCents)}).`, status: { label: "Saldo bajo", tone: "warning" }, details: [{ label: "Acción", value: "Recargar el saldo en Dinahosting" }], link: `${LINK}/atencion`, intervention: true });
      }
      if (balance.totalCents !== null && balance.low !== wasLow) await d.state.set("balance_was_low", balance.low, now());
      // Resumen diario de vencimientos que van en plazo
      const upcoming = items.filter((x) => !x.simulated && x.expiresAt && x.expiresAt > now() && x.expiresAt - now() <= 30 * DAY_MS && !x.incidents.length && (x.status === "registered" || x.status === "active"));
      const today = new Date(now()).toISOString().slice(0, 10);
      if (upcoming.length && (await d.state.get<string>("digest_day")) !== today) {
        await send("admin.domain_expiring", { key: `domain-expiring:${today}`, occurredAt: now(), summary: `${upcoming.length} vencimiento(s) de dominio o correo en los próximos 30 días, en plazo.`, status: { label: "En plazo", tone: "info" }, details: upcoming.slice(0, 15).map((x) => ({ label: x.domain, value: `${x.company ?? x.tenantId ?? "—"} · caduca ${date(x.expiresAt!)}${x.renewalStatus ? ` · ${x.renewalStatus}` : ""}` })), link: `${LINK}?vence=30` });
        await d.state.set("digest_day", today, now());
      }
      return { since, raised };
    },
  };
}

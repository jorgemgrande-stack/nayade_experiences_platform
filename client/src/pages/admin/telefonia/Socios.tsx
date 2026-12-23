/**
 * Programa de socios de Zadarma (/admin/atencion-comercial/telefonia/socios). Solo para la empresa operadora (Big Elephant).
 * Cuenta de socio, clientes asociados con su etapa del recorrido de España, vinculación con empresas y registro de clientes
 * (cerrado salvo autorización en el servidor). Lo que Zadarma no informa se muestra como «No disponible», nunca como una cifra.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Handshake, Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelError, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { PanelPageHeader, StatusBadge } from "@/components/admin/PanelUi";
import { useI18n } from "@/i18n/I18nProvider";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../../server/routers";
import { PARTNER_AREA_URL } from "@shared/zadarmaSocios";
import { Field, Section, SimulatedBanner, money, when } from "./telefoniaUi";

type Out = inferRouterOutputs<AppRouter>["zadarma"]["partnerClients"];
type ClientRow = Extract<Out, { available: true }>["clients"][number];

const MISSING = (t: (k: string) => string) => <span className="text-muted-foreground">{t("telefoniaA.socios.notAvailable")}</span>;

function AccountBlock() {
  const { t } = useI18n();
  const q = trpc.zadarma.partnerAccount.useQuery(undefined, { retry: false });
  const a = q.data;
  return (
    <Section title={t("telefoniaA.socios.account")}>
      {q.isLoading ? <PanelLoading /> : q.isError || !a ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !a.available ? <p className="text-sm text-muted-foreground">{t("telefoniaA.socios.accountUnavailable")}: {a.reason}</p> : (
        <dl className="grid gap-2 sm:grid-cols-3 text-sm">
          <div className="rounded-lg border border-border p-3"><dt className="text-xs uppercase text-muted-foreground">{t("telefoniaA.socios.balance")}</dt><dd className="text-lg font-semibold">{a.balance == null ? MISSING(t) : money(a.balance, a.currency)}</dd></div>
          <div className="rounded-lg border border-border p-3"><dt className="text-xs uppercase text-muted-foreground">{t("telefoniaA.socios.credit")}</dt><dd className="text-lg font-semibold">{a.credit == null ? MISSING(t) : money(a.credit, a.currency)}</dd></div>
          <div className="rounded-lg border border-border p-3"><dt className="text-xs uppercase text-muted-foreground">{t("telefoniaA.socios.resellerFee")}</dt><dd className="text-lg font-semibold">{a.resellerFee == null ? MISSING(t) : `${a.resellerFee} %`}</dd><dd className="text-xs text-muted-foreground">{t("telefoniaA.socios.userFee")}: {a.userFee == null ? t("telefoniaA.socios.notAvailable") : `${a.userFee} %`}</dd></div>
          {([["topups", a.topups], ["commissions", a.commissions], ["settlements", a.settlements]] as const).map(([k, v]) => (
            <div key={k} className="rounded-lg border border-border p-3 sm:col-span-1"><dt className="text-xs uppercase text-muted-foreground">{t(`telefoniaA.socios.${k}`)}</dt><dd className="text-sm">{MISSING(t)}</dd><dd className="text-xs text-muted-foreground">{v.reason}</dd></div>
          ))}
          <div className="sm:col-span-3 text-sm">
            <p className="text-xs text-muted-foreground">{t("telefoniaA.socios.officialAreaHelp")}</p>
            <a className="underline" href={PARTNER_AREA_URL} target="_blank" rel="noopener noreferrer">{t("telefoniaA.socios.officialArea")}</a>
          </div>
        </dl>
      )}
    </Section>
  );
}

function ClientsBlock() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [page, setPage] = useState(1);
  const q = trpc.zadarma.partnerClients.useQuery({ page }, { retry: false });
  const done = () => void utils.zadarma.partnerClients.invalidate();
  const sync = trpc.zadarma.partnerSync.useMutation({ onSuccess: (r) => { toast.success(t("telefoniaA.socios.synced", { updated: r.updated })); done(); }, onError: (e) => toastError(e) });
  const refresh = trpc.zadarma.partnerRefreshClient.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const c = q.data;
  const row = (r: ClientRow) => (
    <tr key={`${r.providerUserId ?? r.email}`} className="border-t border-border align-top">
      <td className="p-2"><p className="font-medium text-foreground">{r.name ?? r.organization ?? r.email}</p><p className="text-xs text-muted-foreground">{r.email}{r.providerUserId ? ` · #${r.providerUserId}` : ""}</p></td>
      <td className="p-2">{r.tenantSlug ?? <span className="text-muted-foreground">{t("telefoniaA.socios.noCompany")}</span>}</td>
      <td className="p-2"><StatusBadge tone={r.stage === "active" ? "success" : r.stage === "unavailable" ? "neutral" : "info"}>{t(`telefoniaA.socios.stage.${r.stage}`)}</StatusBadge>{r.lastLoginAt ? <p className="mt-1 text-xs text-muted-foreground">{when(r.lastLoginAt)}</p> : null}</td>
      <td className="p-2">{r.balance == null ? MISSING(t) : money(r.balance, r.currency ?? "EUR")}</td>
      <td className="p-2 text-right">{r.tenantSlug ? <Button size="sm" variant="ghost" disabled={refresh.isPending} onClick={() => refresh.mutate({ tenantSlug: r.tenantSlug! })}><RefreshCw className="h-4 w-4" aria-label={t("telefoniaA.socios.refresh")} /></Button> : null}</td>
    </tr>
  );
  return (
    <Section title={t("telefoniaA.socios.clients")} help={c?.available ? t("telefoniaA.socios.clientsCount", { total: c.total }) : undefined}>
      <div><Button size="sm" variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaA.socios.sync")}</Button></div>
      {q.isLoading ? <PanelLoading /> : q.isError || !c ? <PanelError error={q.error} onRetry={() => q.refetch()} /> : !c.available ? <p className="text-sm text-muted-foreground">{t("telefoniaA.socios.accountUnavailable")}: {c.reason}</p> : (
        <>
          {c.pending.length > 0 && <div className="space-y-1"><h3 className="text-sm font-semibold">{t("telefoniaA.socios.pending")}</h3><table className="w-full text-sm"><tbody>{c.pending.map(row)}</tbody></table></div>}
          {c.clients.length === 0 && c.pending.length === 0 ? <p className="text-sm text-muted-foreground">{t("telefoniaA.socios.noClients")}</p> : c.clients.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-muted-foreground"><tr><th className="p-2">{t("telefoniaA.socios.colClient")}</th><th className="p-2">{t("telefoniaA.socios.colCompany")}</th><th className="p-2">{t("telefoniaA.socios.colStage")}</th><th className="p-2">{t("telefoniaA.socios.colBalance")}</th><th /></tr></thead>
                <tbody>{c.clients.map(row)}</tbody>
              </table>
            </div>
          )}
          {c.totalPages > 1 && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>‹</Button><Button size="sm" variant="outline" disabled={page >= c.totalPages} onClick={() => setPage(page + 1)}>›</Button></div>}
          <p className="text-xs text-muted-foreground">{c.numbers.reason}</p>
        </>
      )}
    </Section>
  );
}

function LinkBlock() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [tenantSlug, setTenant] = useState("");
  const [providerUserId, setUser] = useState("");
  const m = trpc.zadarma.partnerLinkClient.useMutation({ onSuccess: () => { toast.success(t("telefoniaA.socios.linked")); setTenant(""); setUser(""); void utils.zadarma.partnerClients.invalidate(); }, onError: (e) => toastError(e) });
  return (
    <Section title={t("telefoniaA.socios.linkTitle")}>
      <div className="grid gap-3 sm:grid-cols-3 sm:items-end">
        <Field label={t("telefoniaA.socios.tenantLabel")}><Input value={tenantSlug} onChange={(e) => setTenant(e.target.value.trim().toLowerCase())} maxLength={63} /></Field>
        <Field label={t("telefoniaA.socios.providerUserLabel")}><Input inputMode="numeric" value={providerUserId} onChange={(e) => setUser(e.target.value.replace(/\D/g, ""))} maxLength={12} /></Field>
        <Button disabled={!tenantSlug || !providerUserId || m.isPending} onClick={() => m.mutate({ tenantSlug, providerUserId })}>{t("telefoniaA.socios.link")}</Button>
      </div>
    </Section>
  );
}

function RegisterBlock({ open }: { open: boolean }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const empty = { tenantSlug: "", email: "", firstName: "", lastName: "", organization: "" };
  const [f, setF] = useState(empty);
  const [confirm, setConfirm] = useState(false);
  const m = trpc.zadarma.partnerRegisterClient.useMutation({ onSuccess: () => { toast.success(t("telefoniaA.socios.registered")); setF(empty); setConfirm(false); void utils.zadarma.partnerClients.invalidate(); }, onError: (e) => toastError(e) });
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Section title={t("telefoniaA.socios.registerTitle")} help={open ? t("telefoniaA.socios.registerHelp") : t("telefoniaA.socios.registerClosed")}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("telefoniaA.socios.tenantLabel")}><Input value={f.tenantSlug} onChange={(e) => setF({ ...f, tenantSlug: e.target.value.trim().toLowerCase() })} maxLength={63} /></Field>
        <Field label={t("telefoniaA.socios.emailLabel")}><Input type="email" value={f.email} onChange={set("email")} maxLength={255} /></Field>
        <Field label={t("telefoniaA.socios.firstNameLabel")}><Input value={f.firstName} onChange={set("firstName")} maxLength={80} /></Field>
        <Field label={t("telefoniaA.socios.lastNameLabel")}><Input value={f.lastName} onChange={set("lastName")} maxLength={80} /></Field>
        <Field label={t("telefoniaA.socios.organizationLabel")}><Input value={f.organization} onChange={set("organization")} maxLength={160} /></Field>
      </div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /><span>{t("telefoniaA.socios.confirmLabel")}</span></label>
      <Button disabled={!open || !confirm || !f.tenantSlug || !f.email || !f.firstName || m.isPending} onClick={() => m.mutate({ tenantSlug: f.tenantSlug, email: f.email, firstName: f.firstName, lastName: f.lastName || undefined, organization: f.organization || undefined, country: "ES", language: "es", confirm: true })}>{t("telefoniaA.socios.register")}</Button>
    </Section>
  );
}

export default function SociosZadarma() {
  const { t } = useI18n();
  const access = trpc.zadarma.partnerAccess.useQuery(undefined, { retry: false });
  const a = access.data;
  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<Handshake />} title={t("telefoniaA.socios.pageTitle")} description={t("telefoniaA.socios.pageHelp")} />
        {access.isLoading ? <PanelLoading /> : access.isError || !a ? <PanelError error={access.error} onRetry={() => access.refetch()} /> : !a.operator ? (
          <p className="text-sm text-muted-foreground">{t("telefoniaA.socios.notOperator")} <Link href="/admin/atencion-comercial/telefonia" className="underline">←</Link></p>
        ) : (
          <>
            <SimulatedBanner mode={a.mode === "off" ? undefined : a.mode === "live" ? "live" : "simulated"} />
            <AccountBlock />
            <ClientsBlock />
            <LinkBlock />
            <RegisterBlock open={a.registrationOpen || a.mode === "simulated"} />
          </>
        )}
      </div>
    </AdminLayout>
  );
}

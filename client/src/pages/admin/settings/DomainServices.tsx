/**
 * «Correo profesional» y «Traer mi dominio» en «Dominio propio» (domains.services y siguientes). El precio, el cobro y
 * cada orden los decide el plano de control. Los dos banners se ven siempre: sin la venta abierta, «Próximamente»
 * (sin precio ni botón); abierta, el precio final con IVA y el botón de contratación.
 */
import { useRef, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Globe, Loader2, Mail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { serviceFieldProps, serviceSecretProps } from "@/lib/credentialFields";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeIntegrationText } from "@shared/i18n/integrationsDe";
import { madridDateTime, registrantProblems, registrantSchema, type DomainAmount, type Registrant } from "@shared/domainOrders";
import { MAIL_PLAN, mailboxPasswordProblem, TRANSFER_NEEDS_CODE, type DomainAcceptance, type DomainTerms, type DomainServicesState, type DomainServiceView, type MxRecord } from "@shared/domainServices";
import { EMPTY_REGISTRANT, RegistrantFields, registrantOf, type RegistrantForm } from "./DomainPurchase";
import "./domainStage.css";

function useMoney() {
  const { locale } = useI18n();
  return (cents: number) => new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}
const goToPayment = (url: string | null) => {
  if (url?.startsWith("https://checkout.stripe.com/")) window.location.assign(url);
};
function Failure({ error }: { error: { message: string } | null }) {
  const { locale } = useI18n();
  return error ? <p className="text-sm text-danger" role="alert">{localizeIntegrationText(error.message, locale)}</p> : null;
}

/** Desglose antes de pagar: alta o traslado con IVA y renovación. */
export function Breakdown({ label, first, renewal }: { label: string; first: DomainAmount; renewal: DomainAmount }) {
  const { t } = useI18n();
  const money = useMoney();
  const row = (name: string, value: string, strong = false) => <div className={`flex justify-between gap-3 ${strong ? "border-t pt-1 font-semibold" : ""}`}><dt>{name}</dt><dd>{value}</dd></div>;
  return (
    <dl className="grid gap-1 rounded-md bg-muted/50 p-3 text-sm">
      {row(label, money(first.netCents))}
      {row(t("settingsDomains.services.vat"), money(first.vatCents))}
      {row(t("settingsDomains.services.total"), money(first.totalCents), true)}
      {row(t("settingsDomains.services.renewal"), `${money(renewal.totalCents)} · ${t("settingsDomains.services.vatIncluded")}`)}
    </dl>
  );
}

/** Condiciones de este servicio, tal como las compone el servidor: es el texto que se guarda al aceptar. */
export function Conditions({ terms }: { terms: DomainTerms }) {
  return (
    <section data-conditions={terms.version} className="space-y-2 rounded-md border bg-muted/30 p-3 text-xs [overflow-wrap:anywhere]">
      <h4 className="text-sm font-medium">{terms.title}</h4>
      <ul className="list-disc space-y-1 pl-4">{terms.lines.map((line) => <li key={line}>{line}</li>)}</ul>
      <p>{terms.general} {terms.links.map((l, i) => <span key={l.url}>{i > 0 && " · "}<a className="underline underline-offset-2" href={l.url} target="_blank" rel="noreferrer">{l.label}</a></span>)}</p>
    </section>
  );
}

/** Lo aceptado en un pedido: versión, momento y texto, tal como se guardó. */
export function Accepted({ acceptance }: { acceptance: DomainAcceptance }) {
  const { t, locale } = useI18n();
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">{t("settingsDomains.services.acceptedOn", { date: madridDateTime(acceptance.acceptedAt, locale === "de" ? "de" : "es"), version: acceptance.version })}</summary>
      <div className="mt-2 space-y-2">
        <Conditions terms={acceptance} />
        <p className="text-xs text-muted-foreground">{acceptance.accept}</p>
      </div>
    </details>
  );
}

/** Cuentas y almacenamiento del plan: la misma leyenda en el banner y antes de pagar. */
function useCapacity() {
  const { t } = useI18n();
  return t("settingsDomains.mail.capacity", { count: MAIL_PLAN.mailboxes, gb: MAIL_PLAN.spaceGb });
}

/** Qué se compra. */
export function MailIncludes() {
  const { t } = useI18n();
  const capacity = useCapacity();
  return (
    <section data-includes="mail" className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm [overflow-wrap:anywhere]">
      <h4 className="font-medium">{t("settingsDomains.mail.includes.title")}</h4>
      <p className="font-semibold">{capacity}</p>
      <ul className="list-disc space-y-1 pl-4">{["addresses", "access"].map((key) => <li key={key}>{t(`settingsDomains.mail.includes.${key}`)}</li>)}</ul>
    </section>
  );
}

/** Dominio elegido e importes, junto al botón de pago. */
export function MailSummary({ domain, first, renewal }: { domain: string; first: DomainAmount; renewal: DomainAmount }) {
  const { t } = useI18n();
  const money = useMoney();
  const row = (name: string, value: string) => <div className="flex flex-wrap justify-between gap-x-3"><dt className="text-muted-foreground">{name}</dt><dd className="min-w-0 font-semibold [overflow-wrap:anywhere]">{value}</dd></div>;
  return (
    <dl data-summary="mail" className="grid gap-1 rounded-md border p-3 text-sm">
      {row(t("settingsDomains.mail.domain"), domain)}
      {row(t("settingsDomains.services.first"), `${money(first.totalCents)} · ${t("settingsDomains.services.vatIncluded")}`)}
      {row(t("settingsDomains.services.renewal"), `${money(renewal.totalCents)} · ${t("settingsDomains.services.vatIncluded")}`)}
    </dl>
  );
}

function Confirm({ summary, terms, total, onPay, pending, error }: { summary?: ReactNode; terms: DomainTerms; total: number; onPay: () => void; pending: boolean; error: { message: string } | null }) {
  const { t } = useI18n();
  const money = useMoney();
  const [accepted, setAccepted] = useState(false);
  return (
    <div className="space-y-3">
      <Conditions terms={terms} />
      <label className="flex items-start gap-2 text-sm">
        <Checkbox checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} /> {terms.accept}
      </label>
      <Failure error={error} />
      {summary}
      <Button type="button" disabled={!accepted || pending} onClick={onPay}>
        {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("settingsDomains.services.pay", { total: money(total) })}
      </Button>
    </div>
  );
}

function useAfterBuy() {
  const utils = trpc.useUtils();
  return async (order: DomainServiceView) => {
    await utils.domains.services.invalidate();
    goToPayment(order.paymentUrl);
  };
}

function MailOffer({ state }: { state: DomainServicesState["mail"] }) {
  const { t } = useI18n();
  const [domain, setDomain] = useState(state.domains[0] ?? "");
  const { locale } = useI18n();
  const language = locale === "de" ? "de" : "es";
  const quote = trpc.domains.mailQuote.useMutation();
  const after = useAfterBuy();
  const buy = trpc.domains.mailBuy.useMutation({ onSuccess: async (o) => { await after(o); quote.reset(); } });
  // Una clave por oferta mostrada: reintentar el envío no crea otro pedido ni otro cargo
  const key = useRef(crypto.randomUUID());
  const q = quote.data;
  if (!state.domains.length) {
    return (
      <div className="space-y-3">
        <MailIncludes />
        <p className="text-sm text-muted-foreground">{t("settingsDomains.mail.needsDomain")}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <MailIncludes />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <div className="space-y-1.5 sm:flex-1">
          <Label htmlFor="correo-dominio" className="text-sm font-medium">{t("settingsDomains.mail.domain")}</Label>
          <select id="correo-dominio" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={domain} onChange={(e) => { setDomain(e.target.value); quote.reset(); key.current = crypto.randomUUID(); }}>
            {state.domains.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <Button type="button" variant="outline" disabled={quote.isPending || !domain} onClick={() => quote.mutate({ domain, locale: language })}>{t("settingsDomains.mail.see")}</Button>
      </div>
      <Failure error={quote.error} />
      {q && (
        <div className="space-y-3 rounded-md border p-3">
          {q.currentMx.length ? (
            <div className="text-sm">
              <p>{t("settingsDomains.mail.otherProvider")}</p>
              <ul className="mt-1 font-mono text-xs">{q.currentMx.map((m) => <li key={m.value}>{m.priority} {m.value}</li>)}</ul>
            </div>
          ) : (
            <p className="text-sm">{t("settingsDomains.mail.noProvider")}</p>
          )}
          <p className="text-sm text-muted-foreground">{t("settingsDomains.mail.webUntouched")}</p>
          <Breakdown label={t("settingsDomains.services.first")} first={q.first} renewal={q.renewal} />
          <Confirm summary={<MailSummary domain={q.domain} first={q.first} renewal={q.renewal} />} terms={q.terms} total={q.first.totalCents} pending={buy.isPending} error={buy.error} onPay={() => buy.mutate({ orderKey: key.current, domain: q.domain, expectedTotalCents: q.first.totalCents, acceptTerms: true, termsVersion: q.terms.version, locale: q.terms.locale })} />
        </div>
      )}
    </div>
  );
}

function TransferOffer() {
  const { t } = useI18n();
  const [domain, setDomain] = useState("");
  const [holder, setHolder] = useState(false);
  const [form, setForm] = useState<RegistrantForm>(EMPTY_REGISTRANT);
  const [problems, setProblems] = useState<string[]>([]);
  const { locale } = useI18n();
  const language = locale === "de" ? "de" : "es";
  const quote = trpc.domains.transferQuote.useMutation();
  const after = useAfterBuy();
  const buy = trpc.domains.transferBuy.useMutation({ onSuccess: async (o) => { await after(o); quote.reset(); } });
  const key = useRef(crypto.randomUUID());
  const q = quote.data;
  const pay = () => {
    if (!q) return;
    const parsed = registrantSchema.safeParse(registrantOf(form));
    const bad = parsed.success ? registrantProblems(parsed.data, q.tld as Parameters<typeof registrantProblems>[1]) : parsed.error.issues.map((i) => String(i.path[0]));
    setProblems(bad);
    if (bad.length || !parsed.success) return;
    buy.mutate({ orderKey: key.current, domain: q.domain, expectedTotalCents: q.first.totalCents, acceptTerms: true, termsVersion: q.terms.version, locale: q.terms.locale, registrant: parsed.data as Registrant });
  };
  return (
    <div className="space-y-3">
      <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); setHolder(false); key.current = crypto.randomUUID(); if (domain.trim()) quote.mutate({ domain: domain.trim(), locale: language }); }}>
        <div className="space-y-1.5 sm:flex-1">
          <Label htmlFor="traslado-dominio" className="text-sm font-medium">{t("settingsDomains.transfer.domain")}</Label>
          <Input id="traslado-dominio" value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="miempresa.es" autoComplete="off" spellCheck={false} />
        </div>
        <Button type="submit" variant="outline" disabled={quote.isPending || !domain.trim()}>{t("settingsDomains.transfer.see")}</Button>
      </form>
      <Failure error={quote.error} />
      {q && (
        <div className="space-y-3 rounded-md border p-3">
          <div className="text-sm">
            <p className="font-medium">{t("settingsDomains.transfer.requirements")}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>{t("settingsDomains.transfer.reqUnlock")}</li>
              <li>{t("settingsDomains.transfer.reqHolder")}</li>
              <li>{t(q.approval === "redes" ? "settingsDomains.transfer.reqRedes" : "settingsDomains.transfer.reqEmail")}</li>
              <li>{t("settingsDomains.transfer.reqTime")}</li>
              <li className="break-words">{t("settingsDomains.transfer.reqDns", { list: q.nameservers.join(", ") })}</li>
            </ul>
          </div>
          <Breakdown label={t("settingsDomains.transfer.price")} first={q.first} renewal={q.renewal} />
          {!holder ? (
            <Button type="button" onClick={() => setHolder(true)}>{t("settingsDomains.transfer.start")}</Button>
          ) : (
            <div className="space-y-3">
              <RegistrantFields form={form} set={(k, v) => setForm((f) => ({ ...f, [k]: v }))} problems={problems} tld={q.tld} legalForms={q.legalForms} />
              {problems.length > 0 && <p className="text-sm text-danger" role="alert">{t("settingsDomains.buy.review", { fields: Array.from(new Set(problems)).map((p) => t(`settingsDomains.buy.field.${p}`)).join(", ") })}</p>}
              <Confirm terms={q.terms} total={q.first.totalCents} pending={buy.isPending} error={buy.error} onPay={pay} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const mxLine = (list: MxRecord[], none: string) => (list.length ? list.map((m) => `${m.priority} ${m.value}`).join(" · ") : none);

function MailManage({ order }: { order: DomainServiceView }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const [confirmed, setConfirmed] = useState(false);
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const [weak, setWeak] = useState(false);
  const boxes = trpc.domains.mailboxes.useQuery({ id: order.id }, { retry: false, refetchOnWindowFocus: false });
  const dns = trpc.domains.mailDns.useMutation({ onSuccess: () => utils.domains.services.invalidate() });
  const create = trpc.domains.createMailbox.useMutation({ onSuccess: async () => { setAccount(""); setPassword(""); await utils.domains.mailboxes.invalidate(); } });
  const plan = order.dns;
  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      {plan && (
        <div className="space-y-2">
          <p className="font-medium">{t("settingsDomains.mail.dnsTitle")}</p>
          {plan.state === "none" ? (
            <p className="text-muted-foreground">{t("settingsDomains.mail.dnsPending")}</p>
          ) : (
            <>
              <p className="break-words">{t("settingsDomains.mail.dnsCurrent")}: <span className="font-mono text-xs">{mxLine(plan.current, t("settingsDomains.mail.dnsNone"))}</span></p>
              <p className="break-words">{t("settingsDomains.mail.dnsNext")}: <span className="font-mono text-xs">{mxLine(plan.next, t("settingsDomains.mail.dnsNone"))}</span></p>
              <p className="text-muted-foreground">{t(plan.state === "applied" ? "settingsDomains.mail.dnsApplied" : plan.state === "manual" ? "settingsDomains.mail.dnsManual" : "settingsDomains.mail.webUntouched")}</p>
              {plan.state === "pending_confirmation" && (
                <>
                  <label className="flex items-start gap-2">
                    <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} /> {t("settingsDomains.mail.dnsConfirm", { domain: order.domain })}
                  </label>
                  <Button type="button" size="sm" disabled={!confirmed || dns.isPending} onClick={() => dns.mutate({ id: order.id, confirm: true, records: plan.next })}>{t("settingsDomains.mail.dnsApply")}</Button>
                </>
              )}
            </>
          )}
          <Failure error={dns.error} />
        </div>
      )}
      <p className="font-medium">{t("settingsDomains.mail.boxes", { used: boxes.data?.mailboxes.length ?? "–", limit: boxes.data?.limit ?? MAIL_PLAN.mailboxes })}</p>
      <Failure error={boxes.error} />
      <ul className="font-mono text-xs">{(boxes.data?.mailboxes ?? []).map((m) => <li key={m.account} className="break-all">{m.account}@{order.domain}</li>)}</ul>
      <form
        className="flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          const bad = mailboxPasswordProblem(password, account.trim().toLowerCase()) !== null;
          setWeak(bad);
          if (!bad && account.trim()) create.mutate({ id: order.id, account: account.trim(), password });
        }}
      >
        <div className="space-y-1.5 sm:flex-1">
          <Label htmlFor={`buzon-${order.id}`}>{t("settingsDomains.mail.account")}</Label>
          <Input {...serviceFieldProps(`buzon-${order.id}`)} value={account} onChange={(e) => setAccount(e.target.value)} spellCheck={false} />
        </div>
        <div className="space-y-1.5 sm:flex-1">
          <Label htmlFor={`clave-${order.id}`}>{t("settingsDomains.mail.password")}</Label>
          <Input type="password" {...serviceSecretProps(`clave-${order.id}`)} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <Button type="submit" disabled={create.isPending || !account.trim() || !password}>{t("settingsDomains.mail.create")}</Button>
      </form>
      <p className="text-xs text-muted-foreground">{t("settingsDomains.mail.passwordHelp")}</p>
      {weak && <p className="text-danger" role="alert">{t("settingsDomains.mail.passwordInvalid")}</p>}
      {create.isSuccess && <p className="text-success">{t("settingsDomains.mail.created")}</p>}
      <Failure error={create.error} />
    </div>
  );
}

/** Caducidad del correo y, desde 30 días antes, el pago de su renovación. */
export function MailRenewalBlock({ order }: { order: DomainServiceView }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const utils = trpc.useUtils();
  const act = trpc.domains.mailRenewal.useMutation({ onSuccess: async (r) => { await utils.domains.services.invalidate(); goToPayment(r.paymentUrl); } });
  const r = order.due;
  const language = locale === "de" ? "de" : "es";
  if (!order.expiresAt) return null;
  const state = !r ? null : r.contactSupport ? "closed" : r.status;
  return (
    <div className="space-y-2 border-t pt-2 text-sm">
      <p className="text-muted-foreground">{t("settingsDomains.mail.expires", { date: new Date(order.expiresAt).toLocaleDateString(locale === "de" ? "de-DE" : "es-ES") })}</p>
      {r && state && <p className={state === "renewed" ? "text-success" : "text-warning"}>{t(`settingsDomains.mail.renewalStatus.${state}`, { date: madridDateTime(r.deadline, language) })}</p>}
      <div className="flex flex-wrap gap-2">
        {r?.canPay && <Button size="sm" disabled={act.isPending} onClick={() => act.mutate({ id: order.id, action: "pay", expectedTotalCents: r.amount.totalCents })}>{t("settingsDomains.mail.payRenewal", { total: money(r.amount.totalCents) })}</Button>}
        {r?.contactSupport && <Button size="sm" variant="outline" asChild><a href="/admin/soporte">{t("settingsDomains.buy.contactSupport")}</a></Button>}
        {r?.status === "awaiting_payment" && r.canPay && order.simulated && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: order.id, action: "simulate-payment" })}>{t("settingsDomains.services.simulatePay")}</Button>}
        {r && (r.status === "paid" || r.status === "renewing") && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: order.id, action: "refresh" })}>{t("settingsDomains.services.refresh")}</Button>}
      </div>
      <Failure error={act.error} />
    </div>
  );
}

export function ServiceOrder({ order }: { order: DomainServiceView }) {
  const { t } = useI18n();
  const money = useMoney();
  const utils = trpc.useUtils();
  const [code, setCode] = useState("");
  const action = trpc.domains.serviceAction.useMutation({ onSuccess: () => utils.domains.services.invalidate() });
  const authcode = trpc.domains.transferAuthcode.useMutation({ onSuccess: async () => { setCode(""); await utils.domains.services.invalidate(); } });
  const run = (a: "refresh" | "cancel" | "simulate-payment") => action.mutate({ id: order.id, action: a });
  const open = order.status === "awaiting_payment" || order.status === "submitting" || order.status === "in_progress" || order.status === "review";
  const needsCode = order.status === "in_progress" && !!order.transferState && TRANSFER_NEEDS_CODE.has(order.transferState);
  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="break-all font-mono text-sm">{order.domain}</span>
        <span className="rounded-full border px-2.5 py-0.5 text-xs font-medium">{t(`settingsDomains.services.status.${order.status}`)}</span>
        <span className="ml-auto text-sm">{money(order.amount.totalCents)}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t(`settingsDomains.services.help.${order.status}`)}</p>
      {order.kind === "transfer" && order.transferState && <p className="text-sm">{t(`settingsDomains.transfer.state.${order.transferState}`)}</p>}
      {order.kind === "transfer" && order.transferState === "WAIT_APROB" && <p className="text-sm text-warning">{t(order.domain.endsWith(".es") ? "settingsDomains.transfer.redesGuide" : "settingsDomains.transfer.emailGuide")}</p>}
      {needsCode && (
        <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); if (code.trim()) authcode.mutate({ id: order.id, code: code.trim() }); }}>
          <div className="space-y-1.5 sm:flex-1">
            <Label htmlFor={`codigo-${order.id}`}>{t("settingsDomains.transfer.code")}</Label>
            <Input type="password" {...serviceSecretProps(`codigo-${order.id}`)} value={code} onChange={(e) => setCode(e.target.value)} />
            <p className="text-xs text-muted-foreground">{t(order.transferState === "KO_AUTH" ? "settingsDomains.transfer.codeWrong" : "settingsDomains.transfer.codeHelp")}</p>
          </div>
          <Button type="submit" disabled={authcode.isPending || !code.trim()}>{t("settingsDomains.transfer.sendCode")}</Button>
        </form>
      )}
      {order.kind === "transfer" && order.status === "active" && <p className="text-sm text-success">{t("settingsDomains.transfer.activeRenewal")}</p>}
      <div className="flex flex-wrap gap-2">
        {order.status === "awaiting_payment" && order.paymentUrl && <Button size="sm" onClick={() => goToPayment(order.paymentUrl)}>{t("settingsDomains.services.goPay")}</Button>}
        {order.status === "awaiting_payment" && order.simulated && <Button size="sm" disabled={action.isPending} onClick={() => run("simulate-payment")}>{t("settingsDomains.services.simulatePay")}</Button>}
        {open && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => run("refresh")}>{t("settingsDomains.services.refresh")}</Button>}
        {order.status === "awaiting_payment" && <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => run("cancel")}>{t("settingsDomains.services.cancel")}</Button>}
      </div>
      <Failure error={action.error ?? authcode.error} />
      {order.acceptance && <Accepted acceptance={order.acceptance} />}
      {order.kind === "mail" && order.status === "active" && <MailRenewalBlock order={order} />}
      {order.kind === "mail" && order.status === "active" && <MailManage order={order} />}
    </li>
  );
}

type Kind = "mail" | "transfer";

const samePrice = (p: { first: DomainAmount; renewal: DomainAmount }) => p.first.totalCents === p.renewal.totalCents;

/** Cifra principal y letra pequeña del correo, con los importes del catálogo. */
function MailPrice({ price }: { price: NonNullable<DomainServicesState["mail"]["price"]> }) {
  const { t } = useI18n();
  const money = useMoney();
  return (
    <div>
      <p className="flex flex-wrap items-baseline gap-x-2 text-white">
        <span className="whitespace-nowrap text-4xl font-extrabold tabular-nums">{money(price.first.totalCents)}</span>
        <span className="text-base font-semibold text-white/90">{t(samePrice(price) ? "settingsDomains.mail.perYear" : "settingsDomains.mail.firstYear")}</span>
      </p>
      <p className="mt-1 text-sm text-white/75">{t("settingsDomains.mail.vatRenewal", { renewal: money(price.renewal.totalCents) })}</p>
    </div>
  );
}

/** «Desde» (el menor del catálogo) y las extensiones en 2 × 2. */
function TransferPrice({ prices }: { prices: DomainServicesState["transfer"]["prices"] }) {
  const { t } = useI18n();
  const money = useMoney();
  if (!prices.length) return null;
  const common = prices.every(samePrice);
  return (
    <div className="space-y-3">
      <p className="text-4xl font-extrabold tabular-nums text-white">{t("settingsDomains.transfer.from", { price: money(Math.min(...prices.map((p) => p.first.totalCents))) })}</p>
      <ul className="grid grid-cols-2 gap-2">
        {prices.map((p) => (
          <li key={p.tld} className="dom-service-cell min-w-0 rounded-lg px-3 py-2 text-white">
            <p className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-semibold text-white/85">.{p.tld}</span>
              <span className="whitespace-nowrap font-bold tabular-nums">{money(p.first.totalCents)}</span>
            </p>
            {!common && <p className="text-xs text-white/75">{t("settingsDomains.transfer.renews", { renewal: money(p.renewal.totalCents) })}</p>}
          </li>
        ))}
      </ul>
      <p className="text-sm text-white/75">{t(common ? "settingsDomains.transfer.commonLine" : "settingsDomains.transfer.differLine")}</p>
    </div>
  );
}

/** Banner de cada servicio, con la estética de las tarifas por extensión. */
function ServiceBanner({ kind, data, expanded, onHire }: { kind: Kind; data: DomainServicesState; expanded: boolean; onHire: () => void }) {
  const { t } = useI18n();
  const capacity = useCapacity();
  const open = data[kind].enabled;
  const hasOrders = data.orders.some((o) => o.kind === kind);
  return (
    <article data-service={kind} aria-labelledby={`dom-servicio-${kind}`} className="dom-service flex min-w-0 flex-col gap-4 rounded-2xl border p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className="dom-service-icon relative inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-white">
          {kind === "mail" ? <Mail className="h-6 w-6" /> : <><Globe className="h-6 w-6" /><ArrowUpRight className="dom-service-arrow absolute right-1 top-1 h-4 w-4 rounded-full" /></>}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id={`dom-servicio-${kind}`} className="text-xl font-extrabold tracking-tight text-white">{t(`settingsDomains.${kind}.title`)}</h3>
            {!open && !hasOrders && <Badge variant="secondary">{t("settingsDomains.services.comingSoon")}</Badge>}
          </div>
          <p className="text-sm text-white/90">{t(`settingsDomains.${kind}.help`)}</p>
        </div>
      </div>
      {kind === "mail" && (
        <div className="space-y-0.5 text-sm text-white">
          <p className="font-semibold">{capacity}</p>
          <p className="text-white/90">{t("settingsDomains.mail.highlights")}</p>
        </div>
      )}
      {open && (kind === "mail" ? data.mail.price && <MailPrice price={data.mail.price} /> : <TransferPrice prices={data.transfer.prices} />)}
      {open && data[kind].simulated && <p className="text-sm text-white" role="note">{t("settingsDomains.services.simulated")}</p>}
      {open && (
        <Button type="button" className="dom-buy mt-auto h-12 w-full rounded-xl px-6 text-base font-bold sm:w-auto sm:self-start" aria-expanded={expanded} aria-controls={`dom-contratar-${kind}`} onClick={onHire}>
          {t(`settingsDomains.${kind}.hire`)} <ArrowRight aria-hidden="true" className="ml-2 h-4 w-4" />
        </Button>
      )}
    </article>
  );
}

export function ServiceCards({ data }: { data: DomainServicesState }) {
  const { t } = useI18n();
  const [opened, setOpened] = useState<Partial<Record<Kind, boolean>>>({});
  const hire = (kind: Kind) => {
    setOpened((v) => ({ ...v, [kind]: true }));
    requestAnimationFrame(() => document.getElementById(`dom-contratar-${kind}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };
  const kinds = ["mail", "transfer"] as const;
  return (
    <div className="space-y-4">
      <div className="grid items-stretch gap-4 md:grid-cols-2">
        {kinds.map((kind) => <ServiceBanner key={kind} kind={kind} data={data} expanded={!!opened[kind]} onHire={() => hire(kind)} />)}
      </div>
      {/* Pedidos y formulario, debajo y a todo el ancho: los banners no cambian de altura */}
      {kinds.map((kind) => {
        const orders = data.orders.filter((o) => o.kind === kind);
        const offer = data[kind].enabled && opened[kind];
        if (!orders.length && !offer) return null;
        return (
          <Card key={kind} id={`dom-contratar-${kind}`} className="min-w-0 scroll-mt-4">
            <CardHeader>
              <CardTitle className="text-base">{t(`settingsDomains.${kind}.title`)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {orders.length > 0 && <ul className="space-y-3">{orders.map((o) => <ServiceOrder key={o.id} order={o} />)}</ul>}
              {offer && (kind === "mail" ? <MailOffer state={data.mail} /> : <TransferOffer />)}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export default function DomainServices() {
  const services = trpc.domains.services.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => (q.state.data?.orders.some((o) => o.status === "submitting" || (o.status === "awaiting_payment" && !!o.paymentUrl)) ? 15_000 : false),
  });
  return services.data ? <ServiceCards data={services.data} /> : null;
}

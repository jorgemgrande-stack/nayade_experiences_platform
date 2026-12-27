/**
 * Comprar un dominio libre desde «Mi dominio»: precio → datos del titular → pago → estado (domains.quote, domains.buy,
 * domains.orders). El precio, el cobro y el alta los decide el plano de control; aquí solo se piden y se muestran.
 */
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeIntegrationText } from "@shared/i18n/integrationsDe";
import { madridDateTime, registrantProblems, registrantSchema, type DomainOrderStatus, type DomainOrderView, type DomainQuote, type Registrant } from "@shared/domainOrders";
import { randomId } from "@shared/randomId";

const EMPTY = { holderType: "person", firstName: "", lastName: "", organizationName: "", legalForm: "", idNumber: "", contactIdNumber: "", email: "", phone: "+34 ", address: "", city: "", province: "", postalCode: "", country: "ES", spainLink: false };
type Form = typeof EMPTY;
type TextField = Exclude<keyof Form, "spainLink" | "holderType" | "legalForm">;

export function registrantOf(f: Form): Record<string, unknown> {
  const company = f.holderType === "company";
  const optional = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    holderType: f.holderType,
    firstName: f.firstName,
    lastName: f.lastName,
    organizationName: company ? optional(f.organizationName) : undefined,
    legalForm: company && f.legalForm ? Number(f.legalForm) : undefined,
    idNumber: optional(f.idNumber),
    contactIdNumber: company ? optional(f.contactIdNumber) : undefined,
    email: f.email,
    phone: f.phone,
    address: f.address,
    city: f.city,
    province: f.province,
    postalCode: f.postalCode,
    country: f.country,
    spainLink: f.country.trim().toUpperCase() !== "ES" ? f.spainLink : undefined,
  };
}

function useMoney() {
  const { locale } = useI18n();
  return (cents: number) => new Intl.NumberFormat(locale === "de" ? "de-DE" : "es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}

/** Solo se sale hacia la página de pago de Stripe. */
const goToPayment = (url: string | null) => {
  if (url?.startsWith("https://checkout.stripe.com/")) window.location.assign(url);
};

export const EMPTY_REGISTRANT = EMPTY;
export type RegistrantForm = Form;

/** Datos del titular y de la persona de contacto: los comparten la compra y el traslado. */
export function RegistrantFields({ form, set, problems, tld, legalForms }: { form: Form; set: (k: keyof Form, v: string | boolean) => void; problems: string[]; tld: string; legalForms: Array<{ id: number; name: string }> }) {
  const { t } = useI18n();
  const company = form.holderType === "company";
  const field = (k: TextField, extra: { type?: string; autoComplete?: string; wide?: boolean } = {}) => (
    <div className={cn("space-y-1.5", extra.wide && "sm:col-span-2")}>
      <Label htmlFor={`titular-${k}`} className="text-sm font-medium">{t(`settingsDomains.buy.field.${k}`)}</Label>
      <Input id={`titular-${k}`} type={extra.type ?? "text"} autoComplete={extra.autoComplete ?? "off"} value={form[k]} aria-invalid={problems.includes(k)} onChange={(e) => set(k, e.target.value)} />
    </div>
  );
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t("settingsDomains.buy.holder")}</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        {(["person", "company"] as const).map((type) => (
          <label key={type} className="flex items-center gap-2">
            <input type="radio" name="titular-tipo" checked={form.holderType === type} onChange={() => set("holderType", type)} />
            {t(`settingsDomains.buy.${type}`)}
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {company && field("organizationName", { autoComplete: "organization", wide: true })}
        {company && (
          <div className="space-y-1.5">
            <Label htmlFor="titular-forma" className="text-sm font-medium">{t("settingsDomains.buy.field.legalForm")}</Label>
            <select id="titular-forma" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.legalForm} aria-invalid={problems.includes("legalForm")} onChange={(e) => set("legalForm", e.target.value)}>
              <option value="">{t("settingsDomains.buy.choose")}</option>
              {legalForms.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </div>
        )}
        {field("idNumber")}
        {field("firstName", { autoComplete: "given-name" })}
        {field("lastName", { autoComplete: "family-name" })}
        {company && field("contactIdNumber")}
        {field("email", { type: "email", autoComplete: "email" })}
        {field("phone", { type: "tel", autoComplete: "tel" })}
        {field("address", { autoComplete: "street-address", wide: true })}
        {field("postalCode", { autoComplete: "postal-code" })}
        {field("city", { autoComplete: "address-level2" })}
        {field("province", { autoComplete: "address-level1" })}
        {field("country", { autoComplete: "country" })}
      </div>
      {tld === "es" && form.country.trim().toUpperCase() !== "ES" && (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={form.spainLink} onCheckedChange={(v) => set("spainLink", v === true)} /> {t("settingsDomains.buy.spainLink")}
        </label>
      )}
    </fieldset>
  );
}

export function DomainBuy({ domain, onClose }: { domain: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const utils = trpc.useUtils();
  const quote = trpc.domains.quote.useMutation();
  const buy = trpc.domains.buy.useMutation({
    onSuccess: async (order) => {
      await utils.domains.orders.invalidate();
      goToPayment(order.paymentUrl);
      onClose();
    },
    // El precio o la disponibilidad pueden haber cambiado: se vuelve a consultar
    onError: () => quote.mutate({ domain }),
  });
  const [form, setForm] = useState<Form>(EMPTY);
  const [accepted, setAccepted] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  // Una clave por intento de compra: reintentar el envío no crea otro pedido ni otro cargo
  const orderKey = useRef(randomId());
  useEffect(() => {
    quote.mutate({ domain });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain]);

  const q: DomainQuote | undefined = quote.data;
  const set = (k: keyof Form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const submit = () => {
    if (!q) return;
    const parsed = registrantSchema.safeParse(registrantOf(form));
    const bad = parsed.success ? registrantProblems(parsed.data, q.tld) : parsed.error.issues.map((i) => String(i.path[0]));
    setProblems(bad);
    if (bad.length || !parsed.success || !accepted) return;
    buy.mutate({ orderKey: orderKey.current, domain: q.domain, expectedTotalCents: q.firstYear.totalCents, registrant: parsed.data as Registrant, acceptTerms: true });
  };

  return (
    <div className="space-y-4 rounded-md border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="break-all text-sm font-semibold">{t("settingsDomains.buy.heading", { domain })}</h3>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>{t("settingsDomains.buy.close")}</Button>
      </div>
      {quote.isPending && !q && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {t("settingsDomains.loading")}</p>}
      {quote.error && <p className="text-sm text-danger" role="alert">{localizeIntegrationText(quote.error.message, locale)}</p>}
      {q && !quote.error && (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <p className="text-sm text-muted-foreground">{t("settingsDomains.buy.renewalTerms")}</p>
          {q.simulated && <p className="rounded-md bg-warning/10 p-3 text-sm text-warning" role="note">{t("settingsDomains.buy.simulated")}</p>}
          <dl className="grid gap-1 rounded-md bg-muted/50 p-3 text-sm">
            <div className="flex justify-between gap-3"><dt>{t("settingsDomains.buy.firstYear")}</dt><dd>{money(q.firstYear.netCents)}</dd></div>
            <div className="flex justify-between gap-3"><dt>{t("settingsDomains.buy.vat")}</dt><dd>{money(q.firstYear.vatCents)}</dd></div>
            <div className="flex justify-between gap-3 border-t pt-1 font-semibold"><dt>{t("settingsDomains.buy.total")}</dt><dd>{money(q.firstYear.totalCents)}</dd></div>
            <div className="flex justify-between gap-3 text-muted-foreground"><dt>{t("settingsDomains.buy.renewal")}</dt><dd>{t("settingsDomains.buy.renewalValue", { net: money(q.renewal.netCents), total: money(q.renewal.totalCents) })}</dd></div>
          </dl>
          <RegistrantFields form={form} set={set} problems={problems} tld={q.tld} legalForms={q.legalForms} />
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={accepted} onCheckedChange={(v) => setAccepted(v === true)} /> {t("settingsDomains.buy.accept", { domain: q.domain, total: money(q.firstYear.totalCents) })}
          </label>
          {problems.length > 0 && <p className="text-sm text-danger" role="alert">{t("settingsDomains.buy.review", { fields: Array.from(new Set(problems)).map((p) => t(`settingsDomains.buy.field.${p}`)).join(", ") })}</p>}
          {buy.error && <p className="text-sm text-danger" role="alert">{localizeIntegrationText(buy.error.message, locale)}</p>}
          <Button type="submit" disabled={!accepted || buy.isPending}>
            {buy.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("settingsDomains.buy.pay", { total: money(q.firstYear.totalCents) })}
          </Button>
        </form>
      )}
    </div>
  );
}

const TONE: Record<DomainOrderStatus, string> = {
  awaiting_payment: "bg-warning/10 text-warning",
  registering: "bg-warning/10 text-warning",
  review: "bg-warning/10 text-warning",
  registered: "bg-success/10 text-success",
  refund_required: "bg-danger/10 text-danger",
  refunded: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

const OPEN: ReadonlySet<DomainOrderStatus> = new Set<DomainOrderStatus>(["awaiting_payment", "registering", "review"]);

/** Caducidad del dominio registrado y, desde 30 días antes, el pago de su renovación. */
function Renewal({ order, supportEmail }: { order: DomainOrderView; supportEmail: string | null }) {
  const { t, locale } = useI18n();
  const money = useMoney();
  const utils = trpc.useUtils();
  const done = { onSuccess: () => utils.domains.orders.invalidate() };
  const pay = trpc.domains.payRenewal.useMutation({ onSuccess: async (r) => { await utils.domains.orders.invalidate(); goToPayment(r.paymentUrl); } });
  const simulate = trpc.domains.simulateRenewalPayment.useMutation(done);
  const date = (ms: number) => new Date(ms).toLocaleDateString(locale === "de" ? "de-DE" : "es-ES");
  const r = order.due;
  const language = locale === "de" ? "de" : "es";
  const state = !r ? null : r.late ? "late" : r.contactSupport ? "closed" : r.status;
  const subject = encodeURIComponent(t("settingsDomains.buy.supportSubject", { domain: order.domain }));
  const error = pay.error ?? simulate.error;
  if (order.status !== "registered" || !order.expiresAt) return null;
  return (
    <div className="space-y-2 border-t pt-2 text-sm">
      <p className="text-muted-foreground">{t("settingsDomains.buy.expires", { date: date(order.expiresAt) })}</p>
      {r?.status === "paid" && <span className="inline-block rounded-full bg-warning/10 px-2.5 py-0.5 text-xs font-medium text-warning">{t("settingsDomains.buy.pendingRenewal")}</span>}
      {r && state && <p className={cn(state === "lapsed" || state === "closed" || state === "late" ? "text-danger" : "text-warning")}>{t(`settingsDomains.buy.renewalStatus.${state}`, { date: madridDateTime(r.deadline, language) })}</p>}
      <div className="flex flex-wrap gap-2">
        {r?.canPay && <Button size="sm" disabled={pay.isPending} onClick={() => pay.mutate({ id: order.id, expectedTotalCents: r.amount.totalCents })}>{t("settingsDomains.buy.payRenewal", { total: money(r.amount.totalCents) })}</Button>}
        {r?.contactSupport && (
          <Button size="sm" variant="outline" asChild>
            <a href={supportEmail ? `mailto:${supportEmail}?subject=${subject}` : "/admin/soporte"}>{t("settingsDomains.buy.contactSupport")}</a>
          </Button>
        )}
        {r?.status === "awaiting_payment" && r.canPay && order.simulated && <Button size="sm" variant="outline" disabled={simulate.isPending} onClick={() => simulate.mutate({ id: order.id })}>{t("settingsDomains.buy.simulatePay")}</Button>}
      </div>
      {error && <p className="text-danger" role="alert">{localizeIntegrationText(error.message, locale)}</p>}
    </div>
  );
}

function OrderRow({ order, supportEmail }: { order: DomainOrderView; supportEmail: string | null }) {
  // «Conectado» solo cuando la web responde por HTTPS (lo decide el plano de control)
  const connections = trpc.domains.status.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const mine = connections.data?.available ? connections.data.overview.domains.filter((x) => x.stage !== "disconnected" && (x.domain === order.domain || x.domain.endsWith(`.${order.domain}`))) : [];
  // Activo = el plano de control ya la ha visto responder por HTTPS. Se prefiere www
  const live = mine.filter((x) => x.stage === "active");
  const site = (live.find((x) => x.domain === `www.${order.domain}`) ?? live[0])?.domain ?? null;
  const web = site ? "connected" : mine.length ? "connecting" : "pending";
  const { t, locale } = useI18n();
  const money = useMoney();
  const utils = trpc.useUtils();
  const done = { onSuccess: () => utils.domains.orders.invalidate() };
  const refresh = trpc.domains.refreshOrder.useMutation(done);
  const cancel = trpc.domains.cancelOrder.useMutation(done);
  const simulate = trpc.domains.simulatePayment.useMutation(done);
  const connect = trpc.domains.add.useMutation({ onSuccess: () => utils.domains.status.invalidate() });
  const busy = refresh.isPending || cancel.isPending || simulate.isPending || connect.isPending;
  const error = refresh.error ?? cancel.error ?? simulate.error ?? connect.error;
  return (
    <li className="space-y-2 rounded-md border p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="break-all font-mono text-sm">{order.domain}</span>
        <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", TONE[order.status])}>{t(`settingsDomains.buy.status.${order.status}`)}</span>
        {order.simulated && <span className="rounded-full border px-2.5 py-0.5 text-xs">{t("settingsDomains.buy.simulatedBadge")}</span>}
        <span className="ml-auto text-sm">{money(order.amount.totalCents)}</span>
      </div>
      <p className="break-words text-sm text-muted-foreground">{t("settingsDomains.buy.holderLine", { holder: order.holder, email: order.holderEmail })}</p>
      <p className="text-sm text-muted-foreground">{t(order.status === "awaiting_payment" && order.paymentReceived ? "settingsDomains.buy.paidWaiting" : `settingsDomains.buy.help.${order.status}`)}</p>
      {/* Pago, registro y web: tres estados que avanzan por separado */}
      <dl className="grid gap-1 rounded-md bg-muted/50 p-2 text-xs sm:grid-cols-3">
        <div><dt className="text-muted-foreground">{t("settingsDomains.buy.stepPayment")}</dt><dd className="font-medium">{t(`settingsDomains.buy.payment.${order.status === "refunded" ? "refunded" : order.status === "refund_required" ? "refund" : order.paymentReceived ? "received" : order.status === "cancelled" ? "none" : "pending"}`)}</dd></div>
        <div><dt className="text-muted-foreground">{t("settingsDomains.buy.stepRegistration")}</dt><dd className="font-medium">{t(`settingsDomains.buy.registration.${order.status === "registered" ? "done" : order.status === "review" ? "review" : order.status === "registering" ? "sending" : order.status === "awaiting_payment" ? "waiting" : "none"}`)}</dd></div>
        <div><dt className="text-muted-foreground">{t("settingsDomains.buy.stepWeb")}</dt><dd className="font-medium">{t(`settingsDomains.buy.web.${web}`)}</dd></div>
      </dl>
      <div className="flex flex-wrap gap-2">
        {order.status === "awaiting_payment" && order.paymentUrl && <Button size="sm" onClick={() => goToPayment(order.paymentUrl)}>{t("settingsDomains.buy.goPay")}</Button>}
        {order.status === "awaiting_payment" && order.simulated && <Button size="sm" disabled={busy} onClick={() => simulate.mutate({ id: order.id })}>{t("settingsDomains.buy.simulatePay")}</Button>}
        {OPEN.has(order.status) && <Button size="sm" variant="outline" disabled={busy} onClick={() => refresh.mutate({ id: order.id })}>{t("settingsDomains.buy.refresh")}</Button>}
        {order.status === "awaiting_payment" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => cancel.mutate({ id: order.id })}>{t("settingsDomains.buy.cancel")}</Button>}
        {/* Un registro simulado no existe: la opción se ve, pero no conecta nada */}
        {order.status === "registered" && site && !order.simulated && (
          <Button size="sm" asChild>
            <a href={`https://${site}`} target="_blank" rel="noopener noreferrer">{t("settingsDomains.buy.openWeb")}</a>
          </Button>
        )}
        {order.status === "registered" && !site && !connections.isLoading && !connect.isSuccess && <Button size="sm" className="h-auto min-w-0 max-w-full shrink whitespace-normal py-1.5 text-left [overflow-wrap:anywhere]" disabled={busy || order.simulated} onClick={() => connect.mutate({ domain: `www.${order.domain}` })}>{t("settingsDomains.buy.connect", { domain: `www.${order.domain}` })}</Button>}
        {!site && connect.isSuccess && <span className="text-sm text-success">{t("settingsDomains.buy.connected")}</span>}
      </div>
      {order.status === "registered" && order.simulated && <p className="text-sm text-muted-foreground">{t("settingsDomains.buy.connectSimulated")}</p>}
      {error && <p className="text-sm text-danger" role="alert">{localizeIntegrationText(error.message, locale)}</p>}
      <Renewal order={order} supportEmail={supportEmail} />
    </li>
  );
}

export function DomainOrdersCard() {
  const { t } = useI18n();
  const orders = trpc.domains.orders.useQuery(undefined, {
    retry: false,
    // Mientras haya algo en curso se vuelve a mirar (la vuelta del pago llega antes que la confirmación)
    refetchInterval: (q) => (q.state.data?.orders.some((o) => o.status === "registering" || (o.status === "awaiting_payment" && !!o.paymentUrl)) ? 15_000 : false),
  });
  // Los dominios ya registrados se ven (y se renuevan) aunque las altas estén cerradas
  if (!orders.data?.orders.length) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t("settingsDomains.buy.ordersTitle")}</CardTitle>
        <CardDescription>{t("settingsDomains.buy.ordersHelp")}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">{orders.data.orders.map((o) => <OrderRow key={o.id} order={o} supportEmail={orders.data.supportEmail ?? null} />)}</ul>
      </CardContent>
    </Card>
  );
}

/**
 * Gestión del correo contratado (Configuración › Dominio propio): «Buzones» como vista principal, con acciones por
 * cuenta, y «Configuración del dominio» para lo que comparten todos. Cada control lanza una operación real del catálogo
 * (shared/mailAdmin.ts); lo que el proveedor no ofrece en este plan se dice y no muestra controles.
 */
import { createContext, useContext, useState, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { serviceFieldProps, serviceSecretProps } from "@/lib/credentialFields";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeIntegrationText } from "@shared/i18n/integrationsDe";
import { madridDateTime } from "@shared/domainOrders";
import { mailboxPasswordProblem, type DomainServiceView } from "@shared/domainServices";
import {
  FILE_FILTER_ACTIONS, FILTER_ACTIONS, FILTER_FIELDS, MAIL_CLIENT, RETENTION_AGES, RETENTION_SCOPES, RETENTION_SIZES, SPAM_ACTIONS, SPAM_FILTER_ACTIONS,
  type MailBackupsView, type MailboxRow, type MailBoxesView, type MailBoxView, type MailDomainView, type MailEvent, type MailImportsView, type MailOpId, type MailProtectionView, type MailView, type Part,
} from "@shared/mailAdmin";

type Run = (op: MailOpId, params?: Record<string, unknown>, destructive?: { target: string; title: string; warning: string }) => void;
interface Ctx { id: number; domain: string; run: Run; busy: boolean }
const MailContext = createContext<Ctx | null>(null);
const useMail = () => useContext(MailContext)!;

const split = (v: string) => v.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
/** `datetime-local` → formato del proveedor. */
const providerDate = (v: string) => (v ? `${v.replace("T", " ")}:00`.slice(0, 19) : undefined);

function useTx() {
  const { t, locale } = useI18n();
  return { m: (key: string, params?: Record<string, string | number>) => t(`settingsDomains.mailAdmin.${key}` as never, params as never) as unknown as string, locale };
}

function useView<T>(view: MailView, extra: { account?: string; date?: string } = {}, enabled = true) {
  const { id } = useMail();
  return trpc.domains.mailView.useQuery({ id, view, ...extra }, { enabled, retry: false, refetchOnWindowFocus: false });
}

function Problem({ error }: { error: { message: string } | null | undefined }) {
  const { locale } = useTx();
  return error ? <p role="alert" className="text-sm text-danger">{localizeIntegrationText(error.message, locale)}</p> : null;
}

/** Una parte de una lectura: con controles solo si el proveedor la ofrece. */
function Available<T>({ part, children }: { part: Part<T> | undefined; children: (value: T) => ReactNode }) {
  const { m } = useTx();
  if (!part) return <p className="text-sm text-muted-foreground">{m("loading")}</p>;
  if (part.ok) return <>{children(part.value)}</>;
  return <p role="note" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">{part.reason === "rejected" ? m("notInPlan", { code: part.code ?? 0 }) : m("unreadable")}</p>;
}

function Block({ title, domainWide, help, children }: { title: string; domainWide?: boolean; help?: string; children: ReactNode }) {
  const { m } = useTx();
  return (
    <section className="space-y-2 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h5 className="font-medium">{title}</h5>
        {domainWide && <Badge variant="outline">{m("wholeDomain")}</Badge>}
      </div>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      {children}
    </section>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1 sm:flex-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
function Select({ id, value, onChange, options, label }: { id: string; value: string; onChange: (v: string) => void; options: readonly string[]; label: (o: string) => string }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
      {options.map((o) => <option key={o} value={o}>{label(o)}</option>)}
    </select>
  );
}
const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-col gap-2 sm:flex-row sm:items-end">{children}</div>;

// ─── Conexión desde un programa de correo ─────────────────────────────────────

function Connection({ address }: { address: string }) {
  const { m } = useTx();
  const q = useView<MailDomainView>("domain");
  return (
    <div className="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm">
      <p className="font-medium">{m("connectionTitle")}</p>
      <Available part={(q.data as MailDomainView | undefined)?.server}>
        {(s) => (
          <dl className="grid gap-x-4 gap-y-1 break-all sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">{m("user")}</dt><dd>{address}</dd>
            <dt className="text-muted-foreground">{m("incoming")}</dt><dd>{s.server ?? s.host ?? m("noData")} · {m("port")} {MAIL_CLIENT.imapPort} · TLS</dd>
            <dt className="text-muted-foreground">{m("outgoing")}</dt><dd>{s.server ?? s.host ?? m("noData")} · {m("port")} {MAIL_CLIENT.smtpPort} · TLS · {m("smtpAuth")}</dd>
            <dt className="text-muted-foreground">{m("hostName")}</dt><dd>{s.host ?? m("noData")}</dd>
            <dt className="text-muted-foreground">TLS</dt><dd>{s.tlsActive === null ? m("noData") : s.tlsActive ? m("on") : m("tlsOff")}</dd>
          </dl>
        )}
      </Available>
      <p className="text-xs text-muted-foreground">{m("connectionHelp")}</p>
      <Problem error={q.error} />
    </div>
  );
}

// ─── Un buzón ─────────────────────────────────────────────────────────────────

function BoxPanel({ box }: { box: MailboxRow }) {
  const { m } = useTx();
  const { domain, run, busy } = useMail();
  const address = `${box.account}@${domain}`;
  const q = useView<MailBoxView>("box", { account: box.account });
  const data = q.data as MailBoxView | undefined;
  const [password, setPassword] = useState("");
  const [copy, setCopy] = useState("");
  const [reply, setReply] = useState({ text: "", start: "", end: "" });
  const [retention, setRetention] = useState({ scope: "read", antique: "year", ifExceedsSize: "any" });
  const [from, setFrom] = useState({ protocol: "imap", address: "", password: "", server: "" });
  const weak = !!password && mailboxPasswordProblem(password, box.account) !== null;
  const id = (s: string) => `mail-${box.account}-${s}`;
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <Problem error={q.error} />
      <Block title={m("passwordTitle")} help={m("passwordHelp")}>
        <Row>
          <Field id={id("password")} label={m("newPassword")}><Input type="password" {...serviceSecretProps(id("password"))} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Button type="button" disabled={busy || !password || weak} onClick={() => { run("box.password", { account: box.account, password }); setPassword(""); }}>{m("resetPassword")}</Button>
        </Row>
        {weak && <p className="text-xs text-danger" role="alert">{m("passwordWeak")}</p>}
      </Block>
      <Block title={m("statusTitle")} help={m("deactivateHelp")}>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy || box.disabled === false} onClick={() => run("box.activate", { account: box.account })}>{m("activate")}</Button>
          <Button type="button" variant="outline" disabled={busy || box.disabled === true} onClick={() => run("box.deactivate", { account: box.account })}>{m("deactivate")}</Button>
        </div>
      </Block>
      <Block title={m("copyTitle")} help={m("copyHelp")}>
        <Available part={data?.copyTo}>
          {(list) => (
            <>
              <p className="break-all text-sm">{list.length ? list.join(", ") : m("noCopies")}</p>
              <Row>
                <Field id={id("copy")} label={m("destinations")}><Input id={id("copy")} value={copy} onChange={(e) => setCopy(e.target.value)} placeholder="otra@ejemplo.es" /></Field>
                <Button type="button" variant="outline" disabled={busy || !split(copy).length} onClick={() => run("box.copy.set", { account: box.account, destination: split(copy) })}>{m("save")}</Button>
                <Button type="button" variant="ghost" disabled={busy || !list.length} onClick={() => run("box.copy.remove", { account: box.account })}>{m("remove")}</Button>
              </Row>
            </>
          )}
        </Available>
      </Block>
      <Block title={m("autoReplyTitle")}>
        <Available part={data?.autoReply}>
          {(current) => (
            <>
              {current ? (
                <p className="text-sm">
                  <Badge variant={current.active ? "default" : "outline"}>{current.active ? m("on") : m("off")}</Badge>{" "}
                  <span className="whitespace-pre-wrap break-words">{current.text}</span>
                  {(current.from || current.to) && <span className="block text-xs text-muted-foreground">{current.from ?? "…"} → {current.to ?? "…"}</span>}
                </p>
              ) : (
                <p className="text-sm text-muted-foreground">{m("noAutoReply")}</p>
              )}
              <Field id={id("reply")} label={m("replyText")}><Textarea id={id("reply")} rows={3} maxLength={4000} value={reply.text} onChange={(e) => setReply({ ...reply, text: e.target.value })} /></Field>
              <Row>
                <Field id={id("start")} label={m("from")}><Input id={id("start")} type="datetime-local" value={reply.start} onChange={(e) => setReply({ ...reply, start: e.target.value })} /></Field>
                <Field id={id("end")} label={m("until")}><Input id={id("end")} type="datetime-local" value={reply.end} onChange={(e) => setReply({ ...reply, end: e.target.value })} /></Field>
                <Button type="button" disabled={busy || !reply.text.trim()} onClick={() => run("autoreply.save", { alias: box.account, text: reply.text.trim(), start: providerDate(reply.start), end: providerDate(reply.end) })}>{m("save")}</Button>
              </Row>
              {current && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => run(current.active ? "autoreply.deactivate" : "autoreply.activate", { alias: box.account })}>{current.active ? m("deactivate") : m("activate")}</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run("autoreply.delete", { alias: box.account }, { target: address, title: m("deleteAutoReply"), warning: m("deleteAutoReplyWarning") })}>{m("deleteAutoReply")}</Button>
                </div>
              )}
            </>
          )}
        </Available>
      </Block>
      <Block title={m("retentionTitle")} help={m("retentionHelp")}>
        <Row>
          <Field id={id("r-scope")} label={m("retentionScope")}><Select id={id("r-scope")} value={retention.scope} onChange={(v) => setRetention({ ...retention, scope: v })} options={RETENTION_SCOPES} label={(o) => m(`scope_${o}`)} /></Field>
          <Field id={id("r-age")} label={m("retentionAge")}><Select id={id("r-age")} value={retention.antique} onChange={(v) => setRetention({ ...retention, antique: v })} options={RETENTION_AGES} label={(o) => m(`age_${o.replace("-", "_")}`)} /></Field>
          <Field id={id("r-size")} label={m("retentionSize")}><Select id={id("r-size")} value={retention.ifExceedsSize} onChange={(v) => setRetention({ ...retention, ifExceedsSize: v })} options={RETENTION_SIZES} label={(o) => (o === "any" ? m("anySize") : o)} /></Field>
        </Row>
        <p className="text-sm">{m("retentionPreview", { what: m(`scope_${retention.scope}`), age: m(`age_${retention.antique.replace("-", "_")}`), size: retention.ifExceedsSize === "any" ? m("anySize") : retention.ifExceedsSize, address })}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => run("retention.set", { alias: box.account, ...retention }, { target: address, title: m("retentionTitle"), warning: m("retentionPreview", { what: m(`scope_${retention.scope}`), age: m(`age_${retention.antique.replace("-", "_")}`), size: retention.ifExceedsSize === "any" ? m("anySize") : retention.ifExceedsSize, address }) })}>{m("applyRule")}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => run("retention.remove", { alias: box.account })}>{m("removeRule")}</Button>
        </div>
      </Block>
      <Block title={m("importTitle")} help={m("importHelp")}>
        <Row>
          <Field id={id("i-proto")} label={m("protocol")}><Select id={id("i-proto")} value={from.protocol} onChange={(v) => setFrom({ ...from, protocol: v })} options={["imap", "pop"]} label={(o) => o.toUpperCase()} /></Field>
          <Field id={id("i-address")} label={m("originAddress")}><Input {...serviceFieldProps(id("i-address"))} value={from.address} onChange={(e) => setFrom({ ...from, address: e.target.value })} /></Field>
          <Field id={id("i-server")} label={m("originServer")}><Input {...serviceFieldProps(id("i-server"))} value={from.server} onChange={(e) => setFrom({ ...from, server: e.target.value })} placeholder="imap.ejemplo.es" /></Field>
          <Field id={id("i-password")} label={m("originPassword")}><Input type="password" {...serviceSecretProps(id("i-password"))} value={from.password} onChange={(e) => setFrom({ ...from, password: e.target.value })} /></Field>
        </Row>
        <Button type="button" variant="outline" disabled={busy || !from.address || !from.server || !from.password}
          onClick={() => { run(from.protocol === "imap" ? "import.imap" : "import.pop", { originEmailAddress: from.address, originPassword: from.password, originServer: from.server, create: false, destinationUser: box.account }); setFrom({ ...from, password: "" }); }}>
          {m("startImport")}
        </Button>
      </Block>
      <Block title={m("renameTitle")} help={m("renameHelp")}><span className="sr-only">{address}</span></Block>
      <Block title={m("dangerTitle")} help={m("dangerHelp")}>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => run("box.empty", { account: box.account }, { target: address, title: m("empty"), warning: m("emptyWarning", { address }) })}>{m("empty")}</Button>
          <Button type="button" variant="destructive" disabled={busy} onClick={() => run("box.delete", { account: box.account }, { target: address, title: m("delete"), warning: m("deleteWarning", { address }) })}>{m("delete")}</Button>
        </div>
      </Block>
    </div>
  );
}

function Boxes() {
  const { m } = useTx();
  const { domain, run, busy } = useMail();
  const q = useView<MailBoxesView>("boxes");
  const data = q.data as MailBoxesView | undefined;
  const [open, setOpen] = useState<string | null>(null);
  const [connect, setConnect] = useState<string | null>(null);
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const weak = !!password && mailboxPasswordProblem(password, account.trim().toLowerCase()) !== null;
  const full = !!data && data.boxes.length >= data.limit;
  return (
    <div className="space-y-3">
      {data && <p className="text-sm">{m("summary", { used: data.boxes.length, limit: data.limit, space: data.totalSpace ?? m("noData") })}</p>}
      <Problem error={q.error} />
      {q.isLoading && <p className="text-sm text-muted-foreground">{m("loading")}</p>}
      {data && !data.boxes.length && <p className="text-sm text-muted-foreground">{m("noBoxes")}</p>}
      <ul className="space-y-2">
        {(data?.boxes ?? []).map((b) => {
          const address = `${b.account}@${domain}`;
          return (
            <li key={b.account} className="space-y-2 rounded-md border border-border p-3" data-mailbox={b.account}>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="break-all font-mono text-sm">{address}</p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <Badge variant={b.disabled === false ? "default" : "outline"}>{b.disabled === null ? m("stateUnknown") : b.disabled ? m("disabled") : m("enabled")}</Badge>
                    <span>{m("usedSpace", { space: b.usedSpace ?? m("noData") })}</span>
                    {b.autoReply && <Badge variant="outline">{m("autoReplyTitle")}</Badge>}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild size="sm" variant="outline"><a href={MAIL_CLIENT.webmail} target="_blank" rel="noreferrer"><ExternalLink className="mr-1 h-4 w-4" aria-hidden="true" />{m("webmail")}</a></Button>
                  <Button type="button" size="sm" variant="outline" aria-expanded={connect === b.account} onClick={() => setConnect(connect === b.account ? null : b.account)}>{m("setupClient")}</Button>
                  <Button type="button" size="sm" aria-expanded={open === b.account} onClick={() => setOpen(open === b.account ? null : b.account)}>{open === b.account ? m("close") : m("manage")}</Button>
                </div>
              </div>
              {connect === b.account && <Connection address={address} />}
              {open === b.account && <BoxPanel box={b} />}
            </li>
          );
        })}
      </ul>
      <Block title={m("createTitle")} help={full ? m("limitReached") : m("passwordHelp")}>
        <Row>
          <Field id="mail-new-account" label={m("account")}><Input {...serviceFieldProps("mail-new-account")} value={account} onChange={(e) => setAccount(e.target.value)} spellCheck={false} /></Field>
          <Field id="mail-new-password" label={m("initialPassword")}><Input type="password" {...serviceSecretProps("mail-new-password")} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Button type="button" disabled={busy || full || !account.trim() || !password || weak} onClick={() => { run("box.create", { account: account.trim(), password }); setAccount(""); setPassword(""); }}>{m("create")}</Button>
        </Row>
        {weak && <p className="text-xs text-danger" role="alert">{m("passwordWeak")}</p>}
      </Block>
    </div>
  );
}

// ─── Configuración del dominio ────────────────────────────────────────────────

function DnsAndSecurity({ data }: { data: MailDomainView | undefined }) {
  const { m } = useTx();
  const { domain, run, busy } = useMail();
  const [confirmed, setConfirmed] = useState(false);
  return (
    <>
      <Block title="DKIM" domainWide help={m("dkimHelp")}>
        <Available part={data?.dkim}>
          {(d) => (
            <>
              <p className="text-sm">{d.active ? m("on") : m("off")}</p>
              {d.text && <p className="break-all rounded-md bg-muted p-2 font-mono text-xs">{d.hostname}.{domain} TXT {d.text}</p>}
              {data?.dnsManaged !== true && <p className="text-xs">{m("manualDns")}</p>}
              {!d.active && <label className="flex items-start gap-2 text-sm"><Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />{m("dnsReviewed")}</label>}
              <Button type="button" size="sm" variant="outline" disabled={busy || (!d.active && !confirmed)} onClick={() => run(d.active ? "dkim.off" : "dkim.on")}>{d.active ? m("deactivate") : m("activate")}</Button>
            </>
          )}
        </Available>
      </Block>
      <Block title="TLS" domainWide help={m("tlsHelp")}>
        <Available part={data?.tls}>
          {(on) => (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">{on ? m("on") : m("off")}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => run(on ? "tls.off" : "tls.on")}>{on ? m("deactivate") : m("activate")}</Button>
            </div>
          )}
        </Available>
      </Block>
    </>
  );
}

function Redirects({ data }: { data: MailDomainView | undefined }) {
  const { m } = useTx();
  const { domain, run, busy } = useMail();
  const [form, setForm] = useState({ alias: "", to: "", editing: false });
  const [catchAll, setCatchAll] = useState("");
  return (
    <Available part={data?.redirects}>
      {(list) => {
        const all = list.find((r) => r.catchAll);
        const rows = list.filter((r) => !r.catchAll);
        return (
          <>
            <Block title={m("redirectsTitle")} help={m("redirectsHelp")}>
              {!rows.length && <p className="text-sm text-muted-foreground">{m("noRedirects")}</p>}
              <ul className="space-y-1">
                {rows.map((r) => (
                  <li key={r.alias} className="flex flex-col gap-1 sm:flex-row sm:items-center">
                    <span className="min-w-0 flex-1 break-all text-sm">{r.alias}@{domain} → {r.destination.join(", ")}</span>
                    <span className="flex gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => setForm({ alias: r.alias, to: r.destination.join(", "), editing: true })}>{m("edit")}</Button>
                      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run("redirect.delete", { alias: r.alias }, { target: `${r.alias}@${domain}`, title: m("deleteRedirect"), warning: m("deleteRedirectWarning", { address: `${r.alias}@${domain}` }) })}>{m("remove")}</Button>
                    </span>
                  </li>
                ))}
              </ul>
              <Row>
                <Field id="mail-redirect-alias" label={m("redirectAlias")}><Input id="mail-redirect-alias" value={form.alias} disabled={form.editing} onChange={(e) => setForm({ ...form, alias: e.target.value })} /></Field>
                <Field id="mail-redirect-to" label={m("destinations")}><Input id="mail-redirect-to" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></Field>
                <Button type="button" disabled={busy || !form.alias.trim() || !split(form.to).length} onClick={() => { run(form.editing ? "redirect.update" : "redirect.create", { alias: form.alias.trim(), destination: split(form.to) }); setForm({ alias: "", to: "", editing: false }); }}>{form.editing ? m("save") : m("addRedirect")}</Button>
                {form.editing && <Button type="button" variant="ghost" onClick={() => setForm({ alias: "", to: "", editing: false })}>{m("cancel")}</Button>}
              </Row>
            </Block>
            <Block title={m("catchAllTitle")} domainWide help={m("catchAllHelp")}>
              <p className="break-all text-sm">{all ? all.destination.join(", ") : m("off")}</p>
              <Row>
                <Field id="mail-catchall" label={m("destinations")}><Input id="mail-catchall" value={catchAll} onChange={(e) => setCatchAll(e.target.value)} /></Field>
                <Button type="button" variant="outline" disabled={busy || !split(catchAll).length} onClick={() => run("catchall.set", { destination: split(catchAll) })}>{m("save")}</Button>
                <Button type="button" variant="ghost" disabled={busy || !all} onClick={() => run("catchall.off")}>{m("deactivate")}</Button>
              </Row>
            </Block>
          </>
        );
      }}
    </Available>
  );
}

function Protection() {
  const { m } = useTx();
  const { domain, run, busy } = useMail();
  const q = useView<MailProtectionView>("protection");
  const d = q.data as MailProtectionView | undefined;
  const [score, setScore] = useState("");
  const [sender, setSender] = useState("");
  const [rule, setRule] = useState({ searchSubject: "EmailSubject", searchObject: "", action: "mark", markLabel: "" });
  const [spamRule, setSpamRule] = useState({ action: "moveToSpamFolder", actionDestiny: "" });
  const [file, setFile] = useState({ tag: "", action: "scan" });
  const lists = [["allowed", "antispam.allow", d?.allowed] as const, ["blocked", "antispam.block", d?.blocked] as const];
  return (
    <>
      <Problem error={q.error} />
      <Block title={m("antispamTitle")} domainWide>
        <Available part={d?.antispam}>
          {(a) => (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">{a.active ? m("on") : m("off")}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => run(a.active ? "antispam.off" : "antispam.on")}>{a.active ? m("deactivate") : m("activate")}</Button>
              <span className="text-sm text-muted-foreground">{m("withSpam")}</span>
              {SPAM_ACTIONS.map((x) => <Button key={x} type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run("antispam.action", { action: x })}>{m(`spam_${x}`)}</Button>)}
            </div>
          )}
        </Available>
        <Available part={d?.score}>
          {(current) => (
            <Row>
              <Field id="mail-score" label={m("score", { current })}><Input id="mail-score" type="number" min={1} max={10} value={score} onChange={(e) => setScore(e.target.value)} /></Field>
              <Button type="button" variant="outline" disabled={busy || !(Number(score) >= 1 && Number(score) <= 10)} onClick={() => run("antispam.score", { score: Math.round(Number(score)) })}>{m("save")}</Button>
            </Row>
          )}
        </Available>
        <Field id="mail-sender" label={m("senderDomain")}><Input id="mail-sender" value={sender} onChange={(e) => setSender(e.target.value)} placeholder="ejemplo.es" /></Field>
        {lists.map(([name, opName, part]) => (
          <div key={name} className="space-y-1">
            <p className="text-sm font-medium">{m(name)}</p>
            <Available part={part}>
              {(items) => (
                <>
                  <ul className="flex flex-wrap gap-1">
                    {items.map((e) => <li key={e.domain}><Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => run(`${opName}.remove` as MailOpId, { domain: e.domain })} aria-label={m("removeFromList", { value: e.domain })}>{e.domain} ×</Button></li>)}
                    {!items.length && <li className="text-sm text-muted-foreground">{m("emptyList")}</li>}
                  </ul>
                  <Button type="button" size="sm" variant="outline" disabled={busy || !sender.trim()} onClick={() => run(opName, { domain: sender.trim() })}>{m(`add_${name}`)}</Button>
                </>
              )}
            </Available>
          </div>
        ))}
      </Block>
      <Block title={m("antivirusTitle")} domainWide>
        <Available part={d?.antivirus}>
          {(a) => (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm">{a.active ? m("on") : m("off")} · {m("withInfected")}</span>
                {SPAM_ACTIONS.map((x) => <Button key={x} type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run("antivirus.action", { action: x })}>{m(`spam_${x}`)}</Button>)}
              </div>
              <Row>
                <Field id="mail-file-tag" label={m("fileTag")}><Input id="mail-file-tag" value={file.tag} onChange={(e) => setFile({ ...file, tag: e.target.value })} /></Field>
                <Field id="mail-file-action" label={m("action")}><Select id="mail-file-action" value={file.action} onChange={(v) => setFile({ ...file, action: v })} options={FILE_FILTER_ACTIONS} label={(o) => m(`file_${o}`)} /></Field>
                <Button type="button" variant="outline" disabled={busy || !file.tag.trim()} onClick={() => run("antivirus.file", { tag: file.tag.trim(), action: file.action })}>{m("save")}</Button>
              </Row>
            </>
          )}
        </Available>
      </Block>
      <Block title={m("filtersTitle")} domainWide>
        <Available part={d?.filters}>
          {(rules) => (
            <>
              <ul className="space-y-1">
                {rules.map((r) => (
                  <li key={r.ruleId} className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 break-all">{r.field} «{r.match}» → {r.action}{r.label ? ` (${r.label})` : ""}</span>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => run("filter.delete", { ruleId: r.ruleId }, { target: domain, title: m("deleteFilter"), warning: m("deleteFilterWarning") })}>{m("remove")}</Button>
                  </li>
                ))}
                {!rules.length && <li className="text-sm text-muted-foreground">{m("emptyList")}</li>}
              </ul>
              <Row>
                <Field id="mail-rule-field" label={m("ruleField")}><Select id="mail-rule-field" value={rule.searchSubject} onChange={(v) => setRule({ ...rule, searchSubject: v })} options={FILTER_FIELDS} label={(o) => m(`field_${o}`)} /></Field>
                <Field id="mail-rule-match" label={m("ruleMatch")}><Input id="mail-rule-match" value={rule.searchObject} onChange={(e) => setRule({ ...rule, searchObject: e.target.value })} /></Field>
                <Field id="mail-rule-action" label={m("action")}><Select id="mail-rule-action" value={rule.action} onChange={(v) => setRule({ ...rule, action: v })} options={FILTER_ACTIONS} label={(o) => m(`rule_${o}`)} /></Field>
                {rule.action === "mark" && <Field id="mail-rule-label" label={m("ruleLabel")}><Input id="mail-rule-label" value={rule.markLabel} onChange={(e) => setRule({ ...rule, markLabel: e.target.value })} /></Field>}
                <Button type="button" variant="outline" disabled={busy || !rule.searchObject.trim()} onClick={() => run("filter.create", { searchSubject: rule.searchSubject, searchObject: rule.searchObject.trim(), action: rule.action, ...(rule.action === "mark" && rule.markLabel.trim() ? { markLabel: rule.markLabel.trim() } : {}) })}>{m("addRule")}</Button>
              </Row>
              <Row>
                <Field id="mail-spamrule" label={m("spamRule")}><Select id="mail-spamrule" value={spamRule.action} onChange={(v) => setSpamRule({ ...spamRule, action: v })} options={SPAM_FILTER_ACTIONS} label={(o) => m(`spamrule_${o}`)} /></Field>
                {(spamRule.action === "redirectToEmailAccount" || spamRule.action === "moveToFolder") && <Field id="mail-spamrule-to" label={m("spamRuleTarget")}><Input id="mail-spamrule-to" value={spamRule.actionDestiny} onChange={(e) => setSpamRule({ ...spamRule, actionDestiny: e.target.value })} /></Field>}
                <Button type="button" variant="outline" disabled={busy} onClick={() => run("filter.spam", { action: spamRule.action, ...(spamRule.actionDestiny.trim() ? { actionDestiny: spamRule.actionDestiny.trim() } : {}) })}>{m("addRule")}</Button>
              </Row>
            </>
          )}
        </Available>
        <Available part={d?.geolocation}>
          {(on) => (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm">{m("geolocation")}: {on ? m("on") : m("off")}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => run("filter.geo", { active: !on })}>{on ? m("deactivate") : m("activate")}</Button>
            </div>
          )}
        </Available>
      </Block>
    </>
  );
}

function Recovery() {
  const { m } = useTx();
  const { domain, run, busy } = useMail();
  const [date, setDate] = useState("");
  const [account, setAccount] = useState("");
  const [notify, setNotify] = useState("");
  const q = useView<MailBackupsView>("backups", date ? { date } : {});
  const data = q.data as MailBackupsView | undefined;
  const imports = useView<MailImportsView>("imports");
  return (
    <>
      <Block title={m("backupsTitle")} help={m("backupsHelp")}>
        <Problem error={q.error} />
        <Available part={data?.days}>
          {(days) => (
            <Row>
              <Field id="mail-backup-date" label={m("backupDate")}><Select id="mail-backup-date" value={date} onChange={(v) => { setDate(v); setAccount(""); }} options={["", ...days]} label={(o) => o || m("choose")} /></Field>
              <Field id="mail-backup-account" label={m("account")}><Select id="mail-backup-account" value={account} onChange={setAccount} options={["", ...(data?.accounts.ok ? data.accounts.value : []).map((a) => a.split("@")[0]!)]} label={(o) => o || m("choose")} /></Field>
              <Field id="mail-backup-notify" label={m("notifyEmail")}><Input id="mail-backup-notify" type="email" value={notify} onChange={(e) => setNotify(e.target.value)} /></Field>
              <Button type="button" variant="outline" disabled={busy || !date || !account || !notify} onClick={() => run("backup.restore", { date, account, notificationEmail: notify }, { target: `${account}@${domain}`, title: m("restore"), warning: m("restoreWarning", { address: `${account}@${domain}`, date }) })}>{m("restore")}</Button>
            </Row>
          )}
        </Available>
        <Available part={data?.status}>{(list) => <ul className="text-xs text-muted-foreground">{list.map((x, i) => <li key={i} className="break-all">{x}</li>)}</ul>}</Available>
      </Block>
      <Block title={m("importsTitle")}>
        <Available part={(imports.data as MailImportsView | undefined)?.imports}>
          {(list) => (list.length ? <ul className="text-xs">{list.map((x, i) => <li key={i} className="break-all">{x}</li>)}</ul> : <p className="text-sm text-muted-foreground">{m("noImports")}</p>)}
        </Available>
        <Button type="button" size="sm" variant="ghost" onClick={() => void imports.refetch()}>{m("refresh")}</Button>
      </Block>
    </>
  );
}

function DomainSettings() {
  const q = useView<MailDomainView>("domain");
  const data = q.data as MailDomainView | undefined;
  return (
    <div className="space-y-3">
      <Problem error={q.error} />
      <Redirects data={data} />
      <DnsAndSecurity data={data} />
      <Protection />
      <Recovery />
    </div>
  );
}

function History() {
  const { m } = useTx();
  const q = useView<{ events: MailEvent[] }>("history");
  const events = (q.data as { events: MailEvent[] } | undefined)?.events ?? [];
  return (
    <div className="space-y-2">
      <Problem error={q.error} />
      {!events.length && !q.isLoading && <p className="text-sm text-muted-foreground">{m("noHistory")}</p>}
      <ul className="space-y-1 text-xs">
        {events.map((e) => (
          <li key={e.id} className="break-all">
            {madridDateTime(e.at)} · {m(`op_${e.op.replaceAll(".", "_")}`)} · {e.target} · <strong>{m(`result_${e.result}`)}</strong>{e.providerCode && e.result === "rejected" ? ` (${e.providerCode})` : ""} · {e.actor}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── Contenedor ───────────────────────────────────────────────────────────────

export function MailAdmin({ order }: { order: DomainServiceView }) {
  const { m, locale } = useTx();
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<"boxes" | "domain" | "history">("boxes");
  const [pending, setPending] = useState<{ op: MailOpId; params: Record<string, unknown>; target: string; title: string; warning: string } | null>(null);
  const [typed, setTyped] = useState("");
  const [outcome, setOutcome] = useState<string | null>(null);
  const action = trpc.domains.mailAction.useMutation({
    onSuccess: async (r) => {
      setOutcome(r.result);
      setPending(null);
      await utils.domains.mailView.invalidate();
    },
    // Sin saber qué ha pasado, se vuelve a leer antes de que nadie repita
    onError: async () => { setOutcome(null); await utils.domains.mailView.invalidate(); },
  });
  const run: Run = (op, params = {}, destructive) => {
    setOutcome(null);
    action.reset();
    if (destructive) {
      setTyped("");
      setPending({ op, params, ...destructive });
    } else action.mutate({ id: order.id, op, params });
  };
  return (
    <MailContext.Provider value={{ id: order.id, domain: order.domain, run, busy: action.isPending }}>
      <div className="space-y-3" data-mail-admin={order.domain}>
        <div className="flex flex-wrap gap-2" role="tablist" aria-label={m("sections")}>
          {(["boxes", "domain", "history"] as const).map((t) => (
            <Button key={t} type="button" size="sm" role="tab" aria-selected={tab === t} variant={tab === t ? "default" : "outline"} onClick={() => setTab(t)}>{m(`tab_${t}`)}</Button>
          ))}
        </div>
        {order.simulated && <p role="note" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs">{m("simulated")}</p>}
        <div aria-live="polite">
          {action.isPending && <p className="text-sm text-muted-foreground">{m("working")}</p>}
          {outcome && <p className={outcome === "applied" ? "text-sm text-success" : "text-sm text-warning"}>{m(`done_${outcome}`)}</p>}
          {action.error && <p role="alert" className="text-sm text-danger">{localizeIntegrationText(action.error.message, locale)}</p>}
        </div>
        {tab === "boxes" && <Boxes />}
        {tab === "domain" && <DomainSettings />}
        {tab === "history" && <History />}
      </div>
      <Dialog open={!!pending} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{pending?.title}</DialogTitle>
            <DialogDescription>{pending?.warning}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="mail-confirm">{m("typeToConfirm", { target: pending?.target ?? "" })}</Label>
            <Input id="mail-confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </div>
          <Problem error={action.error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPending(null)}>{m("cancel")}</Button>
            <Button type="button" variant="destructive" disabled={action.isPending || typed.trim().toLowerCase() !== pending?.target} onClick={() => pending && action.mutate({ id: order.id, op: pending.op, params: pending.params, confirm: typed })}>{pending?.title}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </MailContext.Provider>
  );
}

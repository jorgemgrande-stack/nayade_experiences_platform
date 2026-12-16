/**
 * Alta de la cuenta de telefonía de la empresa (Zadarma, a través del distribuidor). Recorre las tres respuestas del proveedor:
 * activa al instante, confirmación con CÓDIGO que llega al correo del titular (se escribe aquí) o confirmación con ENLACE del
 * correo (se refleja tal cual y se comprueba). La confirmación del correo, la del teléfono de contacto y la verificación de
 * Meta son pasos distintos: aquí solo el primero.
 */
import { useState } from "react";
import { CheckCircle2, Loader2, Mail, RefreshCw, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastError } from "@/lib/errorMessage";
import { type AccountState } from "@shared/zadarma";
import { Field, Section } from "./telefoniaUi";
import { useI18n } from "@/i18n/I18nProvider";
import { serviceFieldProps, serviceSecretProps } from "@/lib/credentialFields";


type Account = { state: AccountState; confirmation: "code" | "link" | "unknown"; balance: number | null; currency: string; holderEmail: string | null; simulatedCode?: string | null };

/**
 * `view`: qué se ofrece cuando aún no hay cuenta. El alta desde Elephant solo aparece si la política del servidor la tiene
 * habilitada (`modalities`); la vía principal es conectar una cuenta que la empresa ya tiene.
 */
export function AccountPanel({ account, modalities = ["existing_account"], view = "both", onChange }: { account: Account; modalities?: string[]; view?: "connect" | "register" | "both"; onChange: () => void }) {
  const { t, format } = useI18n();
  const [form, setForm] = useState({ kind: "company" as "company" | "individual", name: "", taxId: "", email: "", phone: "", address: "", city: "", postalCode: "", country: "ES" });
  const [code, setCode] = useState("");
  const [own, setOwn] = useState({ userKey: "", userSecret: "" });
  const [swap, setSwap] = useState({ open: false, userKey: "", userSecret: "" });
  const replace = trpc.zadarma.replaceCredentials.useMutation({ onSuccess: () => { toast.success(t("telefoniaB.account.keySaved")); setSwap({ open: false, userKey: "", userSecret: "" }); onChange(); }, onError: (e) => toastError(e) });
  const connect = trpc.zadarma.connectExistingAccount.useMutation({ onSuccess: () => { toast.success(t("telefoniaB.account.connected")); setOwn({ userKey: "", userSecret: "" }); onChange(); }, onError: (e) => toastError(e) });
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const done = () => { onChange(); };
  const register = trpc.zadarma.registerAccount.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const confirm = trpc.zadarma.confirmAccount.useMutation({ onSuccess: () => { toast.success(t("telefoniaB.account.activated")); done(); }, onError: (e) => toastError(e) });
  const refresh = trpc.zadarma.refreshAccount.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const disconnect = trpc.zadarma.disconnectAccount.useMutation({ onSuccess: () => { toast.success(t("telefoniaB.account.disconnected")); setConfirmOff(false); onChange(); }, onError: (e) => toastError(e) });
  const [confirmOff, setConfirmOff] = useState(false);
  const balance = trpc.zadarma.refreshBalance.useMutation({ onSuccess: done, onError: (e) => toastError(e) });

  if (account.state === "active") {
    return (
      <Section icon={<CheckCircle2 />} title={t("telefoniaB.account.activeTitle")} help={t("telefoniaB.account.activeHelp")}>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">{t("telefoniaB.account.balanceLabel")}</span>
          <span className="font-medium text-foreground">{account.balance == null ? t("telefoniaB.account.balanceUnknown") : format.currency(account.balance, account.currency)}</span>
          <Button variant="outline" size="sm" onClick={() => balance.mutate()} disabled={balance.isPending}>{balance.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaB.account.refresh")}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{t("telefoniaB.account.topUp")}</p>
        <div className="border-t pt-3">
          {!confirmOff ? (
            <Button variant="ghost" size="sm" onClick={() => setConfirmOff(true)}>{t("telefoniaB.account.disconnectBtn")}</Button>
          ) : (
            <div role="alert" className="space-y-2 rounded-md border border-border p-3 text-sm">
              <p>{t("telefoniaB.account.disconnectWarnBefore")}<strong>{t("telefoniaB.account.disconnectWarnStrong")}</strong>{t("telefoniaB.account.disconnectWarnAfter")}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="destructive" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>{disconnect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.account.disconnectYes")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmOff(false)}>{t("telefoniaB.account.cancel")}</Button>
              </div>
            </div>
          )}
        </div>
        {!swap.open ? (
          <Button variant="ghost" size="sm" onClick={() => setSwap((s) => ({ ...s, open: true }))}>{t("telefoniaB.account.swapBtn")}</Button>
        ) : (
          <div className="space-y-3 rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">{t("telefoniaB.account.swapHint")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("telefoniaB.account.userKey")}><Input {...serviceFieldProps("zadarma-swap-clave")} value={swap.userKey} onChange={(e) => setSwap((s) => ({ ...s, userKey: e.target.value }))} maxLength={128} /></Field>
              <Field label={t("telefoniaB.account.newSecret")}><Input type="password" {...serviceSecretProps("zadarma-swap-secreto")} value={swap.userSecret} onChange={(e) => setSwap((s) => ({ ...s, userSecret: e.target.value }))} maxLength={128} /></Field>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => replace.mutate({ userKey: swap.userKey, userSecret: swap.userSecret })} disabled={swap.userKey.trim().length < 8 || swap.userSecret.trim().length < 8 || replace.isPending}>{replace.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.account.saveKeys")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setSwap({ open: false, userKey: "", userSecret: "" })}>{t("telefoniaB.account.cancel")}</Button>
            </div>
          </div>
        )}
      </Section>
    );
  }

  if (account.state === "disconnected") {
    return (
      <Section icon={<UserCheck />} title={t("telefoniaB.account.disconnectedTitle")} help={t("telefoniaB.account.disconnectedHelp")}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("telefoniaB.account.userKey")}><Input {...serviceFieldProps("zadarma-own-clave")} value={own.userKey} onChange={(e) => setOwn((o) => ({ ...o, userKey: e.target.value }))} maxLength={128} /></Field>
          <Field label={t("telefoniaB.account.secret")}><Input type="password" {...serviceSecretProps("zadarma-own-secreto")} value={own.userSecret} onChange={(e) => setOwn((o) => ({ ...o, userSecret: e.target.value }))} maxLength={128} /></Field>
        </div>
        <Button onClick={() => connect.mutate(own)} disabled={own.userKey.trim().length < 8 || own.userSecret.trim().length < 8 || connect.isPending}>{connect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.account.reconnect")}</Button>
      </Section>
    );
  }

  if (account.state === "registering") {
    return (
      <Section icon={<Loader2 className="animate-spin" />} title={t("telefoniaB.account.registeringTitle")} help={t("telefoniaB.account.registeringHelp")}>
        <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaB.account.checkState")}</Button>
      </Section>
    );
  }

  if (account.state === "pending_code") {
    return (
      <Section icon={<Mail />} title={t("telefoniaB.account.codeTitle")} help={t("telefoniaB.account.codeHelp", { email: account.holderEmail ?? t("telefoniaB.account.holderEmailFallback") })}>
        {account.simulatedCode && <p role="status" className="rounded-md bg-warning/10 p-2 text-sm text-foreground">{t("telefoniaB.account.simBefore")}<span className="font-mono font-semibold">{account.simulatedCode}</span>{t("telefoniaB.account.simAfter")}</p>}
        <div className="flex max-w-sm gap-2">
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder={t("telefoniaB.account.codePlaceholder")} aria-label={t("telefoniaB.account.codeAria")} />
          <Button onClick={() => confirm.mutate({ code })} disabled={confirm.isPending || code.trim().length < 4}>{confirm.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.account.confirm")}</Button>
        </div>
      </Section>
    );
  }

  if (account.state === "pending_link") {
    return (
      <Section icon={<Mail />} title={t("telefoniaB.account.linkTitle")} help={t("telefoniaB.account.linkHelp", { email: account.holderEmail ?? t("telefoniaB.account.holderEmailFallback") })}>
        <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}{t("telefoniaB.account.linkOpened")}</Button>
      </Section>
    );
  }

  const ready = form.name.trim() && form.taxId.trim() && form.email.trim() && form.address.trim() && form.city.trim() && form.postalCode.trim();
  const canRegister = view !== "connect" && modalities.includes("reseller_api");
  const canConnect = view !== "register" && modalities.includes("existing_account");
  if (!canRegister && !canConnect) return null;
  return (
    <Section icon={<UserCheck />} title={t("telefoniaB.account.yourTitle")} help={t("telefoniaB.account.yourHelp", { state: t(`telefoniaB.account.states.${account.state}`) })}>
      {canConnect && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-foreground">{t("telefoniaB.account.connectTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("telefoniaB.account.connectHelp")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("telefoniaB.account.userKey")}><Input {...serviceFieldProps("zadarma-own-clave")} value={own.userKey} onChange={(e) => setOwn((o) => ({ ...o, userKey: e.target.value }))} maxLength={128} /></Field>
            <Field label={t("telefoniaB.account.secret")}><Input type="password" {...serviceSecretProps("zadarma-own-secreto")} value={own.userSecret} onChange={(e) => setOwn((o) => ({ ...o, userSecret: e.target.value }))} maxLength={128} /></Field>
          </div>
          <Button onClick={() => connect.mutate(own)} disabled={own.userKey.trim().length < 8 || own.userSecret.trim().length < 8 || connect.isPending}>{connect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.account.connectBtn")}</Button>
        </div>
      )}
      {canRegister && (
        <div className={canConnect ? "space-y-3 border-t pt-4" : "space-y-3"}>
          <p className="text-sm font-medium text-foreground">{t("telefoniaB.account.registerTitle")}</p>
          <p className="text-xs text-muted-foreground">{t("telefoniaB.account.registerHelp")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={t("telefoniaB.account.holderType")}>
              <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.kind} onChange={(e) => set("kind", e.target.value)}>
                <option value="company">{t("telefoniaB.account.kindCompany")}</option>
                <option value="individual">{t("telefoniaB.account.kindIndividual")}</option>
              </select>
            </Field>
            <Field label={t("telefoniaB.account.name")}><Input value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={160} /></Field>
            <Field label={t("telefoniaB.account.taxId")}><Input value={form.taxId} onChange={(e) => set("taxId", e.target.value)} maxLength={40} /></Field>
            <Field label={t("telefoniaB.account.holderEmail")} hint={t("telefoniaB.account.holderEmailHint")}><Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={160} /></Field>
            <Field label={t("telefoniaB.account.phoneOptional")}><Input value={form.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} /></Field>
            <Field label={t("telefoniaB.account.country2")}><Input value={form.country} onChange={(e) => set("country", e.target.value.toUpperCase().slice(0, 2))} maxLength={2} /></Field>
            <Field label={t("telefoniaB.account.address")}><Input value={form.address} onChange={(e) => set("address", e.target.value)} maxLength={200} /></Field>
            <Field label={t("telefoniaB.account.city")}><Input value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={100} /></Field>
            <Field label={t("telefoniaB.account.postalCode")}><Input value={form.postalCode} onChange={(e) => set("postalCode", e.target.value)} maxLength={20} /></Field>
          </div>
          <Button variant="outline" onClick={() => register.mutate({ ...form, phone: form.phone.trim() || null })} disabled={!ready || register.isPending}>{register.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("telefoniaB.account.activate")}</Button>
        </div>
      )}
    </Section>
  );
}

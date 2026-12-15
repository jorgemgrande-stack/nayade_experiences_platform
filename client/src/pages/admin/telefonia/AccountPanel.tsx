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
import { ACCOUNT_STATE_LABELS, type AccountState } from "@shared/zadarma";
import { Field, Section, money } from "./telefoniaUi";

type Account = { state: AccountState; confirmation: "code" | "link" | "unknown"; balance: number | null; currency: string; holderEmail: string | null; simulatedCode?: string | null };

/**
 * `view`: qué se ofrece cuando aún no hay cuenta. El alta desde Elephant solo aparece si la política del servidor la tiene
 * habilitada (`modalities`); la vía principal es conectar una cuenta que la empresa ya tiene.
 */
export function AccountPanel({ account, modalities = ["existing_account"], view = "both", onChange }: { account: Account; modalities?: string[]; view?: "connect" | "register" | "both"; onChange: () => void }) {
  const [form, setForm] = useState({ kind: "company" as "company" | "individual", name: "", taxId: "", email: "", phone: "", address: "", city: "", postalCode: "", country: "ES" });
  const [code, setCode] = useState("");
  const [own, setOwn] = useState({ userKey: "", userSecret: "" });
  const [swap, setSwap] = useState({ open: false, userKey: "", userSecret: "" });
  const replace = trpc.zadarma.replaceCredentials.useMutation({ onSuccess: () => { toast.success("Claves actualizadas"); setSwap({ open: false, userKey: "", userSecret: "" }); onChange(); }, onError: (e) => toastError(e) });
  const connect = trpc.zadarma.connectExistingAccount.useMutation({ onSuccess: () => { toast.success("Cuenta de Zadarma conectada"); setOwn({ userKey: "", userSecret: "" }); onChange(); }, onError: (e) => toastError(e) });
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const done = () => { onChange(); };
  const register = trpc.zadarma.registerAccount.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const confirm = trpc.zadarma.confirmAccount.useMutation({ onSuccess: () => { toast.success("Cuenta de telefonía activada"); done(); }, onError: (e) => toastError(e) });
  const refresh = trpc.zadarma.refreshAccount.useMutation({ onSuccess: done, onError: (e) => toastError(e) });
  const disconnect = trpc.zadarma.disconnectAccount.useMutation({ onSuccess: () => { toast.success("Cuenta desconectada. Tus números y sus asignaciones se conservan."); setConfirmOff(false); onChange(); }, onError: (e) => toastError(e) });
  const [confirmOff, setConfirmOff] = useState(false);
  const balance = trpc.zadarma.refreshBalance.useMutation({ onSuccess: done, onError: (e) => toastError(e) });

  if (account.state === "active") {
    return (
      <Section icon={<CheckCircle2 />} title="Cuenta de telefonía activa" help="Tus números, llamadas y SMS se gestionan desde aquí.">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">Saldo de la cuenta:</span>
          <span className="font-medium text-foreground">{account.balance == null ? "sin consultar" : money(account.balance, account.currency)}</span>
          <Button variant="outline" size="sm" onClick={() => balance.mutate()} disabled={balance.isPending}>{balance.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Actualizar</Button>
        </div>
        <p className="text-xs text-muted-foreground">El saldo se recarga directamente en Zadarma.</p>
        <div className="border-t pt-3">
          {!confirmOff ? (
            <Button variant="ghost" size="sm" onClick={() => setConfirmOff(true)}>Desconectar la cuenta</Button>
          ) : (
            <div role="alert" className="space-y-2 rounded-md border border-border p-3 text-sm">
              <p>Se borrarán las claves guardadas y la telefonía dejará de funcionar hasta que reconectes. <strong>No se borra nada en Zadarma</strong>: tus números, sus asignaciones y la reserva de la cuenta para tu empresa se conservan. Para reconectar bastará la misma clave de API.</p>
              <div className="flex gap-2">
                <Button size="sm" variant="destructive" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>{disconnect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Sí, desconectar</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmOff(false)}>Cancelar</Button>
              </div>
            </div>
          )}
        </div>
        {!swap.open ? (
          <Button variant="ghost" size="sm" onClick={() => setSwap((s) => ({ ...s, open: true }))}>Cambiar las claves de la cuenta</Button>
        ) : (
          <div className="space-y-3 rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">Solo se admite la misma clave de API con un secreto nuevo. Para pasar a otra cuenta de Zadarma contacta con soporte.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Clave de usuario (key)"><Input value={swap.userKey} onChange={(e) => setSwap((s) => ({ ...s, userKey: e.target.value }))} maxLength={128} autoComplete="off" /></Field>
              <Field label="Clave secreta nueva (secret)"><Input type="password" value={swap.userSecret} onChange={(e) => setSwap((s) => ({ ...s, userSecret: e.target.value }))} maxLength={128} autoComplete="off" /></Field>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => replace.mutate({ userKey: swap.userKey, userSecret: swap.userSecret })} disabled={swap.userKey.trim().length < 8 || swap.userSecret.trim().length < 8 || replace.isPending}>{replace.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Guardar claves</Button>
              <Button size="sm" variant="ghost" onClick={() => setSwap({ open: false, userKey: "", userSecret: "" })}>Cancelar</Button>
            </div>
          </div>
        )}
      </Section>
    );
  }

  if (account.state === "disconnected") {
    return (
      <Section icon={<UserCheck />} title="Cuenta de telefonía desconectada" help="No hay claves guardadas, así que la telefonía está parada. Tus números, sus asignaciones y la reserva de la cuenta se conservan. Para reconectar, usa la misma clave de API de antes.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Clave de usuario (key)"><Input value={own.userKey} onChange={(e) => setOwn((o) => ({ ...o, userKey: e.target.value }))} maxLength={128} autoComplete="off" /></Field>
          <Field label="Clave secreta (secret)"><Input type="password" value={own.userSecret} onChange={(e) => setOwn((o) => ({ ...o, userSecret: e.target.value }))} maxLength={128} autoComplete="off" /></Field>
        </div>
        <Button onClick={() => connect.mutate(own)} disabled={own.userKey.trim().length < 8 || own.userSecret.trim().length < 8 || connect.isPending}>{connect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Reconectar la cuenta</Button>
      </Section>
    );
  }

  if (account.state === "registering") {
    return (
      <Section icon={<Loader2 className="animate-spin" />} title="Alta en curso" help="Zadarma no respondió a tiempo. No repitas el alta: comprueba el estado y Elephant verificará la cuenta antes de hacer nada más.">
        <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Comprobar estado</Button>
      </Section>
    );
  }

  if (account.state === "pending_code") {
    return (
      <Section icon={<Mail />} title="Confirma el correo con el código" help={`Zadarma ha enviado un código a ${account.holderEmail ?? "el correo del titular"}. Escríbelo aquí para activar la cuenta.`}>
        {account.simulatedCode && <p role="status" className="rounded-md bg-warning/10 p-2 text-sm text-foreground">Recorrido de prueba: no llega ningún correo real. Usa el código <span className="font-mono font-semibold">{account.simulatedCode}</span>.</p>}
        <div className="flex max-w-sm gap-2">
          <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" placeholder="Código de 6 cifras" aria-label="Código de confirmación" />
          <Button onClick={() => confirm.mutate({ code })} disabled={confirm.isPending || code.trim().length < 4}>{confirm.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirmar</Button>
        </div>
      </Section>
    );
  }

  if (account.state === "pending_link") {
    return (
      <Section icon={<Mail />} title="Abre el enlace del correo" help={`Zadarma ha enviado un enlace de confirmación a ${account.holderEmail ?? "el correo del titular"}. Ábrelo y vuelve aquí: la cuenta se activa sola al confirmarse.`}>
        <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>{refresh.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Ya lo he abierto: comprobar</Button>
      </Section>
    );
  }

  const ready = form.name.trim() && form.taxId.trim() && form.email.trim() && form.address.trim() && form.city.trim() && form.postalCode.trim();
  const canRegister = view !== "connect" && modalities.includes("reseller_api");
  const canConnect = view !== "register" && modalities.includes("existing_account");
  if (!canRegister && !canConnect) return null;
  return (
    <Section icon={<UserCheck />} title="Tu cuenta de telefonía" help={`${ACCOUNT_STATE_LABELS[account.state]}. La cuenta es de tu empresa: el saldo y los números se pagan directamente a Zadarma.`}>
      {canConnect && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-foreground">Conectar cuenta existente</p>
          <p className="text-xs text-muted-foreground">Copia tus claves de tu cuenta de Zadarma (Ajustes › Integraciones y API). Elephant las comprueba con una consulta de saldo (no se compra ni se llama a nadie) y reserva la cuenta para tu empresa: una cuenta solo puede estar vinculada a una empresa. Los números que ya tengas aparecerán después de «Actualizar desde Zadarma».</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Clave de usuario (key)"><Input value={own.userKey} onChange={(e) => setOwn((o) => ({ ...o, userKey: e.target.value }))} maxLength={128} autoComplete="off" /></Field>
            <Field label="Clave secreta (secret)"><Input type="password" value={own.userSecret} onChange={(e) => setOwn((o) => ({ ...o, userSecret: e.target.value }))} maxLength={128} autoComplete="off" /></Field>
          </div>
          <Button onClick={() => connect.mutate(own)} disabled={own.userKey.trim().length < 8 || own.userSecret.trim().length < 8 || connect.isPending}>{connect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Conectar mi cuenta</Button>
        </div>
      )}
      {canRegister && (
        <div className={canConnect ? "space-y-3 border-t pt-4" : "space-y-3"}>
          <p className="text-sm font-medium text-foreground">Registro desde Elephant</p>
          <p className="text-xs text-muted-foreground">Los datos del titular los exige el proveedor; se envían solo a Zadarma y la cuenta la confirmas tú en tu correo.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tipo de titular">
              <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.kind} onChange={(e) => set("kind", e.target.value)}>
                <option value="company">Empresa</option>
                <option value="individual">Autónomo o particular</option>
              </select>
            </Field>
            <Field label="Nombre o razón social"><Input value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={160} /></Field>
            <Field label="NIF / CIF"><Input value={form.taxId} onChange={(e) => set("taxId", e.target.value)} maxLength={40} /></Field>
            <Field label="Correo del titular" hint="Zadarma enviará aquí la confirmación."><Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} maxLength={160} /></Field>
            <Field label="Teléfono de contacto (opcional)"><Input value={form.phone} onChange={(e) => set("phone", e.target.value)} maxLength={30} /></Field>
            <Field label="País (código de 2 letras)"><Input value={form.country} onChange={(e) => set("country", e.target.value.toUpperCase().slice(0, 2))} maxLength={2} /></Field>
            <Field label="Dirección"><Input value={form.address} onChange={(e) => set("address", e.target.value)} maxLength={200} /></Field>
            <Field label="Ciudad"><Input value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={100} /></Field>
            <Field label="Código postal"><Input value={form.postalCode} onChange={(e) => set("postalCode", e.target.value)} maxLength={20} /></Field>
          </div>
          <Button variant="outline" onClick={() => register.mutate({ ...form, phone: form.phone.trim() || null })} disabled={!ready || register.isPending}>{register.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Activar cuenta</Button>
        </div>
      )}
    </Section>
  );
}

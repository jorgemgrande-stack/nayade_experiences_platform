/**
 * Credenciales SIP de la extensión del agente de voz (Elephant Voice). Separadas de las claves de la API de la cuenta:
 * la contraseña se escribe una vez, viaja al servidor, se cifra en la bóveda de la empresa y NUNCA vuelve a la pantalla.
 * Solo se muestra el estado y el usuario `<centralita>-<extensión>` (no es secreto). El servidor es la autoridad.
 */
import { useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelError, toastError } from "@/components/admin/PanelStates";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { useI18n } from "@/i18n/I18nProvider";
import { serviceFieldProps, serviceSecretProps } from "@/lib/credentialFields";

export function SipCredentialsCard({ outsideSteps }: { outsideSteps?: string[] }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const st = trpc.zadarma.sipStatus.useQuery(undefined, { retry: false });
  const [pbxId, setPbx] = useState("");
  const [extension, setExt] = useState("");
  const [password, setPass] = useState("");
  const [editing, setEditing] = useState(false);
  const done = () => { setPass(""); setPbx(""); setExt(""); setEditing(false); void utils.zadarma.sipStatus.invalidate(); void utils.zadarma.voicePlan.invalidate(); };
  const save = trpc.zadarma.saveSipCredentials.useMutation({ onSuccess: () => { toast.success(t("telefoniaSip.saved")); done(); }, onError: (e) => { setPass(""); toastError(e); } });
  const clear = trpc.zadarma.clearSipCredentials.useMutation({ onSuccess: () => { toast.success(t("telefoniaSip.removed")); done(); }, onError: (e) => toastError(e) });
  if (st.isError) return <PanelError error={st.error} onRetry={() => st.refetch()} />;
  if (st.isLoading || !st.data) return null;
  const configured = st.data.configured;
  const form = !configured || editing;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="sip-credentials">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium text-foreground"><KeyRound className="h-4 w-4" aria-hidden="true" />{t("telefoniaSip.title")}</p>
        <span className="text-sm text-muted-foreground" data-testid="sip-state">{configured ? t("telefoniaSip.configured", { login: st.data.login ?? "" }) : t("telefoniaSip.notConfigured")}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t("telefoniaSip.help")}</p>
      {form ? (
        <form
          className="grid gap-2 sm:grid-cols-3"
          autoComplete="off"
          onSubmit={(e) => { e.preventDefault(); save.mutate({ pbxId: pbxId.trim(), extension: extension.trim(), password }); }}
        >
          <label className="text-sm">{t("telefoniaSip.pbxId")}<Input inputMode="numeric" value={pbxId} onChange={(e) => setPbx(e.target.value)} maxLength={10} {...serviceFieldProps("sipPbxId")} /></label>
          <label className="text-sm">{t("telefoniaSip.extension")}<Input inputMode="numeric" value={extension} onChange={(e) => setExt(e.target.value)} maxLength={5} autoComplete="off" /></label>
          <label className="text-sm">{t("telefoniaSip.password")}<Input type="password" value={password} onChange={(e) => setPass(e.target.value)} maxLength={64} {...serviceSecretProps("sipPassword")} /></label>
          <p className="text-xs text-muted-foreground sm:col-span-3">{t("telefoniaSip.passwordHelp")}</p>
          <div className="flex gap-2 sm:col-span-3">
            <Button type="submit" size="sm" disabled={save.isPending || !pbxId || !extension || !password}>{configured ? t("telefoniaSip.replace") : t("telefoniaSip.save")}</Button>
            {configured && <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>×</Button>}
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{t("telefoniaSip.replace")}</Button>
          <Button size="sm" variant="outline" onClick={async () => { if (await confirmAction({ description: t("telefoniaSip.removeConfirm"), destructive: true })) clear.mutate(); }} disabled={clear.isPending}>{t("telefoniaSip.remove")}</Button>
        </div>
      )}
      {outsideSteps && outsideSteps.length > 0 && (
        <div className="text-sm">
          <p className="font-medium text-foreground">{t("telefoniaSip.outsideTitle")}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">{outsideSteps.map((s) => <li key={s}>{s}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

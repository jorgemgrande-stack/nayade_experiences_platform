/**
 * Registro de la autorización del titular de la cuenta de Zadarma para configurar su centralita por la API.
 * No concede acceso a nadie: la ven, la crean y la revocan los mismos administradores que ya gestionan la centralita
 * (el servidor es la autoridad). No contiene credenciales.
 */
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastError } from "@/components/admin/PanelStates";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { useI18n } from "@/i18n/I18nProvider";

export function PbxAuthorizationCard() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const st = trpc.zadarma.pbxAuthorization.useQuery(undefined, { retry: false });
  const [holder, setHolder] = useState("");
  const [ok, setOk] = useState(false);
  const done = () => { setHolder(""); setOk(false); void utils.zadarma.pbxAuthorization.invalidate(); };
  const grant = trpc.zadarma.authorizePbx.useMutation({ onSuccess: () => { toast.success(t("telefoniaAuth.granted")); done(); }, onError: (e) => toastError(e) });
  const revoke = trpc.zadarma.revokePbxAuthorization.useMutation({ onSuccess: () => { toast.success(t("telefoniaAuth.revoked")); done(); }, onError: (e) => toastError(e) });
  if (st.isLoading) return null;
  if (st.isError || !st.data) return <p role="alert" className="rounded-lg border border-border p-3 text-sm text-muted-foreground" data-testid="pbx-authorization-error">{t("telefoniaAuth.loadFailed")}</p>;
  const cur = st.data.current;
  return (
    <div className="space-y-3 rounded-lg border border-border p-3" data-testid="pbx-authorization">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-medium text-foreground"><ShieldCheck className="h-4 w-4" aria-hidden="true" />{t("telefoniaAuth.title")}</p>
        <span className="text-sm text-muted-foreground" data-testid="pbx-auth-state">{cur ? t("telefoniaAuth.state.granted", { holder: cur.holderName, date: cur.grantedAt.slice(0, 10) }) : t("telefoniaAuth.state.none")}</span>
      </div>
      <p className="text-sm text-muted-foreground">{t("telefoniaAuth.help")}</p>
      {st.data.requiredForRealApply && <p className="text-xs text-muted-foreground">{t("telefoniaAuth.realNeeded")}</p>}
      {cur ? (
        <Button size="sm" variant="outline" onClick={async () => { if (await confirmAction({ description: t("telefoniaAuth.revokeConfirm"), destructive: true })) revoke.mutate(); }} disabled={revoke.isPending}>{t("telefoniaAuth.revoke")}</Button>
      ) : (
        <form className="space-y-2" autoComplete="off" onSubmit={(e) => { e.preventDefault(); grant.mutate({ holderName: holder.trim(), confirmed: true }); }}>
          <label className="block text-sm">{t("telefoniaAuth.holder")}<Input value={holder} onChange={(e) => setHolder(e.target.value)} maxLength={120} autoComplete="off" /></label>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={ok} onChange={(e) => setOk(e.target.checked)} /><span>{t("telefoniaAuth.statement")}</span></label>
          <Button type="submit" size="sm" disabled={grant.isPending || !ok || holder.trim().length < 2}>{t("telefoniaAuth.grant")}</Button>
        </form>
      )}
      {st.data.history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">{t("telefoniaAuth.history")}</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground" data-testid="pbx-auth-history">{[...st.data.history].reverse().map((h, i) => <li key={i}>{t(`telefoniaAuth.ev.${h.action}`)} · {h.holderName} · {h.at.slice(0, 16).replace("T", " ")}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

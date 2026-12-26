import { Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";
import { setAdmin2Preference } from "./useAdmin2";

/**
 * Primera activación de la interfaz nueva desde la interfaz de siempre (piloto de Admin 2.0).
 * Solo se muestra a administradores de una empresa del piloto (el servidor añade la marca `admin_ui_pilot`) mientras la
 * interfaz nueva está apagada. Usa el mismo procedimiento que la paleta (config.setAdminUiVersion: permisos de ajustes,
 * historial de cambios y rechazo fuera del piloto) y retira la preferencia local que pudiera impedirlo.
 */
export function Admin2Invite() {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const enable = trpc.config.setAdminUiVersion.useMutation({
    onSuccess: () => {
      setAdmin2Preference(null);
      toast.success(t("be.palette.inviteDone"));
      void utils.config.getPublicSettings.invalidate();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <button
      type="button"
      data-testid="admin2-invite"
      title={t("be.palette.inviteTitle")}
      aria-label={t("be.palette.inviteTitle")}
      disabled={enable.isPending}
      onClick={() => enable.mutate({ enabled: true })}
      className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 text-xs font-medium text-foreground hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">{t("be.palette.inviteLabel")}</span>
    </button>
  );
}

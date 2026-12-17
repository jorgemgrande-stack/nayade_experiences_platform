/**
 * Aviso de acceso a la GESTIÓN de WhatsApp IA en la empresa interna (Mi Big Elephant). Distingue por qué no se puede administrar
 * (sesión corporativa no verificable, falta del permiso de gestión, rol de panel insuficiente) e indica el camino autorizado.
 * Solo informa: la autoridad es el servidor (`corporateManagementGate`, código WHATSAPP_CAPABILITY_REQUIRED). La bandeja y las
 * respuestas del equipo no dependen de este permiso. En empresas clientes `restricted` es false y no se muestra nada.
 */
import { LockKeyhole } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";

export type WhatsappBlockedState = "session_unverifiable" | "no_capability" | "no_panel_role";

export function useWhatsappPermissions() {
  return trpc.whatsappCloud.permissions.useQuery(undefined, { retry: false, staleTime: 15_000, refetchOnWindowFocus: true });
}

export function WhatsappAccessNotice({ state }: { state: WhatsappBlockedState }) {
  const { t } = useI18n();
  return (
    <div role="alert" data-testid="whatsapp-access-notice" data-state={state} className="space-y-2 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-foreground">
      <p className="flex items-center gap-2 font-semibold"><LockKeyhole className="h-4 w-4" />{t(`whatsappPermiso.${state}.title`)}</p>
      <p>{t(`whatsappPermiso.${state}.text`)}</p>
      <p className="text-muted-foreground"><span className="font-medium">{t("whatsappPermiso.pathLabel")}</span> {t(`whatsappPermiso.${state}.path`)}</p>
      <p className="text-xs text-muted-foreground">{t("whatsappPermiso.footnote")}</p>
    </div>
  );
}

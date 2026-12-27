/**
 * Acceso a las pantallas de GESTIÓN de telefonía en la empresa interna (Mi Big Elephant). Distingue por qué no se puede gestionar
 * (sesión corporativa no verificable, falta del permiso de gestión, falta de licencia Phone/Voice), indica el camino autorizado y
 * no monta las pantallas administrativas (sin acciones inutilizables). Solo informa: la autoridad es el servidor
 * (`corporateTelephonyGate`, código TELEPHONY_CAPABILITY_REQUIRED). En empresas clientes no hace nada (`restricted: false`).
 */
import type { ReactNode } from "react";
import { LockKeyhole } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { PanelLoading } from "@/components/admin/PanelStates";
import { trpc } from "@/lib/trpc";
import { useI18n } from "@/i18n/I18nProvider";

export type TelephonyAccessState = "ok" | "session_unverifiable" | "no_capability" | "no_panel_role" | "no_license";

export function useTelephonyPermissions() {
  const q = trpc.zadarma.permissions.useQuery(undefined, { retry: false, staleTime: 15_000, refetchOnWindowFocus: true });
  return { q, data: q.data };
}

export default function TelephonyAccessGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { q, data: d } = useTelephonyPermissions();
  if (q.isLoading) return <AdminLayout><PanelLoading /></AdminLayout>;
  // Sin respuesta (error de red) o empresa cliente: todo como siempre; el servidor responde por cada acción
  if (!d || !d.restricted || d.state === "ok") return <>{children}</>;
  const state = d.state as Exclude<TelephonyAccessState, "ok">;
  return (
    <AdminLayout>
      <div className="mx-auto max-w-3xl space-y-4">
        <PanelPageHeader className="mb-0" icon={<LockKeyhole />} title={t("telefoniaPermiso.title")} description={t("telefoniaPermiso.description")} />
        <div role="alert" data-testid="telephony-access-notice" data-state={state} className="space-y-2 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm text-foreground">
          <p className="font-semibold">{t(`telefoniaPermiso.${state}.title`)}</p>
          <p>{t(`telefoniaPermiso.${state}.text`)}</p>
          <p className="text-muted-foreground"><span className="font-medium">{t("telefoniaPermiso.pathLabel")}</span> {t(`telefoniaPermiso.${state}.path`)}</p>
          {state === "no_license" && d.licenseReason ? <p className="text-muted-foreground">{d.licenseReason}</p> : null}
        </div>
        <p className="text-xs text-muted-foreground">{t("telefoniaPermiso.footnote")}</p>
      </div>
    </AdminLayout>
  );
}

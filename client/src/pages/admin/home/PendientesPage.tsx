/**
 * /admin/pendientes (Admin 2.0, referencia `todo`): lo que espera a tu equipo, agrupado en actividad, contrato y
 * configuración, con enlace al registro filtrado. Datos reales (las mismas lecturas del Inicio); solo contadores de
 * telefonía y WhatsApp, sin teléfonos, nombres de llamadas ni extractos de mensajes.
 *
 * Estados: sin permiso (rol sin acceso al seguimiento), sin fuentes (el plan no incluye módulos con pendientes), carga,
 * error de lectura con reintento, lista parcial con aviso y «Todo al día». Un módulo opcional sin contratar no es un
 * pendiente. Abrir una llamada perdida no la resuelve: se gestiona en la centralita.
 */
import { Link, Redirect } from "wouter";
import { CheckCircle2, Plus } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { PanelError } from "@/components/admin/PanelStates";
import { useI18n } from "@/i18n/I18nProvider";
import { PendingRow } from "@/components/be-ui/home/PendingList";
import { PENDING_GROUPS, type PendingGroup } from "@/components/be-ui/home/pendientesModel";
import { usePendientes } from "@/components/be-ui/home/usePendientes";
import { usePeriod } from "./HomeBlocks";
import { useAdmin2 } from "@/components/be-ui/useAdmin2";
import { trpc } from "@/lib/trpc";

export default function PendientesPage() {
  const { t } = useI18n();
  const { data: publicSettings } = trpc.config.getPublicSettings.useQuery(undefined, { staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false });
  const admin2 = useAdmin2(publicSettings);
  const [days] = usePeriod();
  const p = usePendientes(days);
  const a = p.access;
  const canNewTask = a.canTasks && a.sub.canWrite("crm-tasks");
  const modeLoading = a.sub.mode === "loading";

  // Interfaz anterior (solo por dirección directa): esta pantalla pertenece a Admin 2.0; el Inicio de siempre reúne ya sus avisos
  if (publicSettings && !admin2.active) return <Redirect to="/admin" />;

  const body = (() => {
    if (modeLoading || (a.sub.mode === "tasks" && !a.isSales && a.sub.isLoading)) return <Skeleton label={t("home.pending.loading")} />;
    if (!a.isSales) return <State icon="lock" title={t("home.pend.noAccess")} text={t("home.pend.noAccessText")} />;
    if (p.loading && p.items.length === 0) return <Skeleton label={t("home.pending.loading")} />;
    if (p.failed && p.items.length === 0) return <div className="be-home-card be-home-pad"><PanelError error={undefined} onRetry={p.retry} title={t("home.pend.loadError")} /></div>;
    if (!p.anySource) return <State icon="info" title={t("home.pend.noSources")} text={t("home.pend.noSourcesText")} />;
    if (p.items.length === 0) return <State icon="ok" title={t("home.pend.allClear")} text={t("home.pend.allClearText")} />;
    return (
      <>
        {p.partial && (
          <div className="be-home-notice" role="alert">
            <span>{t("home.pend.partial")}</span>
            <button type="button" onClick={() => p.retry()}>{t("common.retry")}</button>
          </div>
        )}
        <div className="be-home-card be-home-list" data-testid="pendientes-lista">
          {PENDING_GROUPS.map((g: PendingGroup) => {
            const rows = p.items.filter((x) => x.group === g);
            if (rows.length === 0) return null;
            return (
              <section key={g} aria-labelledby={`pend-${g}`} data-group={g}>
                <h2 id={`pend-${g}`} className="be-home-group">{t(`home.pend.group.${g}`)} <span className="be-home-count">{rows.reduce((s, x) => s + x.n, 0)}</span></h2>
                <div>{rows.map((it) => <PendingRow key={it.id} item={it} />)}</div>
              </section>
            );
          })}
        </div>
      </>
    );
  })();

  return (
    <AdminLayout>
      <div className="be-home be-home-pending" data-be="pendientes" data-admin2={admin2.active ? "1" : "0"}>
        <div className="be-home-heading">
          <div>
            <h1>{t("home.pend.title")}</h1>
            <p>{t("home.pend.subtitle")}</p>
          </div>
          {canNewTask && (
            <div className="be-home-row be-home-heading-actions">
              <Link href="/admin/crm/tareas" className="be-home-btn be-home-primary" data-testid="pend-new-task"><Plus size={17} strokeWidth={1.85} aria-hidden="true" />{t("home.pend.newTask")}</Link>
            </div>
          )}
        </div>
        {body}
      </div>
    </AdminLayout>
  );
}

function Skeleton({ label }: { label: string }) {
  return (
    <div className="be-home-card be-home-skel-list be-home-pad" aria-busy="true">
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3].map((i) => <span key={i} className="be-home-skel animate-pulse" style={{ height: 48 }} aria-hidden="true" />)}
    </div>
  );
}

function State({ icon, title, text }: { icon: "ok" | "lock" | "info"; title: string; text: string }) {
  return (
    <div className="be-home-card be-home-state" role="status" data-testid="pendientes-estado" data-state={icon}>
      <span className={`be-home-badge ${icon === "ok" ? "be-home-tone-green" : "be-home-tone-blue"}`} aria-hidden="true"><CheckCircle2 size={18} strokeWidth={1.85} /></span>
      <span className="be-home-grow"><b>{title}</b><small>{text}</small></span>
    </div>
  );
}

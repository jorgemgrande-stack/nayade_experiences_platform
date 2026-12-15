/**
 * Web › Redirecciones: conserva los enlaces antiguos cuando cambias la dirección de una página o un producto.
 * Solo rutas de tu propia web (nunca otros dominios). El servidor avisa de bucles, cadenas y rutas que ya existen.
 */
import { confirmAction } from "@/components/admin/ConfirmHost";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowRight, CornerDownRight, Pencil, Plus, Trash2 } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PanelEmpty, PanelLoading, toastError } from "@/components/admin/PanelStates";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { useI18n } from "@/i18n/I18nProvider";
import { PanelError } from "@/components/admin/PanelStates";
import { PanelCellMain, PanelDataList, PanelPageHeader, PanelRowActions, StatusBadge } from "@/components/admin/PanelUi";
import CmsSectionNav from "./CmsSectionNav";
import { StudioPermissionNotice } from "@/hooks/useStudioPermissions";

type Form = { id?: number; fromPath: string; toPath: string; statusCode: 301 | 302; isActive: boolean; note: string };
const EMPTY: Form = { fromPath: "", toPath: "", statusCode: 301, isActive: true, note: "" };

export default function Redirecciones() {
  const tx = useStudioText();
  const { format } = useI18n();
  const utils = trpc.useUtils();
  const list = trpc.redirects.list.useQuery();
  const log = trpc.redirects.log.useQuery({ limit: 30 });
  const [form, setForm] = useState<Form | null>(null);
  const refresh = () => { void utils.redirects.list.invalidate(); void utils.redirects.log.invalidate(); };
  const done = (msg: string) => () => { setForm(null); refresh(); toast.success(msg); };
  const create = trpc.redirects.create.useMutation({ onSuccess: done(tx("Redirección creada.")), onError: (e) => toastError(e) });
  const update = trpc.redirects.update.useMutation({ onSuccess: done(tx("Redirección guardada.")), onError: (e) => toastError(e) });
  const remove = trpc.redirects.delete.useMutation({ onSuccess: () => { refresh(); toast.success(tx("Redirección eliminada.")); }, onError: (e) => toastError(e) });
  const busy = create.isPending || update.isPending;

  const save = () => {
    if (!form) return;
    const body = { fromPath: form.fromPath.trim(), toPath: form.toPath.trim(), statusCode: form.statusCode, isActive: form.isActive, note: form.note.trim() || null };
    if (form.id) update.mutate({ ...body, id: form.id });
    else create.mutate(body);
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <CmsSectionNav />
        <StudioPermissionNotice level="admin" />
        <PanelPageHeader
          className="mb-0"
          icon={<CornerDownRight />}
          title={tx("Redirecciones de tu web")}
          description={tx("Si cambias la dirección de una página o de un producto, añade aquí la antigua y quienes tengan el enlace guardado llegarán a la nueva (y los buscadores la heredan). Solo se redirige dentro de tu web. Cada cambio queda registrado.")}
          actions={<Button onClick={() => setForm({ ...EMPTY })}><Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />{tx("Nueva redirección")}</Button>}
        />
        {list.isError && <PanelError error={list.error} onRetry={() => void list.refetch()} />}

        {form && (
          <div className="space-y-3 rounded-xl border p-4">
            <h2 className="font-semibold">{form.id ? tx("Modificar redirección") : tx("Nueva redirección")}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <div>
                <Label htmlFor="rd-from">{tx("Dirección antigua")}</Label>
                <Input id="rd-from" value={form.fromPath} placeholder="/programa-antiguo" onChange={(e) => setForm({ ...form, fromPath: e.target.value })} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="rd-to">{tx("Dirección nueva")}</Label>
                <Input id="rd-to" value={form.toPath} placeholder="/tienda/reconnect" onChange={(e) => setForm({ ...form, toPath: e.target.value })} className="mt-1" />
              </div>
              <div>
                <Label htmlFor="rd-note">{tx("Nota (opcional)")}</Label>
                <Input id="rd-note" value={form.note} maxLength={255} onChange={(e) => setForm({ ...form, note: e.target.value })} className="mt-1" />
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <label className="flex items-center gap-2 text-sm"><input type="radio" checked={form.statusCode === 301} onChange={() => setForm({ ...form, statusCode: 301 })} />{" "}{tx("Permanente (301)")}</label>
                <label className="flex items-center gap-2 text-sm"><input type="radio" checked={form.statusCode === 302} onChange={() => setForm({ ...form, statusCode: 302 })} />{" "}{tx("Temporal (302)")}</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />{" "}{tx("Activa")}</label>
              </div>
            </div>
            <div className="flex gap-2">
              <Button onClick={save} disabled={busy || !form.fromPath.trim() || !form.toPath.trim()}>{busy ? tx("Guardando…") : tx("Guardar")}</Button>
              <Button variant="outline" onClick={() => setForm(null)}>{tx("Cancelar")}</Button>
            </div>
          </div>
        )}

        {list.isLoading ? (
          <PanelLoading label={tx("Cargando…")} />
        ) : list.data && list.data.length === 0 ? (
          <PanelEmpty icon={<CornerDownRight className="h-6 w-6" />} title={tx("Todavía no hay redirecciones.")} />
        ) : (
          <PanelDataList
            caption={tx("Redirecciones de tu web")}
            rows={list.data ?? []}
            rowKey={(r) => r.id}
            columns={[
              { key: "from", header: tx("Antigua"), cell: (r) => <PanelCellMain title={r.fromPath} subtitle={r.note || undefined} mono /> },
              { key: "to", header: tx("Nueva"), cell: (r) => <span className="flex items-center gap-2 font-mono text-xs"><ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />{r.toPath}</span> },
              { key: "type", header: tx("Tipo"), mobile: "body", cell: (r) => <StatusBadge tone={r.isActive ? "success" : "neutral"}>{r.isActive ? r.statusCode : tx("{statusCode} · apagada", { statusCode: r.statusCode })}</StatusBadge> },
              { key: "hits", header: tx("Usos"), align: "right", mobile: "amount", className: "tabular-nums", cell: (r) => r.hits },
              {
                key: "actions", header: tx("Acciones"), align: "right", mobile: "footer", headerClassName: "w-px whitespace-nowrap", className: "whitespace-nowrap align-middle",
                cell: (r) => (
                  <PanelRowActions
                    name={r.fromPath}
                    moreLabel={tx("Más opciones")}
                    primary={{ label: tx("Modificar"), icon: <Pencil className="h-4 w-4" aria-hidden="true" />, onSelect: () => setForm({ id: r.id, fromPath: r.fromPath, toPath: r.toPath, statusCode: r.statusCode === 302 ? 302 : 301, isActive: r.isActive, note: r.note ?? "" }) }}
                    menu={[{ label: tx("Eliminar"), icon: <Trash2 />, destructive: true, onSelect: async () => { if ((await confirmAction({ description: tx("¿Eliminar la redirección desde {fromPath}? Los enlaces antiguos dejarán de funcionar.", { fromPath: r.fromPath }), destructive: true }))) remove.mutate({ id: r.id }); } }]}
                  />
                ),
              },
            ]}
          />
        )}

        <div>
          <h2 className="mb-2 font-semibold">{tx("Últimos cambios")}</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">
            {(log.data ?? []).map((l) => (
              <li key={l.id}>{format.dateTime(l.createdAt, { day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })} · {l.actorName ?? "—"} · {l.action === "create" ? tx("creó") : l.action === "update" ? tx("modificó") : tx("eliminó")} <span className="font-mono text-xs">{l.fromPath}{l.toPath ? tx(" → {toPath}", { toPath: l.toPath }) : ""}</span></li>
            ))}
            {log.data && log.data.length === 0 && <li>{tx("Sin cambios todavía.")}</li>}
          </ul>
        </div>
      </div>
    </AdminLayout>
  );
}

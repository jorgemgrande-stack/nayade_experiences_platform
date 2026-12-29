/**
 * Adaptador visual de «Conocimiento de mi empresa». Todas las piezas de terceros (shadcn/ui, PanelUi…) que usa la
 * pantalla entran por aquí, de modo que puedan sustituirse por la biblioteca be-ui cambiando solo este archivo.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { TONE_SURFACE } from "@/lib/panelTones";
import { Label } from "@/components/ui/label";
import { PanelError as BaseError } from "@/components/admin/PanelStates";
import { useI18n } from "@/i18n/I18nProvider";
import type { UiTone } from "./logic";

export { Button } from "@/components/ui/button";
export { Input } from "@/components/ui/input";
export { Textarea } from "@/components/ui/textarea";
export { Switch } from "@/components/ui/switch";
export { Checkbox } from "@/components/ui/checkbox";
export { Label } from "@/components/ui/label";
export { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
export { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
export { PanelPageHeader, PanelDataList, PanelCellMain, PanelRowActions, StatusBadge, type PanelColumn, type PanelRowAction } from "@/components/admin/PanelUi";
export { PanelEmpty, PanelLoading } from "@/components/admin/PanelStates";
export { MetricCard } from "@/components/admin/PanelVisual";
export { confirmAction } from "@/components/admin/ConfirmHost";

/** Campo de formulario: etiqueta, control, ayuda y error asociados. */
export function Field({ label, htmlFor, hint, error, children, className }: { label: string; htmlFor?: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
    </div>
  );
}

/** Recuadro de aviso por significado (nunca colores fijos). */
export function Notice({ tone = "info", title, children, className }: { tone?: UiTone; title?: string; children?: ReactNode; className?: string }) {
  return (
    <div role={tone === "danger" || tone === "warning" ? "alert" : "status"} className={cn("rounded-xl border p-4 text-sm", TONE_SURFACE[tone], className)}>
      {title && <p className="font-medium text-foreground">{title}</p>}
      {children && <div className={cn("text-foreground", title && "mt-1")}>{children}</div>}
    </div>
  );
}

/** Un 412 al leer significa que la empresa no está preparada: aviso claro, sin reintento ni detalle interno. */
export function PanelError(props: Parameters<typeof BaseError>[0]) {
  const { t } = useI18n();
  if ((props.error as { data?: { code?: string } } | null)?.data?.code !== "PRECONDITION_FAILED") return <BaseError {...props} />;
  return <Notice tone="warning" title={t("conocimiento.notPrepared.title")} className={props.className}>{t("conocimiento.notPrepared.description")}</Notice>;
}

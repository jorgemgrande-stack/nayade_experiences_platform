/**
 * Panel Admin: Series de Numeración
 * Gestión centralizada de los contadores de documentos del sistema.
 */
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import { AlertTriangle, RefreshCw, Edit2, History, Hash } from "lucide-react";
import { useI18n } from "@/i18n/I18nProvider";
import AdminLayout from "@/components/AdminLayout";
import { PanelPageHeader } from "@/components/admin/PanelUi";

const DOC_TYPES = ["presupuesto", "factura", "reserva", "tpv", "cupon", "liquidacion", "anulacion"];

const DOC_TYPE_COLORS: Record<string, string> = {
  presupuesto: "bg-info/10 text-info",
  factura: "bg-success/10 text-success",
  reserva: "bg-primary/10 text-primary",
  tpv: "bg-warning/10 text-warning",
  cupon: "bg-warning/10 text-warning",
  liquidacion: "bg-danger/10 text-danger",
  anulacion: "bg-gray-100 text-gray-800",
};

export default function DocumentNumbersAdmin() {
  const utils = trpc.useUtils();
  const { t, format } = useI18n();
  const typeLabel = (k: string | undefined) => (k && DOC_TYPES.includes(k) ? t(`documentNumbers.types.${k}`) : k);

  const { data: counters, isLoading, error: countersError, refetch: refetchCounters } = trpc.documentNumbers.getCounters.useQuery();

  // Edit prefix dialog
  const [editDialog, setEditDialog] = useState<{
    open: boolean;
    documentType: string;
    year: number;
    currentPrefix: string;
    newPrefix: string;
  }>({ open: false, documentType: "", year: 0, currentPrefix: "", newPrefix: "" });

  // Reset counter dialog
  const [resetDialog, setResetDialog] = useState<{
    open: boolean;
    documentType: string;
    year: number;
    currentNumber: number;
    newValue: string;
  }>({ open: false, documentType: "", year: 0, currentNumber: 0, newValue: "" });

  // Logs dialog
  const [logsDialog, setLogsDialog] = useState<{
    open: boolean;
    documentType?: string;
  }>({ open: false });

  const { data: logs, isLoading: logsLoading } = trpc.documentNumbers.getLogs.useQuery(
    { documentType: logsDialog.documentType as any, limit: 100 },
    { enabled: logsDialog.open }
  );

  const updatePrefix = trpc.documentNumbers.updatePrefix.useMutation({
    onSuccess: () => {
      utils.documentNumbers.getCounters.invalidate();
      setEditDialog(d => ({ ...d, open: false }));
      toast.success(t("documentNumbers.prefixUpdated"), { description: t("documentNumbers.prefixUpdatedDesc") });
    },
    onError: (err) => toast.error(t("documentNumbers.error"), { description: err.message }),
  });

  const resetCounter = trpc.documentNumbers.resetCounter.useMutation({
    onSuccess: () => {
      utils.documentNumbers.getCounters.invalidate();
      setResetDialog(d => ({ ...d, open: false }));
      toast.success(t("documentNumbers.counterReset"), { description: t("documentNumbers.counterResetDesc") });
    },
    onError: (err) => toast.error(t("documentNumbers.error"), { description: err.message }),
  });

  const nextNumber = (counter: { prefix: string; year: number; currentNumber: number }) =>
    `${counter.prefix}-${counter.year}-${String(counter.currentNumber + 1).padStart(4, "0")}`;

  return (
    <AdminLayout>
    <div data-be="adm-numeracion" className="space-y-6">
      <PanelPageHeader icon={<Hash />} title={t("documentNumbers.title")} description={t("documentNumbers.subtitle")} />

      {/* Aviso importante */}
      <div className="flex items-start gap-3 p-4 rounded-lg border border-warning/40 bg-warning/10 text-warning">
        <AlertTriangle className="h-5 w-5 mt-0.5 flex-shrink-0" />
        <div className="text-sm">
          <strong>{t("documentNumbers.importantLabel")}</strong> {t("documentNumbers.important")}
        </div>
      </div>

      {/* Tabla de contadores */}
      <Card>
        <CardHeader>
          <CardTitle>{t("documentNumbers.activeCounters")}</CardTitle>
          <CardDescription>{t("documentNumbers.activeCountersDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          {countersError ? (
            <PanelError title={t("documentNumbers.loadError")} error={countersError} onRetry={() => void refetchCounters()} />
          ) : isLoading ? (
            <PanelLoading label={t("documentNumbers.loading")} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("documentNumbers.colType")}</TableHead>
                  <TableHead>{t("documentNumbers.colYear")}</TableHead>
                  <TableHead>{t("documentNumbers.colPrefix")}</TableHead>
                  <TableHead>{t("documentNumbers.colLast")}</TableHead>
                  <TableHead>{t("documentNumbers.colNext")}</TableHead>
                  <TableHead className="text-right">{t("documentNumbers.colActions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(counters ?? []).length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="p-2">
                      <PanelEmpty icon={<Hash className="h-5 w-5" />} title={t("documentNumbers.noCounters")} className="sticky left-0 md:mx-auto w-[calc(100vw-7rem)] max-w-lg border-0 bg-transparent" />
                    </TableCell>
                  </TableRow>
                )}
                {(counters ?? []).map((counter) => (
                  <TableRow key={`${counter.documentType}-${counter.year}`}>
                    <TableCell>
                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${DOC_TYPE_COLORS[counter.documentType] ?? "bg-gray-100 text-gray-800"}`}>
                        {typeLabel(counter.documentType)}
                      </span>
                    </TableCell>
                    <TableCell className="font-mono">{counter.year}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono">{counter.prefix}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {counter.currentNumber === 0
                        ? "—"
                        : `${counter.prefix}-${counter.year}-${String(counter.currentNumber).padStart(4, "0")}`}
                    </TableCell>
                    <TableCell className="font-mono font-semibold text-primary">
                      {nextNumber(counter)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setEditDialog({
                            open: true,
                            documentType: counter.documentType,
                            year: counter.year,
                            currentPrefix: counter.prefix,
                            newPrefix: counter.prefix,
                          })}
                          title={t("documentNumbers.editPrefix")}
                          aria-label={`${t("documentNumbers.editPrefix")}: ${typeLabel(counter.documentType)} ${counter.year}`}
                        >
                          <Edit2 className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setResetDialog({
                            open: true,
                            documentType: counter.documentType,
                            year: counter.year,
                            currentNumber: counter.currentNumber,
                            newValue: String(counter.currentNumber),
                          })}
                          title={t("documentNumbers.resetCounter")}
                          aria-label={`${t("documentNumbers.resetCounter")}: ${typeLabel(counter.documentType)} ${counter.year}`}
                        >
                          <RefreshCw className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Botón de historial */}
      <div className="flex justify-end">
        <Button
          variant="outline"
          onClick={() => setLogsDialog({ open: true })}
        >
          <History className="h-4 w-4 mr-2" />
          {t("documentNumbers.viewHistory")}
        </Button>
      </div>

      {/* Dialog: editar prefijo */}
      <Dialog open={editDialog.open} onOpenChange={(o) => setEditDialog(d => ({ ...d, open: o }))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("documentNumbers.editTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <p className="text-sm text-muted-foreground mb-1">
                {t("documentNumbers.series")} <strong>{typeLabel(editDialog.documentType)}</strong> {t("documentNumbers.yearLine", { year: editDialog.year })}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("documentNumbers.currentPrefix")} <code className="bg-muted px-1 rounded">{editDialog.currentPrefix}</code>
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">{t("documentNumbers.newPrefixLabel")}</label>
              <Input
                value={editDialog.newPrefix}
                onChange={(e) => setEditDialog(d => ({ ...d, newPrefix: e.target.value.toUpperCase() }))}
                placeholder={t("documentNumbers.newPrefixPlaceholder")}
                maxLength={16}
              />
            </div>
            <p className="text-xs text-warning bg-warning/10 p-2 rounded border border-warning/40">
              {t("documentNumbers.prefixNote")}
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditDialog(d => ({ ...d, open: false }))}>{t("common.cancel")}</Button>
            <Button
              onClick={() => updatePrefix.mutate({
                documentType: editDialog.documentType as any,
                year: editDialog.year,
                newPrefix: editDialog.newPrefix,
              })}
              disabled={updatePrefix.isPending || !editDialog.newPrefix || editDialog.newPrefix === editDialog.currentPrefix}
            >
              {updatePrefix.isPending ? t("documentNumbers.saving") : t("documentNumbers.savePrefix")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: resetear contador */}
      <Dialog open={resetDialog.open} onOpenChange={(o) => setResetDialog(d => ({ ...d, open: o }))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("documentNumbers.resetTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="flex items-start gap-3 p-3 rounded-lg border border-danger/40 bg-danger/10 text-danger">
              <AlertTriangle className="h-5 w-5 mt-0.5 flex-shrink-0" />
              <p className="text-sm">
                <strong>{t("documentNumbers.irreversible")}</strong> {t("documentNumbers.irreversibleText")}
              </p>
            </div>
            <div>
              <p className="text-sm text-muted-foreground mb-1">
                {t("documentNumbers.series")} <strong>{typeLabel(resetDialog.documentType)}</strong> {t("documentNumbers.yearLine", { year: resetDialog.year })}
              </p>
              <p className="text-sm text-muted-foreground">
                {t("documentNumbers.currentValue")} <code className="bg-muted px-1 rounded">{resetDialog.currentNumber}</code>
              </p>
            </div>
            <div>
              <label className="text-sm font-medium mb-1 block">{t("documentNumbers.newValueLabel")}</label>
              <Input
                type="number"
                min={0}
                value={resetDialog.newValue}
                onChange={(e) => setResetDialog(d => ({ ...d, newValue: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground mt-1">
                {t("documentNumbers.nextDoc", { n: parseInt(resetDialog.newValue || "0") + 1 })}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetDialog(d => ({ ...d, open: false }))}>{t("common.cancel")}</Button>
            <Button
              variant="destructive"
              onClick={() => resetCounter.mutate({
                documentType: resetDialog.documentType as any,
                year: resetDialog.year,
                newValue: parseInt(resetDialog.newValue),
              })}
              disabled={resetCounter.isPending || resetDialog.newValue === ""}
            >
              {resetCounter.isPending ? t("documentNumbers.resetting") : t("documentNumbers.confirmReset")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: historial de logs */}
      <Dialog open={logsDialog.open} onOpenChange={(o) => setLogsDialog(d => ({ ...d, open: o }))}>
        <DialogContent className="max-w-3xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("documentNumbers.historyTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex gap-2">
              <Select
                value={logsDialog.documentType ?? "all"}
                onValueChange={(v) => setLogsDialog(d => ({ ...d, documentType: v === "all" ? undefined : v }))}
              >
                <SelectTrigger className="w-48">
                  <SelectValue placeholder={t("documentNumbers.allTypes")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("documentNumbers.allTypes")}</SelectItem>
                  {DOC_TYPES.map((k) => (
                    <SelectItem key={k} value={k}>{typeLabel(k)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {logsLoading ? (
              <PanelLoading label={t("documentNumbers.loadingHistory")} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("documentNumbers.colNumber")}</TableHead>
                    <TableHead>{t("documentNumbers.colKind")}</TableHead>
                    <TableHead>{t("documentNumbers.colContext")}</TableHead>
                    <TableHead>{t("documentNumbers.colBy")}</TableHead>
                    <TableHead>{t("documentNumbers.colDate")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(logs ?? []).map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="font-mono font-semibold">{log.documentNumber}</TableCell>
                      <TableCell>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${DOC_TYPE_COLORS[log.documentType] ?? "bg-gray-100 text-gray-800"}`}>
                          {typeLabel(log.documentType)}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{log.context ?? "—"}</TableCell>
                      <TableCell className="text-xs">{log.generatedBy ?? "system"}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {format.dateTime(log.generatedAt, { dateStyle: "short", timeStyle: "medium" })}
                      </TableCell>
                    </TableRow>
                  ))}
                  {(logs ?? []).length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="p-2">
                        <PanelEmpty icon={<History className="h-5 w-5" />} title={t("documentNumbers.noLogs")} className="sticky left-0 md:mx-auto w-[calc(100vw-7rem)] max-w-lg border-0 bg-transparent" />
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
    </AdminLayout>
  );
}

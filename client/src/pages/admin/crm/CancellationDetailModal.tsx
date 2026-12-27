import { useState, useRef, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  X, User, Mail, Phone, Calendar, Hash,
  Clock, CheckCircle2, XCircle, FileQuestion, AlertTriangle,
  Archive, Banknote, Gift, Plus,
  ChevronDown, ChevronUp, CloudLightning, HeartPulse, Car, HelpCircle,
  Link, Search, MessageSquareWarning, ShoppingBag, Users, PackagePlus, Euro,
  RotateCcw, Settings,
} from "lucide-react";
import { toast } from "sonner";
import { toastError } from "@/lib/errorMessage";
import { useVocabulary } from "@/lib/vocabulary";

import { useI18n } from "@/i18n/I18nProvider";
import { PanelError } from "@/components/admin/PanelStates";
// ─── Types ────────────────────────────────────────────────────────────────────
type ActionPanel = "none" | "rechazar" | "aceptar" | "solicitar_docs" | "incidencia" | "cerrar" | "nota" | "vincular" | "reclamacion" | "marcar_devolucion" | "revertir_resolucion" | "cambiar_financiero" | "reenviar_emails";

// ─── Constants ────────────────────────────────────────────────────────────────
const REASON_LABELS: Record<string, string> = {
  meteorologicas: "crmCancellations.lbl_REASON_meteorologicas",
  accidente: "crmCancellations.lbl_REASON_accidente",
  enfermedad: "crmCancellations.lbl_REASON_enfermedad",
  desistimiento: "crmCancellations.lbl_REASON_desistimiento",
  otra: "crmCancellations.lbl_REASON_otra",
};

const OP_STATUS_LABELS: Record<string, string> = {
  recibida: "crmCancellations.lbl_OP_recibida",
  en_revision: "crmCancellations.lbl_OP_en_revision",
  pendiente_documentacion: "crmCancellations.lbl_OP_pendiente_documentacion",
  pendiente_decision: "crmCancellations.lbl_OP_pendiente_decision",
  resuelta: "crmCancellations.lbl_OP_resuelta",
  cerrada: "crmCancellations.lbl_OP_cerrada",
  incidencia: "crmCancellations.lbl_OP_incidencia",
};

const RES_STATUS_LABELS: Record<string, string> = {
  sin_resolver: "crmCancellations.lbl_RES_sin_resolver",
  rechazada: "crmCancellations.lbl_RES_rechazada",
  aceptada_total: "crmCancellations.lbl_RES_aceptada_total",
  aceptada_parcial: "crmCancellations.lbl_RES_aceptada_parcial",
};

const FIN_STATUS_LABELS: Record<string, string> = {
  sin_compensacion: "crmCancellations.lbl_FIN_sin_compensacion",
  pendiente_devolucion: "crmCancellations.lbl_FIN_pendiente_devolucion",
  devuelta_economicamente: "crmCancellations.lbl_FIN_devuelta_economicamente",
  pendiente_bono: "crmCancellations.lbl_FIN_pendiente_bono",
  compensada_bono: "crmCancellations.lbl_FIN_compensada_bono",
  compensacion_mixta: "crmCancellations.lbl_FIN_compensacion_mixta",
  incidencia_economica: "crmCancellations.lbl_FIN_incidencia_economica",
};

// ─── Sub-components ───────────────────────────────────────────────────────────
function ReasonIcon({ reason }: { reason: string }) {
  const icons: Record<string, React.ReactNode> = {
    meteorologicas: <CloudLightning className="w-4 h-4 text-info" />,
    accidente: <Car className="w-4 h-4 text-danger" />,
    enfermedad: <HeartPulse className="w-4 h-4 text-primary" />,
    desistimiento: <HelpCircle className="w-4 h-4 text-warning" />,
    otra: <HelpCircle className="w-4 h-4 text-muted-foreground" />,
  };
  return <>{icons[reason] ?? <HelpCircle className="w-4 h-4 text-muted-foreground" />}</>;
}

function StatusBadge({ label, className }: { label: string; className?: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${className ?? "bg-muted-foreground/10 text-muted-foreground border-muted-foreground/20"}`}>
      {label}
    </span>
  );
}

function ActionButton({
  label, icon, color, active, onClick,
}: {
  label: string;
  icon: React.ReactNode;
  color: string;
  active: boolean;
  onClick: () => void;
}) {
  const colorMap: Record<string, string> = {
    red: "border-danger/30 hover:bg-danger/10 text-danger",
    green: "border-success/30 hover:bg-success/10 text-success",
    amber: "border-warning/30 hover:bg-warning/10 text-warning",
    blue: "border-info/30 hover:bg-info/10 text-info",
    orange: "border-warning/30 hover:bg-warning/10 text-warning",
    gray: "border-muted-foreground/30 hover:bg-muted-foreground/10 text-muted-foreground",
    purple: "border-primary/30 hover:bg-primary/10 text-primary",
  };
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition-all ${colorMap[color] ?? colorMap.gray} ${active ? "ring-1 ring-border bg-foreground/5" : ""}`}
    >
      {icon}
      <span>{label}</span>
      {active ? <ChevronUp className="w-3 h-3 ml-auto" /> : <ChevronDown className="w-3 h-3 ml-auto" />}
    </button>
  );
}

function ActionPanelWrapper({ title, color, children }: { title: string; color: string; children: React.ReactNode }) {
  const colorMap: Record<string, string> = {
    red: "border-danger/20 bg-danger/5",
    green: "border-success/20 bg-success/5",
    amber: "border-warning/20 bg-warning/5",
    blue: "border-info/20 bg-info/5",
    orange: "border-warning/20 bg-warning/5",
    gray: "border-muted-foreground/20 bg-muted-foreground/5",
    purple: "border-primary/20 bg-primary/5",
  };
  return (
    <div className={`mt-3 rounded-xl border p-4 space-y-3 ${colorMap[color] ?? colorMap.gray}`}>
      <p className="text-xs font-semibold text-foreground/80 uppercase tracking-wide">{title}</p>
      {children}
    </div>
  );
}

function TimelineEntry({ log }: { log: { id: number; actionType: string; adminUserName: string | null; payload: Record<string, unknown> | null; createdAt: Date } }) {
  const { t, format } = useI18n();
  const icons: Record<string, React.ReactNode> = {
    created: <Plus className="w-3 h-3" />,
    rejected: <XCircle className="w-3 h-3 text-danger" />,
    accepted_total: <CheckCircle2 className="w-3 h-3 text-success" />,
    accepted_partial: <CheckCircle2 className="w-3 h-3 text-warning" />,
    doc_requested: <FileQuestion className="w-3 h-3 text-info" />,
    incidence: <AlertTriangle className="w-3 h-3 text-warning" />,
    closed: <Archive className="w-3 h-3 text-muted-foreground" />,
    note_added: <Plus className="w-3 h-3 text-info" />,
    voucher_generated: <Gift className="w-3 h-3 text-primary" />,
    email_sent: <Mail className="w-3 h-3 text-muted-foreground" />,
    client_reclamation: <MessageSquareWarning className="w-3 h-3 text-danger" />,
  };
  const ACTION_LABELS: Record<string, string> = {
    created: t("crmCancellations.solicitudCreada"),
    rejected: t("crmCancellations.solicitudRechazada"),
    accepted_total: t("crmCancellations.aceptadaCompensacionTotal"),
    accepted_partial: t("crmCancellations.aceptadaCompensacionParcial"),
    doc_requested: t("crmCancellations.documentacionSolicitada"),
    incidence: t("crmCancellations.incidenciaRegistrada"),
    closed: t("crmCancellations.expedienteCerrado"),
    note_added: t("crmCancellations.notaInterna"),
    voucher_generated: t("crmCancellations.bonoGenerado"),
    voucher_sent: t("crmCancellations.bonoEnviado"),
    email_sent: t("crmCancellations.emailEnviado"),
    system_propagation: t("crmCancellations.propagacionDelSistema"),
    refund_executed: t("crmCancellations.devolucionEjecutada"),
    status_change: t("crmCancellations.cambioDeEstado"),
    client_reclamation: t("crmCancellations.reclamacionDelCliente"),
  };
  const note = (log.payload as Record<string, unknown>)?.note as string | undefined;
  const description = (log.payload as Record<string, unknown>)?.description as string | undefined;
  const ts = log.createdAt instanceof Date ? log.createdAt : new Date(log.createdAt);
  return (
    <div className={`flex gap-3 py-2 border-b border-border/50 last:border-0 ${log.actionType === "client_reclamation" ? "bg-danger/5 rounded-lg px-2 -mx-2" : ""}`}>
      <div className="w-6 h-6 rounded-full bg-foreground/5 flex items-center justify-center flex-shrink-0 mt-0.5">
        {icons[log.actionType] ?? <Clock className="w-3 h-3 text-muted-foreground" />}
      </div>
      <div className="flex-1 min-w-0">
        <p className={`text-xs font-medium ${log.actionType === "client_reclamation" ? "text-danger" : "text-foreground/80"}`}>
          {ACTION_LABELS[log.actionType] ?? log.actionType.replace(/_/g, " ")}
        </p>
        {description && <p className="text-muted-foreground text-xs mt-0.5 whitespace-pre-wrap">{description}</p>}
        {note && !description && <p className="text-muted-foreground text-xs mt-0.5 truncate">{note}</p>}
        <p className="text-muted-foreground text-xs mt-0.5">
          {log.adminUserName ?? "Sistema"} · {format.dateTime(ts, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
        </p>
      </div>
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────
interface Props {
  requestId: number;
  onClose: () => void;
  onNavigateToReservation?: (reservationId: number) => void;
  autoOpenAccept?: boolean;
}

export default function CancellationDetailModal({ requestId, onClose, onNavigateToReservation, autoOpenAccept }: Props) {
  const { t, format } = useI18n();
  const utils = trpc.useUtils();
  const voc = useVocabulary();
  const linkedLabel = `${voc.Order} vinculad${voc.agree("o", "a")}`;
  const [activePanel, setActivePanel] = useState<ActionPanel>("none");
  const didAutoOpen = useRef(false);

  // Form states
  const [rejectNote, setRejectNote] = useState("");
  const [rejectSendEmail, setRejectSendEmail] = useState(true);
  const [acceptCompType, setAcceptCompType] = useState<"devolucion" | "bono">("devolucion");
  const [acceptIsPartial, setAcceptIsPartial] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundNote, setRefundNote] = useState("");
  const [voucherValue, setVoucherValue] = useState("");
  const [voucherActivity, setVoucherActivity] = useState("");
  const [voucherExpires, setVoucherExpires] = useState("");
  const [voucherConditions, setVoucherConditions] = useState("");
  const [docsText, setDocsText] = useState("");
  const [docsSendEmail, setDocsSendEmail] = useState(true);
  const [incidenceNote, setIncidenceNote] = useState("");
  const [incidenceEconomic, setIncidenceEconomic] = useState(false);
  const [closeNote, setCloseNote] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [linkSearch, setLinkSearch] = useState("");
  const [linkSearchQuery, setLinkSearchQuery] = useState("");
  const [reclamationText, setReclamationText] = useState("");

  // ── Marcar devolución realizada ──
  const [refundExecDate, setRefundExecDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [refundExecNote, setRefundExecNote] = useState("");
  const [refundExecProofUrl, setRefundExecProofUrl] = useState("");

  // ── Accept panel scope state ──
  const [acceptScope, setAcceptScope] = useState<"total" | "lineas">("total");
  // Map<lineIndex, quantityToCancel>
  const [selectedLineQuantities, setSelectedLineQuantities] = useState<Map<number, number>>(new Map());

  const { data, isLoading, isError, error, refetch } = trpc.cancellations.getRequest.useQuery({ id: requestId });

  useEffect(() => {
    if (!didAutoOpen.current && data && autoOpenAccept && data.request.resolutionStatus === "sin_resolver") {
      didAutoOpen.current = true;
      setActivePanel("aceptar");
    }
  }, [data, autoOpenAccept]);

  const invalidate = () => utils.cancellations.getRequest.invalidate({ id: requestId });

  const rejectMut = trpc.cancellations.rejectRequest.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.solicitudRechazada")); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const acceptMut = trpc.cancellations.acceptRequest.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.solicitudAceptada")); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const docsMut = trpc.cancellations.requestDocumentation.useMutation({
    onSuccess: (data) => {
      if (data.emailSent === false) {
        toast.error(t("crmCancellations.estadoActualizadoPeroEl"));
      } else {
        toast.success(t("crmCancellations.documentacionSolicitadaEmailEn"));
      }
      setActivePanel("none");
      invalidate();
    },
    onError: (e) => toastError(e),
  });

  const incidenceMut = trpc.cancellations.markIncidence.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.incidenciaRegistrada")); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const closeMut = trpc.cancellations.closeRequest.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.expedienteCerrado")); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const notesMut = trpc.cancellations.updateNotes.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.notaGuardada")); setInternalNote(""); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const linkMut = trpc.cancellations.linkToReservation.useMutation({
    onSuccess: () => { toast.success(linkedLabel); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const reclamationMut = trpc.cancellations.addClientReclamation.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.reclamacionRegistrada")); setReclamationText(""); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const markRefundExecMut = trpc.cancellations.markRefundExecuted.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.devolucionMarcadaComoRealizada")); setRefundExecNote(""); setRefundExecProofUrl(""); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const { data: searchResults } = trpc.cancellations.searchReservations.useQuery(
    { query: linkSearchQuery },
    { enabled: linkSearchQuery.length >= 2 }
  );

  const statusMut = trpc.cancellations.updateOperationalStatus.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.estadoActualizado")); invalidate(); },
    onError: (e) => toastError(e),
  });

  const [resendTo, setResendTo] = useState("");
  const resendMut = trpc.cancellations.resendRequestEmails.useMutation({
    onSuccess: (d) => {
      const lines = d.sent.map(s => t("crmCancellations.texto2", { v: s.ok ? "✓" : "✗", label: s.label })).join("\n");
      if (d.failed === 0) {
        toast.success(t("crmCancellations.emailSEnviados", { length: d.sent.length, lines }));
      } else {
        toast.error(t("crmCancellations.emailSFallaron", { failed: d.failed, lines }));
      }
      setActivePanel("none");
    },
    onError: (e) => toastError(e),
  });

  const revertMut = trpc.cancellations.revertResolution.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.resolucionRevertidaExpedienteE")); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const financialOverrideMut = trpc.cancellations.updateFinancialStatus.useMutation({
    onSuccess: () => { toast.success(t("crmCancellations.estadoFinancieroActualizado")); setActivePanel("none"); invalidate(); },
    onError: (e) => toastError(e),
  });

  const [revertReason, setRevertReason] = useState("");
  const [financialOverrideStatus, setFinancialOverrideStatus] = useState<string>("");

  function togglePanel(panel: ActionPanel) {
    setActivePanel((prev) => (prev === panel ? "none" : panel));
  }

  if (isError) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 p-4" onClick={onClose}>
        <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-card p-4" onClick={(e) => e.stopPropagation()}>
          <PanelError error={error} onRetry={() => { void refetch(); }} />
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>{t("crmCancellations.cerrar")}</Button>
          </div>
        </div>
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60">
        <div className="w-8 h-8 border-2 border-border border-t-white rounded-full animate-spin" />
      </div>
    );
  }

  const { request: req, logs, voucher, linkedReservation } = data;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-end bg-background/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full sm:w-[520px] h-full sm:h-auto sm:max-h-[90vh] bg-card border-l border-border overflow-y-auto flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center gap-3 p-5 border-b border-border sticky top-0 bg-card z-10">
          <div className="w-9 h-9 bg-warning/10 rounded-xl flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-warning" />
          </div>
          <div>
            <h2 className="text-foreground font-semibold">{t("crmCancellations.solicitud", { id: req.id })}</h2>
            <p className="text-muted-foreground text-xs">
              {format.dateTime(req.createdAt, { day: "2-digit", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })}
            </p>
          </div>
          <button onClick={onClose} aria-label={t("crmCancellations.cerrar")} className="ml-auto p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-foreground/5 transition-colors">
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 p-5 space-y-6">

          {/* ── Bloque 1: Datos del solicitante ── */}
          <section>
            <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.datosDelSolicitante")}</h3>
            <div className="bg-muted rounded-xl border border-border/50 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                <span className="text-foreground text-sm font-medium">{req.fullName}</span>
              </div>
              {req.email && (
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                  <a href={`mailto:${req.email}`} className="text-info text-sm hover:underline truncate">{req.email}</a>
                </div>
              )}
              {req.phone && (
                <div className="flex items-center gap-2">
                  <Phone className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                  <span className="text-foreground/80 text-sm">{req.phone}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                <span className="text-foreground/80 text-sm">{voc.serviceDateLabel}: <strong className="text-foreground">{req.activityDate}</strong></span>
              </div>
              {req.locator && (
                <div className="flex items-center gap-2">
                  <Hash className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                  {req.linkedReservationId && onNavigateToReservation ? (
                    <button
                      onClick={() => { onNavigateToReservation(req.linkedReservationId!); onClose(); }}
                      className="text-info text-sm font-mono hover:text-info hover:underline underline-offset-2 transition-colors text-left"
                      title={voc.viewOrder}
                    >
                      {req.locator}
                    </button>
                  ) : (
                    <span className="text-foreground/80 text-sm font-mono">{req.locator}</span>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* ── Bloque 1b: Desglose de la reserva vinculada ── */}
          {linkedReservation && (
            <section>
              <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.desgloseDe", { theOrder: voc.theOrder })}</h3>
              <div className="bg-muted rounded-xl border border-border/50 overflow-hidden">
                {/* Cabecera reserva */}
                <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border/50">
                  <div className="flex items-center gap-2">
                    {linkedReservation.reservationNumber && (
                      <span className="text-xs font-mono font-bold text-warning bg-warning/10 border border-warning/20 rounded px-1.5 py-0.5">
                        {linkedReservation.reservationNumber}
                      </span>
                    )}
                    <span className="text-muted-foreground text-xs">{linkedReservation.bookingDate}</span>
                  </div>
                  <span className={`text-xs font-medium px-2 py-0.5 rounded-full border ${
                    linkedReservation.status === "paid" ? "text-success bg-success/10 border-success/20" :
                    linkedReservation.status === "cancelled" ? "text-danger bg-danger/10 border-danger/20" :
                    "text-muted-foreground bg-muted-foreground/10 border-muted-foreground/20"
                  }`}>
                    {linkedReservation.status === "paid" ? t("crmCancellations.pagada") :
                     linkedReservation.status === "cancelled" ? t("crmCancellations.cancelada") :
                     linkedReservation.status === "pending_payment" ? t("crmCancellations.pendPago") :
                     linkedReservation.status}
                  </span>
                </div>

                {/* Líneas */}
                <div className="divide-y divide-border">
                  {/* Servicio principal */}
                  <div className="flex items-center gap-3 px-4 py-3">
                    <ShoppingBag className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                      <p className="text-gray-200 text-sm font-medium truncate">{linkedReservation.productName}</p>
                      <p className="text-muted-foreground text-xs flex items-center gap-1 mt-0.5">
                        <Users className="w-3 h-3" />
                        {linkedReservation.pricingType === "per_unit" && linkedReservation.unitsBooked
                          ? t("crmCancellations.unidadesPax", { units: linkedReservation.unitsBooked, capacity: linkedReservation.unitCapacity ?? 1 })
                          : t("crmCancellations.personasN", { people: linkedReservation.people })
                        }
                      </p>
                    </div>
                    <span className="text-foreground/80 text-sm font-mono flex-shrink-0">
                      {(() => {
                        let extrasTotal = 0;
                        try {
                          const src = (() => { const a = JSON.parse(linkedReservation.extrasJson ?? "[]"); return (Array.isArray(a) && a.length > 0) ? a : JSON.parse(linkedReservation.cancellableItemsJson ?? "[]"); })();
                          if (Array.isArray(src)) extrasTotal = src.reduce((s: number, e: any) => {
                            const price = e.price ?? (e.unitPrice != null ? e.unitPrice * 100 : 0);
                            return s + price * (e.quantity ?? 1);
                          }, 0);
                        } catch { /* ignore */ }
                        const mainCents = linkedReservation.amountTotal - extrasTotal;
                        return mainCents > 0 ? t("crmCancellations.texto3", { toFixed: (mainCents / 100).toFixed(2) }) : null;
                      })()}
                    </span>
                  </div>

                  {/* Extras / líneas de presupuesto */}
                  {(() => {
                    try {
                      const raw = JSON.parse(linkedReservation.extrasJson ?? "[]");
                      const extras = (Array.isArray(raw) && raw.length > 0) ? raw : JSON.parse(linkedReservation.cancellableItemsJson ?? "[]");
                      if (!Array.isArray(extras) || extras.length === 0) return null;
                      return extras.map((ex: any, i: number) => {
                        const name = ex.name ?? ex.experienceTitle ?? ex.productName ?? t("crmCancellations.extra", { v: i + 1 });
                        const qty = ex.quantity ?? 1;
                        const priceCents = ex.price ?? (ex.unitPrice != null ? ex.unitPrice * 100 : null);
                        return (
                          <div key={i} className="flex items-center gap-3 px-4 py-2.5">
                            <PackagePlus className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                            <div className="flex-1 min-w-0">
                              <p className="text-muted-foreground text-sm truncate">{name}</p>
                              {qty > 1 && <p className="text-muted-foreground text-xs">{t("crmCancellations.texto", { qty })}</p>}
                            </div>
                            {priceCents != null && (
                              <span className="text-muted-foreground text-sm font-mono flex-shrink-0">
                                {((priceCents * qty) / 100).toFixed(2)} €
                              </span>
                            )}
                          </div>
                        );
                      });
                    } catch { return null; }
                  })()}
                </div>

                {/* Totales */}
                <div className="border-t border-border px-4 py-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground text-xs flex items-center gap-1.5"><Euro className="w-3 h-3" />{t("crmCancellations.total2", { order: voc.order })}</span>
                    <span className="text-foreground text-sm font-bold font-mono">{(linkedReservation.amountTotal / 100).toFixed(2)} €</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground text-xs">{t("crmCancellations.importeCobrado")}</span>
                    <span className={`text-sm font-mono ${(linkedReservation.amountPaid ?? 0) >= linkedReservation.amountTotal ? "text-success" : "text-warning"}`}>
                      {((linkedReservation.amountPaid ?? 0) / 100).toFixed(2)} €
                    </span>
                  </div>
                  {(linkedReservation.amountPaid ?? 0) < linkedReservation.amountTotal && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground text-xs">{t("crmCancellations.pendienteDeCobro")}</span>
                      <span className="text-danger text-sm font-mono">
                        {((linkedReservation.amountTotal - (linkedReservation.amountPaid ?? 0)) / 100).toFixed(2)} €
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* ── Bloque 2: Motivo ── */}
          <section>
            <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.motivoDeAnulacion")}</h3>
            <div className="bg-muted rounded-xl border border-border/50 p-4 space-y-2">
              <div className="flex items-center gap-2">
                <ReasonIcon reason={req.reason} />
                <span className="text-foreground/80 text-sm">{REASON_LABELS[req.reason] ? t(REASON_LABELS[req.reason]) : req.reason}</span>
              </div>
            </div>
            {req.reasonDetail && (
              <div className="mt-2 bg-muted rounded-xl border border-border/50 p-4">
                <p className="text-muted-foreground text-xs mb-1">{t("crmCancellations.detalleDelMotivo")}</p>
                <p className="text-foreground/80 text-sm leading-relaxed">{req.reasonDetail}</p>
              </div>
            )}
          </section>

          {/* ── Bloque 3: Estado ── */}
          <section>
            <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.estadoDelExpediente")}</h3>
            <div className="grid grid-cols-3 gap-3">
              <div className="bg-muted rounded-xl border border-border/50 p-3 text-center">
                <p className="text-muted-foreground text-xs mb-2">{t("crmCancellations.operativo")}</p>
                <StatusBadge
                  label={OP_STATUS_LABELS[req.operationalStatus] ? t(OP_STATUS_LABELS[req.operationalStatus]) : req.operationalStatus}
                  className="bg-warning/10 text-warning border-warning/20"
                />
              </div>
              <div className="bg-muted rounded-xl border border-border/50 p-3 text-center">
                <p className="text-muted-foreground text-xs mb-2">{t("crmCancellations.resolucion")}</p>
                <StatusBadge
                  label={RES_STATUS_LABELS[req.resolutionStatus] ? t(RES_STATUS_LABELS[req.resolutionStatus]) : req.resolutionStatus}
                  className="bg-info/10 text-info border-info/20"
                />
              </div>
              <div className="bg-muted rounded-xl border border-border/50 p-3 text-center">
                <p className="text-muted-foreground text-xs mb-2">{t("crmCancellations.financiero")}</p>
                <StatusBadge
                  label={FIN_STATUS_LABELS[req.financialStatus] ? t(FIN_STATUS_LABELS[req.financialStatus]) : req.financialStatus}
                  className="bg-primary/10 text-primary border-primary/20"
                />
              </div>
            </div>
            {/* Cambio rápido de estado operativo */}
            <div className="mt-3 flex gap-2 flex-wrap">
              {(["en_revision", "pendiente_decision"] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => statusMut.mutate({ id: req.id, status: s })}
                  disabled={req.operationalStatus === s || statusMut.isPending}
                  className="text-xs px-3 py-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-foreground/5 disabled:opacity-30 transition-all"
                >
                  → {OP_STATUS_LABELS[s] ? t(OP_STATUS_LABELS[s]) : s}
                </button>
              ))}
              {req.operationalStatus === "incidencia" && (
                <button
                  onClick={() => statusMut.mutate({ id: req.id, status: "en_revision" })}
                  disabled={statusMut.isPending}
                  className="text-xs px-3 py-1.5 rounded-lg border border-warning/40 text-warning hover:text-foreground hover:bg-warning/20 transition-all"
                >{t("crmCancellations.resolverIncidencia")}</button>
              )}
            </div>
          </section>

          {/* ── Bloque 4: Bono activo ── */}
          {voucher && (
            <section>
              <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.bonoDeCompensacion")}</h3>
              <div className="bg-primary/5 rounded-xl border border-primary/20 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Gift className="w-4 h-4 text-primary" />
                    <span className="text-foreground font-mono font-semibold">{voucher.code}</span>
                  </div>
                  <StatusBadge label={voucher.status} className="bg-primary/10 text-primary border-primary/20" />
                </div>
                <p className="text-muted-foreground text-xs">
                  {voucher.activityName ?? voc.voucherItem} · {parseFloat(voucher.value).toFixed(2)} {voucher.currency}
                </p>
                {voucher.expiresAt && (
                  <p className="text-muted-foreground text-xs">{t("crmCancellations.caduca")}{" "}{format.date(voucher.expiresAt, {})}
                  </p>
                )}
                {voucher.pdfUrl && (
                  <a
                    href={voucher.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-primary hover:text-primary transition-colors"
                  >{t("crmCancellations.descargarPdf")}</a>
                )}
              </div>
            </section>
          )}

          {/* ── Bloque 5: Timeline ── */}
          <section>
            <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.historialDeActividad")}</h3>
            <div className="bg-muted rounded-xl border border-border/50 p-4">
              {logs.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("crmCancellations.sinActividadRegistradaAun")}</p>
              ) : (
                <div className="space-y-0">
                  {logs.map((log) => (
                    <TimelineEntry key={log.id} log={log} />
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* ── Bloque 6: Notas internas ── */}
          {req.adminNotes && (
            <section>
              <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.notasInternas")}</h3>
              <div className="bg-muted rounded-xl border border-border/50 p-4">
                <p className="text-foreground/80 text-sm leading-relaxed whitespace-pre-wrap">{req.adminNotes}</p>
              </div>
            </section>
          )}

          {/* ── Bloque 7: Acciones operativas ── */}
          <section>
            <h3 className="text-muted-foreground text-xs font-semibold uppercase tracking-wide mb-3">{t("crmCancellations.acciones")}</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
              <ActionButton label={t("crmCancellations.rechazar")} icon={<XCircle className="w-4 h-4" />} color="red" active={activePanel === "rechazar"} onClick={() => togglePanel("rechazar")} />
              <ActionButton label={t("crmCancellations.aceptar")} icon={<CheckCircle2 className="w-4 h-4" />} color="green" active={activePanel === "aceptar"} onClick={() => togglePanel("aceptar")} />
              <ActionButton label={t("crmCancellations.pedirDocs")} icon={<FileQuestion className="w-4 h-4" />} color="blue" active={activePanel === "solicitar_docs"} onClick={() => togglePanel("solicitar_docs")} />
              <ActionButton label={t("crmCancellations.incidencia")} icon={<AlertTriangle className="w-4 h-4" />} color="orange" active={activePanel === "incidencia"} onClick={() => togglePanel("incidencia")} />
              <ActionButton label={t("crmCancellations.notaInterna")} icon={<Plus className="w-4 h-4" />} color="purple" active={activePanel === "nota"} onClick={() => togglePanel("nota")} />
              <ActionButton label={t("crmCancellations.cerrar")} icon={<Archive className="w-4 h-4" />} color="gray" active={activePanel === "cerrar"} onClick={() => togglePanel("cerrar")} />
              <ActionButton label={t("crmCancellations.vincular", { order: voc.order })} icon={<Link className="w-4 h-4" />} color="blue" active={activePanel === "vincular"} onClick={() => togglePanel("vincular")} />
              <ActionButton label={t("crmCancellations.reclamacionCliente")} icon={<MessageSquareWarning className="w-4 h-4" />} color="red" active={activePanel === "reclamacion"} onClick={() => togglePanel("reclamacion")} />
              {req.financialStatus === "pendiente_devolucion" && (
                <ActionButton label={t("crmCancellations.marcarDevuelta")} icon={<Banknote className="w-4 h-4" />} color="green" active={activePanel === "marcar_devolucion"} onClick={() => togglePanel("marcar_devolucion")} />
              )}
              {req.resolutionStatus !== "sin_resolver" && req.operationalStatus !== "cerrada" && (
                <ActionButton label={t("crmCancellations.revertirResolucion")} icon={<RotateCcw className="w-4 h-4" />} color="orange" active={activePanel === "revertir_resolucion"} onClick={() => togglePanel("revertir_resolucion")} />
              )}
              <ActionButton label={t("crmCancellations.estadoFinanciero")} icon={<Settings className="w-4 h-4" />} color="gray" active={activePanel === "cambiar_financiero"} onClick={() => togglePanel("cambiar_financiero")} />
              <ActionButton label={t("crmCancellations.reenviarEmails")} icon={<Mail className="w-4 h-4" />} color="blue" active={activePanel === "reenviar_emails"} onClick={() => { setResendTo(req.email ?? ""); togglePanel("reenviar_emails"); }} />
            </div>

            {/* ── Panel: Rechazar ── */}
            {activePanel === "rechazar" && (
              <ActionPanelWrapper title={t("crmCancellations.rechazarSolicitud")} color="red">
                <Textarea
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                  placeholder={t("crmCancellations.motivoDelRechazoSe")}
                  rows={3}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={rejectSendEmail} onChange={(e) => setRejectSendEmail(e.target.checked)} className="rounded" />{t("crmCancellations.enviarEmailDeNotificacion")}</label>
                <Button
                  className="w-full bg-danger hover:bg-danger text-foreground"
                  disabled={rejectMut.isPending}
                  onClick={() => rejectMut.mutate({ id: req.id, adminText: rejectNote, sendEmail: rejectSendEmail })}
                >
                  {rejectMut.isPending ? t("crmCancellations.rechazando") : t("crmCancellations.confirmarRechazo")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Aceptar (unificado) ── */}
            {activePanel === "aceptar" && (() => {
              // Parse extras: primero extrasJson, si vacío usar cancellableItemsJson (líneas de presupuesto)
              const extras: Array<{ name: string; priceCents: number; quantity: number }> = (() => {
                try {
                  const src = (() => {
                    const fromExtras = JSON.parse(linkedReservation?.extrasJson ?? "[]");
                    if (Array.isArray(fromExtras) && fromExtras.length > 0) return fromExtras;
                    return JSON.parse(linkedReservation?.cancellableItemsJson ?? "[]");
                  })();
                  if (!Array.isArray(src)) return [];
                  return src.map((e: any) => ({
                    name: e.name ?? e.experienceTitle ?? e.productName ?? "Extra",
                    priceCents: e.price ?? (e.unitPrice != null ? Math.round(e.unitPrice * 100) : 0),
                    quantity: e.quantity ?? 1,
                  }));
                } catch { return []; }
              })();
              const hasExtras = extras.length > 0 && !!linkedReservation;

              // Compute auto amount from scope + selection
              const scopeAmountCents = acceptScope === "total"
                ? (linkedReservation?.amountTotal ?? 0)
                : Array.from(selectedLineQuantities.entries()).reduce((s, [idx, qty]) => {
                    const ex = extras[idx];
                    return ex ? s + ex.priceCents * qty : s;
                  }, 0);
              const scopeAmountEur = (scopeAmountCents / 100).toFixed(2);

              const isPartial = (() => {
                const entered = acceptCompType === "devolucion" ? parseFloat(refundAmount) : parseFloat(voucherValue);
                return !isNaN(entered) && entered < scopeAmountCents / 100;
              })();

              const toggleLine = (idx: number, maxQty: number) => {
                setSelectedLineQuantities((prev) => {
                  const next = new Map(prev);
                  next.has(idx) ? next.delete(idx) : next.set(idx, maxQty);
                  return next;
                });
              };

              const setLineQty = (idx: number, qty: number, maxQty: number) => {
                setSelectedLineQuantities((prev) => {
                  const next = new Map(prev);
                  const clamped = Math.min(Math.max(1, qty), maxQty);
                  next.set(idx, clamped);
                  return next;
                });
              };

              return (
                <ActionPanelWrapper title={t("crmCancellations.aceptarSolicitud")} color="green">
                  {/* ── Paso 1: Ámbito ── */}
                  {hasExtras && (
                    <div>
                      <p className="text-muted-foreground text-xs font-semibold mb-2">{t("crmCancellations.n1QueSeAnula")}</p>
                      <div className="flex gap-2">
                        <button
                          onClick={() => { setAcceptScope("total"); setSelectedLineQuantities(new Map()); }}
                          className={`flex-1 py-2 rounded-lg border text-xs font-medium transition-all ${acceptScope === "total" ? "border-success/50 bg-success/10 text-success" : "border-border text-muted-foreground hover:text-foreground/80"}`}
                        >
                          {t("crmCancellations.complet", { Order: voc.Order })}{voc.agree("o", "a")}
                        </button>
                        <button
                          onClick={() => setAcceptScope("lineas")}
                          className={`flex-1 py-2 rounded-lg border text-xs font-medium transition-all ${acceptScope === "lineas" ? "border-info/50 bg-info/10 text-info" : "border-border text-muted-foreground hover:text-foreground/80"}`}
                        >{t("crmCancellations.lineasEspecificas")}</button>
                      </div>
                      {acceptScope === "lineas" && (
                        <div className="mt-2 space-y-1.5 bg-card rounded-lg border border-border/50 p-3">
                          {extras.map((ex, idx) => {
                            const isChecked = selectedLineQuantities.has(idx);
                            const selectedQty = selectedLineQuantities.get(idx) ?? ex.quantity;
                            return (
                              <div key={idx} className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleLine(idx, ex.quantity)}
                                  className="rounded border-border bg-transparent flex-shrink-0"
                                />
                                <span className="flex-1 text-xs text-foreground/80 truncate">{ex.name}</span>
                                {ex.quantity > 1 && isChecked ? (
                                  <div className="flex items-center gap-1 flex-shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setLineQty(idx, selectedQty - 1, ex.quantity)}
                                      disabled={selectedQty <= 1}
                                      className="w-5 h-5 rounded bg-foreground/10 text-foreground text-xs disabled:opacity-30 hover:bg-foreground/20 flex items-center justify-center"
                                    >−</button>
                                    <span className="text-xs text-foreground font-mono w-4 text-center">{selectedQty}</span>
                                    <button
                                      type="button"
                                      onClick={() => setLineQty(idx, selectedQty + 1, ex.quantity)}
                                      disabled={selectedQty >= ex.quantity}
                                      className="w-5 h-5 rounded bg-foreground/10 text-foreground text-xs disabled:opacity-30 hover:bg-foreground/20 flex items-center justify-center"
                                    >+</button>
                                    <span className="text-xs text-muted-foreground font-mono ml-1">
                                      {((ex.priceCents * selectedQty) / 100).toFixed(2)} €
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-xs text-muted-foreground font-mono flex-shrink-0">
                                    {ex.quantity > 1 && t("crmCancellations.texto4", { quantity: ex.quantity })}{((ex.priceCents * ex.quantity) / 100).toFixed(2)} €
                                  </span>
                                )}
                              </div>
                            );
                          })}
                          {selectedLineQuantities.size === 0 && (
                            <p className="text-muted-foreground text-xs">{t("crmCancellations.seleccionaAlMenosUna")}</p>
                          )}
                          {selectedLineQuantities.size > 0 && (
                            <p className="text-info text-xs font-medium pt-1 border-t border-border/50 mt-1">{t("crmCancellations.totalSeleccionado", { scopeAmountEur })}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── Paso 2: Tipo de compensación ── */}
                  <div>
                    <p className="text-muted-foreground text-xs font-semibold mb-2">{t("crmCancellations.tipoDeCompensacion", { v: hasExtras ? "2." : "1." })}</p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setAcceptCompType("devolucion")}
                        className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg border text-xs font-medium transition-all ${acceptCompType === "devolucion" ? "border-success/50 bg-success/10 text-success" : "border-border text-muted-foreground hover:text-foreground/80"}`}
                      >
                        <Banknote className="w-4 h-4" />{" "}{t("crmCancellations.devolucion")}</button>
                      <button
                        onClick={() => setAcceptCompType("bono")}
                        className={`flex-1 flex items-center justify-center gap-2 py-2 rounded-lg border text-xs font-medium transition-all ${acceptCompType === "bono" ? "border-primary/50 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground/80"}`}
                      >
                        <Gift className="w-4 h-4" />{" "}{t("crmCancellations.bono")}</button>
                    </div>
                  </div>

                  {/* ── Paso 3: Importe ── */}
                  <div>
                    <p className="text-muted-foreground text-xs font-semibold mb-2">{t("crmCancellations.importe", { v: hasExtras ? "3." : "2." })}</p>
                    {acceptCompType === "devolucion" ? (
                      <>
                        <div className="flex items-center gap-2 mb-2">
                          <Label className="text-muted-foreground text-xs">{t("crmCancellations.importeADevolver")}</Label>
                          {scopeAmountCents > 0 && (
                            <button
                              onClick={() => setRefundAmount(scopeAmountEur)}
                              className="text-xs text-info hover:text-info ml-auto"
                            >{t("crmCancellations.usar", { scopeAmountEur })}</button>
                          )}
                        </div>
                        <Input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} type="number" min="0" step="0.01" placeholder="0.00" className="bg-card border-border text-foreground" />
                        {isPartial && <p className="text-warning text-xs mt-1">{t("crmCancellations.compensacionParcialDelImporte")}</p>}
                        <div className="mt-2">
                          <Label htmlFor="canc-detail-1" className="text-muted-foreground text-xs">{t("crmCancellations.notaDeDevolucionOpcional")}</Label>
                          <Input id="canc-detail-1" value={refundNote} onChange={(e) => setRefundNote(e.target.value)} placeholder={t("crmCancellations.ejTransferenciaEn5")} className="bg-card border-border text-foreground mt-1" />
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 mb-2">
                          <Label className="text-muted-foreground text-xs">{t("crmCancellations.valorDelBono")}</Label>
                          {scopeAmountCents > 0 && (
                            <button
                              onClick={() => setVoucherValue(scopeAmountEur)}
                              className="text-xs text-info hover:text-info ml-auto"
                            >{t("crmCancellations.usar", { scopeAmountEur })}</button>
                          )}
                        </div>
                        <Input value={voucherValue} onChange={(e) => setVoucherValue(e.target.value)} type="number" min="0" step="0.01" placeholder="0.00" className="bg-card border-border text-foreground" />
                        {isPartial && <p className="text-warning text-xs mt-1">{t("crmCancellations.bonoParcialDelImporte")}</p>}
                        <div className="mt-2">
                          <Label htmlFor="canc-detail-2" className="text-muted-foreground text-xs">{t("crmCancellations.delBono", { voucherItem: voc.voucherItem })}</Label>
                          <Input id="canc-detail-2" value={voucherActivity} onChange={(e) => setVoucherActivity(e.target.value)} placeholder={voc.voucherItemExample} className="bg-card border-border text-foreground mt-1" />
                        </div>
                        <div className="mt-2">
                          <Label htmlFor="canc-detail-3" className="text-muted-foreground text-xs">{t("crmCancellations.caducidadOpcional")}</Label>
                          <Input id="canc-detail-3" value={voucherExpires} onChange={(e) => setVoucherExpires(e.target.value)} type="date" className="bg-card border-border text-foreground mt-1" />
                        </div>
                        <div className="mt-2">
                          <Label htmlFor="canc-detail-4" className="text-muted-foreground text-xs">{t("crmCancellations.condicionesOpcional")}</Label>
                          <Textarea id="canc-detail-4" value={voucherConditions} onChange={(e) => setVoucherConditions(e.target.value)} rows={2} placeholder={t("crmCancellations.condicionesDeUso")} className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none mt-1" />
                        </div>
                      </>
                    )}
                  </div>

                  <Button
                    className="w-full bg-success hover:bg-success/90 text-background"
                    disabled={
                      acceptMut.isPending ||
                      (acceptScope === "lineas" && selectedLineQuantities.size === 0)
                    }
                    onClick={() => {
                      const cancelledItems = acceptScope === "lineas"
                        ? Array.from(selectedLineQuantities.entries()).map(([idx, qty]) => ({
                            index: idx,
                            name: extras[idx].name,
                            priceCents: extras[idx].priceCents,
                            quantity: qty,
                          }))
                        : undefined;
                      acceptMut.mutate({
                        id: req.id,
                        isPartial: acceptScope === "lineas",
                        cancellationScope: acceptScope,
                        cancelledItems,
                        compensationType: acceptCompType,
                        refundAmount: acceptCompType === "devolucion" ? parseFloat(refundAmount) : undefined,
                        refundNote: acceptCompType === "devolucion" ? refundNote : undefined,
                        voucherValue: acceptCompType === "bono" ? parseFloat(voucherValue) : undefined,
                        activityName: acceptCompType === "bono" ? voucherActivity : undefined,
                        voucherExpiresAt: acceptCompType === "bono" ? voucherExpires : undefined,
                        voucherConditions: acceptCompType === "bono" ? voucherConditions : undefined,
                        sendEmail: true,
                      });
                    }}
                  >
                    {acceptMut.isPending
                      ? t("crmCancellations.procesando")
                      : acceptScope === "lineas"
                        ? t("crmCancellations.confirmarAnulacionDeLineas", { n: selectedLineQuantities.size })
                        : t("crmCancellations.confirmarAnulacionCompleta")}
                  </Button>
                </ActionPanelWrapper>
              );
            })()}

            {/* ── Panel: Solicitar documentación ── */}
            {activePanel === "solicitar_docs" && (
              <ActionPanelWrapper title={t("crmCancellations.solicitarDocumentacion")} color="blue">
                <Textarea
                  value={docsText}
                  onChange={(e) => setDocsText(e.target.value)}
                  placeholder={t("crmCancellations.indicaQueDocumentosNecesitas")}
                  rows={3}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={docsSendEmail} onChange={(e) => setDocsSendEmail(e.target.checked)} className="rounded" />{t("crmCancellations.enviarEmailAlCliente")}</label>
                <Button
                  className="w-full bg-info hover:bg-info/90 text-background"
                  disabled={docsMut.isPending || docsText.trim().length < 10}
                  onClick={() => docsMut.mutate({ id: req.id, text: docsText, sendEmail: docsSendEmail })}
                >
                  {docsMut.isPending ? t("crmCancellations.enviando") : t("crmCancellations.solicitarDocumentacion")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Incidencia ── */}
            {activePanel === "incidencia" && (
              <ActionPanelWrapper title={t("crmCancellations.registrarIncidencia")} color="orange">
                <Textarea
                  value={incidenceNote}
                  onChange={(e) => setIncidenceNote(e.target.value)}
                  placeholder={t("crmCancellations.describeLaIncidenciaDetectada")}
                  rows={3}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <input type="checkbox" checked={incidenceEconomic} onChange={(e) => setIncidenceEconomic(e.target.checked)} className="rounded" />{t("crmCancellations.marcarComoIncidenciaEconomica")}</label>
                <Button
                  className="w-full bg-warning hover:bg-warning/90 text-background"
                  disabled={incidenceMut.isPending}
                  onClick={() => incidenceMut.mutate({ id: req.id, note: incidenceNote, economicIncidence: incidenceEconomic })}
                >
                  {incidenceMut.isPending ? t("crmCancellations.registrando") : t("crmCancellations.registrarIncidencia")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Nota interna ── */}
            {activePanel === "nota" && (
              <ActionPanelWrapper title={t("crmCancellations.notaInterna")} color="purple">
                <Textarea
                  value={internalNote}
                  onChange={(e) => setInternalNote(e.target.value)}
                  placeholder={t("crmCancellations.escribeUnaNotaInterna")}
                  rows={3}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <Button
                  className="w-full bg-primary hover:bg-primary text-foreground"
                  disabled={notesMut.isPending || !internalNote.trim()}
                  onClick={() => notesMut.mutate({ id: req.id, adminNotes: internalNote })}
                >
                  {notesMut.isPending ? t("crmCancellations.guardando") : t("crmCancellations.guardarNota")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Cerrar expediente ── */}
            {activePanel === "cerrar" && (
              <ActionPanelWrapper title={t("crmCancellations.cerrarExpediente")} color="gray">
                <p className="text-xs text-muted-foreground">{t("crmCancellations.soloSePuedeCerrar")}</p>
                <Textarea
                  value={closeNote}
                  onChange={(e) => setCloseNote(e.target.value)}
                  placeholder={t("crmCancellations.notasDeCierreDel")}
                  rows={2}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <Button
                  className="w-full bg-secondary hover:bg-secondary/80 text-secondary-foreground"
                  disabled={closeMut.isPending}
                  onClick={() => closeMut.mutate({ id: req.id, note: closeNote })}
                >
                  {closeMut.isPending ? t("crmCancellations.cerrando") : t("crmCancellations.cerrarExpediente")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Vincular reserva ── */}
            {activePanel === "vincular" && (
              <ActionPanelWrapper title={t("crmCancellations.vincular", { order: voc.order })} color="blue">
                {req.linkedReservationId && (
                  <div className="bg-info/10 border border-info/20 rounded-lg p-3 mb-2">
                    <p className="text-xs text-info font-medium">{t("crmCancellations.ahora", { linkedLabel })}</p>
                    <p className="text-info text-sm font-mono mt-0.5">{t("crmCancellations.id", { linkedReservationId: req.linkedReservationId })}</p>
                  </div>
                )}
                <p className="text-xs text-muted-foreground">{t("crmCancellations.buscaPorNumeroDe", { order: voc.order })}</p>
                <div className="flex gap-2">
                  <Input
                    value={linkSearch}
                    onChange={(e) => setLinkSearch(e.target.value)}
                    placeholder={voc.licensed ? t("crmCancellations.numeroONombre") : t("crmCancellations.res20260001O")}
                    className="bg-card border-border text-foreground placeholder:text-muted-foreground flex-1"
                    onKeyDown={(e) => { if (e.key === "Enter") setLinkSearchQuery(linkSearch); }}
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    className="border-border text-muted-foreground hover:text-foreground"
                    onClick={() => setLinkSearchQuery(linkSearch)}
                  >
                    <Search className="w-4 h-4" />
                  </Button>
                </div>
                {searchResults && searchResults.length > 0 && (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {searchResults.map((r) => (
                      <button
                        key={r.id}
                        onClick={() => linkMut.mutate({ requestId: req.id, reservationId: r.id })}
                        disabled={linkMut.isPending}
                        className="w-full text-left px-3 py-2.5 rounded-lg border border-border hover:border-info/40 hover:bg-info/5 transition-all"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-foreground text-xs font-mono font-medium">{r.reservationNumber ?? `#${r.id}`}</span>
                          {r.cancellationRequestId && r.cancellationRequestId !== req.id && (
                            <span className="text-xs text-warning border border-warning/30 rounded px-1.5 py-0.5">{t("crmCancellations.yaVinculada")}</span>
                          )}
                          <span className={`text-xs px-1.5 py-0.5 rounded border ${r.status === 'paid' ? 'text-success border-success/20' : 'text-muted-foreground border-border'}`}>{r.status}</span>
                        </div>
                        <p className="text-foreground/80 text-xs mt-0.5">{r.customerName}</p>
                        <p className="text-muted-foreground text-xs">{r.productName} · {r.bookingDate}</p>
                      </button>
                    ))}
                  </div>
                )}
                {searchResults && searchResults.length === 0 && linkSearchQuery && (
                  <p className="text-muted-foreground text-xs text-center py-2">{t("crmCancellations.sinResultadosPara", { linkSearchQuery })}</p>
                )}
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Marcar devolución realizada ── */}
            {activePanel === "marcar_devolucion" && (
              <ActionPanelWrapper title={t("crmCancellations.registrarDevolucionRealizada")} color="green">
                <p className="text-xs text-muted-foreground">{t("crmCancellations.confirmaQueLaTransferencia")}</p>
                <div>
                  <Label htmlFor="canc-detail-5" className="text-muted-foreground text-xs mb-1 block">{t("crmCancellations.fechaDeLaTransferencia")}</Label>
                  <Input id="canc-detail-5"
                    type="date"
                    value={refundExecDate}
                    onChange={(e) => setRefundExecDate(e.target.value)}
                    className="bg-card border-border text-foreground"
                  />
                </div>
                <div>
                  <Label htmlFor="canc-detail-6" className="text-muted-foreground text-xs mb-1 block">{t("crmCancellations.urlDelComprobanteOpcional")}</Label>
                  <Input id="canc-detail-6"
                    value={refundExecProofUrl}
                    onChange={(e) => setRefundExecProofUrl(e.target.value)}
                    placeholder="https://… o ruta al archivo"
                    className="bg-card border-border text-foreground"
                  />
                </div>
                <div>
                  <Label htmlFor="canc-detail-7" className="text-muted-foreground text-xs mb-1 block">{t("crmCancellations.notaInternaOpcional")}</Label>
                  <Input id="canc-detail-7"
                    value={refundExecNote}
                    onChange={(e) => setRefundExecNote(e.target.value)}
                    placeholder={t("crmCancellations.ejTransferenciaBancoSantander")}
                    className="bg-card border-border text-foreground"
                  />
                </div>
                <Button
                  className="w-full bg-success hover:bg-success/90 text-background"
                  disabled={markRefundExecMut.isPending || !refundExecDate}
                  onClick={() => markRefundExecMut.mutate({
                    id: req.id,
                    executedAt: refundExecDate,
                    proofUrl: refundExecProofUrl || undefined,
                    note: refundExecNote || undefined,
                  })}
                >
                  {markRefundExecMut.isPending ? t("crmCancellations.guardando") : t("crmCancellations.confirmarDevolucionRealizada")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Revertir resolución ── */}
            {activePanel === "revertir_resolucion" && (
              <ActionPanelWrapper title={t("crmCancellations.revertirResolucion")} color="orange">
                <p className="text-xs text-muted-foreground">{t("crmCancellations.revierteLaResolucionActual")}<strong>{req.resolutionStatus}</strong>{t("crmCancellations.yDevuelveElExpediente")}</p>
                <Textarea
                  value={revertReason}
                  onChange={(e) => setRevertReason(e.target.value)}
                  placeholder={t("crmCancellations.motivoDeLaReversion")}
                  rows={2}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <Button
                  className="w-full bg-warning hover:bg-warning/90 text-background"
                  disabled={revertMut.isPending}
                  onClick={() => revertMut.mutate({ id: req.id, reason: revertReason || undefined })}
                >
                  {revertMut.isPending ? t("crmCancellations.revirtiendo") : t("crmCancellations.confirmarReversion")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Cambiar estado financiero ── */}
            {activePanel === "cambiar_financiero" && (
              <ActionPanelWrapper title={t("crmCancellations.overrideEstadoFinanciero")} color="gray">
                <p className="text-xs text-muted-foreground">{t("crmCancellations.cambioManualDelEstado")}</p>
                <select
                  value={financialOverrideStatus}
                  onChange={(e) => setFinancialOverrideStatus(e.target.value)}
                  className="w-full bg-card border border-border text-foreground rounded-lg px-3 py-2 text-sm"
                >
                  <option value="">{t("crmCancellations.seleccionaEstado")}</option>
                  <option value="sin_compensacion">{t("crmCancellations.sinCompensacion")}</option>
                  <option value="pendiente_devolucion">{t("crmCancellations.pendienteDevolucion")}</option>
                  <option value="devuelta_economicamente">{t("crmCancellations.devueltaEconomicamente")}</option>
                  <option value="pendiente_bono">{t("crmCancellations.pendienteBono")}</option>
                  <option value="compensada_bono">{t("crmCancellations.compensadaConBono")}</option>
                  <option value="compensacion_mixta">{t("crmCancellations.compensacionMixta")}</option>
                  <option value="incidencia_economica">{t("crmCancellations.incidenciaEconomica")}</option>
                </select>
                <Button
                  className="w-full bg-secondary hover:bg-secondary/80 text-secondary-foreground"
                  disabled={financialOverrideMut.isPending || !financialOverrideStatus}
                  onClick={() => financialOverrideMut.mutate({ id: req.id, financialStatus: financialOverrideStatus as any })}
                >
                  {financialOverrideMut.isPending ? t("crmCancellations.actualizando") : t("crmCancellations.aplicarCambio")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Reclamación post-cierre del cliente ── */}
            {activePanel === "reclamacion" && (
              <ActionPanelWrapper title={t("crmCancellations.registrarReclamacionDelCliente")} color="red">
                <p className="text-xs text-muted-foreground">{t("crmCancellations.disponibleAunqueElExpediente")}</p>
                <Textarea
                  value={reclamationText}
                  onChange={(e) => setReclamationText(e.target.value)}
                  placeholder={t("crmCancellations.describeLaReclamacionO")}
                  rows={4}
                  className="bg-card border-border text-foreground placeholder:text-muted-foreground resize-none"
                />
                <Button
                  className="w-full bg-danger hover:bg-danger text-foreground"
                  disabled={reclamationMut.isPending || reclamationText.trim().length === 0}
                  onClick={() => reclamationMut.mutate({ id: req.id, description: reclamationText.trim() })}
                >
                  {reclamationMut.isPending ? t("crmCancellations.registrando") : t("crmCancellations.registrarReclamacion")}
                </Button>
              </ActionPanelWrapper>
            )}

            {/* ── Panel: Reenviar emails ── */}
            {activePanel === "reenviar_emails" && (
              <ActionPanelWrapper title={t("crmCancellations.reenviarEmailsDelExpediente")} color="blue">
                <p className="text-xs text-muted-foreground">{t("crmCancellations.reenviaTodosLosCorreos")}</p>
                <div className="bg-card rounded-lg border border-border/50 p-3 space-y-1">
                  <p className="text-muted-foreground text-xs font-semibold mb-2">{t("crmCancellations.emailsQueSeEnviaran")}</p>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Mail className="w-3 h-3 text-info flex-shrink-0" />{t("crmCancellations.acuseDeReciboDe")}</div>
                  {req.resolutionStatus !== "sin_resolver" && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Mail className="w-3 h-3 text-info flex-shrink-0" />
                      {req.resolutionStatus === "rechazada" ? t("crmCancellations.resolucionRechazada") :
                       req.compensationType === "bono" ? t("crmCancellations.resolucionCompensacionConBono") :
                       t("crmCancellations.resolucionDevolucionEconomica")}
                    </div>
                  )}
                  {voucher && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Mail className="w-3 h-3 text-primary flex-shrink-0" />{t("crmCancellations.envioDelBono", { code: voucher.code })}
                    </div>
                  )}
                  {req.financialStatus === "devuelta_economicamente" && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Mail className="w-3 h-3 text-success flex-shrink-0" />{t("crmCancellations.confirmacionDeDevolucionEjecut")}</div>
                  )}
                </div>
                <div>
                  <Label htmlFor="canc-detail-8" className="text-muted-foreground text-xs mb-1 block">{t("crmCancellations.destinatario")}</Label>
                  <Input id="canc-detail-8"
                    value={resendTo}
                    onChange={(e) => setResendTo(e.target.value)}
                    placeholder="email@ejemplo.com"
                    type="email"
                    className="bg-card border-border text-foreground"
                  />
                  <p className="text-muted-foreground text-xs mt-1">{t("crmCancellations.porDefectoElEmail")}</p>
                </div>
                <Button
                  className="w-full bg-info hover:bg-info/90 text-background"
                  disabled={resendMut.isPending || !resendTo.trim()}
                  onClick={() => resendMut.mutate({ id: req.id, to: resendTo.trim() })}
                >
                  {resendMut.isPending ? t("crmCancellations.enviando") : t("crmCancellations.reenviarEmails")}
                </Button>
              </ActionPanelWrapper>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

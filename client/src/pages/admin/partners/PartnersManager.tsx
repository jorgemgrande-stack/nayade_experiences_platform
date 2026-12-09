import { randomId } from "@shared/randomId";
import { confirmAction } from "@/components/admin/ConfirmHost";
import { useState } from "react";
import { trpc } from "@/lib/trpc";
import AdminLayout from "@/components/AdminLayout";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { PanelEmpty, PanelError, PanelLoading } from "@/components/admin/PanelStates";
import CameraCapture from "@/components/CameraCapture";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  ArrowLeft, Plus, Search, Building2, Users, Edit2, ToggleLeft, ToggleRight,
  ChevronRight, Mail, Phone, X, Check, AlertCircle, UserPlus, Trash2,
  CreditCard, RefreshCw, KeyRound, Send, Eye, EyeOff,
  ClipboardList, CalendarDays, TrendingUp, Euro, BellRing, Megaphone, Loader2, Upload, Camera,
} from "lucide-react";
import { Textarea } from "@/components/ui/textarea";

// Detecta móvil/tablet (pantalla táctil con puntero grueso o user-agent móvil)
function isMobileOrTablet(): boolean {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua)) return true;
  try {
    return window.matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

// ─── Tipos ────────────────────────────────────────────────────────────────────

type Tab = "partners" | "detail";

type Partner = {
  id: number;
  name: string;
  slug: string;
  fiscalName?: string | null;
  nif?: string | null;
  address?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country: string;
  contactName?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  billingEmail?: string | null;
  canCreateReservations: boolean;
  canCreateLeads: boolean;
  allowedReservationProductIds?: number[] | null | unknown;
  allowedLeadProductIds?: number[] | null | unknown;
  commissionType: string;
  commissionValue?: string | null;
  billingEnabled: boolean;
  billingPeriod: string;
  monthlyQuota?: number | null;
  isActive: boolean;
  notes?: string | null;
  createdAt: Date;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const COMMISSION_LABELS: Record<string, string> = {
  none: "Sin comisión",
  fixed_lead: "Fija por lead",
  fixed_reservation: "Fija por reserva",
  percent: "Porcentual",
  per_product: "Por producto",
  manual: "Manual",
};

const BILLING_PERIOD_LABELS: Record<string, string> = {
  weekly: "Semanal",
  biweekly: "Quincenal",
  monthly: "Mensual",
  manual: "Manual",
};

// ─── Formulario de partner ────────────────────────────────────────────────────

type PartnerFormData = {
  name: string;
  fiscalName: string;
  nif: string;
  address: string;
  city: string;
  postalCode: string;
  country: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  billingEmail: string;
  canCreateReservations: boolean;
  canCreateLeads: boolean;
  allowedReservationProductIds: number[];
  commissionType: string;
  commissionValue: string;
  billingEnabled: boolean;
  billingPeriod: string;
  monthlyQuota: string;
  notes: string;
};

const EMPTY_FORM: PartnerFormData = {
  name: "", fiscalName: "", nif: "", address: "", city: "", postalCode: "",
  country: "ES", contactName: "", contactEmail: "", contactPhone: "",
  billingEmail: "", canCreateReservations: false, canCreateLeads: true,
  allowedReservationProductIds: [],
  commissionType: "none", commissionValue: "", billingEnabled: false,
  billingPeriod: "monthly", monthlyQuota: "", notes: "",
};

function PartnerForm({
  initial,
  onSave,
  onCancel,
  saving,
}: {
  initial?: Partial<PartnerFormData>;
  onSave: (data: PartnerFormData) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [form, setForm] = useState<PartnerFormData>({ ...EMPTY_FORM, ...initial });
  const set = (k: keyof PartnerFormData, v: any) => setForm(f => ({ ...f, [k]: v }));
  const { data: allProducts = [] } = trpc.partners.adminGetAllProducts.useQuery();

  function toggleProduct(id: number) {
    setForm(f => ({
      ...f,
      allowedReservationProductIds: f.allowedReservationProductIds.includes(id)
        ? f.allowedReservationProductIds.filter(x => x !== id)
        : [...f.allowedReservationProductIds, id],
    }));
  }

  return (
    <div className="space-y-6">
      {/* Identificación */}
      <section>
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-3">Identificación</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Nombre del partner *</label>
            <Input value={form.name} onChange={e => set("name", e.target.value)}
              placeholder="Hotel Ejemplo" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Razón social fiscal</label>
            <Input value={form.fiscalName} onChange={e => set("fiscalName", e.target.value)}
              placeholder="Hotel Ejemplo S.L." className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">NIF / CIF</label>
            <Input value={form.nif} onChange={e => set("nif", e.target.value)}
              placeholder="B12345678" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Ciudad</label>
            <Input value={form.city} onChange={e => set("city", e.target.value)}
              placeholder="Albacete" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs text-foreground/50 mb-1 block">Dirección</label>
            <Input value={form.address} onChange={e => set("address", e.target.value)}
              placeholder="Calle Mayor 1" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
        </div>
      </section>

      {/* Contacto */}
      <section>
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-3">Contacto</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Persona de contacto</label>
            <Input value={form.contactName} onChange={e => set("contactName", e.target.value)}
              placeholder="Ana García" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Email de contacto</label>
            <Input type="email" value={form.contactEmail} onChange={e => set("contactEmail", e.target.value)}
              placeholder="contacto@hotel.com" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Teléfono</label>
            <Input value={form.contactPhone} onChange={e => set("contactPhone", e.target.value)}
              placeholder="+34 600 000 000" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Email de facturación</label>
            <Input type="email" value={form.billingEmail} onChange={e => set("billingEmail", e.target.value)}
              placeholder="facturas@hotel.com" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
        </div>
      </section>

      {/* Capacidades */}
      <section>
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-3">Capacidades</h3>
        <div className="space-y-3">
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" checked={form.canCreateLeads}
              onChange={e => set("canCreateLeads", e.target.checked)}
              className="w-4 h-4 rounded border-foreground/30" />
            <span className="text-sm text-foreground">
              Puede crear oportunidades comerciales (leads)
              <span className="text-xs text-muted-foreground ml-1">— Situación 2</span>
            </span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" checked={form.canCreateReservations}
              onChange={e => set("canCreateReservations", e.target.checked)}
              className="w-4 h-4 rounded border-foreground/30" />
            <span className="text-sm text-foreground">
              Puede crear reservas directas confirmadas
              <span className="text-xs text-muted-foreground ml-1">— Situación 1</span>
            </span>
          </label>

          {/* Selector de productos permitidos */}
          {(form.canCreateReservations || form.canCreateLeads) && (
            <div className="ml-1 mt-2 p-3 bg-foreground/[0.04] border border-foreground/[0.10] rounded-xl space-y-2">
              <p className="text-xs font-semibold text-foreground/60 uppercase tracking-wider">
                Productos permitidos para reservar
                <span className="ml-2 font-normal text-muted-foreground normal-case">(vacío = todos)</span>
              </p>
              {allProducts.length === 0 ? (
                <p className="text-xs text-muted-foreground">Cargando productos…</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1">
                  {allProducts.map((p: any) => {
                    const checked = form.allowedReservationProductIds.includes(p.id);
                    return (
                      <label key={p.id} className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-all text-xs ${
                        checked
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-foreground/[0.10] text-foreground/50 hover:border-foreground/20"
                      }`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProduct(p.id)}
                          className="accent-primary shrink-0"
                        />
                        <span className="overflow-hidden text-ellipsis whitespace-nowrap">{p.title}</span>
                        {p.basePrice && (
                          <span className="ml-auto shrink-0 text-muted-foreground">{parseFloat(p.basePrice).toFixed(0)}€</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              )}
              {form.allowedReservationProductIds.length > 0 && (
                <p className="text-xs text-primary/70">
                  {form.allowedReservationProductIds.length} producto{form.allowedReservationProductIds.length !== 1 ? "s" : ""} seleccionado{form.allowedReservationProductIds.length !== 1 ? "s" : ""}
                  {" "}— los demás no estarán disponibles para este partner
                </p>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Facturación */}
      <section>
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-3">Facturación agrupada</h3>
        <div className="space-y-3">
          <label className="flex items-center gap-3 cursor-pointer">
            <input type="checkbox" checked={form.billingEnabled}
              onChange={e => set("billingEnabled", e.target.checked)}
              className="w-4 h-4 rounded border-foreground/30" />
            <span className="text-sm text-foreground">Activar facturación agrupada por período</span>
          </label>
          {form.billingEnabled && (
            <div className="ml-7">
              <label className="text-xs text-foreground/50 mb-1 block">Periodicidad</label>
              <select value={form.billingPeriod} onChange={e => set("billingPeriod", e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-foreground/[0.12] bg-foreground/[0.05] text-foreground w-full sm:w-auto">
                {Object.entries(BILLING_PERIOD_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </section>

      {/* Comisiones */}
      <section>
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-3">
          Comisiones <span className="text-xs font-normal text-muted-foreground">(preparado para futuro)</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Tipo de comisión</label>
            <select value={form.commissionType} onChange={e => set("commissionType", e.target.value)}
              className="px-3 py-2 text-sm rounded-lg border border-foreground/[0.12] bg-foreground/[0.05] text-foreground w-full">
              {Object.entries(COMMISSION_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
          {form.commissionType !== "none" && (
            <div>
              <label className="text-xs text-foreground/50 mb-1 block">
                Valor {form.commissionType === "percent" ? "(%)" : "(€)"}
              </label>
              <Input type="number" value={form.commissionValue} onChange={e => set("commissionValue", e.target.value)}
                placeholder="0.00" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
            </div>
          )}
        </div>
      </section>

      {/* Cupos y notas */}
      <section>
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-3">Opciones adicionales</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Cupo mensual <span className="text-muted-foreground">(vacío = sin límite)</span></label>
            <Input type="number" value={form.monthlyQuota} onChange={e => set("monthlyQuota", e.target.value)}
              placeholder="Sin límite" className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
          <div>
            <label className="text-xs text-foreground/50 mb-1 block">Notas internas</label>
            <Input value={form.notes} onChange={e => set("notes", e.target.value)}
              placeholder="Observaciones..." className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground" />
          </div>
        </div>
      </section>

      {/* Acciones */}
      <div className="flex justify-end gap-2 pt-2 border-t border-foreground/[0.08]">
        <Button variant="ghost" onClick={onCancel} disabled={saving}>Cancelar</Button>
        <Button onClick={() => onSave(form)} disabled={saving || !form.name.trim()}
          className="bg-primary hover:bg-primary/90 text-primary-foreground">
          {saving ? <RefreshCw className="w-4 h-4 animate-spin mr-1" /> : <Check className="w-4 h-4 mr-1" />}
          Guardar
        </Button>
      </div>
    </div>
  );
}

// ─── Panel de usuarios del partner ───────────────────────────────────────────

function PartnerUsersPanel({ partnerId, partnerName }: { partnerId: number; partnerName: string }) {
  const utils = trpc.useUtils();
  const { data: users, isLoading } = trpc.partners.listUsers.useQuery({ partnerId });

  const inviteMut = trpc.partners.inviteUser.useMutation({
    onSuccess: () => {
      utils.partners.listUsers.invalidate();
      setShowInvite(false);
      setInviteForm({ name: "", email: "", role: "partner_user" });
      toast.success("Invitación enviada", { description: "El usuario recibirá un email con el enlace de activación." });
    },
    onError: (e) => toast.error("Error al invitar: " + e.message),
  });

  const resendMut = trpc.partners.inviteUser.useMutation({
    onSuccess: () => {
      utils.partners.listUsers.invalidate();
      toast.success("Invitación reenviada", { description: "Se ha generado un nuevo enlace de activación." });
    },
    onError: (e) => toast.error("Error al reenviar: " + e.message),
  });

  const setPasswordMut = trpc.admin.setUserPassword.useMutation({
    onSuccess: () => {
      setPasswordTarget(null);
      setNewPassword("");
      setShowPwd(false);
      toast.success("Contraseña actualizada correctamente");
    },
    onError: (e) => toast.error("Error al cambiar contraseña: " + e.message),
  });

  const removeMut = trpc.partners.removeUser.useMutation({
    onSuccess: () => { utils.partners.listUsers.invalidate(); toast.success("Usuario desvinculado"); },
    onError: (e) => toast.error("Error: " + e.message),
  });

  const [showInvite, setShowInvite] = useState(false);
  const [inviteForm, setInviteForm] = useState({ name: "", email: "", role: "partner_user" });
  const [passwordTarget, setPasswordTarget] = useState<{ id: number; name: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider">Usuarios / Recepcionistas</h3>
        <Button size="sm" onClick={() => setShowInvite(true)}
          className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs h-8">
          <UserPlus className="w-3.5 h-3.5 mr-1" /> Invitar
        </Button>
      </div>

      {showInvite && (
        <div className="bg-foreground/[0.05] border border-foreground/[0.12] rounded-xl p-4 space-y-3">
          <p className="text-xs text-foreground/50">Nuevo recepcionista para <strong>{partnerName}</strong></p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <Input placeholder="Nombre" value={inviteForm.name}
              onChange={e => setInviteForm(f => ({ ...f, name: e.target.value }))}
              className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground text-sm" />
            <Input placeholder="Email" type="email" value={inviteForm.email}
              onChange={e => setInviteForm(f => ({ ...f, email: e.target.value }))}
              className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground text-sm" />
            <select value={inviteForm.role}
              onChange={e => setInviteForm(f => ({ ...f, role: e.target.value }))}
              className="px-3 py-2 text-sm rounded-lg border border-foreground/[0.12] bg-foreground/[0.05] text-foreground">
              <option value="partner_user">Recepcionista</option>
              <option value="partner_admin">Admin del partner</option>
            </select>
          </div>
          <div className="flex gap-2 justify-end">
            <Button size="sm" variant="ghost" onClick={() => setShowInvite(false)}>Cancelar</Button>
            <Button size="sm"
              onClick={() => inviteMut.mutate({ partnerId, name: inviteForm.name, email: inviteForm.email, role: inviteForm.role as any })}
              disabled={inviteMut.isPending || !inviteForm.name || !inviteForm.email}
              className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs">
              {inviteMut.isPending ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : "Enviar invitación"}
            </Button>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="text-center py-6"><RefreshCw className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></div>
      ) : !users?.length ? (
        <div className="text-center py-8 text-muted-foreground text-sm">Sin usuarios vinculados todavía</div>
      ) : (
        <div className="divide-y divide-foreground/[0.08]">
          {users.map(u => (
            <div key={u.id} className="flex items-center gap-3 py-3">
              <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
                <span className="text-xs font-bold text-primary">{(u.name ?? "?")[0].toUpperCase()}</span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-foreground overflow-hidden text-ellipsis whitespace-nowrap">{u.name ?? "—"}</div>
                <div className="text-xs text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap">{u.email ?? "—"}</div>
              </div>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${
                u.role === "partner_admin"
                  ? "bg-info/15 text-info border-info/30"
                  : "bg-info/15 text-info border-info/30"
              }`}>
                {u.role === "partner_admin" ? "Admin" : "Recepcionista"}
              </span>
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${
                u.inviteAccepted
                  ? "bg-success/15 text-success border-success/30"
                  : "bg-warning/15 text-warning border-warning/30"
              }`}>
                {u.inviteAccepted ? "Activo" : "Pendiente"}
              </span>

              {/* Reenviar invitación (solo si pendiente) */}
              {!u.inviteAccepted && (
                <Button size="sm" variant="ghost"
                  title="Reenviar enlace de activación"
                  className="text-muted-foreground hover:text-info h-7 w-7 p-0"
                  disabled={resendMut.isPending}
                  onClick={() => resendMut.mutate({ partnerId, name: u.name ?? "", email: u.email ?? "", role: u.role as any })}>
                  <Send className="w-3.5 h-3.5" />
                </Button>
              )}

              {/* Cambiar contraseña */}
              <Button size="sm" variant="ghost"
                title="Cambiar contraseña"
                className="text-muted-foreground hover:text-info h-7 w-7 p-0"
                onClick={() => { setPasswordTarget({ id: u.id, name: u.name ?? u.email ?? "usuario" }); setNewPassword(""); setShowPwd(false); }}>
                <KeyRound className="w-3.5 h-3.5" />
              </Button>

              {/* Desvincular */}
              <Button size="sm" variant="ghost"
                title="Desvincular usuario"
                className="text-muted-foreground hover:text-danger h-7 w-7 p-0"
                onClick={async () => { if ((await confirmAction({ description: "¿Desvincular usuario?", destructive: true }))) removeMut.mutate({ userId: u.id }); }}>
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            </div>
          ))}
        </div>
      )}

      {/* ── Modal cambiar contraseña ── */}
      <Dialog open={!!passwordTarget} onOpenChange={(open) => { if (!open) { setPasswordTarget(null); setNewPassword(""); setShowPwd(false); } }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-info" />
              Cambiar contraseña — {passwordTarget?.name}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label htmlFor="partner-new-password" className="text-sm text-muted-foreground">
              Nueva contraseña (mínimo 8 caracteres)
            </Label>
            <div className="relative">
              <Input
                id="partner-new-password"
                type={showPwd ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                className="pr-10"
              />
              <button
                type="button"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-muted-foreground"
                onClick={() => setShowPwd(v => !v)}
              >
                {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setPasswordTarget(null); setNewPassword(""); setShowPwd(false); }}>
              Cancelar
            </Button>
            <Button
              onClick={() => passwordTarget && setPasswordMut.mutate({ userId: passwordTarget.id, password: newPassword })}
              disabled={newPassword.length < 8 || setPasswordMut.isPending}
              className="bg-info hover:bg-info/90 text-background"
            >
              {setPasswordMut.isPending ? "Guardando..." : "Guardar contraseña"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── Panel de operaciones del partner (leads + reservas) ─────────────────────

const LEAD_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  nuevo:      { label: "Nuevo",      color: "bg-info/15 text-info border-info/30" },
  contactado: { label: "Contactado", color: "bg-warning/15 text-warning border-warning/30" },
  en_proceso: { label: "En proceso", color: "bg-info/15 text-info border-info/30" },
  convertido: { label: "Convertido", color: "bg-success/15 text-success border-success/30" },
  perdido:    { label: "Perdido",    color: "bg-danger/15 text-danger border-danger/30" },
};

const RES_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  PENDIENTE_CONFIRMACION: { label: "Pendiente",  color: "bg-warning/15 text-warning border-warning/30" },
  CONFIRMADA:             { label: "Confirmada", color: "bg-success/15 text-success border-success/30" },
  EN_CURSO:               { label: "En curso",   color: "bg-info/15 text-info border-info/30" },
  FINALIZADA:             { label: "Finalizada", color: "bg-muted text-muted-foreground border-border" },
  NO_SHOW:                { label: "No show",    color: "bg-primary/15 text-primary border-primary/30" },
  ANULADA:                { label: "Anulada",    color: "bg-danger/15 text-danger border-danger/30" },
};

function StatusBadgeOp({ label, color }: { label: string; color: string }) {
  return (
    <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${color}`}>
      {label}
    </span>
  );
}

function PartnerOperationsPanel({ partnerId, partnerName }: { partnerId: number; partnerName: string }) {
  const [tab, setTab] = useState<"leads" | "reservas">("leads");
  const [showResModal, setShowResModal] = useState(false);

  const { data: leads = [], isLoading: leadsLoading } = trpc.partners.adminListLeads.useQuery({ partnerId });
  const { data: reservas = [], isLoading: resLoading } = trpc.partners.adminListReservations.useQuery({ partnerId });

  const totalLeads = leads.length;
  const totalReservas = reservas.length;
  const totalFact = reservas.reduce((acc, r) => acc + (r.amountTotal ?? 0), 0);

  return (
    <div className="space-y-3">
      {/* KPIs rápidos */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-info/10 border border-info/20 rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-info">{totalLeads}</div>
          <div className="text-xs text-info uppercase tracking-wider mt-0.5 flex items-center justify-center gap-1">
            <TrendingUp className="w-3 h-3" /> Leads enviados
          </div>
        </div>
        <div className="bg-success/10 border border-success/20 rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-success">{totalReservas}</div>
          <div className="text-xs text-success uppercase tracking-wider mt-0.5 flex items-center justify-center gap-1">
            <CalendarDays className="w-3 h-3" /> Reservas
          </div>
        </div>
        <div className="bg-info/10 border border-info/20 rounded-xl p-3 text-center">
          <div className="text-xl font-bold text-info">{(totalFact / 100).toFixed(2)} €</div>
          <div className="text-xs text-info uppercase tracking-wider mt-0.5 flex items-center justify-center gap-1">
            <Euro className="w-3 h-3" /> Facturado total
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-foreground/[0.08]">
        <button
          onClick={() => setTab("leads")}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors ${
            tab === "leads"
              ? "border-info text-info"
              : "border-transparent text-muted-foreground hover:text-foreground/70"
          }`}
        >
          <ClipboardList className="w-3.5 h-3.5 inline mr-1.5" />
          Leads ({totalLeads})
        </button>
        <button
          onClick={() => setTab("reservas")}
          className={`px-4 py-2 text-xs font-semibold border-b-2 transition-colors ${
            tab === "reservas"
              ? "border-success text-success"
              : "border-transparent text-muted-foreground hover:text-foreground/70"
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5 inline mr-1.5" />
          Reservas ({totalReservas})
        </button>
        <button
          onClick={() => setShowResModal(true)}
          className="ml-auto mb-1 flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-success/15 text-success border border-success/30 hover:bg-success/25 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> Nueva reserva
        </button>
      </div>

      {/* Tabla de leads */}
      {tab === "leads" && (
        leadsLoading ? (
          <div className="text-center py-6"><RefreshCw className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></div>
        ) : leads.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground text-sm">Sin leads todavía</div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-foreground/[0.08]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-foreground/[0.08] bg-foreground/[0.03]">
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Fecha</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Cliente</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Contacto</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Categoría</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody>
                {leads.map(l => {
                  const st = LEAD_STATUS_LABELS[l.status] ?? { label: l.status, color: "bg-muted text-muted-foreground border-border" };
                  return (
                    <tr key={l.id} className="border-b border-foreground/[0.06] hover:bg-foreground/[0.03] transition-colors">
                      <td className="px-3 py-2 text-foreground/50">
                        {l.createdAt ? new Date(l.createdAt).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">{l.name}</td>
                      <td className="px-3 py-2 text-foreground/50">
                        <div>{l.email}</div>
                        {l.phone && <div className="text-muted-foreground">{l.phone}</div>}
                      </td>
                      <td className="px-3 py-2 text-foreground/50">{l.selectedCategory ?? "—"}</td>
                      <td className="px-3 py-2">
                        <StatusBadgeOp {...st} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {/* Tabla de reservas */}
      {tab === "reservas" && (
        resLoading ? (
          <div className="text-center py-6"><RefreshCw className="w-5 h-5 animate-spin mx-auto text-muted-foreground" /></div>
        ) : reservas.length === 0 ? (
          <div className="text-center py-8 text-muted-foreground text-sm">Sin reservas todavía</div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-foreground/[0.08]">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-foreground/[0.08] bg-foreground/[0.03]">
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Ref.</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Fecha reserva</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Cliente</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Producto</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Importe</th>
                  <th className="text-left px-3 py-2 text-muted-foreground font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody>
                {reservas.map(r => {
                  const st = RES_STATUS_LABELS[r.statusReservation ?? ""] ?? { label: r.status, color: "bg-muted text-muted-foreground border-border" };
                  return (
                    <tr key={r.id} className="border-b border-foreground/[0.06] hover:bg-foreground/[0.03] transition-colors">
                      <td className="px-3 py-2 text-muted-foreground font-mono">{r.reservationNumber ?? `#${r.id}`}</td>
                      <td className="px-3 py-2 text-foreground/50">{r.bookingDate ?? "—"}</td>
                      <td className="px-3 py-2 font-medium text-foreground">{r.customerName}</td>
                      <td className="px-3 py-2 text-foreground/60 max-w-[140px] overflow-hidden text-ellipsis whitespace-nowrap">{r.productName}</td>
                      <td className="px-3 py-2 font-semibold text-info">{((r.amountTotal ?? 0) / 100).toFixed(2)} €</td>
                      <td className="px-3 py-2">
                        <StatusBadgeOp {...st} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      <AdminCreateReservationModal
        partnerId={partnerId}
        partnerName={partnerName}
        open={showResModal}
        onClose={() => setShowResModal(false)}
      />
    </div>
  );
}

/** Lee un File como base64 (sin el prefijo data:...). */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("No se pudo leer el archivo"));
    reader.readAsDataURL(file);
  });
}

// ─── Modal: crear reserva en nombre de un partner (admin) ────────────────────
// Soporta multi-línea: una sola operación puede crear N reservas (cada
// actividad = una fila en `reservations` con el mismo `merchantOrder`).
// El cliente, las notas y el justificante son compartidos.
type ReservationLine = {
  // id local para la key de React (no se envía al backend)
  uid: string;
  productId: number | null;
  productName: string;
  basePrice: number;
  pricingType: "per_person" | "per_unit";
  bookingDate: string;
  selectedTime: string;
  people: string;
  amountTotal: string;
  // estado UI del autocomplete por línea
  search: string;
  showSugg: boolean;
};

function emptyLine(): ReservationLine {
  return {
    uid: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    productId: null, productName: "", basePrice: 0, pricingType: "per_person",
    bookingDate: "", selectedTime: "", people: "1", amountTotal: "0",
    search: "", showSugg: false,
  };
}

function AdminCreateReservationModal({ partnerId, partnerName, open, onClose }: {
  partnerId: number; partnerName: string; open: boolean; onClose: () => void;
}) {
  const utils = trpc.useUtils();
  const [customer, setCustomer] = useState({ customerName: "", customerEmail: "", customerPhone: "", notes: "" });
  const [lines, setLines] = useState<ReservationLine[]>([emptyLine()]);
  const [delegationNote, setDelegationNote] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const useNativeCapture = isMobileOrTablet();

  const { data: products = [] } = trpc.partners.adminAvailableProducts.useQuery(undefined, { enabled: open });

  const createMut = trpc.partners.adminCreateReservation.useMutation({
    onSuccess: (data) => {
      const n = data.reservations?.length ?? 1;
      const firstNum = data.reservations?.[0]?.reservationNumber ?? data.reservationNumber ?? "";
      toast.success(
        n > 1
          ? `${n} reservas creadas (${firstNum}…) para ${partnerName}`
          : `Reserva ${firstNum} creada para ${partnerName}`,
      );
      utils.partners.adminListReservations.invalidate({ partnerId });
      reset();
      onClose();
    },
    onError: (e) => toast.error("Error al crear la reserva: " + e.message),
  });

  function reset() {
    setCustomer({ customerName: "", customerEmail: "", customerPhone: "", notes: "" });
    setLines([emptyLine()]);
    setDelegationNote(""); setProofFile(null);
  }

  // ── Helpers por-línea ──────────────────────────────────────────────────────
  function updateLine(idx: number, partial: Partial<ReservationLine>) {
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...partial } : l)));
  }
  function recalcAmount(line: ReservationLine, people: number): string {
    if (line.basePrice <= 0) return line.amountTotal;
    return (line.pricingType === "per_person" ? line.basePrice * people : line.basePrice).toFixed(2);
  }
  function selectProductInLine(idx: number, p: any) {
    const base = parseFloat(p.basePrice ?? "0");
    const type = (p.pricingType ?? "per_person") as "per_person" | "per_unit";
    setLines((ls) => ls.map((l, i) => {
      if (i !== idx) return l;
      const people = parseInt(l.people) || 1;
      const amt = (type === "per_person" ? base * people : base).toFixed(2);
      return { ...l, productId: p.id, productName: p.title, basePrice: base, pricingType: type, amountTotal: amt, search: "", showSugg: false };
    }));
  }
  function clearProductInLine(idx: number) {
    updateLine(idx, { productId: null, productName: "", basePrice: 0, pricingType: "per_person", amountTotal: "0", search: "", showSugg: false });
  }
  function changePeopleInLine(idx: number, value: string) {
    setLines((ls) => ls.map((l, i) => {
      if (i !== idx) return l;
      const n = parseInt(value) || 1;
      return { ...l, people: value, amountTotal: l.productId ? recalcAmount(l, n) : l.amountTotal };
    }));
  }
  function addLine() {
    if (lines.length >= 20) { toast.error("Máximo 20 actividades por reserva"); return; }
    setLines((ls) => [...ls, emptyLine()]);
  }
  function removeLine(idx: number) {
    setLines((ls) => (ls.length <= 1 ? ls : ls.filter((_, i) => i !== idx)));
  }

  const totalEur = lines.reduce((s, l) => s + (parseFloat(l.amountTotal) || 0), 0);

  async function submit() {
    if (customer.customerName.trim().length < 2) { toast.error("Introduce el nombre del huésped"); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.customerEmail.trim())) { toast.error("Email del huésped no válido"); return; }
    if (lines.length < 1) { toast.error("Añade al menos una actividad"); return; }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.productId) { toast.error(`Selecciona la actividad de la línea ${i + 1}`); return; }
      if (!l.bookingDate) { toast.error(`Selecciona la fecha de la línea ${i + 1}`); return; }
      if (!(parseFloat(l.amountTotal) > 0)) { toast.error(`El importe de la línea ${i + 1} debe ser mayor que 0`); return; }
    }

    let delegationProof: { fileName: string; mimeType: string; dataBase64: string } | undefined;
    if (proofFile) {
      const okTypes = ["application/pdf", "image/jpeg", "image/jpg", "image/png"];
      if (!okTypes.includes(proofFile.type)) { toast.error("El justificante debe ser PDF, JPG o PNG"); return; }
      if (proofFile.size > 8 * 1024 * 1024) { toast.error("El justificante no puede superar 8 MB"); return; }
      try {
        delegationProof = { fileName: proofFile.name, mimeType: proofFile.type, dataBase64: await fileToBase64(proofFile) };
      } catch { toast.error("No se pudo leer el justificante"); return; }
    }

    createMut.mutate({
      partnerId,
      customerName: customer.customerName.trim(),
      customerEmail: customer.customerEmail.trim(),
      customerPhone: customer.customerPhone.trim() || undefined,
      notes: customer.notes.trim() || undefined,
      delegationNote: delegationNote.trim() || undefined,
      delegationProof,
      lines: lines.map((l) => ({
        productId: l.productId!,
        productName: l.productName,
        bookingDate: l.bookingDate,
        selectedTime: l.selectedTime || undefined,
        people: parseInt(l.people) || 1,
        amountTotal: parseFloat(l.amountTotal) || 0,
      })),
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-success" /> Nueva reserva · {partnerName}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* Huésped (compartido por todas las líneas) */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label className="text-xs">Nombre del huésped *</Label>
              <Input value={customer.customerName} onChange={(e) => setCustomer((c) => ({ ...c, customerName: e.target.value }))} placeholder="Nombre completo" />
            </div>
            <div>
              <Label className="text-xs">Email *</Label>
              <Input value={customer.customerEmail} onChange={(e) => setCustomer((c) => ({ ...c, customerEmail: e.target.value }))} type="email" placeholder="huesped@email.com" />
            </div>
            <div>
              <Label className="text-xs">Teléfono</Label>
              <Input value={customer.customerPhone} onChange={(e) => setCustomer((c) => ({ ...c, customerPhone: e.target.value }))} placeholder="+34 600 000 000" />
            </div>
          </div>

          {/* Líneas de la reserva (1..N) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-semibold text-foreground/70">
                Actividades de la reserva ({lines.length})
              </Label>
              {lines.length > 1 && (
                <span className="text-xs text-muted-foreground">
                  Cada actividad genera una reserva propia con la misma operación
                </span>
              )}
            </div>

            {lines.map((line, idx) => {
              const filtered = line.search
                ? (products as any[]).filter((p) => p.title.toLowerCase().includes(line.search.toLowerCase()))
                : (products as any[]);
              return (
                <div key={line.uid} className="border border-border/60 bg-muted/20 rounded-lg p-3 space-y-3 relative">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground/60 uppercase tracking-wider">
                      Línea {idx + 1}
                    </span>
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        className="text-muted-foreground hover:text-danger transition-colors"
                        title="Eliminar línea"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Actividad — autocomplete */}
                  <div className="relative">
                    <Label className="text-xs">Actividad *</Label>
                    {line.productName ? (
                      <div className="mt-1 flex items-center justify-between bg-success/10 border border-success/25 rounded-lg px-3 py-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-success overflow-hidden text-ellipsis whitespace-nowrap">{line.productName}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {line.basePrice > 0 ? `${line.basePrice.toFixed(2)} €` : "Sin precio base"}
                            {" · "}
                            {line.pricingType === "per_person" ? "por persona" : "por unidad"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => clearProductInLine(idx)}
                          className="text-xs text-muted-foreground hover:text-foreground/80 underline underline-offset-2 shrink-0 ml-2"
                        >
                          Cambiar
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="relative mt-1">
                          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                          <Input
                            value={line.search}
                            onChange={(e) => updateLine(idx, { search: e.target.value, showSugg: true })}
                            onFocus={() => updateLine(idx, { showSugg: true })}
                            onBlur={() => setTimeout(() => updateLine(idx, { showSugg: false }), 150)}
                            placeholder="Buscar producto o actividad..."
                            className="pl-8"
                          />
                        </div>
                        {line.showSugg && filtered.length > 0 && (
                          <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-popover border border-border rounded-lg shadow-md max-h-72 overflow-y-auto">
                            {filtered.map((p: any) => {
                              const price = parseFloat(p.basePrice ?? "0");
                              const pricing = p.pricingType ?? "per_person";
                              const priceLabel = price > 0
                                ? `${price.toFixed(2)} €${pricing === "per_person" ? "/pers" : "/ud"}`
                                : null;
                              return (
                                <button
                                  key={p.id}
                                  type="button"
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => selectProductInLine(idx, p)}
                                  className="w-full text-left px-3 py-2.5 hover:bg-muted/50 text-sm flex items-center gap-2.5 border-b border-border/50 last:border-0 transition-colors"
                                >
                                  <span className="text-base leading-none">🏊</span>
                                  <span className="flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{p.title}</span>
                                  {priceLabel && (
                                    <span className="text-muted-foreground text-xs shrink-0">{priceLabel}</span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {line.showSugg && line.search.length > 0 && filtered.length === 0 && (
                          <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-popover border border-border rounded-lg shadow-md px-3 py-3 text-sm text-muted-foreground">
                            Sin resultados para "{line.search}"
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Detalles por línea */}
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <Label className="text-xs">Fecha *</Label>
                      <Input type="date" value={line.bookingDate} onChange={(e) => updateLine(idx, { bookingDate: e.target.value })} />
                    </div>
                    <div>
                      <Label className="text-xs">Hora</Label>
                      <Input type="time" value={line.selectedTime} onChange={(e) => updateLine(idx, { selectedTime: e.target.value })} />
                    </div>
                    <div>
                      <Label className="text-xs">Personas</Label>
                      <Input type="number" min="1" max="200" value={line.people} onChange={(e) => changePeopleInLine(idx, e.target.value)} />
                    </div>
                    <div>
                      <Label className="text-xs">Importe (€) *</Label>
                      <Input type="number" step="0.01" min="0" value={line.amountTotal} onChange={(e) => updateLine(idx, { amountTotal: e.target.value })} />
                    </div>
                  </div>
                </div>
              );
            })}

            {/* Acciones de línea + total */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addLine}
                disabled={lines.length >= 20}
                className="gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" /> Añadir línea
              </Button>
              <div className="text-sm">
                <span className="text-muted-foreground">Total operación: </span>
                <strong className="text-success">{totalEur.toFixed(2)} €</strong>
              </div>
            </div>
          </div>

          {/* Notas internas (compartidas por toda la operación) */}
          <div>
            <Label className="text-xs">Notas internas</Label>
            <Textarea value={customer.notes} onChange={(e) => setCustomer((c) => ({ ...c, notes: e.target.value }))} rows={2}
              placeholder="Preferencias del huésped, condiciones especiales…" className="resize-none" />
          </div>

          {/* Justificación de la reserva delegada */}
          <div className="border border-warning/25 bg-warning/[0.06] rounded-lg p-3 space-y-2">
            <Label className="text-xs font-semibold text-warning dark:text-warning">
              Justificación de la reserva delegada
            </Label>
            <Textarea
              value={delegationNote}
              onChange={(e) => setDelegationNote(e.target.value)}
              rows={2}
              placeholder="Motivo por el que el administrador registra esta reserva en nombre del partner…"
              className="resize-none"
            />
            <div className="flex items-center gap-2 flex-wrap">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-card hover:bg-muted/50 transition-colors cursor-pointer text-xs">
                <Upload className="w-3.5 h-3.5" /> Adjuntar justificante (PDF/JPG)
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                  className="hidden"
                  onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                />
              </label>
              {useNativeCapture ? (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-card hover:bg-muted/50 transition-colors cursor-pointer text-xs">
                  <Camera className="w-3.5 h-3.5" /> Hacer foto
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                  />
                </label>
              ) : (
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-input bg-card hover:bg-muted/50 transition-colors cursor-pointer text-xs"
                >
                  <Camera className="w-3.5 h-3.5" /> Hacer foto
                </button>
              )}
              {proofFile && (
                <span className="text-xs text-foreground/70 flex items-center gap-1.5">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap max-w-[180px]">{proofFile.name}</span>
                  <button type="button" onClick={() => setProofFile(null)} className="text-danger hover:text-danger">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">Máx. 8 MB · formatos PDF, JPG o PNG. "Hacer foto" abre la cámara del dispositivo (móvil/tablet) o la webcam (PC).</p>
          </div>

          <CameraCapture
            open={cameraOpen}
            onClose={() => setCameraOpen(false)}
            onCapture={(file) => setProofFile(file)}
            fileNamePrefix="justificante"
          />

          <div className="text-xs text-muted-foreground bg-info/10 border border-info/20 rounded-lg px-3 py-2">
            La reserva se crea confirmada, con el mismo método y facturación que una reserva del
            partner: canal <strong>PARTNER</strong>, pago pendiente, y entra en el ciclo de
            facturación de <strong>{partnerName}</strong>.
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => { reset(); onClose(); }}>Cancelar</Button>
          <Button onClick={submit} disabled={createMut.isPending} className="gap-2">
            {createMut.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
            Crear reserva
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Panel de notas/avisos al partner ────────────────────────────────────────

type Announcement = { id: string; text: string; isNew: boolean; createdAt: string; expiresAt?: string | null };

const DURATION_OPTIONS = [
  { value: "0",    label: "Perpetua (sin caducidad)" },
  { value: "1",    label: "1 día" },
  { value: "3",    label: "3 días" },
  { value: "7",    label: "7 días" },
  { value: "15",   label: "15 días" },
  { value: "30",   label: "30 días" },
];

function PartnerAnnouncementsPanel({ partnerId }: { partnerId: number }) {
  const utils = trpc.useUtils();
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [newText, setNewText] = useState("");
  const [newDuration, setNewDuration] = useState("0");

  const { data: partnerData } = trpc.partners.get.useQuery({ id: partnerId });

  // Cargar anuncios del partner cuando llegan datos
  if (partnerData && !loaded) {
    const ann = (partnerData as any).announcements;
    setAnnouncements(Array.isArray(ann) ? ann : []);
    setLoaded(true);
  }

  const saveMut = trpc.partners.adminSaveAnnouncements.useMutation({
    onSuccess: () => {
      utils.partners.get.invalidate();
      toast.success("Notas guardadas");
    },
    onError: (e) => toast.error("Error: " + e.message),
  });

  function addNote() {
    if (!newText.trim()) return;
    const expiresAt = newDuration === "0"
      ? null
      : new Date(Date.now() + parseInt(newDuration) * 24 * 60 * 60 * 1000).toISOString();
    const note: Announcement = { id: randomId(), text: newText.trim(), isNew: true, createdAt: new Date().toISOString(), expiresAt };
    const updated = [...announcements, note];
    setAnnouncements(updated);
    saveMut.mutate({ partnerId, announcements: updated });
    setNewText("");
    setNewDuration("0");
  }

  function removeNote(id: string) {
    const updated = announcements.filter(a => a.id !== id);
    setAnnouncements(updated);
    saveMut.mutate({ partnerId, announcements: updated });
  }

  function toggleNew(id: string) {
    const updated = announcements.map(a => a.id === id ? { ...a, isNew: !a.isNew } : a);
    setAnnouncements(updated);
    saveMut.mutate({ partnerId, announcements: updated });
  }

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider flex items-center gap-2">
        <Megaphone className="w-4 h-4 text-warning" />
        Notas / Avisos al partner
        <span className="text-xs font-normal text-muted-foreground normal-case">(aparecen en modal al acceder al portal)</span>
      </h3>

      {/* Nota nueva */}
      <div className="flex flex-col gap-2">
        <Input
          value={newText}
          onChange={e => setNewText(e.target.value)}
          onKeyDown={e => e.key === "Enter" && addNote()}
          placeholder="Ej: Las actividades acuáticas están suspendidas hoy por mal tiempo"
          className="bg-foreground/[0.05] border-foreground/[0.12] text-foreground text-sm"
        />
        <div className="flex gap-2">
          <select
            value={newDuration}
            onChange={e => setNewDuration(e.target.value)}
            className="flex-1 bg-foreground/[0.05] border border-foreground/[0.12] text-foreground/70 text-xs rounded-md px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-warning/50"
          >
            {DURATION_OPTIONS.map(o => (
              <option key={o.value} value={o.value} className="bg-card text-foreground">{o.label}</option>
            ))}
          </select>
          <Button size="sm" onClick={addNote} disabled={!newText.trim() || saveMut.isPending}
            className="bg-warning hover:bg-warning text-background shrink-0">
            <Plus className="w-3.5 h-3.5 mr-1" /> Añadir
          </Button>
        </div>
      </div>

      {/* Lista de notas */}
      {announcements.length === 0 ? (
        <p className="text-xs text-muted-foreground italic">Sin notas activas para este partner</p>
      ) : (
        <div className="space-y-2">
          {announcements.map(a => (
            <div key={a.id} className="flex items-start gap-2 bg-warning/10 border border-warning/20 rounded-xl p-3">
              <div className="flex-1 min-w-0">
                <p className="text-sm text-foreground/80">{a.text}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  {new Date(a.createdAt).toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                  {a.expiresAt
                    ? <span className="ml-2 text-primary/60">· caduca {new Date(a.expiresAt).toLocaleDateString("es-ES", { day: "2-digit", month: "short" })}</span>
                    : <span className="ml-2 text-muted-foreground">· perpetua</span>
                  }
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() => toggleNew(a.id)}
                  title={a.isNew ? "Marcar como leída" : "Marcar como nueva"}
                  className={`text-xs font-bold px-2 py-0.5 rounded-full border transition-colors ${
                    a.isNew
                      ? "bg-danger/20 text-danger border-danger/30 hover:bg-danger/30"
                      : "bg-foreground/[0.08] text-muted-foreground border-foreground/20 hover:bg-foreground/[0.15]"
                  }`}
                >
                  {a.isNew ? "🔴 Nueva" : "Leída"}
                </button>
                <button onClick={() => removeNote(a.id)}
                  className="text-muted-foreground hover:text-danger transition-colors">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Componente principal ─────────────────────────────────────────────────────

export default function PartnersManager() {
  const utils = trpc.useUtils();
  const { data: partners, isLoading, error, refetch } = trpc.partners.list.useQuery();

  const createMut = trpc.partners.create.useMutation({
    onSuccess: () => { utils.partners.list.invalidate(); setShowCreate(false); toast.success("Partner creado correctamente"); },
    onError: (e) => toast.error("Error al crear partner: " + e.message),
  });
  const updateMut = trpc.partners.update.useMutation({
    onSuccess: () => { utils.partners.list.invalidate(); utils.partners.get.invalidate(); setEditingId(null); toast.success("Partner actualizado"); },
    onError: (e) => toast.error("Error al actualizar: " + e.message),
  });
  const toggleMut = trpc.partners.toggleActive.useMutation({
    onSuccess: () => utils.partners.list.invalidate(),
  });

  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);

  const filtered = (partners ?? []).filter(p =>
    !search || p.name.toLowerCase().includes(search.toLowerCase()) ||
    (p.contactEmail ?? "").toLowerCase().includes(search.toLowerCase())
  );

  const selectedPartner = (partners ?? []).find(p => p.id === selectedId);

  const buildFormInitial = (p: Partner): Partial<PartnerFormData> => ({
    name: p.name,
    fiscalName: p.fiscalName ?? "",
    nif: p.nif ?? "",
    address: p.address ?? "",
    city: p.city ?? "",
    postalCode: p.postalCode ?? "",
    country: p.country,
    contactName: p.contactName ?? "",
    contactEmail: p.contactEmail ?? "",
    contactPhone: p.contactPhone ?? "",
    billingEmail: p.billingEmail ?? "",
    canCreateReservations: p.canCreateReservations,
    canCreateLeads: p.canCreateLeads,
    allowedReservationProductIds: (p.allowedReservationProductIds as number[] | null) ?? [],
    commissionType: p.commissionType,
    commissionValue: p.commissionValue ?? "",
    billingEnabled: p.billingEnabled,
    billingPeriod: p.billingPeriod,
    monthlyQuota: p.monthlyQuota?.toString() ?? "",
    notes: p.notes ?? "",
  });

  const handleCreate = (data: PartnerFormData) => {
    createMut.mutate({
      name: data.name,
      fiscalName: data.fiscalName || undefined,
      nif: data.nif || undefined,
      address: data.address || undefined,
      city: data.city || undefined,
      postalCode: data.postalCode || undefined,
      country: data.country,
      contactName: data.contactName || undefined,
      contactEmail: data.contactEmail || undefined,
      contactPhone: data.contactPhone || undefined,
      billingEmail: data.billingEmail || undefined,
      canCreateReservations: data.canCreateReservations,
      canCreateLeads: data.canCreateLeads,
      allowedReservationProductIds: data.allowedReservationProductIds.length > 0 ? data.allowedReservationProductIds : undefined,
      commissionType: data.commissionType as any,
      commissionValue: data.commissionValue || undefined,
      billingEnabled: data.billingEnabled,
      billingPeriod: data.billingPeriod as any,
      monthlyQuota: data.monthlyQuota ? parseInt(data.monthlyQuota) : undefined,
      notes: data.notes || undefined,
    });
  };

  const handleUpdate = (data: PartnerFormData) => {
    if (!editingId) return;
    updateMut.mutate({
      id: editingId,
      name: data.name,
      fiscalName: data.fiscalName || null,
      nif: data.nif || null,
      address: data.address || null,
      city: data.city || null,
      postalCode: data.postalCode || null,
      country: data.country,
      contactName: data.contactName || null,
      contactEmail: data.contactEmail || null,
      contactPhone: data.contactPhone || null,
      billingEmail: data.billingEmail || null,
      canCreateReservations: data.canCreateReservations,
      canCreateLeads: data.canCreateLeads,
      allowedReservationProductIds: data.allowedReservationProductIds.length > 0 ? data.allowedReservationProductIds : null,
      commissionType: data.commissionType as any,
      commissionValue: data.commissionValue || null,
      billingEnabled: data.billingEnabled,
      billingPeriod: data.billingPeriod as any,
      monthlyQuota: data.monthlyQuota ? parseInt(data.monthlyQuota) : null,
      notes: data.notes || null,
    });
  };

  return (
    <AdminLayout title="Partners / Colaboradores">
      <div className="min-h-screen bg-background text-foreground">
        {/* Header */}
        <div className="px-4 sm:px-6 pt-4 sm:pt-6">
          <PanelPageHeader
            className="mb-0"
            icon={<Building2 />}
            title="Partners / Colaboradores"
            description="Gestión de hoteles, agencias y colaboradores externos"
            actions={
              <Button onClick={() => setShowCreate(true)}
                className="bg-primary hover:bg-primary/90 text-primary-foreground">
                <Plus className="w-4 h-4 mr-1.5" /> Nuevo partner
              </Button>
            }
          />
        </div>

        <div className="flex h-[calc(100vh-11rem)] min-h-[28rem]">
          {/* Lista izquierda: a pantalla completa en móvil mientras no haya partner abierto */}
          <div className={`${selectedPartner || showCreate ? "hidden md:flex" : "flex"} w-full md:w-80 shrink-0 md:border-r border-foreground/[0.08] flex-col`}>
            <div className="p-3 border-b border-foreground/[0.08]">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <Input value={search} onChange={e => setSearch(e.target.value)}
                  placeholder="Buscar partner..." className="pl-9 bg-foreground/[0.05] border-foreground/[0.12] text-foreground text-sm" />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto">
              {isLoading ? (
                <PanelLoading label="Cargando partners…" />
              ) : error ? (
                <div className="p-3"><PanelError error={error} onRetry={() => refetch()} /></div>
              ) : !filtered.length ? (
                <PanelEmpty className="m-3" icon={<Building2 />} title={search ? "Sin resultados" : "No hay partners todavía"} description={search ? undefined : "Crea el primero con el botón «Nuevo partner»."} />
              ) : (
                filtered.map(p => (
                  <button key={p.id}
                    onClick={() => { setSelectedId(p.id); setEditingId(null); }}
                    className={`w-full text-left px-4 py-3 border-b border-foreground/[0.06] hover:bg-foreground/[0.04] transition-colors ${selectedId === p.id ? "bg-primary/10 border-l-2 border-l-primary" : ""}`}>
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full shrink-0 ${p.isActive ? "bg-success" : "bg-foreground/20"}`} />
                      <span className="text-sm font-medium text-foreground overflow-hidden text-ellipsis whitespace-nowrap">{p.name}</span>
                    </div>
                    {p.contactEmail && (
                      <div className="text-xs text-muted-foreground mt-0.5 ml-4 overflow-hidden text-ellipsis whitespace-nowrap">{p.contactEmail}</div>
                    )}
                    <div className="flex gap-1 mt-1.5 ml-4">
                      {p.canCreateReservations && (
                        <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-success/15 text-success border border-success/20">Reservas</span>
                      )}
                      {p.canCreateLeads && (
                        <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-info/15 text-info border border-info/20">Leads</span>
                      )}
                      {p.billingEnabled && (
                        <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-info/15 text-info border border-info/20">Facturación</span>
                      )}
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Panel derecho */}
          <div className={`${selectedPartner || showCreate ? "block" : "hidden md:block"} min-w-0 flex-1 overflow-y-auto`}>
            <div className="px-4 pt-3 md:hidden">
              <Button type="button" size="sm" variant="ghost" onClick={() => { setSelectedId(null); setEditingId(null); setShowCreate(false); }}>
                <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" /> Volver a la lista
              </Button>
            </div>
            {/* Crear nuevo partner */}
            {showCreate && (
              <div className="p-6">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-lg font-semibold text-foreground">Nuevo partner</h2>
                  <Button size="sm" variant="ghost" onClick={() => setShowCreate(false)}>
                    <X className="w-4 h-4" />
                  </Button>
                </div>
                <PartnerForm
                  onSave={handleCreate}
                  onCancel={() => setShowCreate(false)}
                  saving={createMut.isPending}
                />
              </div>
            )}

            {/* Detalle del partner seleccionado */}
            {!showCreate && selectedPartner && (
              <div className="p-6 space-y-6">
                {/* Cabecera */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl font-bold text-foreground">{selectedPartner.name}</h2>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${
                        selectedPartner.isActive
                          ? "bg-success/15 text-success border-success/30"
                          : "bg-foreground/[0.08] text-muted-foreground border-foreground/20"
                      }`}>
                        {selectedPartner.isActive ? "Activo" : "Inactivo"}
                      </span>
                    </div>
                    {selectedPartner.nif && <p className="text-xs text-muted-foreground mt-0.5">NIF: {selectedPartner.nif}</p>}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline"
                      className="border-foreground/20 text-foreground/60 hover:text-foreground text-xs"
                      onClick={() => toggleMut.mutate({ id: selectedPartner.id, active: !selectedPartner.isActive })}
                      disabled={toggleMut.isPending}>
                      {selectedPartner.isActive ? <ToggleRight className="w-3.5 h-3.5 mr-1 text-success" /> : <ToggleLeft className="w-3.5 h-3.5 mr-1" />}
                      {selectedPartner.isActive ? "Desactivar" : "Activar"}
                    </Button>
                    <Button size="sm" variant="outline"
                      className="border-primary/30 text-primary hover:bg-primary/10 text-xs"
                      onClick={() => setEditingId(selectedPartner.id)}>
                      <Edit2 className="w-3.5 h-3.5 mr-1" /> Editar
                    </Button>
                  </div>
                </div>

                {/* Editar inline */}
                {editingId === selectedPartner.id && (
                  <div className="bg-foreground/[0.03] border border-foreground/[0.10] rounded-xl p-5">
                    <h3 className="text-sm font-semibold text-foreground mb-4">Editar partner</h3>
                    <PartnerForm
                      initial={buildFormInitial(selectedPartner as Partner)}
                      onSave={handleUpdate}
                      onCancel={() => setEditingId(null)}
                      saving={updateMut.isPending}
                    />
                  </div>
                )}

                {/* Info */}
                {editingId !== selectedPartner.id && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Contacto */}
                    <div className="bg-foreground/[0.03] border border-foreground/[0.10] rounded-xl p-4">
                      <h3 className="text-xs font-semibold text-foreground/50 uppercase tracking-wider mb-3">Contacto</h3>
                      <div className="space-y-2">
                        {selectedPartner.contactName && (
                          <div className="text-sm text-foreground">{selectedPartner.contactName}</div>
                        )}
                        {selectedPartner.contactEmail && (
                          <div className="flex items-center gap-1.5 text-xs text-foreground/60">
                            <Mail className="w-3 h-3" /> {selectedPartner.contactEmail}
                          </div>
                        )}
                        {selectedPartner.contactPhone && (
                          <div className="flex items-center gap-1.5 text-xs text-foreground/60">
                            <Phone className="w-3 h-3" /> {selectedPartner.contactPhone}
                          </div>
                        )}
                        {selectedPartner.billingEmail && selectedPartner.billingEmail !== selectedPartner.contactEmail && (
                          <div className="flex items-center gap-1.5 text-xs text-info">
                            <CreditCard className="w-3 h-3" /> {selectedPartner.billingEmail}
                            <span className="text-muted-foreground">(facturación)</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Capacidades */}
                    <div className="bg-foreground/[0.03] border border-foreground/[0.10] rounded-xl p-4">
                      <h3 className="text-xs font-semibold text-foreground/50 uppercase tracking-wider mb-3">Capacidades</h3>
                      <div className="space-y-2">
                        <div className={`flex items-center gap-2 text-sm ${selectedPartner.canCreateLeads ? "text-success" : "text-muted-foreground"}`}>
                          {selectedPartner.canCreateLeads ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                          Crear oportunidades (leads)
                        </div>
                        <div className={`flex items-center gap-2 text-sm ${selectedPartner.canCreateReservations ? "text-success" : "text-muted-foreground"}`}>
                          {selectedPartner.canCreateReservations ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                          Reservas directas confirmadas
                        </div>
                        <div className={`flex items-center gap-2 text-sm ${selectedPartner.billingEnabled ? "text-info" : "text-muted-foreground"}`}>
                          {selectedPartner.billingEnabled ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
                          Facturación agrupada
                          {selectedPartner.billingEnabled && (
                            <span className="text-xs text-muted-foreground">({BILLING_PERIOD_LABELS[selectedPartner.billingPeriod]})</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 text-sm text-foreground/50">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Comisión: {COMMISSION_LABELS[selectedPartner.commissionType]}
                          {selectedPartner.commissionValue && ` (${selectedPartner.commissionValue})`}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Usuarios del partner */}
                <div className="bg-foreground/[0.03] border border-foreground/[0.10] rounded-xl p-4">
                  <PartnerUsersPanel partnerId={selectedPartner.id} partnerName={selectedPartner.name} />
                </div>

                {/* Operaciones (leads + reservas) */}
                <div className="bg-foreground/[0.03] border border-foreground/[0.10] rounded-xl p-4">
                  <h3 className="text-sm font-semibold text-foreground/70 uppercase tracking-wider mb-4">
                    Operaciones generadas
                  </h3>
                  <PartnerOperationsPanel partnerId={selectedPartner.id} partnerName={selectedPartner.name} />
                </div>

                {/* Notas internas (admin) */}
                {selectedPartner.notes && (
                  <div className="bg-warning/5 border border-warning/20 rounded-xl p-4">
                    <p className="text-xs text-warning font-semibold uppercase tracking-wider mb-1">Notas internas</p>
                    <p className="text-sm text-foreground/70">{selectedPartner.notes}</p>
                  </div>
                )}

                {/* Notas visibles al partner */}
                <div className="bg-foreground/[0.03] border border-foreground/[0.10] rounded-xl p-4">
                  <PartnerAnnouncementsPanel partnerId={selectedPartner.id} />
                </div>
              </div>
            )}

            {/* Estado vacío */}
            {!showCreate && !selectedPartner && (
              <PanelEmpty className="m-6" icon={<Building2 />} title="Selecciona un partner para ver su detalle" description="O crea uno nuevo con el botón superior." />
            )}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}

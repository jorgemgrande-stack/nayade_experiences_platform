import { useState, useEffect } from "react";
import { confirmAction } from "@/components/admin/ConfirmHost";
import AdminLayout from "@/components/AdminLayout";
import { PanelEmpty, PanelLoading } from "@/components/admin/PanelStates";
import { PanelPageHeader } from "@/components/admin/PanelUi";
import { MetricCard } from "@/components/admin/PanelVisual";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import {
  Calendar, List, Settings, Users, ChevronLeft, ChevronRight,
  CheckCircle, XCircle, Clock, Loader2, Phone, UtensilsCrossed, Mail, RefreshCw,
  AlertCircle, Edit, Trash2, MessageSquare, Plus, CreditCard, Ban, Images, OctagonX,
} from "lucide-react";
import ImageUploader from "@/components/ImageUploader";
import MenuUploader from "@/components/MenuUploader";

type ViewMode = "list" | "calendar" | "config";
type StatusFilter = "all" | "pending" | "confirmed" | "cancelled" | "no_show";

const STATUS_LABELS: Record<string, { label: string; color: string }> = {
  pending:         { label: "Pendiente",       color: "bg-warning/10 text-warning" },
  pending_payment: { label: "Pago pendiente",  color: "bg-warning/10 text-warning" },
  confirmed:       { label: "Confirmada",      color: "bg-success/10 text-success" },
  cancelled:       { label: "Cancelada",       color: "bg-danger/10 text-danger" },
  no_show:         { label: "No show",         color: "bg-muted text-muted-foreground" },
};

const DAYS = ["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"];
const MONTHS = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

function formatDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}

// ── Modal de nueva reserva ────────────────────────────────────────────────────
function NewBookingModal({
  restaurantId,
  restaurantName,
  depositPerGuest,
  onClose,
  onSuccess,
}: {
  restaurantId: number;
  restaurantName: string;
  depositPerGuest: string | null;
  onClose: () => void;
  onSuccess: (locator: string) => void;
}) {
  const [form, setForm] = useState({
    date: formatDate(new Date()),
    time: "14:00",
    guests: 2,
    guestName: "",
    guestLastName: "",
    guestEmail: "",
    guestPhone: "",
    allergies: "",
    specialRequests: "",
    highchair: false,
    birthday: false,
    accessibility: false,
    isVip: false,
    requiresPayment: false,
  });
  const [shiftId, setShiftId] = useState<number | null>(null);

  const { data: shifts } = trpc.restaurants.adminGetShifts.useQuery({ restaurantId });
  const utils = trpc.useUtils();

  // Calcular depósito estimado
  const depositPerPax = Number(depositPerGuest ?? 0);
  const estimatedDeposit = (depositPerPax * form.guests).toFixed(2);

  const createMutation = trpc.restaurants.adminCreateBooking.useMutation({
    onSuccess: (data) => {
      utils.restaurants.adminGetBookings.invalidate();
      utils.restaurants.adminGetCalendar.invalidate();
      onSuccess(data.locator);
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!shiftId) return;
    createMutation.mutate({
      restaurantId,
      shiftId,
      ...form,
      origin: window.location.origin,
    });
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4 overflow-y-auto">
      <div className="bg-card rounded-xl border border-border/40 p-6 w-full max-w-lg shadow-md my-4">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="font-heading font-bold text-foreground text-lg">Nueva reserva</h3>
            <p className="text-sm text-muted-foreground font-display">{restaurantName}</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-muted transition-colors">
            <XCircle className="w-5 h-5 text-muted-foreground" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Fecha, hora y turno */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Fecha *</label>
              <input
                type="date"
                required
                value={form.date}
                onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              />
            </div>
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Hora *</label>
              <input
                type="time"
                required
                value={form.time}
                onChange={e => setForm(f => ({ ...f, time: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Turno *</label>
              <select
                required
                value={shiftId ?? ""}
                onChange={e => setShiftId(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              >
                <option value="">Seleccionar turno</option>
                {shifts?.map(s => (
                  <option key={s.id} value={s.id}>{s.name} ({s.startTime}–{s.endTime})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Comensales *</label>
              <input
                type="number"
                min={1}
                max={100}
                required
                value={form.guests}
                onChange={e => setForm(f => ({ ...f, guests: Number(e.target.value) }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              />
            </div>
          </div>

          {/* Datos del cliente */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Nombre *</label>
              <input
                type="text"
                required
                value={form.guestName}
                onChange={e => setForm(f => ({ ...f, guestName: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
                placeholder="Nombre"
              />
            </div>
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Apellidos</label>
              <input
                type="text"
                value={form.guestLastName}
                onChange={e => setForm(f => ({ ...f, guestLastName: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
                placeholder="Apellidos"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Email *</label>
              <input
                type="email"
                required
                value={form.guestEmail}
                onChange={e => setForm(f => ({ ...f, guestEmail: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
                placeholder="cliente@email.com"
              />
            </div>
            <div>
              <label className="text-xs font-display text-muted-foreground mb-1 block">Teléfono</label>
              <input
                type="tel"
                value={form.guestPhone}
                onChange={e => setForm(f => ({ ...f, guestPhone: e.target.value }))}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
                placeholder="+34 600 000 000"
              />
            </div>
          </div>

          <div>
            <label className="text-xs font-display text-muted-foreground mb-1 block">Alergias / intolerancias</label>
            <input
              type="text"
              value={form.allergies}
              onChange={e => setForm(f => ({ ...f, allergies: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              placeholder="Gluten, lactosa..."
            />
          </div>

          <div>
            <label className="text-xs font-display text-muted-foreground mb-1 block">Peticiones especiales</label>
            <textarea
              value={form.specialRequests}
              onChange={e => setForm(f => ({ ...f, specialRequests: e.target.value }))}
              rows={2}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none"
              placeholder="Mesa junto a la ventana, decoración cumpleaños..."
            />
          </div>

          {/* Opciones extra */}
          <div className="flex flex-wrap gap-3">
            {[
              { key: "highchair", label: "Trona" },
              { key: "birthday", label: "Cumpleaños" },
              { key: "accessibility", label: "Accesibilidad" },
              { key: "isVip", label: "VIP" },
            ].map(({ key, label }) => (
              <label key={key} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={(form as any)[key]}
                  onChange={e => setForm(f => ({ ...f, [key]: e.target.checked }))}
                  className="w-4 h-4 rounded accent-accent"
                />
                <span className="text-sm font-display text-foreground">{label}</span>
              </label>
            ))}
          </div>

          {/* Selector de pago */}
          {depositPerPax > 0 && (
            <div className={`rounded-xl border-2 p-4 transition-all ${form.requiresPayment ? "border-warning/40 bg-warning/10" : "border-border/40 bg-muted/30"}`}>
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-2">
                  <CreditCard className={`w-4 h-4 ${form.requiresPayment ? "text-warning" : "text-muted-foreground"}`} />
                  <span className={`font-display font-semibold text-sm ${form.requiresPayment ? "text-warning" : "text-foreground"}`}>
                    Cobrar depósito
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setForm(f => ({ ...f, requiresPayment: !f.requiresPayment }))}
                  className={`w-12 h-6 rounded-full transition-colors ${form.requiresPayment ? "bg-warning/25" : "bg-muted-foreground/30"}`}
                >
                  <div className={`w-5 h-5 bg-white rounded-full shadow transition-transform mx-0.5 ${form.requiresPayment ? "translate-x-6" : "translate-x-0"}`} />
                </button>
              </div>
              {form.requiresPayment ? (
                <div className="text-sm font-display text-warning">
                  <p>Se enviará un email a <strong>{form.guestEmail || "el cliente"}</strong> con un enlace de pago seguro (Redsys).</p>
                  <p className="mt-1 font-semibold">Importe: {estimatedDeposit} € ({form.guests} × {depositPerPax} €)</p>
                </div>
              ) : (
                <p className="text-xs font-display text-muted-foreground">
                  La reserva se confirmará directamente sin cobrar depósito. Depósito estándar: {depositPerPax} €/comensal.
                </p>
              )}
            </div>
          )}

          {depositPerPax === 0 && (
            <div className="rounded-xl border border-border/40 bg-muted/30 p-3 flex items-center gap-2">
              <Ban className="w-4 h-4 text-muted-foreground" />
              <p className="text-xs font-display text-muted-foreground">Este restaurante no tiene depósito configurado. La reserva se confirmará directamente.</p>
            </div>
          )}

          {createMutation.isError && (
            <p className="text-sm text-danger font-display">{createMutation.error.message}</p>
          )}

          <div className="flex gap-3 justify-end pt-2">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-full font-display">Cancelar</Button>
            <Button
              type="submit"
              disabled={createMutation.isPending || !shiftId}
              className={`rounded-full font-display font-semibold ${form.requiresPayment ? "bg-warning/25 hover:border border-warning/40 bg-warning/15 text-warning" : "bg-accent hover:bg-accent/90 text-white"}`}
            >
              {createMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              {form.requiresPayment ? "Crear y enviar link de pago" : "Crear reserva confirmada"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function slugify(text: string): string {
  return text.toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim().replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function NewRestaurantModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [cuisine, setCuisine] = useState("");
  const [slugManual, setSlugManual] = useState(false);
  const utils = trpc.useUtils();

  const createMutation = trpc.restaurants.adminCreate.useMutation({
    onSuccess: () => {
      utils.restaurants.myRestaurants.invalidate();
      onCreated();
    },
  });

  function handleNameChange(val: string) {
    setName(val);
    if (!slugManual) setSlug(slugify(val));
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !slug.trim()) return;
    createMutation.mutate({ name: name.trim(), slug: slug.trim(), cuisine: cuisine.trim() || undefined });
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-card rounded-xl border border-border/40 p-6 w-full max-w-md shadow-md">
        <div className="flex items-center justify-between mb-5">
          <h3 className="font-heading font-bold text-foreground text-lg">Nuevo restaurante</h3>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-muted transition-colors">
            <XCircle className="w-5 h-5 text-muted-foreground" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-display text-muted-foreground mb-1 block">Nombre *</label>
            <input
              required
              value={name}
              onChange={e => handleNameChange(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              placeholder="El Galeón"
            />
          </div>
          <div>
            <label className="text-xs font-display text-muted-foreground mb-1 block">Slug (URL) *</label>
            <input
              required
              value={slug}
              onChange={e => { setSlug(e.target.value); setSlugManual(true); }}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-mono focus:outline-none focus:ring-2 focus:ring-accent/50"
              placeholder="el-galeon"
            />
            <p className="text-xs text-muted-foreground font-display mt-1">URL pública: /restaurantes/{slug || "…"}</p>
          </div>
          <div>
            <label className="text-xs font-display text-muted-foreground mb-1 block">Tipo de cocina</label>
            <input
              value={cuisine}
              onChange={e => setCuisine(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50"
              placeholder="Mediterránea, Arrocera…"
            />
          </div>
          {createMutation.isError && (
            <p className="text-sm text-danger font-display">{createMutation.error.message}</p>
          )}
          <div className="flex gap-3 justify-end pt-2">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-full font-display">Cancelar</Button>
            <Button
              type="submit"
              disabled={createMutation.isPending || !name.trim() || !slug.trim()}
              className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full font-display font-semibold"
            >
              {createMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              Crear restaurante
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function DeleteRestaurantModal({
  restaurants,
  onClose,
  onDeleted,
}: {
  restaurants: { id: number; name: string; cuisine: string | null }[];
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [confirmed, setConfirmed] = useState("");
  const utils = trpc.useUtils();

  const selected = restaurants.find(r => r.id === selectedId);

  const deleteMutation = trpc.restaurants.adminDeleteRestaurant.useMutation({
    onSuccess: () => {
      utils.restaurants.myRestaurants.invalidate();
      onDeleted();
    },
  });

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || confirmed !== selected?.name) return;
    deleteMutation.mutate({ id: selectedId });
  }

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
      <div className="bg-card rounded-xl border border-danger/40 p-6 w-full max-w-md shadow-md">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <OctagonX className="w-5 h-5 text-danger" />
            <h3 className="font-heading font-bold text-foreground text-lg">Eliminar restaurante</h3>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl hover:bg-muted transition-colors">
            <XCircle className="w-5 h-5 text-muted-foreground" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-display text-muted-foreground mb-1 block">Selecciona el restaurante a eliminar</label>
            <select
              value={selectedId ?? ""}
              onChange={e => { setSelectedId(Number(e.target.value) || null); setConfirmed(""); }}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-danger/40"
            >
              <option value="">— Seleccionar —</option>
              {restaurants.map(r => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>

          {selected && (
            <>
              <div className="bg-danger/10 border border-danger/40 rounded-xl p-4 text-sm font-display text-danger space-y-1">
                <p className="font-semibold">⚠ Esta acción es irreversible</p>
                <p>Se eliminarán permanentemente <strong>todas las reservas, turnos, cierres y datos</strong> de <strong>{selected.name}</strong>.</p>
              </div>
              <div>
                <label className="text-xs font-display text-muted-foreground mb-1 block">
                  Escribe <strong className="text-foreground">{selected.name}</strong> para confirmar
                </label>
                <input
                  value={confirmed}
                  onChange={e => setConfirmed(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-danger/40"
                  placeholder={selected.name}
                  autoComplete="off"
                />
              </div>
            </>
          )}

          {deleteMutation.isError && (
            <p className="text-sm text-danger font-display">{deleteMutation.error.message}</p>
          )}

          <div className="flex gap-3 justify-end pt-2">
            <Button type="button" variant="outline" onClick={onClose} className="rounded-full font-display">Cancelar</Button>
            <Button
              type="submit"
              disabled={deleteMutation.isPending || !selectedId || confirmed !== selected?.name}
              className="bg-destructive text-white hover:bg-destructive/90 rounded-full font-display font-semibold"
            >
              {deleteMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Trash2 className="w-4 h-4 mr-2" />}
              Eliminar definitivamente
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Componente principal ──────────────────────────────────────────────────────
export default function RestaurantsManager() {
  const [selectedRestaurantId, setSelectedRestaurantId] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [calMonth, setCalMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const [selectedDate, setSelectedDate] = useState<string>(formatDate(new Date()));
  const [editingBooking, setEditingBooking] = useState<number | null>(null);
  const [noteText, setNoteText] = useState("");
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [showNewBooking, setShowNewBooking] = useState(false);
  const [showNewRestaurant, setShowNewRestaurant] = useState(false);
  const [showDeleteRestaurant, setShowDeleteRestaurant] = useState(false);
  const [successLocator, setSuccessLocator] = useState<string | null>(null);

  // Data
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data: restaurants, isLoading: loadingRest } = trpc.restaurants.myRestaurants.useQuery();
  const selectedRestaurant = restaurants?.find(r => r.id === selectedRestaurantId);
  const { data: bookings, isLoading: loadingBookings, refetch: refetchBookings } = trpc.restaurants.adminGetBookings.useQuery(
    { restaurantId: selectedRestaurantId ?? 0, status: statusFilter === "all" ? undefined : statusFilter },
    { enabled: !!selectedRestaurantId }
  );
  const { data: calendarData } = trpc.restaurants.adminGetCalendar.useQuery(
    { restaurantId: selectedRestaurantId ?? 0, date: selectedDate },
    { enabled: !!selectedRestaurantId && viewMode === "calendar" }
  );
  const utils = trpc.useUtils();

  const updateStatusMutation = trpc.restaurants.adminUpdateBookingStatus.useMutation({
    onSuccess: () => { utils.restaurants.adminGetBookings.invalidate(); utils.restaurants.adminGetCalendar.invalidate(); },
  });
  const addNoteMutation = trpc.restaurants.adminAddNote.useMutation({
    onSuccess: () => { utils.restaurants.adminGetBookings.invalidate(); setShowNoteModal(false); setNoteText(""); },
  });
  const deleteBookingMutation = trpc.restaurants.adminDeleteBooking.useMutation({
    onSuccess: () => utils.restaurants.adminGetBookings.invalidate(),
  });

  type BookingItem = NonNullable<typeof bookings>[number];
  type CalItem = NonNullable<typeof calendarData>[number];

  // Calendar helpers
  function calDays() {
    const year = calMonth.getFullYear(), month = calMonth.getMonth();
    const first = new Date(year, month, 1).getDay();
    const total = new Date(year, month+1, 0).getDate();
    const cells: (number|null)[] = Array(first).fill(null);
    for (let i=1; i<=total; i++) cells.push(i);
    return cells;
  }

  if (loadingRest) return (
    <AdminLayout>
      <PanelLoading className="h-64" />
    </AdminLayout>
  );

  // ── Selector de restaurante ──────────────────────────────────────────────
  if (!selectedRestaurantId) return (
    <AdminLayout>
      <div>
        <PanelPageHeader
          icon={<UtensilsCrossed />}
          title="Gestión de Restaurantes"
          description="Selecciona un restaurante para gestionar sus reservas."
          actions={isAdmin ? (
            <>
              <Button
                onClick={() => setShowNewRestaurant(true)}
                className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full font-display font-semibold flex items-center gap-2"
              >
                <Plus className="w-4 h-4" /> Nuevo restaurante
              </Button>
              {restaurants && restaurants.length > 0 && (
                <Button
                  variant="outline"
                  onClick={() => setShowDeleteRestaurant(true)}
                  className="border-danger/40 text-danger hover:bg-danger/10 rounded-full font-display font-semibold flex items-center gap-2"
                >
                  <Trash2 className="w-4 h-4" /> Eliminar
                </Button>
              )}
            </>
          ) : undefined}
        />
        {!restaurants || restaurants.length === 0 ? (
          <PanelEmpty
            icon={<UtensilsCrossed />}
            title="No hay restaurantes configurados"
            description={isAdmin ? "Crea el primero con el botón «Nuevo restaurante»." : "Aún no tienes restaurantes asignados. Contacta con un administrador."}
          />
        ) : (
          <>
          <div className="mb-5 grid grid-cols-3 gap-3">
            <MetricCard icon={<UtensilsCrossed />} label="Restaurantes" value={restaurants.length} className="bg-gradient-to-br from-primary/5 to-card" />
            <MetricCard icon={<CheckCircle />} tone="success" label="Activos" value={restaurants.filter(r => r.isActive).length} className="bg-gradient-to-br from-primary/5 to-card" />
            <MetricCard icon={<Ban />} tone="neutral" label="Inactivos" value={restaurants.filter(r => !r.isActive).length} className="bg-gradient-to-br from-primary/5 to-card" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {restaurants.map(r => (
              <button
                key={r.id}
                onClick={() => setSelectedRestaurantId(r.id)}
                className="bg-card border border-border/40 rounded-xl p-5 text-left hover:border-accent/50 hover:shadow-md transition-all group"
              >
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <h3 className="font-heading font-bold text-foreground group-hover:text-accent-text transition-colors">{r.name}</h3>
                    <p className="text-sm text-muted-foreground font-display">{r.cuisine}</p>
                  </div>
                  <span className={`text-xs font-display font-semibold px-2 py-1 rounded-full ${r.isActive ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}`}>
                    {r.isActive ? "Activo" : "Inactivo"}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs text-muted-foreground font-display">
                  <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" /> Máx. {r.maxGroupSize} personas</span>
                  {r.depositPerGuest && Number(r.depositPerGuest) > 0 && (
                    <span className="flex items-center gap-1 text-accent-text">Depósito: {r.depositPerGuest}€/p.</span>
                  )}
                </div>
              </button>
            ))}
          </div>
          </>
        )}
        {showNewRestaurant && (
          <NewRestaurantModal
            onClose={() => setShowNewRestaurant(false)}
            onCreated={() => setShowNewRestaurant(false)}
          />
        )}
        {showDeleteRestaurant && restaurants && (
          <DeleteRestaurantModal
            restaurants={restaurants}
            onClose={() => setShowDeleteRestaurant(false)}
            onDeleted={() => setShowDeleteRestaurant(false)}
          />
        )}
      </div>
    </AdminLayout>
  );

  return (
    <AdminLayout>
      <div>
        <PanelPageHeader
          icon={<UtensilsCrossed />}
          title={selectedRestaurant?.name ?? "Restaurante"}
          description={selectedRestaurant?.cuisine}
          actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setSelectedRestaurantId(null)} className="rounded-full">
              <ChevronLeft className="w-4 h-4 mr-1" /> Restaurantes
            </Button>
            {/* Botón nueva reserva */}
            <Button
              onClick={() => setShowNewBooking(true)}
              className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full font-display font-semibold flex items-center gap-2"
            >
              <Plus className="w-4 h-4" /> Nueva reserva
            </Button>
            {/* Selector de restaurante rápido */}
            <select
              value={selectedRestaurantId}
              onChange={e => setSelectedRestaurantId(Number(e.target.value))}
              className="text-sm font-display border border-border/60 rounded-xl px-3 py-2 bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-accent/50"
            >
              {restaurants?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            {/* Tabs de vista */}
            <div className="flex bg-muted rounded-xl p-1 gap-1">
              {([
                { mode: "list" as ViewMode, icon: List, label: "Lista" },
                { mode: "calendar" as ViewMode, icon: Calendar, label: "Calendario" },
                { mode: "config" as ViewMode, icon: Settings, label: "Config." },
              ]).map(({ mode, icon: Icon, label }) => (
                <button
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-display transition-all ${
                    viewMode === mode ? "bg-background shadow-sm text-foreground font-semibold" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon className="w-4 h-4" /> {label}
                </button>
              ))}
            </div>
            <button onClick={() => refetchBookings()} className="p-2 rounded-xl hover:bg-muted transition-colors" title="Actualizar" aria-label="Actualizar">
              <RefreshCw className="w-4 h-4" />
            </button>
          </>
          }
        />

        {/* Banner de éxito tras crear reserva */}
        {successLocator && (
          <div className="mb-4 bg-success/10 border border-success/40 rounded-xl p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <CheckCircle className="w-5 h-5 text-success" />
              <div>
                <p className="font-display font-semibold text-success">Reserva creada correctamente</p>
                <p className="text-sm text-success">Localizador: <strong className="font-mono">{successLocator}</strong></p>
              </div>
            </div>
            <button onClick={() => setSuccessLocator(null)} className="text-success hover:text-success/80 p-1">
              <XCircle className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ── VISTA LISTA ── */}
        {viewMode === "list" && (
          <div>
            {!loadingBookings && bookings && bookings.length > 0 && (
              <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
                <MetricCard icon={<Calendar />} label="Reservas en la lista" value={bookings.length} className="bg-gradient-to-br from-primary/5 to-card" />
                <MetricCard icon={<Users />} tone="info" label="Comensales" value={bookings.reduce((s, b) => s + (b.guests ?? 0), 0)} className="bg-gradient-to-br from-primary/5 to-card" />
                <MetricCard icon={<Clock />} tone="warning" label="Pendientes" value={bookings.filter(b => b.status === "pending_payment").length} className="bg-gradient-to-br from-primary/5 to-card" />
                <MetricCard icon={<CheckCircle />} tone="success" label="Confirmadas" value={bookings.filter(b => b.status === "confirmed").length} className="bg-gradient-to-br from-primary/5 to-card" />
              </div>
            )}
            {/* Filtros */}
            <div className="flex gap-2 mb-5 flex-wrap">
              {(["all","pending","confirmed","cancelled","no_show"] as StatusFilter[]).map(s => (
                <button
                  key={s}
                  onClick={() => setStatusFilter(s)}
                  className={`px-4 py-1.5 rounded-full text-sm font-display font-semibold transition-all ${
                    statusFilter === s ? "bg-accent text-white" : "bg-muted text-muted-foreground hover:bg-muted/80"
                  }`}
                >
                  {s === "all" ? "Todas" : STATUS_LABELS[s]?.label}
                </button>
              ))}
            </div>
            {loadingBookings ? (
              <PanelLoading />
            ) : !bookings || bookings.length === 0 ? (
              <PanelEmpty icon={<Calendar />} title="No hay reservas con este filtro" description="Cambia el filtro o crea una reserva desde recepción.">
                <Button
                  onClick={() => setShowNewBooking(true)}
                  className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full font-display font-semibold"
                >
                  <Plus className="w-4 h-4 mr-2" /> Crear primera reserva
                </Button>
              </PanelEmpty>
            ) : (
              <div className="space-y-3">
                {bookings.map(b => (
                  <div key={b.id} className="bg-card border border-border/40 rounded-xl p-4 hover:shadow-sm transition-shadow">
                    <div className="flex items-start justify-between gap-4 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-3 mb-2 flex-wrap">
                          <span className="font-heading font-bold text-foreground">{b.guestName} {b.guestLastName ?? ""}</span>
                          <span className={`text-xs font-display font-semibold px-2.5 py-0.5 rounded-full ${STATUS_LABELS[b.status]?.color ?? STATUS_LABELS.pending.color}`}>
                            {STATUS_LABELS[b.status]?.label ?? b.status}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">#{b.locator}</span>
                          {/* Icono de pago — badge visual prominente */}
                          {b.paymentStatus === "paid" ? (
                            <span className="inline-flex items-center gap-1 text-xs font-display font-bold px-2 py-0.5 rounded-full bg-success/10 text-success border border-success/40">
                              <CheckCircle className="w-3 h-3" /> Pagado
                            </span>
                          ) : Number(b.depositAmount) > 0 ? (
                            <span className="inline-flex items-center gap-1 text-xs font-display font-bold px-2 py-0.5 rounded-full bg-warning/10 text-warning border border-warning/40">
                              <CreditCard className="w-3 h-3" /> Sin pagar
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-xs font-display font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border/40">
                              <Ban className="w-3 h-3" /> Sin depósito
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-4 text-sm text-muted-foreground font-display">
                          <span className="flex items-center gap-1"><Calendar className="w-3.5 h-3.5" />{b.date} · {b.time}</span>
                          <span className="flex items-center gap-1"><Users className="w-3.5 h-3.5" />{b.guests} comensales</span>
                          {b.guestEmail && <span className="flex items-center gap-1"><Mail className="w-3.5 h-3.5" />{b.guestEmail}</span>}
                          {b.guestPhone && (
                            <a
                              href={`tel:${b.guestPhone}`}
                              className="flex items-center gap-1 hover:text-accent-text hover:underline transition-colors"
                              title="Llamar al cliente"
                            >
                              <Phone className="w-3.5 h-3.5" />{b.guestPhone}
                            </a>
                          )}
                          {b.depositAmount && Number(b.depositAmount) > 0 && (
                            <span className="flex items-center gap-1 text-accent-text font-semibold">
                              <CreditCard className="w-3.5 h-3.5" /> {b.depositAmount} €
                            </span>
                          )}
                        </div>
                        {b.allergies && (
                          <p className="text-xs text-warning font-display mt-2 flex items-center gap-1">
                            <AlertCircle className="w-3.5 h-3.5" /> Alergias: {b.allergies}
                          </p>
                        )}
                        {b.specialRequests && (
                          <p className="text-xs text-muted-foreground font-display mt-1">Petición: {b.specialRequests}</p>
                        )}
                        {b.adminNotes && (
                          <p className="text-xs text-info font-display mt-1 flex items-center gap-1">
                            <MessageSquare className="w-3.5 h-3.5" /> {b.adminNotes}
                          </p>
                        )}
                      </div>
                      {/* Acciones */}
                      <div className="flex flex-col gap-2 shrink-0">
                        {/* Toggle Show / No-show — check manual prominente */}
                        {(b.status === "confirmed" || b.status === "no_show") && (
                          <button
                            onClick={() => updateStatusMutation.mutate({
                              id: b.id,
                              status: b.status === "no_show" ? "confirmed" : "no_show",
                            })}
                            title={b.status === "no_show" ? "Marcar como Show (asistió)" : "Marcar como No-show (no asistió)"}
                            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-display font-bold transition-all border-2 select-none ${
                              b.status === "no_show"
                                ? "border-foreground/40 bg-foreground text-background"
                                : "border-border bg-card text-muted-foreground hover:border-foreground/40 hover:text-foreground"
                            }`}
                          >
                            <span className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 border-2 transition-colors ${
                              b.status === "no_show"
                                ? "border-foreground/40 bg-muted-foreground"
                                : "border-success bg-success"
                            }`}>
                              {b.status === "no_show"
                                ? <XCircle className="w-2.5 h-2.5 text-white" />
                                : <CheckCircle className="w-2.5 h-2.5 text-white" />}
                            </span>
                            {b.status === "no_show" ? "No-show" : "Show"}
                          </button>
                        )}
                        {(b.status === "pending_payment" || (b.status as string) === "pending") && (
                          <div className="flex gap-2">
                            <button
                              onClick={() => updateStatusMutation.mutate({ id: b.id, status: "confirmed" })}
                              className="flex items-center gap-1 px-3 py-1.5 bg-success/10 hover:bg-success/20 text-success rounded-lg text-xs font-display font-semibold transition-colors"
                            >
                              <CheckCircle className="w-3.5 h-3.5" /> Confirmar
                            </button>
                            <button
                              onClick={() => updateStatusMutation.mutate({ id: b.id, status: "cancelled" })}
                              className="flex items-center gap-1 px-3 py-1.5 bg-danger/10 hover:bg-danger/20 text-danger rounded-lg text-xs font-display font-semibold transition-colors"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Cancelar
                            </button>
                          </div>
                        )}
                        {b.status === "confirmed" && (
                          <button
                            onClick={() => updateStatusMutation.mutate({ id: b.id, status: "cancelled" })}
                            className="flex items-center gap-1 px-3 py-1.5 bg-danger/10 hover:bg-danger/20 text-danger rounded-lg text-xs font-display font-semibold transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Cancelar
                          </button>
                        )}
                        <div className="flex gap-2">
                          <button
                            onClick={() => { setEditingBooking(b.id); setNoteText(b.adminNotes ?? ""); setShowNoteModal(true); }}
                            className="flex items-center gap-1 px-3 py-1.5 bg-info/10 hover:bg-info/10 text-info rounded-lg text-xs font-display font-semibold transition-colors"
                          >
                            <Edit className="w-3.5 h-3.5" /> Nota
                          </button>
                          <button
                            onClick={async () => { if ((await confirmAction({ description: "¿Eliminar esta reserva?", destructive: true }))) deleteBookingMutation.mutate({ bookingId: b.id as number }); }}
                            className="flex items-center gap-1 px-3 py-1.5 bg-danger/10 hover:bg-danger/10 text-danger rounded-lg text-xs font-display font-semibold transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ── VISTA CALENDARIO ── */}
        {viewMode === "calendar" && (
          <div className="grid lg:grid-cols-3 gap-6">
            {/* Mini calendario */}
            <div className="bg-card rounded-xl border border-border/40 p-5">
              <div className="flex items-center justify-between mb-4">
                <button onClick={() => setCalMonth(m => new Date(m.getFullYear(), m.getMonth()-1, 1))} className="p-1 rounded-lg hover:bg-muted">
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <span className="font-heading font-bold text-sm">{MONTHS[calMonth.getMonth()]} {calMonth.getFullYear()}</span>
                <button onClick={() => setCalMonth(m => new Date(m.getFullYear(), m.getMonth()+1, 1))} className="p-1 rounded-lg hover:bg-muted">
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>
              <div className="grid grid-cols-7 gap-1 mb-2">
                {DAYS.map(d => <div key={d} className="text-center text-xs text-muted-foreground font-display py-1">{d}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {calDays().map((day, i) => (
                  <div key={i}>
                    {day === null ? <div /> : (
                      <button
                        onClick={() => setSelectedDate(`${calMonth.getFullYear()}-${String(calMonth.getMonth()+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`)}
                        className={`w-full aspect-square rounded-lg text-xs font-display transition-colors ${
                          selectedDate === `${calMonth.getFullYear()}-${String(calMonth.getMonth()+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`
                            ? "bg-accent text-white font-bold"
                            : "hover:bg-muted text-foreground"
                        }`}
                      >
                        {day}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Reservas del día */}
            <div className="lg:col-span-2 bg-card rounded-xl border border-border/40 p-5">
              <h3 className="font-heading font-bold text-foreground mb-4">
                Reservas del {selectedDate}
              </h3>
              {!calendarData || calendarData.length === 0 ? (
                <p className="text-muted-foreground font-display text-sm">No hay reservas para este día.</p>
              ) : (
                <div className="space-y-3">
                  {calendarData.map((b: CalItem) => (
                    <div key={b.id} className="flex items-center gap-3 p-3 bg-muted/50 rounded-xl">
                      <div className="text-center shrink-0">
                        <div className="text-sm font-heading font-bold text-accent-text">{b.time}</div>
                        <div className="text-xs text-muted-foreground font-display">{b.guests}p.</div>
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-display font-semibold text-sm text-foreground truncate">{b.guestName} {b.guestLastName ?? ""}</div>
                        {b.guestPhone && <div className="text-xs text-muted-foreground font-display">{b.guestPhone}</div>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {b.paymentStatus === "pending" && <span title="Pago pendiente"><CreditCard className="w-4 h-4 text-warning" /></span>}
                        {b.paymentStatus === "paid" && Number(b.depositAmount) > 0 && <span title="Pagado"><CheckCircle className="w-4 h-4 text-success" /></span>}
                        {b.paymentStatus === "paid" && Number(b.depositAmount) === 0 && <span title="Sin depósito"><Ban className="w-4 h-4 text-muted-foreground" /></span>}
                        <span className={`text-xs font-display font-semibold px-2 py-0.5 rounded-full ${STATUS_LABELS[b.status]?.color ?? STATUS_LABELS.pending.color}`}>
                          {STATUS_LABELS[b.status]?.label ?? b.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── VISTA CONFIG ── */}
        {viewMode === "config" && selectedRestaurant && (
          <RestaurantConfig restaurant={selectedRestaurant} />
        )}

        {/* Modal de nota */}
        {showNoteModal && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-card rounded-xl border border-border/40 p-6 w-full max-w-md shadow-md">
              <h3 className="font-heading font-bold text-foreground mb-4">Añadir nota interna</h3>
              <textarea
                value={noteText}
                onChange={e => setNoteText(e.target.value)}
                rows={4}
                className="w-full px-4 py-3 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50 resize-none mb-4"
                placeholder="Nota interna visible solo para el equipo..."
              />
              <div className="flex gap-3 justify-end">
                <Button variant="outline" onClick={() => setShowNoteModal(false)} className="rounded-full">Cancelar</Button>
                <Button
                  onClick={() => editingBooking && addNoteMutation.mutate({ bookingId: editingBooking, note: noteText })}
                  disabled={addNoteMutation.isPending}
                  className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full"
                >
                  {addNoteMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : "Guardar nota"}
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Modal de nueva reserva */}
        {showNewBooking && selectedRestaurant && (
          <NewBookingModal
            restaurantId={selectedRestaurant.id}
            restaurantName={selectedRestaurant.name}
            depositPerGuest={selectedRestaurant.depositPerGuest}
            onClose={() => setShowNewBooking(false)}
            onSuccess={(locator) => {
              setShowNewBooking(false);
              setSuccessLocator(locator);
              setTimeout(() => setSuccessLocator(null), 8000);
            }}
          />
        )}
      </div>
    </AdminLayout>
  );
}

// ── Subcomponente de configuración ────────────────────────────────────────────
const DAYS_ES = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

type ShiftFormState = {
  name: string; startTime: string; endTime: string;
  maxCapacity: number; daysOfWeek: number[]; slotMinutes: number; isActive: boolean;
};
const EMPTY_SHIFT: ShiftFormState = {
  name: "", startTime: "13:00", endTime: "16:00",
  maxCapacity: 60, daysOfWeek: [0,1,2,3,4,5,6], slotMinutes: 30, isActive: true,
};

function ShiftFormRow({ initial, onSave, onCancel, isSaving }: {
  initial: ShiftFormState;
  onSave: (data: ShiftFormState) => void;
  onCancel: () => void;
  isSaving: boolean;
}) {
  const [form, setForm] = useState<ShiftFormState>(initial);
  const toggleDay = (d: number) => setForm(f => ({
    ...f,
    daysOfWeek: f.daysOfWeek.includes(d) ? f.daysOfWeek.filter(x => x !== d) : [...f.daysOfWeek, d].sort(),
  }));
  return (
    <div className="bg-muted/30 rounded-xl p-4 space-y-3 border border-border/40">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-display text-muted-foreground mb-1 block">Nombre del turno *</label>
          <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            placeholder="Comida, Cena, Brunch..."
            className="w-full px-3 py-2 rounded-lg border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50" />
        </div>
        <div>
          <label className="text-xs font-display text-muted-foreground mb-1 block">Aforo máximo *</label>
          <input type="number" min="1" max="500" value={form.maxCapacity}
            onChange={e => setForm(f => ({ ...f, maxCapacity: Number(e.target.value) }))}
            className="w-full px-3 py-2 rounded-lg border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50" />
        </div>
        <div>
          <label className="text-xs font-display text-muted-foreground mb-1 block">Hora inicio</label>
          <input type="time" value={form.startTime} onChange={e => setForm(f => ({ ...f, startTime: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50" />
        </div>
        <div>
          <label className="text-xs font-display text-muted-foreground mb-1 block">Hora fin</label>
          <input type="time" value={form.endTime} onChange={e => setForm(f => ({ ...f, endTime: e.target.value }))}
            className="w-full px-3 py-2 rounded-lg border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50" />
        </div>
      </div>
      {/* Granularidad de slots */}
      <div>
        <label className="text-xs font-display text-muted-foreground mb-1 block">Intervalo entre reservas</label>
        <div className="flex gap-2">
          {[15, 30, 60].map(m => (
            <button key={m} type="button" onClick={() => setForm(f => ({ ...f, slotMinutes: m }))}
              className={`flex-1 py-1.5 rounded-lg text-xs font-display font-semibold transition-colors border ${
                form.slotMinutes === m
                  ? "bg-accent text-white border-accent"
                  : "bg-background text-muted-foreground border-border/60 hover:border-accent/50"
              }`}>
              {m === 60 ? "Cada hora" : `Cada ${m} min`}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground font-display mt-1">
          Los clientes podrán elegir hora dentro del turno con este intervalo
        </p>
      </div>
      <div>
        <label className="text-xs font-display text-muted-foreground mb-2 block">Días activos</label>
        <div className="flex gap-1.5 flex-wrap">
          {DAYS_ES.map((d, i) => (
            <button key={i} type="button" onClick={() => toggleDay(i)}
              className={`px-2.5 py-1 rounded-lg text-xs font-display font-semibold transition-colors ${
                form.daysOfWeek.includes(i) ? "bg-accent text-white" : "bg-muted text-muted-foreground hover:bg-muted/80"
              }`}>{d}</button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setForm(f => ({ ...f, isActive: !f.isActive }))}
          className={`w-10 h-5 rounded-full transition-colors ${form.isActive ? "bg-accent" : "bg-muted-foreground/30"}`}>
          <div className={`w-4 h-4 bg-white rounded-full shadow transition-transform mx-0.5 ${form.isActive ? "translate-x-5" : "translate-x-0"}`} />
        </button>
        <span className="text-xs font-display text-muted-foreground">{form.isActive ? "Turno activo" : "Turno inactivo"}</span>
      </div>
      <div className="flex gap-2 pt-1">
        <Button size="sm" onClick={() => onSave(form)} disabled={isSaving || !form.name.trim()}
          className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full font-display text-xs">
          {isSaving ? <Loader2 className="w-3 h-3 animate-spin mr-1" /> : <CheckCircle className="w-3 h-3 mr-1" />}
          Guardar
        </Button>
        <Button size="sm" variant="outline" onClick={onCancel} className="rounded-full font-display text-xs">Cancelar</Button>
      </div>
    </div>
  );
}

type ConfigTab = "ficha" | "operativa" | "turnos";

function RestaurantConfig({ restaurant }: { restaurant: any }) {
  const utils = trpc.useUtils();
  const [tab, setTab] = useState<ConfigTab>("ficha");
  const [saved, setSaved] = useState(false);
  const [showNewShift, setShowNewShift] = useState(false);
  const [editingShiftId, setEditingShiftId] = useState<number | null>(null);

  // Estado ficha pública
  const [ficha, setFicha] = useState({
    slug: restaurant.slug ?? "",
    name: restaurant.name ?? "",
    shortDesc: restaurant.shortDesc ?? "",
    longDesc: restaurant.longDesc ?? "",
    cuisine: restaurant.cuisine ?? "",
    heroImage: restaurant.heroImage ?? "",
    galleryImages: (restaurant.galleryImages as string[]) ?? [],
    menuUrl: restaurant.menuUrl ?? "",
    phone: restaurant.phone ?? "",
    email: restaurant.email ?? "",
    location: restaurant.location ?? "",
    badge: restaurant.badge ?? "",
    isActive: restaurant.isActive ?? true,
  });
  const [slugManual, setSlugManual] = useState(true);

  // Estado configuración operativa
  const [operativa, setOperativa] = useState({
    acceptsOnlineBooking: restaurant.acceptsOnlineBooking ?? true,
    depositPerGuest: restaurant.depositPerGuest ?? "5.00",
    maxGroupSize: restaurant.maxGroupSize ?? 20,
    minAdvanceHours: restaurant.minAdvanceHours ?? 2,
    maxAdvanceDays: restaurant.maxAdvanceDays ?? 60,
    cancellationHours: restaurant.cancellationHours ?? 24,
    cancellationPolicy: restaurant.cancellationPolicy ?? "",
    legalText: restaurant.legalText ?? "",
    operativeEmail: restaurant.operativeEmail ?? "",
  });

  const updateMutation = trpc.restaurants.adminUpdateConfig.useMutation({
    onSuccess: () => {
      utils.restaurants.myRestaurants.invalidate();
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
  });

  const { data: shifts, isLoading: shiftsLoading } = trpc.restaurants.adminGetShifts.useQuery({ restaurantId: restaurant.id });
  const createShiftMutation = trpc.restaurants.adminCreateShift.useMutation({
    onSuccess: () => { utils.restaurants.adminGetShifts.invalidate(); setShowNewShift(false); },
  });
  const updateShiftMutation = trpc.restaurants.adminUpdateShift.useMutation({
    onSuccess: () => { utils.restaurants.adminGetShifts.invalidate(); setEditingShiftId(null); },
  });
  const deleteShiftMutation = trpc.restaurants.adminDeleteShift.useMutation({
    onSuccess: () => utils.restaurants.adminGetShifts.invalidate(),
  });

  function handleSaveFicha() {
    updateMutation.mutate({ restaurantId: restaurant.id, ...ficha });
  }
  function handleSaveOperativa() {
    updateMutation.mutate({ restaurantId: restaurant.id, ...operativa });
  }

  const inputCls = "w-full px-4 py-2.5 rounded-xl border border-border/60 bg-background text-foreground text-sm font-display focus:outline-none focus:ring-2 focus:ring-accent/50";
  const labelCls = "text-sm font-display text-muted-foreground mb-1 block";

  return (
    <div className="max-w-2xl space-y-4">
      {/* Tabs */}
      <div className="flex gap-1 bg-muted/40 rounded-xl p-1">
        {(["ficha", "operativa", "turnos"] as ConfigTab[]).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`flex-1 py-2 rounded-lg text-sm font-display font-semibold capitalize transition-colors ${
              tab === t ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}>
            {t === "ficha" ? "Ficha pública" : t === "operativa" ? "Configuración" : "Turnos"}
          </button>
        ))}
      </div>

      {/* Tab: Ficha pública */}
      {tab === "ficha" && (
        <div className="bg-card rounded-xl border border-border/40 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-heading font-bold text-foreground">Ficha pública — {ficha.name}</h3>
            <div className="flex items-center gap-2">
              <span className="text-xs font-display text-muted-foreground">{ficha.isActive ? "Visible" : "Oculto"}</span>
              <button onClick={() => setFicha(f => ({ ...f, isActive: !f.isActive }))}
                className={`w-10 h-5 rounded-full transition-colors ${ficha.isActive ? "bg-accent" : "bg-muted-foreground/30"}`}>
                <div className={`w-4 h-4 bg-white rounded-full shadow transition-transform mx-0.5 ${ficha.isActive ? "translate-x-5" : "translate-x-0"}`} />
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className={labelCls}>Nombre del restaurante *</label>
              <input
                value={ficha.name}
                onChange={e => {
                  const name = e.target.value;
                  setFicha(f => ({
                    ...f,
                    name,
                    slug: slugManual ? f.slug : slugify(name),
                  }));
                }}
                className={inputCls}
                placeholder="El Galeón"
              />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Slug (URL pública)</label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground font-mono shrink-0">/restaurantes/</span>
                <input
                  value={ficha.slug}
                  onChange={e => { setSlugManual(true); setFicha(f => ({ ...f, slug: e.target.value })); }}
                  className={inputCls + " font-mono"}
                  placeholder="el-galeon"
                />
              </div>
              <p className="text-xs text-muted-foreground font-display mt-1">
                URL completa: <span className="font-mono">{window.location.host}/restaurantes/{ficha.slug || "…"}</span>
                {slugManual && (
                  <button
                    type="button"
                    onClick={() => { setSlugManual(false); setFicha(f => ({ ...f, slug: slugify(f.name) })); }}
                    className="ml-2 text-accent-text hover:underline"
                  >
                    regenerar desde nombre
                  </button>
                )}
              </p>
            </div>
            <div>
              <label className={labelCls}>Badge / Etiqueta</label>
              <input value={ficha.badge} onChange={e => setFicha(f => ({ ...f, badge: e.target.value }))} className={inputCls} placeholder="Nuevo, Recomendado..." />
            </div>
            <div>
              <label className={labelCls}>Tipo de cocina</label>
              <input value={ficha.cuisine} onChange={e => setFicha(f => ({ ...f, cuisine: e.target.value }))} className={inputCls} placeholder="Mediterránea, Arrocera..." />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Descripción corta (listado)</label>
              <textarea value={ficha.shortDesc} onChange={e => setFicha(f => ({ ...f, shortDesc: e.target.value }))} rows={2} className={inputCls + " resize-none"} placeholder="Breve descripción que aparece en el listado de restaurantes..." />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Descripción completa (ficha)</label>
              <textarea value={ficha.longDesc} onChange={e => setFicha(f => ({ ...f, longDesc: e.target.value }))} rows={4} className={inputCls + " resize-none"} placeholder="Descripción detallada del restaurante, ambiente, especialidades..." />
            </div>
            <div>
              <label className={labelCls}>Teléfono</label>
              <input value={ficha.phone} onChange={e => setFicha(f => ({ ...f, phone: e.target.value }))} className={inputCls} placeholder="+34 921 000 000" />
            </div>
            <div>
              <label className={labelCls}>Email de contacto</label>
              <input type="email" value={ficha.email} onChange={e => setFicha(f => ({ ...f, email: e.target.value }))} className={inputCls} placeholder="restaurante@tuempresa.es" />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Ubicación / Dirección</label>
              <input value={ficha.location} onChange={e => setFicha(f => ({ ...f, location: e.target.value }))} className={inputCls} placeholder="Ctra. de Los Ángeles, s/n, El Espinar, Segovia" />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Imagen principal (hero)</label>
              <ImageUploader
                value={ficha.heroImage}
                onChange={(url) => setFicha(f => ({ ...f, heroImage: url }))}
              />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Galería de imágenes</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {ficha.galleryImages.map((url, idx) => (
                  <div key={idx} className="relative group aspect-video rounded-xl overflow-hidden border border-border/40">
                    <img src={url} alt={`Galería ${idx + 1}`} className="w-full h-full object-cover" />
                    <button
                      type="button"
                      onClick={() => setFicha(f => ({ ...f, galleryImages: f.galleryImages.filter((_, i) => i !== idx) }))}
                      className="absolute top-1 right-1 bg-destructive text-white rounded-full p-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                      title="Eliminar imagen"
                    >
                      <XCircle className="w-4 h-4" />
                    </button>
                  </div>
                ))}
                <div className="aspect-video">
                  <ImageUploader
                    value=""
                    onChange={(url) => { if (url) setFicha(f => ({ ...f, galleryImages: [...f.galleryImages, url] })); }}
                    label=""
                    className="h-full"
                  />
                </div>
              </div>
              <p className="text-xs text-muted-foreground font-display mt-2 flex items-center gap-1">
                <Images className="w-3.5 h-3.5" /> Añade hasta las imágenes que necesites. Haz hover sobre una imagen para eliminarla.
              </p>
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Carta / menú (sube un PDF o imagen, o pega un enlace)</label>
              <MenuUploader
                value={ficha.menuUrl}
                onChange={(url) => setFicha(f => ({ ...f, menuUrl: url }))}
                inputClassName={inputCls}
              />
              <p className="text-xs text-muted-foreground font-display mt-1">Los clientes podrán verlo en la página pública del restaurante.</p>
            </div>
          </div>
          <Button onClick={handleSaveFicha} disabled={updateMutation.isPending}
            className="w-full bg-accent hover:bg-accent/90 text-white rounded-full font-display font-semibold">
            {updateMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : saved ? <CheckCircle className="w-4 h-4 mr-2" /> : null}
            {saved ? "¡Guardado!" : "Guardar ficha"}
          </Button>
        </div>
      )}

      {/* Tab: Configuración operativa */}
      {tab === "operativa" && (
        <div className="bg-card rounded-xl border border-border/40 p-6 space-y-4">
          <h3 className="font-heading font-bold text-foreground">Configuración operativa</h3>

          {/* Booking on/off */}
          <div className="flex items-center justify-between p-4 bg-muted/30 rounded-xl border border-border/40">
            <div>
              <p className="font-display font-semibold text-foreground text-sm">Reservas online activas</p>
              <p className="text-xs text-muted-foreground font-display">Los clientes podrán reservar desde la web</p>
            </div>
            <button onClick={() => setOperativa(f => ({ ...f, acceptsOnlineBooking: !f.acceptsOnlineBooking }))}
              className={`w-12 h-6 rounded-full transition-colors ${operativa.acceptsOnlineBooking ? "bg-accent" : "bg-muted-foreground/30"}`}>
              <div className={`w-5 h-5 bg-white rounded-full shadow transition-transform mx-0.5 ${operativa.acceptsOnlineBooking ? "translate-x-6" : "translate-x-0"}`} />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>Depósito por comensal (€)</label>
              <input type="number" min="0" step="0.50" value={operativa.depositPerGuest}
                onChange={e => setOperativa(f => ({ ...f, depositPerGuest: e.target.value }))} className={inputCls} />
              <p className="text-xs text-muted-foreground font-display mt-1">0 = sin depósito requerido</p>
            </div>
            <div>
              <label className={labelCls}>Grupo máximo (comensales)</label>
              <input type="number" min="1" max="200" value={operativa.maxGroupSize}
                onChange={e => setOperativa(f => ({ ...f, maxGroupSize: Number(e.target.value) }))} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Antelación mínima (horas)</label>
              <input type="number" min="0" max="168" value={operativa.minAdvanceHours}
                onChange={e => setOperativa(f => ({ ...f, minAdvanceHours: Number(e.target.value) }))} className={inputCls} />
              <p className="text-xs text-muted-foreground font-display mt-1">Horas antes de la reserva que se puede hacer</p>
            </div>
            <div>
              <label className={labelCls}>Anticipación máxima (días)</label>
              <input type="number" min="1" max="365" value={operativa.maxAdvanceDays}
                onChange={e => setOperativa(f => ({ ...f, maxAdvanceDays: Number(e.target.value) }))} className={inputCls} />
              <p className="text-xs text-muted-foreground font-display mt-1">Días hacia adelante que se puede reservar</p>
            </div>
            <div>
              <label className={labelCls}>Cancelación gratuita hasta (horas)</label>
              <input type="number" min="0" max="168" value={operativa.cancellationHours}
                onChange={e => setOperativa(f => ({ ...f, cancellationHours: Number(e.target.value) }))} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Email operativo (notificaciones)</label>
              <input type="email" value={operativa.operativeEmail}
                onChange={e => setOperativa(f => ({ ...f, operativeEmail: e.target.value }))} className={inputCls}
                placeholder="reservas@restaurante.es" />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Política de cancelación (texto público)</label>
              <textarea value={operativa.cancellationPolicy} onChange={e => setOperativa(f => ({ ...f, cancellationPolicy: e.target.value }))}
                rows={3} className={inputCls + " resize-none"} placeholder="Cancelación gratuita hasta 24h antes..." />
            </div>
            <div className="col-span-2">
              <label className={labelCls}>Texto legal / aviso (pie del formulario de reserva)</label>
              <textarea value={operativa.legalText} onChange={e => setOperativa(f => ({ ...f, legalText: e.target.value }))}
                rows={2} className={inputCls + " resize-none"} placeholder="Al realizar la reserva aceptas nuestra política de privacidad..." />
            </div>
          </div>

          <Button onClick={handleSaveOperativa} disabled={updateMutation.isPending}
            className="w-full bg-accent hover:bg-accent/90 text-white rounded-full font-display font-semibold">
            {updateMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : saved ? <CheckCircle className="w-4 h-4 mr-2" /> : null}
            {saved ? "¡Guardado!" : "Guardar configuración"}
          </Button>
        </div>
      )}

      {/* Tab: Turnos */}
      {tab === "turnos" && (
        <div className="bg-card rounded-xl border border-border/40 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-heading font-bold text-foreground">Turnos de servicio</h3>
              <p className="text-xs text-muted-foreground font-display mt-0.5">Cada turno define un rango horario; el cliente elige hora concreta dentro del rango</p>
            </div>
            <Button size="sm" onClick={() => { setShowNewShift(true); setEditingShiftId(null); }}
              className="bg-accent hover:bg-accent/90 text-accent-foreground rounded-full font-display text-xs">
              <Plus className="w-3.5 h-3.5 mr-1" /> Nuevo turno
            </Button>
          </div>

          {showNewShift && (
            <ShiftFormRow initial={EMPTY_SHIFT}
              onSave={(data) => createShiftMutation.mutate({ restaurantId: restaurant.id, ...data })}
              onCancel={() => setShowNewShift(false)}
              isSaving={createShiftMutation.isPending} />
          )}

          {shiftsLoading ? (
            <div className="flex justify-center py-4"><Loader2 className="w-5 h-5 animate-spin text-muted-foreground" /></div>
          ) : shifts && shifts.length > 0 ? (
            <div className="space-y-2">
              {shifts.map(shift => (
                <div key={shift.id}>
                  {editingShiftId === shift.id ? (
                    <ShiftFormRow
                      initial={{
                        name: shift.name, startTime: shift.startTime, endTime: shift.endTime,
                        maxCapacity: shift.maxCapacity,
                        daysOfWeek: (shift.daysOfWeek as number[]) ?? [0,1,2,3,4,5,6],
                        slotMinutes: (shift as any).slotMinutes ?? 30,
                        isActive: shift.isActive,
                      }}
                      onSave={(data) => updateShiftMutation.mutate({ id: shift.id, restaurantId: restaurant.id, ...data })}
                      onCancel={() => setEditingShiftId(null)}
                      isSaving={updateShiftMutation.isPending} />
                  ) : (
                    <div className={`flex items-center justify-between p-3 rounded-xl border transition-colors ${
                      shift.isActive ? "border-border/40 bg-muted/20" : "border-border/20 bg-muted/10 opacity-60"
                    }`}>
                      <div className="flex items-center gap-3">
                        <div className={`w-2 h-2 rounded-full flex-shrink-0 ${shift.isActive ? "bg-success" : "bg-muted-foreground/40"}`} />
                        <div>
                          <p className="font-display font-semibold text-foreground text-sm">{shift.name}</p>
                          <p className="text-xs text-muted-foreground font-display">
                            {shift.startTime} – {shift.endTime} · {shift.maxCapacity} pax · cada {(shift as any).slotMinutes ?? 30} min ·{" "}
                            {((shift.daysOfWeek as number[]) ?? []).map((d: number) => DAYS_ES[d]).join(", ")}
                          </p>
                        </div>
                      </div>
                      <div className="flex gap-1">
                        <button onClick={() => setEditingShiftId(shift.id)}
                          className="p-1.5 rounded-lg hover:bg-muted transition-colors text-muted-foreground hover:text-foreground">
                          <Edit className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={async () => {
                            if ((await confirmAction({ description: `¿Eliminar el turno "${shift.name}"? Esta acción no se puede deshacer.`, destructive: true }))) {
                              deleteShiftMutation.mutate({ id: shift.id, restaurantId: restaurant.id });
                            }
                          }}
                          className="p-1.5 rounded-lg hover:bg-danger/10 transition-colors text-muted-foreground hover:text-danger">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-center py-6 text-muted-foreground">
              <Clock className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm font-display">No hay turnos configurados</p>
              <p className="text-xs font-display mt-1">Crea el primer turno para que los clientes puedan reservar</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

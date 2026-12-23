/**
 * Aportaciones voluntarias (/admin/tienda/aportaciones): las que han llegado por la landing «Aportación voluntaria».
 * Solo constan como «Recibida» las confirmadas por Stripe. No son reservas ni pedidos: no tienen plazas ni accesos y no generan factura.
 */
import { useState } from "react";
import { Loader2, HeartHandshake } from "lucide-react";
import AdminLayout from "@/components/AdminLayout";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { PanelDataList, StatusBadge, type Tone } from "@/components/admin/PanelUi";
import { CompactEmpty } from "@/components/admin/SalesFamilyShell";
import { PanelError } from "@/components/admin/PanelStates";
import { useFormat } from "@/i18n/I18nProvider";

type Status = "pending" | "paid" | "expired" | "failed";
const LABEL: Record<Status, string> = { pending: "Pendiente de pago", paid: "Recibida", expired: "Caducada", failed: "Fallida" };
const TONE: Record<Status, Tone> = { pending: "warning", paid: "success", expired: "neutral", failed: "danger" };

export default function Contributions() {
  const f = useFormat();
  const [status, setStatus] = useState<Status | "all">("all");
  const [search, setSearch] = useState("");
  const q = trpc.reservations.contributions.useQuery({ status, search: search.trim() || undefined, limit: 100, offset: 0 }, { retry: false });
  const s = trpc.reservations.contributionsSummary.useQuery(undefined, { retry: false });
  const eur = (cents: number) => f.currency(cents / 100);
  const date = (ms: number | null) => (ms ? f.dateTime(ms, { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

  return (
    <AdminLayout title="Aportaciones voluntarias">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Aportaciones voluntarias</h1>
          <p className="mt-1 text-sm text-muted-foreground">Importes libres recibidos por la landing. Solo cuentan como recibidas las confirmadas por Stripe. No son reservas ni compras, no ocupan plazas ni dan accesos y no generan factura: el tratamiento fiscal lo decide la empresa.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3" aria-live="polite">
          <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">Recibidas</div><div className="mt-1 text-2xl font-semibold tabular-nums">{s.data?.paidCount ?? 0}</div></div>
          <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">Total recibido</div><div className="mt-1 text-2xl font-semibold tabular-nums">{eur(s.data?.paidCents ?? 0)}</div></div>
          <div className="rounded-xl border border-border bg-card p-4"><div className="text-sm text-muted-foreground">Pendientes de pago</div><div className="mt-1 text-2xl font-semibold tabular-nums">{s.data?.pendingCount ?? 0}</div></div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por nombre, correo o referencia" aria-label="Buscar aportaciones" className="sm:max-w-sm" />
          <Select value={status} onValueChange={(v) => setStatus(v as Status | "all")}>
            <SelectTrigger className="h-9 w-full bg-card text-sm sm:w-56" aria-label="Filtrar por estado"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas</SelectItem>
              {(Object.keys(LABEL) as Status[]).map((k) => <SelectItem key={k} value={k}>{LABEL[k]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        {q.isLoading ? (
          <div className="flex justify-center rounded-xl border border-border bg-card py-12" role="status" aria-label="Cargando"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
        ) : q.error ? (
          <PanelError error={q.error} onRetry={() => q.refetch()} title="No se han podido cargar las aportaciones" />
        ) : !q.data?.items.length ? (
          <CompactEmpty icon={<HeartHandshake />} title="Todavía no hay aportaciones" description="Cuando alguien aporte desde la landing, aparecerá aquí." />
        ) : (
          <PanelDataList
            tableFrom="lg"
            caption="Aportaciones voluntarias"
            rows={q.data.items}
            rowKey={(c) => c.reference}
            columns={[
              { key: "persona", header: "Persona", cell: (c) => <div className="min-w-0"><div className="truncate font-medium text-foreground">{c.name}</div><div className="truncate text-sm text-muted-foreground">{c.email}</div></div> },
              { key: "fecha", header: "Fecha", mobile: "footer", cell: (c) => <span className="whitespace-nowrap text-muted-foreground">{date(c.createdAt)}</span> },
              { key: "mensaje", header: "Mensaje", mobile: "body", cell: (c) => <span className="line-clamp-2 max-w-xs text-sm text-muted-foreground">{c.message || "—"}</span> },
              { key: "idioma", header: "Idioma", mobile: "body", cell: (c) => <span className="text-sm text-muted-foreground">{c.locale === "de" ? "Alemán" : "Español"}</span> },
              { key: "importe", header: "Importe", align: "right", mobile: "amount", cell: (c) => <span className="font-medium tabular-nums">{eur(c.amountCents)}</span> },
              { key: "estado", header: "Estado", mobile: "footer", cell: (c) => <StatusBadge tone={TONE[c.status as Status]}>{LABEL[c.status as Status]}</StatusBadge> },
              { key: "ref", header: "Referencia", hideOnMobile: true, cell: (c) => <span className="font-mono text-xs text-muted-foreground">{c.reference}</span> },
            ]}
          />
        )}
      </div>
    </AdminLayout>
  );
}

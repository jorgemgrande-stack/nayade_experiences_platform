/**
 * Elephant Studio › Catálogo de la empresa: gestión de planes y tarifas propias sin JSON ni código. Crear, editar, publicar y despublicar
 * planes; crear la tarifa en borrador, publicarla (la anterior queda retirada) y retirarla. Una tarifa publicada no se edita: se crea otra.
 * Muestra aparte, solo lectura, lo concedido por Big Elephant y los productos de la tienda. Todo lo decide el servidor (empresa y permisos).
 */
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useStudioText } from "@/components/admin/studio/useStudioText";
import { OWN_COMMERCIAL_STATUSES, OWN_PRICE_KINDS, parseMoneyToCents, type OwnCommercialStatus, type OwnPriceKind } from "@shared/studio/ownCatalog";

const money = (cents: number, currency: string) => {
  try { return new Intl.NumberFormat("es", { style: "currency", currency }).format(cents / 100); } catch { return `${(cents / 100).toFixed(2)} ${currency}`; }
};
const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);

export function CatalogManager({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const tx = useStudioText();
  const utils = trpc.useUtils();
  const overview = trpc.studioCatalog.overview.useQuery(undefined, { enabled: open, retry: false, refetchOnWindowFocus: false });
  const choices = trpc.studioCatalog.listPlans.useQuery(undefined, { enabled: open, retry: false, refetchOnWindowFocus: false });
  const products = trpc.studioCatalog.listProducts.useQuery(undefined, { enabled: open, retry: false, refetchOnWindowFocus: false });
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const plans = overview.data?.plans ?? [];
  const plan = typeof selected === "number" ? plans.find((p) => p.id === selected) : undefined;

  const refresh = async () => { await Promise.all([utils.studioCatalog.overview.invalidate(), utils.studioCatalog.listPlans.invalidate()]); };
  const fail = (e: { message: string }) => toast.error(e.message);
  const createPlan = trpc.studioCatalog.createPlan.useMutation({ onSuccess: async (p) => { await refresh(); setSelected(p.id); toast.success(tx("Plan creado en borrador")); }, onError: fail });
  const updatePlan = trpc.studioCatalog.updatePlan.useMutation({ onSuccess: async () => { await refresh(); toast.success(tx("Plan guardado")); }, onError: fail });
  const setPublished = trpc.studioCatalog.setPlanPublished.useMutation({ onSuccess: async (p) => { await refresh(); toast.success(p.status === "published" ? tx("Plan publicado") : tx("Plan despublicado")); }, onError: fail });
  const deletePlan = trpc.studioCatalog.deletePlan.useMutation({ onSuccess: async () => { await refresh(); setSelected(null); toast.success(tx("Plan borrado")); }, onError: fail });
  const createPrice = trpc.studioCatalog.createPrice.useMutation({ onSuccess: async () => { await refresh(); toast.success(tx("Tarifa creada en borrador")); }, onError: fail });
  const publishPrice = trpc.studioCatalog.publishPrice.useMutation({ onSuccess: async () => { await refresh(); toast.success(tx("Tarifa publicada")); }, onError: fail });
  const retirePrice = trpc.studioCatalog.retirePrice.useMutation({ onSuccess: async () => { await refresh(); toast.success(tx("Tarifa retirada")); }, onError: fail });
  const deletePrice = trpc.studioCatalog.deletePrice.useMutation({ onSuccess: async () => { await refresh(); toast.success(tx("Tarifa borrada")); }, onError: fail });

  // Formulario del plan (se rellena al elegir un plan o al pulsar «Nuevo plan»)
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<OwnCommercialStatus>("available");
  const [includes, setIncludes] = useState("");
  const [limits, setLimits] = useState("");
  useEffect(() => {
    setName(plan?.name ?? ""); setDescription(plan?.description ?? ""); setStatus(plan?.commercialStatus ?? "available");
    setIncludes((plan?.includes ?? []).join("\n")); setLimits((plan?.limits ?? []).join("\n"));
  }, [plan?.id, plan?.version, selected === "new"]); // eslint-disable-line react-hooks/exhaustive-deps

  // Formulario de la tarifa nueva
  const [kind, setKind] = useState<OwnPriceKind>("monthly");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [vat, setVat] = useState("21");
  const [vatIncluded, setVatIncluded] = useState(false);
  const planPrices = useMemo(() => (overview.data?.prices ?? []).filter((x) => x.planId === plan?.id), [overview.data, plan?.id]);

  const statusLabel: Record<OwnCommercialStatus, string> = {
    available: tx("Disponible"), on_request: tx("Bajo petición"), coming_soon: tx("Próximamente"), in_preparation: tx("En preparación"), retired: tx("Retirado"),
  };
  const kindLabel: Record<OwnPriceKind, string> = { monthly: tx("Mensual"), yearly: tx("Anual"), one_time: tx("Pago único") };
  const priceStatus = { draft: tx("Borrador"), published: tx("Publicada"), retired: tx("Retirada") } as const;

  const savePlan = () => {
    const body = { name, description, commercialStatus: status, includes: lines(includes), limits: lines(limits) };
    if (plan) updatePlan.mutate({ ...body, id: plan.id, version: plan.version });
    else createPlan.mutate(body);
  };
  const addPrice = () => {
    if (!plan) return;
    const cents = parseMoneyToCents(amount);
    const bp = Math.round(Number(vat.replace(",", ".")) * 100);
    if (cents == null) return toast.error(tx("Escribe un importe válido, por ejemplo 29,50"));
    if (!Number.isFinite(bp) || bp < 0 || bp > 10000) return toast.error(tx("El IVA debe estar entre 0 y 100"));
    createPrice.mutate({ planId: plan.id, kind, amountCents: cents, currency, taxIncluded: vatIncluded, taxRateBp: bp }, { onSuccess: () => setAmount("") });
  };
  const busy = createPlan.isPending || updatePlan.isPending || setPublished.isPending || deletePlan.isPending;
  const granted = choices.data?.granted ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto" data-testid="catalogo-propio">
        <DialogHeader>
          <DialogTitle>{tx("Catálogo de tu empresa")}</DialogTitle>
          <DialogDescription>{tx("Planes y tarifas propios. Las páginas guardan solo la referencia: si cambias un precio aquí, la web lo refleja al publicar la tarifa.")}</DialogDescription>
        </DialogHeader>
        {overview.isLoading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{tx("Cargando…")}</p>
        ) : overview.isError ? (
          <p role="alert" className="text-sm text-destructive">{overview.error.message}</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-[220px_1fr]">
            <div className="space-y-2">
              <Button type="button" size="sm" className="w-full" onClick={() => setSelected("new")}><Plus className="mr-1 h-4 w-4" />{tx("Nuevo plan")}</Button>
              {plans.length === 0 && <p className="text-xs text-muted-foreground" data-testid="catalogo-propio-vacio">{tx("Aún no hay planes. Crea el primero para poder enlazarlo desde tus páginas.")}</p>}
              <ul className="space-y-1">
                {plans.map((p) => (
                  <li key={p.id}>
                    <button type="button" onClick={() => setSelected(p.id)} aria-current={selected === p.id} className={`w-full rounded-md border px-2.5 py-2 text-left text-sm ${selected === p.id ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}>
                      <span className="block font-medium">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">{p.status === "published" ? (p.offer === "no_price" ? tx("Publicado, sin tarifa") : tx("Publicado")) : tx("Borrador")} · {statusLabel[p.commercialStatus]}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="space-y-4">
              {selected === null && <p className="text-sm text-muted-foreground">{tx("Elige un plan de la lista o crea uno nuevo.")}</p>}
              {selected !== null && (
                <section className="space-y-3" aria-label={tx("Datos del plan")}>
                  <div className="space-y-1.5">
                    <Label htmlFor="cat-name">{tx("Nombre del plan")}</Label>
                    <Input id="cat-name" value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
                    {plan && <p className="text-xs text-muted-foreground">{tx("Identificador estable: {key}. No cambia aunque renombres el plan.", { key: plan.key })}</p>}
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cat-desc">{tx("Descripción (opcional)")}</Label>
                    <Textarea id="cat-desc" value={description} rows={2} onChange={(e) => setDescription(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cat-status">{tx("Estado comercial")}</Label>
                    <Select value={status} onValueChange={(v) => setStatus(v as OwnCommercialStatus)}>
                      <SelectTrigger id="cat-status" className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>{OWN_COMMERCIAL_STATUSES.map((s) => <SelectItem key={s} value={s}>{statusLabel[s]}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="cat-inc">{tx("Qué incluye (una línea por punto)")}</Label>
                      <Textarea id="cat-inc" value={includes} rows={4} onChange={(e) => setIncludes(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cat-lim">{tx("Límites (opcional, una línea por punto)")}</Label>
                      <Textarea id="cat-lim" value={limits} rows={4} onChange={(e) => setLimits(e.target.value)} />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" onClick={savePlan} disabled={busy || !name.trim()}>{plan ? tx("Guardar plan") : tx("Crear plan")}</Button>
                    {plan && <Button type="button" variant="outline" disabled={busy} onClick={() => setPublished.mutate({ id: plan.id, published: plan.status !== "published" })}>{plan.status === "published" ? tx("Despublicar") : tx("Publicar plan")}</Button>}
                    {plan && plan.status === "draft" && !plan.publishedAt && <Button type="button" variant="ghost" disabled={busy} onClick={() => deletePlan.mutate({ id: plan.id })}>{tx("Borrar plan")}</Button>}
                  </div>
                </section>
              )}
              {plan && (
                <section className="space-y-3 border-t border-border pt-3" aria-label={tx("Tarifas")}>
                  <h3 className="text-sm font-semibold">{tx("Tarifas")}</h3>
                  {planPrices.length === 0 && <p className="text-xs text-muted-foreground">{tx("Este plan aún no tiene tarifas.")}</p>}
                  <ul className="space-y-1.5">
                    {planPrices.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm" data-testid="tarifa-propia">
                        <span className="font-medium">{kindLabel[x.kind]}</span>
                        <span>{money(x.amountCents, x.currency)}</span>
                        <span className="text-xs text-muted-foreground">{x.taxIncluded ? tx("IVA incluido") : tx("+ IVA")} {x.taxRateBp / 100} %</span>
                        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs">{priceStatus[x.status]}</span>
                        {x.status === "draft" && <Button type="button" size="sm" disabled={publishPrice.isPending} onClick={() => publishPrice.mutate({ id: x.id })}>{tx("Publicar tarifa")}</Button>}
                        {x.status === "draft" && <Button type="button" size="sm" variant="ghost" onClick={() => deletePrice.mutate({ id: x.id })}>{tx("Borrar")}</Button>}
                        {x.status === "published" && <Button type="button" size="sm" variant="outline" disabled={retirePrice.isPending} onClick={() => retirePrice.mutate({ id: x.id })}>{tx("Retirar")}</Button>}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">{tx("Una tarifa publicada no se edita: crea otra, publícala y la anterior queda retirada.")}</p>
                  <div className="grid gap-3 rounded-md border border-dashed border-border p-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="cat-kind">{tx("Periodicidad")}</Label>
                      <Select value={kind} onValueChange={(v) => setKind(v as OwnPriceKind)}>
                        <SelectTrigger id="cat-kind" className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>{OWN_PRICE_KINDS.map((k) => <SelectItem key={k} value={k}>{kindLabel[k]}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cat-amount">{tx("Importe")}</Label>
                      <Input id="cat-amount" inputMode="decimal" placeholder="29,50" value={amount} onChange={(e) => setAmount(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cat-cur">{tx("Moneda")}</Label>
                      <Input id="cat-cur" value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cat-vat">{tx("IVA (%)")}</Label>
                      <Input id="cat-vat" inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} />
                    </div>
                    <div className="flex items-center gap-2 sm:col-span-2">
                      <Switch id="cat-vat-inc" checked={vatIncluded} onCheckedChange={setVatIncluded} />
                      <Label htmlFor="cat-vat-inc">{tx("El importe ya incluye el IVA")}</Label>
                    </div>
                    <div className="sm:col-span-2">
                      <Button type="button" variant="outline" onClick={addPrice} disabled={createPrice.isPending || !amount.trim()}>{tx("Añadir tarifa en borrador")}</Button>
                    </div>
                  </div>
                  {kind === "one_time" && <p className="text-xs text-muted-foreground">{tx("El pago único se guarda en el catálogo, pero las páginas solo pueden enlazar tarifas mensuales o anuales.")}</p>}
                </section>
              )}
              <section className="space-y-1.5 border-t border-border pt-3" aria-label={tx("Otros orígenes")}>
                <h3 className="text-sm font-semibold">{tx("Catálogo de Big Elephant (concedido)")}</h3>
                {granted.length === 0 ? <p className="text-xs text-muted-foreground">{tx("Tu empresa no tiene acceso concedido al catálogo de Big Elephant.")}</p> : <p className="text-xs text-muted-foreground">{granted.map((g) => g.label).join(", ")}</p>}
                <h3 className="pt-2 text-sm font-semibold">{tx("Productos de tu tienda")}</h3>
                <p className="text-xs text-muted-foreground">{products.data ? tx("{n} productos publicados. Se gestionan en Tienda; aquí solo se leen.", { n: String(products.data.products.length) }) : tx("Cargando…")}</p>
              </section>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

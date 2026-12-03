/** Interruptor «Venta de prueba» de un producto: se ve y se añade al carrito, pero no se puede pagar. */
import { toast } from "sonner";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/i18n/I18nProvider";
import { trpc } from "@/lib/trpc";

export function TestSaleToggle({ experienceId }: { experienceId: number }) {
  const { t } = useI18n();
  const utils = trpc.useUtils();
  const ids = trpc.products.testSaleIds.useQuery();
  const save = trpc.products.setTestSale.useMutation({
    onSuccess: () => utils.products.testSaleIds.invalidate(),
    onError: (e) => toast.error(e.message),
  });
  const on = !!ids.data?.includes(experienceId);
  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border p-3" data-testid="venta-de-prueba">
      <div>
        <Label htmlFor="venta-prueba" className="font-medium">{t("productsCatalog.modal.testSale")}</Label>
        <p className="mt-1 text-xs text-muted-foreground">{t("productsCatalog.modal.testSaleHelp")}</p>
      </div>
      <Switch id="venta-prueba" checked={on} disabled={!ids.data || save.isPending} onCheckedChange={(v) => save.mutate({ ids: [experienceId], enabled: v })} />
    </div>
  );
}

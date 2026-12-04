/**
 * Buscar un dominio nuevo (domains.search) y, si la compra está abierta para la empresa, comprar uno libre. Si no hay
 * registrador configurado, la tarjeta no aparece.
 */
import { useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { useI18n } from "@/i18n/I18nProvider";
import { localizeIntegrationText } from "@shared/i18n/integrationsDe";
import { DomainBuy } from "./DomainPurchase";

export default function DomainSearch() {
  const { t, locale } = useI18n();
  const status = trpc.domains.searchStatus.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const search = trpc.domains.search.useMutation();
  const [term, setTerm] = useState("");
  const orders = trpc.domains.orders.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const canBuy = orders.data?.enabled === true;
  const [buying, setBuying] = useState<string | null>(null);
  if (!status.data?.enabled) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Search className="h-4 w-4" /> {t("settingsDomains.search.title")}
        </CardTitle>
        <CardDescription>{t(canBuy ? "settingsDomains.search.helpBuy" : "settingsDomains.search.help")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            setBuying(null);
            if (term.trim()) search.mutate({ term: term.trim() });
          }}
        >
          <div className="space-y-1.5 sm:flex-1">
            <Label htmlFor="dominio-buscar" className="text-sm font-medium">{t("settingsDomains.search.label")}</Label>
            <Input id="dominio-buscar" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="miempresa.es" autoComplete="off" spellCheck={false} />
          </div>
          <Button type="submit" disabled={search.isPending || !term.trim()} className="sm:self-end">
            {search.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />} {t("settingsDomains.search.button")}
          </Button>
        </form>
        {search.error && <p className="text-sm text-danger" role="alert">{localizeIntegrationText(search.error.message, locale)}</p>}
        {search.data && (
          <div className="space-y-2" role="status">
            {search.data.items.map((item) => (
              <div key={item.domain} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border p-3">
                <span className="break-all font-mono text-sm">{item.domain}</span>
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 text-xs font-medium",
                    item.status === "available" ? "bg-success/10 text-success" : item.status === "error" ? "bg-warning/10 text-warning" : "bg-muted text-muted-foreground",
                  )}
                >
                  {t(item.status === "available" ? "settingsDomains.search.available" : item.status === "error" ? "settingsDomains.search.failed" : "settingsDomains.search.unavailable")}
                </span>
                {canBuy && item.status === "available" && (
                  <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={() => setBuying(item.domain)}>
                    {t("settingsDomains.buy.start")}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
        {buying && <DomainBuy key={buying} domain={buying} onClose={() => setBuying(null)} />}
      </CardContent>
    </Card>
  );
}
